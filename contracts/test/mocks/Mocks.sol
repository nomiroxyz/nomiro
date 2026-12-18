// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@oz/token/ERC20/ERC20.sol";

/// @dev Token with the issuer powers of the official stock tokens: block an address, burn anywhere, change the UI multiplier.
contract TestToken is ERC20 {
  uint8 internal immutable _dec;
  mapping(address => bool) public isBlocked;
  uint256 public uiMultiplier = 1e18;
  uint256 public transferFeeBps;

  constructor(string memory s, uint8 d) ERC20(s, s) {
    _dec = d;
  }

  function decimals() public view override returns (uint8) {
    return _dec;
  }

  function mint(address to, uint256 v) external {
    _mint(to, v);
  }

  function setBlocked(address a, bool b) external {
    isBlocked[a] = b;
  }

  function setMultiplier(uint256 m) external {
    uiMultiplier = m;
  }

  function setTransferFee(uint256 bps) external {
    transferFeeBps = bps;
  }

  function _update(address from, address to, uint256 v) internal override {
    require(!isBlocked[from] && !isBlocked[to], "blocked");
    uint256 fee = from == address(0) || to == address(0) ? 0 : v * transferFeeBps / 10_000;
    if (fee != 0) super._update(from, address(0xFEE), fee);
    super._update(from, to, v - fee);
  }
}

contract TestOracle {
  uint256 public price;

  constructor(uint256 p) {
    price = p;
  }

  function set(uint256 p) external {
    price = p;
  }
}

contract TestOracleFactory {
  mapping(address => bool) public isMorphoChainlinkOracleV2;

  function add(address o) external {
    isMorphoChainlinkOracleV2[o] = true;
  }
}

/// @dev Accepts every proof. Used only by the invariant suite, where proofs are not what is being tested.
contract YesVerifier {
  function verifyProof(uint256[2] memory, uint256[2][2] memory, uint256[2] memory, uint256[8] memory) external pure returns (bool) {
    return true;
  }

  function verifyProof(uint256[2] memory, uint256[2][2] memory, uint256[2] memory, uint256[4] memory) external pure returns (bool) {
    return true;
  }
}
