// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TimelockController} from "@oz/governance/TimelockController.sol";

/// @title NomiroTimelock
/// @notice Every changeable setting of NOMIRO waits here in public for six hours. One address proposes and cancels; anyone may
/// execute after the delay. There is no admin: the delay and the roles change only through the same six hours.
contract NomiroTimelock is TimelockController {
  uint256 public constant DELAY = 6 hours;

  constructor(address proposer) TimelockController(DELAY, _one(proposer), _one(address(0)), address(0)) {
    require(proposer != address(0), "proposer");
  }

  function _one(address a) private pure returns (address[] memory list) {
    list = new address[](1);
    list[0] = a;
  }
}
