// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title ZKmallSettlement
/// @notice Executes ERC-20 transfers authorized off-chain by an EIP-712 signed intent.
///         Tokens move directly signer -> recipient; this contract never holds user funds.
///         The owner can only manage the supported-token list. It has no path to move user assets.
contract ZKmallSettlement is EIP712, Nonces, ReentrancyGuard, Ownable2Step {
    using SafeERC20 for IERC20;

    bytes32 public constant TRANSFER_INTENT_TYPEHASH = keccak256(
        "TransferIntent(address signer,address token,address recipient,uint256 amount,uint256 nonce,uint256 deadline)"
    );

    struct TransferIntent {
        address signer;
        address token;
        address recipient;
        uint256 amount;
        uint256 nonce;
        uint256 deadline;
    }

    mapping(address token => bool) public supportedToken;

    event TokenSupportSet(address indexed token, bool supported);
    event IntentSettled(
        bytes32 indexed intentHash,
        address indexed signer,
        address indexed recipient,
        address token,
        uint256 amount,
        uint256 nonce,
        address relayer
    );

    error UnsupportedToken(address token);
    error InvalidRecipient(address recipient);
    error ZeroAmount();
    error IntentExpired(uint256 deadline);
    error InvalidSignature();

    constructor(address initialOwner) EIP712("ZKmall Settlement", "1") Ownable(initialOwner) {}

    function setTokenSupport(address token, bool supported) external onlyOwner {
        supportedToken[token] = supported;
        emit TokenSupportSet(token, supported);
    }

    function hashIntent(TransferIntent calldata intent) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    TRANSFER_INTENT_TYPEHASH,
                    intent.signer,
                    intent.token,
                    intent.recipient,
                    intent.amount,
                    intent.nonce,
                    intent.deadline
                )
            )
        );
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    /// @notice Settle a signed intent. Callable by any relayer; the relayer pays gas.
    function settle(TransferIntent calldata intent, bytes calldata signature) external nonReentrant returns (bytes32 digest) {
        if (!supportedToken[intent.token]) revert UnsupportedToken(intent.token);
        if (intent.recipient == address(0) || intent.recipient == address(this) || intent.recipient == intent.signer) {
            revert InvalidRecipient(intent.recipient);
        }
        if (intent.amount == 0) revert ZeroAmount();
        if (block.timestamp > intent.deadline) revert IntentExpired(intent.deadline);

        digest = hashIntent(intent);
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err != ECDSA.RecoverError.NoError || recovered != intent.signer || recovered == address(0)) {
            revert InvalidSignature();
        }

        // Reverts with InvalidAccountNonce on replay or out-of-order nonce.
        _useCheckedNonce(intent.signer, intent.nonce);

        IERC20(intent.token).safeTransferFrom(intent.signer, intent.recipient, intent.amount);

        emit IntentSettled(digest, intent.signer, intent.recipient, intent.token, intent.amount, intent.nonce, msg.sender);
    }
}
