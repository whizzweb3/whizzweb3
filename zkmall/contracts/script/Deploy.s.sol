// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {ZKmallSettlement} from "../src/ZKmallSettlement.sol";
import {TestToken} from "../src/TestToken.sol";

/// Local Anvil deployment. Deployer = owner. Mints test tokens to TOKEN_HOLDER (Wallet A).
contract Deploy is Script {
    function run() external {
        address holder = vm.envAddress("TOKEN_HOLDER");
        vm.startBroadcast();
        ZKmallSettlement settlement = new ZKmallSettlement(msg.sender);
        TestToken token = new TestToken("ZKmall Test Dollar", "tZUSD", holder, 1_000_000e18);
        settlement.setTokenSupport(address(token), true);
        vm.stopBroadcast();
        console.log("SETTLEMENT", address(settlement));
        console.log("TOKEN", address(token));
    }
}
