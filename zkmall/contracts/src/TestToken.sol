// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice LOCAL TESTING ONLY. Plain ERC-20 with a one-time mint at deploy.
contract TestToken is ERC20 {
    constructor(string memory name_, string memory symbol_, address to, uint256 supply) ERC20(name_, symbol_) {
        _mint(to, supply);
    }
}
