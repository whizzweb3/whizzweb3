// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ZKmallSettlement} from "../src/ZKmallSettlement.sol";
import {TestToken} from "../src/TestToken.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract ZKmallSettlementTest is Test {
    ZKmallSettlement settlement;
    TestToken token;
    TestToken unsupported;

    uint256 aliceKey = 0xA11CE;
    address alice;
    address bob = address(0xB0B);
    address relayer = address(0xC0FFEE);
    address owner = address(0x0A11);

    function setUp() public {
        alice = vm.addr(aliceKey);
        settlement = new ZKmallSettlement(owner);
        token = new TestToken("T", "T", alice, 1000e18);
        unsupported = new TestToken("U", "U", alice, 1000e18);
        vm.prank(owner);
        settlement.setTokenSupport(address(token), true);
        vm.prank(alice);
        token.approve(address(settlement), type(uint256).max);
        vm.prank(alice);
        unsupported.approve(address(settlement), type(uint256).max);
    }

    function _intent(uint256 amount) internal view returns (ZKmallSettlement.TransferIntent memory) {
        return ZKmallSettlement.TransferIntent(alice, address(token), bob, amount, settlement.nonces(alice), block.timestamp + 600);
    }

    function _sign(ZKmallSettlement.TransferIntent memory i, uint256 key) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, settlement.hashIntent(i));
        return abi.encodePacked(r, s, v);
    }

    function _domainDigest(ZKmallSettlement.TransferIntent memory i, uint256 chainId, address verifying) internal pure returns (bytes32) {
        bytes32 ds = keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("ZKmall Settlement"), keccak256("1"), chainId, verifying));
        bytes32 sh = keccak256(abi.encode(
            keccak256("TransferIntent(address signer,address token,address recipient,uint256 amount,uint256 nonce,uint256 deadline)"),
            i.signer, i.token, i.recipient, i.amount, i.nonce, i.deadline));
        return keccak256(abi.encodePacked("\x19\x01", ds, sh));
    }

    function test_validIntent_relayerPaysAndTokensMove() public {
        ZKmallSettlement.TransferIntent memory i = _intent(25e18);
        bytes memory sig = _sign(i, aliceKey);
        uint256 aliceEth = alice.balance;
        vm.prank(relayer, relayer);
        settlement.settle(i, sig);
        assertEq(token.balanceOf(bob), 25e18);
        assertEq(token.balanceOf(alice), 975e18);
        assertEq(token.balanceOf(address(settlement)), 0, "no custody");
        assertEq(settlement.nonces(alice), 1);
        assertEq(alice.balance, aliceEth);
    }

    function test_domainSeparatorMatchesManualComputation() public view {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        assertEq(settlement.hashIntent(i), _domainDigest(i, block.chainid, address(settlement)));
    }

    function test_revert_invalidSignature_wrongSigner() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        bytes memory sig = _sign(i, 0xBAD);
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, sig);
    }

    function test_revert_malformedSignature() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, hex"deadbeef");
    }

    function test_revert_modifiedAmount() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        bytes memory sig = _sign(i, aliceKey);
        i.amount = 500e18;
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, sig);
    }

    function test_revert_modifiedRecipient() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        bytes memory sig = _sign(i, aliceKey);
        i.recipient = relayer;
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, sig);
    }

    function test_revert_modifiedToken() public {
        vm.prank(owner);
        settlement.setTokenSupport(address(unsupported), true);
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        bytes memory sig = _sign(i, aliceKey);
        i.token = address(unsupported);
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, sig);
    }

    function test_revert_modifiedDeadline() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        bytes memory sig = _sign(i, aliceKey);
        i.deadline += 1 days;
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, sig);
    }

    function test_revert_replay() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        bytes memory sig = _sign(i, aliceKey);
        settlement.settle(i, sig);
        vm.expectRevert(abi.encodeWithSelector(Nonces.InvalidAccountNonce.selector, alice, 1));
        settlement.settle(i, sig);
        assertEq(token.balanceOf(bob), 1e18);
    }

    function test_revert_futureNonce() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        i.nonce = 5;
        bytes memory sig = _sign(i, aliceKey);
        vm.expectRevert(abi.encodeWithSelector(Nonces.InvalidAccountNonce.selector, alice, 0));
        settlement.settle(i, sig);
    }

    function test_revert_expired() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        bytes memory sig = _sign(i, aliceKey);
        vm.warp(i.deadline + 1);
        vm.expectRevert(abi.encodeWithSelector(ZKmallSettlement.IntentExpired.selector, i.deadline));
        settlement.settle(i, sig);
    }

    function test_revert_wrongChainDomain() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(aliceKey, _domainDigest(i, 99901, address(settlement)));
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, abi.encodePacked(r, s, v));
    }

    function test_revert_wrongVerifyingContract() public {
        ZKmallSettlement other = new ZKmallSettlement(owner);
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(aliceKey, _domainDigest(i, block.chainid, address(other)));
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, abi.encodePacked(r, s, v));
    }

    function test_revert_insufficientBalance() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1001e18);
        bytes memory sig = _sign(i, aliceKey);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, alice, 1000e18, 1001e18));
        settlement.settle(i, sig);
        assertEq(settlement.nonces(alice), 0, "nonce not consumed on failure");
    }

    function test_revert_insufficientAllowance() public {
        vm.prank(alice);
        token.approve(address(settlement), 1e18);
        ZKmallSettlement.TransferIntent memory i = _intent(2e18);
        bytes memory sig = _sign(i, aliceKey);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(settlement), 1e18, 2e18));
        settlement.settle(i, sig);
    }

    function test_revert_unauthorizedMovement_relayerCannotUseOthersAllowance() public {
        // Relayer signs an intent claiming alice as signer: rejected.
        ZKmallSettlement.TransferIntent memory i = _intent(10e18);
        i.recipient = relayer;
        bytes memory sig = _sign(i, 0xC0FFEE);
        vm.prank(relayer);
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, sig);
        assertEq(token.balanceOf(relayer), 0);
    }

    function test_revert_ownerCannotMoveFunds_onlyTokenList() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        settlement.setTokenSupport(address(unsupported), true);
    }

    function test_revert_unsupportedToken() public {
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        i.token = address(unsupported);
        bytes memory sig = _sign(i, aliceKey);
        vm.expectRevert(abi.encodeWithSelector(ZKmallSettlement.UnsupportedToken.selector, address(unsupported)));
        settlement.settle(i, sig);
    }

    function test_revert_zeroAmount() public {
        ZKmallSettlement.TransferIntent memory i = _intent(0);
        bytes memory sig = _sign(i, aliceKey);
        vm.expectRevert(ZKmallSettlement.ZeroAmount.selector);
        settlement.settle(i, sig);
    }

    function test_revert_invalidRecipients() public {
        address[3] memory bad = [address(0), address(settlement), alice];
        for (uint256 k; k < 3; k++) {
            ZKmallSettlement.TransferIntent memory i = _intent(1e18);
            i.recipient = bad[k];
            bytes memory sig = _sign(i, aliceKey);
            vm.expectRevert(abi.encodeWithSelector(ZKmallSettlement.InvalidRecipient.selector, bad[k]));
            settlement.settle(i, sig);
        }
    }

    function testFuzz_tamperedAmountNeverSettles(uint256 amount) public {
        vm.assume(amount != 1e18 && amount != 0);
        ZKmallSettlement.TransferIntent memory i = _intent(1e18);
        bytes memory sig = _sign(i, aliceKey);
        i.amount = amount;
        vm.expectRevert(ZKmallSettlement.InvalidSignature.selector);
        settlement.settle(i, sig);
    }
}
