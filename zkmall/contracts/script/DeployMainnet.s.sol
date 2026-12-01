// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {ZKmallSettlement} from "../src/ZKmallSettlement.sol";

/// Production deployment: settlement contract ONLY (no test token).
/// Custody model: the owner-held wallet (FINAL_OWNER, e.g. the owner's own wallet or a Safe) is set as
/// owner IN THE CONSTRUCTOR. The deployer hot key never holds any power over the contract, so losing or
/// leaking it cannot affect control. Supported tokens are enabled afterwards by the owner
/// (setTokenSupport), using the calldata this script prints.
/// Run only through scripts/mainnet-deploy.sh, which enforces chain id and explicit authorization.
contract DeployMainnet is Script {
    function run() external {
        address finalOwner = vm.envAddress("FINAL_OWNER");
        address[] memory tokens = vm.envOr("SUPPORTED_TOKEN_LIST", ",", new address[](0));
        require(block.chainid == 99901, "DeployMainnet: not Elysium mainnet");
        require(finalOwner != address(0), "DeployMainnet: FINAL_OWNER required");
        require(finalOwner != msg.sender, "DeployMainnet: owner must not be the deployer hot key");
        for (uint256 i = 0; i < tokens.length; i++) require(tokens[i].code.length > 0, "DeployMainnet: token has no code");

        vm.startBroadcast();
        ZKmallSettlement settlement = new ZKmallSettlement(finalOwner);
        vm.stopBroadcast();

        require(settlement.owner() == finalOwner, "DeployMainnet: owner mismatch");
        console.log("SETTLEMENT", address(settlement));
        console.log("OWNER", settlement.owner());
        for (uint256 i = 0; i < tokens.length; i++) {
            console.log("OWNER_ACTION setTokenSupport for", tokens[i]);
            console.logBytes(abi.encodeCall(ZKmallSettlement.setTokenSupport, (tokens[i], true)));
        }
    }
}
