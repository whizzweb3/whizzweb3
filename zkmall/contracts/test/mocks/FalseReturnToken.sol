// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice TEST ONLY: non-standard token whose transferFrom returns false. Used to prove that
///         the relay simulates and refuses to broadcast a transaction that would fail.
contract FalseReturnToken is ERC20 {
    constructor(address to) ERC20("False", "FALSE") { _mint(to, 1000e18); }
    function transferFrom(address, address, uint256) public pure override returns (bool) { return false; }
}
