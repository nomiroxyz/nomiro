// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@oz/token/ERC20/IERC20.sol";
import {WithdrawalVerifier} from "contracts/verifiers/WithdrawalVerifier.sol";
import {CommitmentVerifier} from "contracts/verifiers/CommitmentVerifier.sol";
import {NomiroFlows} from "../src/NomiroFlows.sol";
import {NomiroBase} from "./NomiroBase.sol";
import {IOracleFactory} from "../src/interfaces/IMorpho.sol";
import {IPrivacyPool} from "interfaces/IPrivacyPool.sol";
import {ProofLib} from "contracts/lib/ProofLib.sol";

interface IStock {
  function uiMultiplier() external view returns (uint256);
}

/// @dev Robinhood Chain fork: live tokens, live Morpho markets, live oracles, real proofs.
/// Run: node ../scripts/rpc-relay.mjs 49418   then   forge test --match-contract Fork --fork-url http://127.0.0.1:49418
contract NomiroForkTest is NomiroBase {
  address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
  address internal constant NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
  address internal constant GOOGL = 0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3;
  address internal constant SPY = 0x117cc2133c37B721F49dE2A7a74833232B3B4C0C;
  address internal constant QQQ = 0xD5f3879160bc7c32ebb4dC785F8a4F505888de68;
  address internal constant FACTORY = 0xB7c16F6F8cF531447Bf27Ca7220f981E79C9cdF2;
  uint256 internal constant OT = uint256(keccak256("fork one-time key"));
  address internal alice = makeAddr("fork alice");

  function setUp() public {
    if (block.chainid != 4663 || USDG.code.length == 0) vm.skip(true);
    address[] memory a = new address[](5);
    (a[0], a[1], a[2], a[3], a[4]) = (USDG, NVDA, GOOGL, SPY, QQQ);
    uint256[] memory caps = new uint256[](5);
    (caps[0], caps[1], caps[2], caps[3], caps[4]) = (5_000e6, 40e18, 20e18, 8e18, 8e18);
    uint256[] memory mins = new uint256[](5);
    (mins[0], mins[1], mins[2], mins[3], mins[4]) = (1e6, 0.005e18, 0.005e18, 0.001e18, 0.001e18);
    bytes32[] memory ids = new bytes32[](4);
    ids[0] = 0xf5ff7d546af5e72f3912d2aa723088fd0bf66fddc158714995637714d9db6e4c;
    ids[1] = 0x7408b08b03e05ffd2d21c797489a0e77a28e4bb36acb4e827c69e805d06272b4;
    ids[2] = 0xeb1739b2a69dd22a4285d366a06698a01018b37c24d2994fefe19cc72f313613;
    ids[3] = 0x7508bd22c3b5623163666c34ef911c0bc36e36b4fce1a9093b7f22237e9016b0;
    _deploy(address(new WithdrawalVerifier()), address(new CommitmentVerifier()), USDG, a, caps, mins, FACTORY, ids);
  }

  /// @dev Takes tokens from the live Morpho contract, the largest holder that certainly exists in the fork.
  function _fund(address token, address to, uint256 v) internal {
    vm.prank(address(MORPHO));
    IERC20(token).transfer(to, v);
  }

  function test_fork_stockTokensShareOneImplementation() public view {
    assertEq(NVDA.codehash, GOOGL.codehash);
    assertEq(NVDA.codehash, SPY.codehash);
    assertEq(NVDA.codehash, QQQ.codehash);
    assertGt(IStock(NVDA).uiMultiplier(), 0);
  }

  function test_fork_loanOnEveryMarket() public {
    bytes32[] memory ids = flows.marketIds();
    uint256[4] memory amount = [uint256(1e18), 0.5e18, 0.2e18, 0.2e18];
    for (uint256 i; i < 4; ++i) {
      address asset = flows.marketParams(ids[i]).collateralToken;
      _fund(asset, alice, amount[i]);
      Note memory n = _deposit(alice, asset, amount[i]);
      _approve(n);
      (Note memory out, uint256 borrowed) = _openOn(ids[i], n, 50e6);
      assertEq(IERC20(USDG).balanceOf(address(_pool(USDG))) >= out.value, true);
      (, uint128 shares, uint128 collateral) = MORPHO.position(ids[i], vm.addr(OT));
      assertEq(collateral, amount[i]);
      assertGt(shares, 0);
      assertGt(borrowed, 0);
      _flowsEmpty(USDG);
      _flowsEmpty(asset);
    }
  }

  function _openData(bytes32 id, Note memory out, uint256 borrow) internal view returns (bytes memory) {
    NomiroFlows.OpenData memory d;
    d.marketId = id;
    d.oneTime = vm.addr(OT);
    d.borrowAssets = borrow;
    d.minHealth = 1.1e18;
    d.outPrecommitment = _pre(out);
    d.outExit = address(0xE);
    d.relayFeeUsdg = 0.2e6;
    d.deadline = block.timestamp + 1 hours;
    d.authNonce = _nonce(OT);
    return abi.encode(d);
  }

  function _openOn(bytes32 id, Note memory n, uint256 borrow) internal returns (Note memory out, uint256) {
    out = _blank(USDG);
    bytes memory data = _openData(id, out, borrow);
    (NomiroFlows.Proven memory p, Note memory change) = _withdraw(n, n.value, data);
    bytes memory intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(OT, block.timestamp + 1 hours);
    vm.prank(relayer);
    flows.open(p, intent, s);
    leaves[n.asset].push(_commit(change));
    _track(out, borrow - borrow / 1000 - 0.2e6);
    return (out, borrow);
  }

  function _closeData(bytes32 id, Note memory back, Note memory rest) internal view returns (bytes memory) {
    NomiroFlows.CloseData memory d;
    d.marketId = id;
    d.oneTime = vm.addr(OT);
    d.collateralAssets = type(uint256).max;
    d.collateralPrecommitment = _pre(back);
    d.collateralExit = alice;
    d.changePrecommitment = _pre(rest);
    d.changeExit = alice;
    d.relayFeeUsdg = 0.2e6;
    d.deadline = block.timestamp + 1 hours;
    d.authNonce = _nonce(OT);
    return abi.encode(d);
  }

  function _closeAll(bytes32 id, Note memory own, Note memory back) internal {
    bytes memory data = _closeData(id, back, _blank(USDG));
    (NomiroFlows.Proven memory p,) = _withdraw(own, own.value, data);
    bytes memory intent = _intent(OT, "close", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(OT, block.timestamp + 1 hours);
    vm.prank(relayer);
    flows.close(p, intent, s);
  }

  function test_fork_fullCycle() public {
    bytes32 id = flows.marketIds()[3];
    _fund(QQQ, alice, 0.5e18);
    _fund(USDG, alice, 200e6);
    Note memory n = _deposit(alice, QQQ, 0.5e18);
    _approve(n);
    _openOn(id, n, 100e6);
    Note memory own = _deposit(alice, USDG, 150e6);
    _approve(own);
    Note memory back = _blank(QQQ);
    _closeAll(id, own, back);
    (, uint128 shares, uint128 collateral) = MORPHO.position(id, vm.addr(OT));
    assertEq(uint256(shares) + collateral, 0);
    // The change note is made after the collateral note, in the USDG pool, so QQQ's newest label is the returned collateral.
    back.value = 0.5e18;
    back.label = _labelNow(QQQ);
    ProofLib.RagequitProof memory proof = _exitProof(back);
    IPrivacyPool pool = _pool(QQQ);
    vm.prank(alice);
    pool.ragequit(proof);
    assertEq(IERC20(QQQ).balanceOf(alice), 0.5e18);
    _flowsEmpty(USDG);
    _flowsEmpty(QQQ);
  }

  function test_fork_marketsUseTheOfficialOracleFactory() public view {
    bytes32[] memory ids = flows.marketIds();
    for (uint256 i; i < ids.length; ++i) {
      assertTrue(IOracleFactory(FACTORY).isMorphoChainlinkOracleV2(flows.marketParams(ids[i]).oracle));
    }
  }
}
