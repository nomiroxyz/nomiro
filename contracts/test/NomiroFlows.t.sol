// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPrivacyPool} from "interfaces/IPrivacyPool.sol";
import {IState} from "interfaces/IState.sol";
import {NomiroFlows} from "../src/NomiroFlows.sol";
import {NomiroVault} from "../src/NomiroVault.sol";
import {Authorization} from "../src/interfaces/IMorpho.sol";
import {IMorphoAdmin} from "./NomiroBase.sol";
import {NomiroLocal} from "./NomiroLocal.sol";

/// @dev Every proof in this file is a real Groth16 proof checked by the deployed verifier code.
contract NomiroFlowsTest is NomiroLocal {
  uint256 internal constant OT = uint256(keccak256("one-time key"));
  address internal oneTime = vm.addr(OT);
  uint256 internal exitPk = uint256(keccak256("exit key"));
  address internal exitAt = vm.addr(exitPk);

  function setUp() public {
    _world(false);
  }

  function _openData(uint256 borrow) internal returns (NomiroFlows.OpenData memory d, Note memory out) {
    out = _blank(address(usdg));
    d.marketId = id;
    d.oneTime = oneTime;
    d.borrowAssets = borrow;
    d.minHealth = borrow == 0 ? 0 : 1.2e18;
    d.outPrecommitment = borrow == 0 ? 0 : _pre(out);
    d.outExit = borrow == 0 ? address(0) : exitAt;
    d.relayFeeCollateral = 0;
    d.relayFeeUsdg = borrow == 0 ? 0 : 0.5e6;
    d.deadline = block.timestamp + 1 hours;
    d.authNonce = _nonce(OT);
    d.keepAuthorization = false;
  }

  function _open(Note memory n, uint256 amount, uint256 borrow) internal returns (Note memory change, Note memory out) {
    NomiroFlows.OpenData memory d;
    (d, out) = _openData(borrow);
    bytes memory data = abi.encode(d);
    NomiroFlows.Proven memory p;
    (p, change) = _withdraw(n, amount, data);
    bytes memory intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    vm.prank(relayer);
    flows.open(p, intent, s);
    leaves[n.asset].push(_commit(change));
    if (borrow != 0) _track(out, borrow - borrow / 1000 - d.relayFeeUsdg);
  }

  function _ready(uint256 amount) internal returns (Note memory n) {
    n = _deposit(alice, address(nvda), amount);
    _approve(n);
  }

  function _closeData(uint256 repay, uint256 coll) internal returns (NomiroFlows.CloseData memory d, Note memory back, Note memory rest) {
    back = _blank(address(nvda));
    rest = _blank(address(usdg));
    d.marketId = id;
    d.oneTime = oneTime;
    d.repayAssets = repay;
    d.collateralAssets = coll;
    d.minHealth = 0;
    d.collateralPrecommitment = _pre(back);
    d.collateralExit = exitAt;
    d.changePrecommitment = _pre(rest);
    d.changeExit = exitAt;
    d.relayFeeUsdg = 0.5e6;
    d.relayFeeCollateral = 0;
    d.deadline = block.timestamp + 1 hours;
    d.authNonce = _nonce(OT);
    d.keepAuthorization = false;
  }

  function _close(Note memory n, uint256 amount, NomiroFlows.CloseData memory d) internal {
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p, Note memory change) = _withdraw(n, amount, data);
    bytes memory intent = _intent(OT, "close", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    vm.prank(relayer);
    flows.close(p, intent, s);
    leaves[n.asset].push(_commit(change));
  }

  // ------------------------------------------------------------------- open

  function test_openLoan() public {
    Note memory n = _ready(10e18);
    (, Note memory out) = _open(n, 4e18, 200e6);
    (, uint128 shares, uint128 collateral) = MORPHO.position(id, oneTime);
    assertEq(collateral, 4e18);
    assertGt(shares, 0);
    assertEq(out.value, 200e6 - 0.2e6 - 0.5e6);
    assertEq(usdg.balanceOf(address(_pool(address(usdg)))), out.value);
    assertEq(usdg.balanceOf(address(router)), 0.2e6);
    assertEq(usdg.balanceOf(relayer), 0.5e6);
    assertEq(_pool(address(usdg)).depositors(out.label), exitAt);
    assertFalse(MORPHO.isAuthorized(oneTime, address(flows)));
    assertApproxEqRel(flows.health(id, oneTime), uint256(4 * 134e18) * 625 / 1000 / 200, 1e12);
    _flowsEmpty(address(usdg));
    _flowsEmpty(address(nvda));
    // the main wallet appears nowhere in the position
    (, uint128 s2, uint128 c2) = MORPHO.position(id, alice);
    assertEq(uint256(s2) + c2, 0);
  }

  function test_oneNullifierOneLoan() public {
    Note memory n = _ready(10e18);
    (NomiroFlows.OpenData memory d,) = _openData(200e6);
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 4e18, data);
    bytes memory intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
    flows.open(p, intent, _session(OT, d.deadline));
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    vm.expectRevert(IState.NullifierAlreadySpent.selector);
    flows.open(p, intent, s);
  }

  /// @dev Changes each field in turn. The one-time key signs the changed bytes, so only the proof can catch it.
  function test_proofBindsEveryOpenField() public {
    Note memory n = _ready(10e18);
    (NomiroFlows.OpenData memory d,) = _openData(200e6);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 4e18, abi.encode(d));
    for (uint256 i; i < 11; ++i) {
      NomiroFlows.OpenData memory x = abi.decode(abi.encode(d), (NomiroFlows.OpenData));
      if (i == 0) x.marketId = spyId;
      if (i == 1) x.oneTime = vm.addr(99);
      if (i == 2) x.borrowAssets += 1;
      if (i == 3) x.minHealth -= 1;
      if (i == 4) x.outPrecommitment = 5;
      if (i == 5) x.outExit = bob;
      if (i == 6) x.relayFeeCollateral = 1;
      if (i == 7) x.relayFeeUsdg += 1;
      if (i == 8) x.deadline += 1;
      if (i == 9) x.authNonce += 1;
      if (i == 10) x.keepAuthorization = true;
      NomiroFlows.Proven memory q = p;
      q.withdrawal = IPrivacyPool.Withdrawal(address(flows), abi.encode(x));
      uint256 pk = i == 1 ? 99 : OT;
      bytes memory intent = _intent(pk, "open", q.withdrawal.data, p.proof.pubSignals[1]);
      NomiroFlows.Session memory s = _session(pk, x.deadline);
      vm.expectRevert(IPrivacyPool.ContextMismatch.selector);
      flows.open(q, intent, s);
    }
  }

  function test_proofBindsEveryPublicSignal() public {
    Note memory n = _ready(10e18);
    (NomiroFlows.OpenData memory d,) = _openData(200e6);
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 4e18, data);
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    for (uint256 i; i < 8; ++i) {
      uint256 was = p.proof.pubSignals[i];
      p.proof.pubSignals[i] = was + 1;
      bytes memory intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
      vm.expectRevert();
      flows.open(p, intent, s);
      p.proof.pubSignals[i] = was;
    }
    flows.open(p, _intent(OT, "open", data, p.proof.pubSignals[1]), s);
  }

  function test_poolRefusesAnyOtherCaller() public {
    Note memory n = _ready(10e18);
    (NomiroFlows.OpenData memory d,) = _openData(200e6);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 4e18, abi.encode(d));
    IPrivacyPool pool = _pool(address(nvda));
    vm.prank(bob);
    vm.expectRevert(IPrivacyPool.InvalidProcessooor.selector);
    pool.withdraw(p.withdrawal, p.proof);
  }

  /// @dev A stranger with his own private balance cannot act on someone else's one-time address.
  function test_strangerCannotUseMyPosition() public {
    _open(_ready(10e18), 8e18, 200e6);
    Note memory evil = _deposit(bob, address(nvda), 1e18);
    _approve(evil);
    (NomiroFlows.OpenData memory d,) = _openData(300e6);
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p,) = _withdraw(evil, 1e18, data);
    bytes memory intent = _intent(77, "open", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(77, d.deadline);
    vm.expectRevert(NomiroFlows.BadIntentSignature.selector);
    flows.open(p, intent, s);
    // even if the victim had left Morpho authorisation on
    vm.prank(oneTime);
    IMorphoAdmin(address(MORPHO)).setAuthorization(address(flows), true);
    vm.expectRevert(NomiroFlows.BadIntentSignature.selector);
    flows.open(p, intent, s);
  }

  function test_frontRunningTheGrantDoesNotStopTheLoan() public {
    Note memory n = _ready(10e18);
    (NomiroFlows.OpenData memory d,) = _openData(200e6);
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 4e18, data);
    bytes memory intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    vm.prank(bob);
    MORPHO.setAuthorizationWithSig(Authorization(oneTime, address(flows), true, d.authNonce, d.deadline), s.grant);
    flows.open(p, intent, s);
    assertFalse(MORPHO.isAuthorized(oneTime, address(flows)));
  }

  function test_openGuards() public {
    Note memory n = _ready(10e18);
    (NomiroFlows.OpenData memory d,) = _openData(400e6); // health 0.84
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 4e18, data);
    bytes memory intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    vm.expectRevert(); // Morpho itself refuses
    flows.open(p, intent, s);

    (d,) = _openData(250e6); // Morpho accepts (health 1.34); the price then falls to 1.1, below the 1.2 the user asked for
    data = abi.encode(d);
    (p,) = _withdraw(n, 4e18, data);
    intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
    oracle.set(110e24);
    vm.expectPartialRevert(NomiroFlows.HealthTooLow.selector);
    flows.open(p, intent, s);
    vm.warp(d.deadline + 1);
    vm.expectRevert(NomiroFlows.Expired.selector);
    flows.open(p, intent, s);
  }

  function test_labelOutsideTheSetCannotBeUsed() public {
    Note memory first = _ready(1e18);
    Note memory n = _deposit(bob, address(nvda), 5e18); // not approved
    labels.push(n.label); // prover pretends it is
    (NomiroFlows.OpenData memory d,) = _openData(200e6);
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 4e18, data);
    bytes memory intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    vm.expectRevert(IPrivacyPool.IncorrectASPRoot.selector);
    flows.open(p, intent, s);
    assertGt(first.value, 0);
  }

  function test_proofAgainstAnOldSetMustBeRebuilt() public {
    Note memory n = _ready(5e18);
    (NomiroFlows.OpenData memory d,) = _openData(200e6);
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 4e18, data);
    _approve(_deposit(bob, address(nvda), 1e18));
    bytes memory intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    vm.expectRevert(IPrivacyPool.IncorrectASPRoot.selector);
    flows.open(p, intent, s);
  }

  function test_proofAgainstAnExpiredStateRootFails() public {
    Note memory n = _ready(5e18);
    (NomiroFlows.OpenData memory d,) = _openData(200e6);
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 4e18, data);
    for (uint256 i; i < 64; ++i) _deposit(bob, address(nvda), 0.01e18);
    bytes memory intent = _intent(OT, "open", data, p.proof.pubSignals[1]);
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    vm.expectRevert(IPrivacyPool.UnknownStateRoot.selector);
    flows.open(p, intent, s);
  }

  function test_addCollateralOnly() public {
    (Note memory change,) = _open(_ready(10e18), 4e18, 200e6);
    uint256 h = flows.health(id, oneTime);
    _open(change, 2e18, 0);
    (,, uint128 collateral) = MORPHO.position(id, oneTime);
    assertEq(collateral, 6e18);
    assertGt(flows.health(id, oneTime), h);
  }

  // ------------------------------------------------------------------ close

  function test_fullCycleBackToPrivateBalance() public {
    (, Note memory loan) = _open(_ready(10e18), 4e18, 200e6);
    Note memory extra = _deposit(bob, address(usdg), 50e6); // other people's deposits share the pool
    _approve(extra);
    Note memory own = _deposit(alice, address(usdg), 250e6);
    _approve(own);
    vm.warp(block.timestamp + 30 days);

    (NomiroFlows.CloseData memory d, Note memory back, Note memory rest) = _closeData(0, type(uint256).max);
    _close(own, 250e6, d);
    (, uint128 shares, uint128 collateral) = MORPHO.position(id, oneTime);
    assertEq(uint256(shares) + collateral, 0, "position closed");
    _track(back, 4e18);
    uint256 restValue = usdg.balanceOf(address(_pool(address(usdg)))) - loan.value - 50e6;
    assertLt(restValue, 49.5e6, "interest was paid");
    assertGt(restValue, 40e6);
    _track(rest, restValue);
    _flowsEmpty(address(usdg));
    _flowsEmpty(address(nvda));

    // both notes can leave through the exit address the user chose
    vm.startPrank(exitAt);
    _pool(address(nvda)).ragequit(_exitProof(back));
    _pool(address(usdg)).ragequit(_exitProof(rest));
    vm.stopPrank();
    assertEq(nvda.balanceOf(exitAt), 4e18);
    assertEq(usdg.balanceOf(exitAt), restValue);
  }

  function test_borrowedNoteRepaysPartly() public {
    (, Note memory loan) = _open(_ready(10e18), 4e18, 200e6);
    _approve(loan);
    (NomiroFlows.CloseData memory d,,) = _closeData(100e6, 0);
    d.minHealth = 2e18;
    _close(loan, 100.5e6, d);
    assertGt(flows.health(id, oneTime), 3e18);
    _flowsEmpty(address(usdg));
  }

  function test_proofBindsEveryCloseField() public {
    (, Note memory loan) = _open(_ready(10e18), 4e18, 200e6);
    _approve(loan);
    (NomiroFlows.CloseData memory d,,) = _closeData(100e6, 1e18);
    (NomiroFlows.Proven memory p,) = _withdraw(loan, 110e6, abi.encode(d));
    for (uint256 i; i < 14; ++i) {
      NomiroFlows.CloseData memory x = abi.decode(abi.encode(d), (NomiroFlows.CloseData));
      if (i == 0) x.marketId = spyId;
      if (i == 1) x.oneTime = vm.addr(99);
      if (i == 2) x.repayAssets += 1;
      if (i == 3) x.collateralAssets += 1;
      if (i == 4) x.minHealth = 1;
      if (i == 5) x.collateralPrecommitment = 5;
      if (i == 6) x.collateralExit = bob;
      if (i == 7) x.changePrecommitment = 6;
      if (i == 8) x.changeExit = bob;
      if (i == 9) x.relayFeeUsdg += 1;
      if (i == 10) x.relayFeeCollateral = 1;
      if (i == 11) x.deadline += 1;
      if (i == 12) x.authNonce += 1;
      if (i == 13) x.keepAuthorization = true;
      uint256 pk = i == 1 ? 99 : OT;
      NomiroFlows.Proven memory q = p;
      q.withdrawal = IPrivacyPool.Withdrawal(address(flows), abi.encode(x));
      bytes memory intent = _intent(pk, "close", q.withdrawal.data, p.proof.pubSignals[1]);
      NomiroFlows.Session memory s = _session(pk, x.deadline);
      vm.expectRevert(IPrivacyPool.ContextMismatch.selector);
      flows.close(q, intent, s);
    }
  }

  function test_capNeverTrapsALoan() public {
    _open(_ready(10e18), 4e18, 200e6);
    Note memory own = _deposit(alice, address(usdg), 250e6);
    _approve(own);
    vm.startPrank(address(timelock));
    vault.setDepositCap(address(nvda), 0);
    vault.setDepositCap(address(usdg), 0);
    vm.stopPrank();
    (NomiroFlows.CloseData memory d,,) = _closeData(0, type(uint256).max);
    _close(own, 250e6, d);
    (, uint128 shares, uint128 collateral) = MORPHO.position(id, oneTime);
    assertEq(uint256(shares) + collateral, 0);
  }

  // ------------------------------------------------- liquidation and release

  function _releaseCall(uint256 coll, uint256 minHealth) internal returns (NomiroFlows.ReleaseData memory d, Note memory out, bytes memory intent, NomiroFlows.Session memory s) {
    out = _blank(address(nvda));
    d.marketId = id;
    d.oneTime = oneTime;
    d.collateralAssets = coll;
    d.minHealth = minHealth;
    d.outPrecommitment = _pre(out);
    d.outExit = exitAt;
    d.relayFeeCollateral = 0.001e18;
    d.deadline = block.timestamp + 1 hours;
    d.authNonce = _nonce(OT);
    s = _session(OT, d.deadline);
    intent = _intent(OT, "release", abi.encode(d), 0);
  }

  function test_liquidationHappensAndTheRestComesBack() public {
    _open(_ready(10e18), 4e18, 270e6); // health 1.24
    oracle.set(100e24); // health 0.93
    assertLt(flows.health(id, oneTime), 1e18);
    vm.startPrank(lender);
    (, uint128 shares,) = MORPHO.position(id, oneTime);
    IMorphoAdmin(address(MORPHO)).liquidate(market, oneTime, 0, shares, "");
    vm.stopPrank();
    (, uint128 left, uint128 collateral) = MORPHO.position(id, oneTime);
    assertEq(left, 0);
    assertGt(collateral, 0);
    assertLt(collateral, 1e18);

    (NomiroFlows.ReleaseData memory d, Note memory out, bytes memory intent, NomiroFlows.Session memory s) = _releaseCall(type(uint256).max, 0);
    vm.prank(relayer);
    flows.release(d, intent, s);
    _track(out, collateral - 0.001e18);
    vm.startPrank(exitAt);
    _pool(address(nvda)).ragequit(_exitProof(out));
    vm.stopPrank();
    assertEq(nvda.balanceOf(exitAt), collateral - 0.001e18);
    vm.expectRevert(NomiroFlows.IntentAlreadyUsed.selector);
    flows.release(d, intent, s);
  }

  function test_releaseKeepsTheHealthTheUserAskedFor() public {
    _open(_ready(10e18), 8e18, 200e6); // health 3.35
    (NomiroFlows.ReleaseData memory d,, bytes memory intent, NomiroFlows.Session memory s) = _releaseCall(5e18, 1.5e18);
    vm.expectPartialRevert(NomiroFlows.HealthTooLow.selector);
    flows.release(d, intent, s);
    (d,, intent, s) = _releaseCall(2e18, 1.5e18);
    d.outExit = bob; // not what was signed
    vm.expectRevert(NomiroFlows.BadIntentSignature.selector);
    flows.release(d, intent, s);
    d.outExit = exitAt;
    flows.release(d, intent, s);
    _flowsEmpty(address(nvda));
  }

  /// @dev Lost key: the collateral stays in Morpho and no role of this project can move it.
  function test_lostKeyMeansLostCollateral() public {
    _open(_ready(10e18), 4e18, 100e6);
    (NomiroFlows.ReleaseData memory d,,, NomiroFlows.Session memory s) = _releaseCall(1e18, 0);
    address[5] memory who = [owner, publisher, address(timelock), address(vault), address(flows)];
    for (uint256 i; i < who.length; ++i) {
      vm.startPrank(who[i]);
      vm.expectRevert("unauthorized");
      MORPHO.withdrawCollateral(market, 1e18, oneTime, who[i]);
      vm.expectRevert("unauthorized");
      MORPHO.borrow(market, 1e6, 0, oneTime, who[i]);
      vm.stopPrank();
    }
    bytes memory forged = _intent(1234, "release", abi.encode(d), 0);
    vm.expectRevert(NomiroFlows.BadIntentSignature.selector);
    flows.release(d, forged, s);
  }

  // --------------------------------------------------------------- cash out

  function test_cashOutToAFreshAddress() public {
    (, Note memory loan) = _open(_ready(10e18), 4e18, 200e6);
    _approve(loan);
    address fresh = makeAddr("fresh");
    bytes memory data = abi.encode(NomiroFlows.CashOutData(fresh, 0.3e6, block.timestamp + 1 hours));
    (NomiroFlows.Proven memory p, Note memory change) = _withdraw(loan, 150e6, data);
    vm.prank(relayer);
    flows.cashOut(p, address(usdg));
    assertEq(usdg.balanceOf(fresh), 149.7e6);
    leaves[address(usdg)].push(_commit(change));
    // the remainder is still spendable
    data = abi.encode(NomiroFlows.CashOutData(fresh, 0, block.timestamp + 1 hours));
    (p,) = _withdraw(change, change.value, data);
    flows.cashOut(p, address(usdg));
    assertEq(usdg.balanceOf(fresh), loan.value - 0.3e6);
  }

  function test_cashOutGuards() public {
    Note memory n = _ready(2e18);
    bytes memory data = abi.encode(NomiroFlows.CashOutData(bob, 0, block.timestamp + 1 hours));
    (NomiroFlows.Proven memory p,) = _withdraw(n, 1e18, data);
    vm.expectRevert(); // NVDA proof sent to the USDG pool
    flows.cashOut(p, address(usdg));
    p.withdrawal.data = abi.encode(NomiroFlows.CashOutData(alice, 0, block.timestamp + 1 hours));
    vm.expectRevert(IPrivacyPool.ContextMismatch.selector);
    flows.cashOut(p, address(nvda));
    data = abi.encode(NomiroFlows.CashOutData(bob, 1e18 + 1, block.timestamp + 1 hours));
    (p,) = _withdraw(n, 1e18, data);
    vm.expectRevert(NomiroFlows.FeeTooLarge.selector);
    flows.cashOut(p, address(nvda));
    data = abi.encode(NomiroFlows.CashOutData(bob, 0, block.timestamp + 1 hours));
    (p,) = _withdraw(n, 0, data);
    vm.expectRevert(NomiroFlows.NothingWithdrawn.selector);
    flows.cashOut(p, address(nvda));
  }

  function test_unknownMarketRefused() public {
    Note memory n = _ready(2e18);
    (NomiroFlows.OpenData memory d,) = _openData(10e6);
    d.marketId = bytes32(uint256(1));
    bytes memory data = abi.encode(d);
    (NomiroFlows.Proven memory p,) = _withdraw(n, 1e18, data);
    NomiroFlows.Session memory s = _session(OT, d.deadline);
    vm.expectRevert(NomiroFlows.UnknownMarket.selector);
    flows.open(p, "", s);
  }
}
