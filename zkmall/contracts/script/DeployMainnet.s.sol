// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {ZKmallSettlement} from "../src/ZKmallSettlement.sol";

/// Production deployment: settlement contract ONLY (no test token).
/// Env:
///   SUPPORTED_TOKEN_LIST  comma-separated, independently verified plain ERC-20s (may be empty)
///   FINAL_OWNER           optional; starts an Ownable2Step transfer (e.g. to a multisig) that it must accept
/// Run only through scripts/mainnet-deploy.sh, which enforces chain id and explicit authorization.
contract DeployMainnet is Script {
    function run() external {
        address[] memory tokens = vm.envOr("SUPPORTED_TOKEN_LIST", ",", new address[](0));
        address finalOwner = vm.envOr("FINAL_OWNER", address(0));
        require(block.chainid == 99901, "DeployMainnet: not Elysium mainnet");

        vm.startBroadcast();
        ZKmallSettlement settlement = new ZKmallSettlement(msg.sender);
        for (uint256 i = 0; i < tokens.length; i++) {
            require(tokens[i].code.length > 0, "DeployMainnet: token has no code");
            settlement.setTokenSupport(tokens[i], true);
        }
        if (finalOwner != address(0) && finalOwner != msg.sender) settlement.transferOwnership(finalOwner);
        vm.stopBroadcast();

        console.log("SETTLEMENT", address(settlement));
        console.log("OWNER", settlement.owner());
        console.log("PENDING_OWNER", settlement.pendingOwner());
        console.log("TOKENS_ENABLED", tokens.length);
    }
}
