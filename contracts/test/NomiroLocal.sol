// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {WithdrawalVerifier} from "contracts/verifiers/WithdrawalVerifier.sol";
import {CommitmentVerifier} from "contracts/verifiers/CommitmentVerifier.sol";
import {MarketParams} from "../src/interfaces/IMorpho.sol";
import {NomiroBase, IMorphoAdmin} from "./NomiroBase.sol";
import {TestToken, TestOracle, TestOracleFactory, YesVerifier} from "./mocks/Mocks.sol";

/// @dev Local chain with the live Morpho Blue, interest model and Poseidon code at their real addresses.
abstract contract NomiroLocal is NomiroBase {
  TestToken internal usdg;
  TestToken internal nvda;
  TestToken internal spy;
  TestOracle internal oracle;
  TestOracle internal spyOracle;
  TestOracleFactory internal factory;
  MarketParams internal market;
  bytes32 internal id;
  bytes32 internal spyId;
  address internal lender = makeAddr("lender");
  address internal alice = makeAddr("alice");
  address internal bob = makeAddr("bob");
  uint256 internal constant PRICE = 134e24; // 134 USDG (6 decimals) per 1e18 token units, oracle scale 1e36

  function _code(string memory name, address at) internal {
    vm.etch(at, vm.parseBytes(vm.trim(vm.readFile(string.concat("lib/code/", name, ".hex")))));
  }

  function _world(bool yes) internal {
    vm.chainId(4663);
    vm.warp(1_766_000_000);
    _code("morpho", address(MORPHO));
    _code("irm", IRM);
    _code("poseidonT3", 0x3333333C0A88F9BE4fd23ed0536F9B6c427e3B93);
    _code("poseidonT4", 0x4443338EF595F44e0121df4C21102677B142ECF0);
    usdg = new TestToken("USDG", 6);
    nvda = new TestToken("NVDA", 18);
    spy = new TestToken("SPY", 18);
    oracle = new TestOracle(PRICE);
    spyOracle = new TestOracle(717e24);
    factory = new TestOracleFactory();
    factory.add(address(oracle));
    factory.add(address(spyOracle));
    vm.store(address(MORPHO), bytes32(0), bytes32(uint256(uint160(address(this)))));
    IMorphoAdmin m = IMorphoAdmin(address(MORPHO));
    m.enableIrm(IRM);
    m.enableLltv(0.625e18);
    m.enableLltv(0.77e18);
    m.enableLltv(0.86e18);
    market = MarketParams(address(usdg), address(nvda), address(oracle), IRM, 0.625e18);
    m.createMarket(market);
    id = keccak256(abi.encode(market));
    MarketParams memory s = MarketParams(address(usdg), address(spy), address(spyOracle), IRM, 0.77e18);
    m.createMarket(s);
    spyId = keccak256(abi.encode(s));
    usdg.mint(lender, 1_000_000e6);
    vm.startPrank(lender);
    usdg.approve(address(MORPHO), type(uint256).max);
    m.supply(market, 400_000e6, 0, lender, "");
    m.supply(s, 400_000e6, 0, lender, "");
    vm.stopPrank();

    address[] memory a = new address[](3);
    (a[0], a[1], a[2]) = (address(usdg), address(nvda), address(spy));
    uint256[] memory caps = new uint256[](3);
    (caps[0], caps[1], caps[2]) = (5_000e6, 40e18, 10e18);
    uint256[] memory mins = new uint256[](3);
    (mins[0], mins[1], mins[2]) = (1e6, 0.01e18, 0.002e18);
    bytes32[] memory ids = new bytes32[](2);
    (ids[0], ids[1]) = (id, spyId);
    address wv = yes ? address(new YesVerifier()) : address(new WithdrawalVerifier());
    address cv = yes ? wv : address(new CommitmentVerifier());
    _deploy(wv, cv, address(usdg), a, caps, mins, address(factory), ids);

    nvda.mint(alice, 100e18);
    nvda.mint(bob, 100e18);
    spy.mint(alice, 100e18);
    usdg.mint(alice, 100_000e6);
    usdg.mint(bob, 100_000e6);
  }
}
