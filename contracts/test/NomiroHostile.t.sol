// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPrivacyPool} from "interfaces/IPrivacyPool.sol";
import {IState} from "interfaces/IState.sol";
import {ProofLib} from "contracts/lib/ProofLib.sol";
import {NomiroFlows} from "../src/NomiroFlows.sol";
import {NomiroVault} from "../src/NomiroVault.sol";
import {Authorization, Signature} from "../src/interfaces/IMorpho.sol";
import {NomiroLocal} from "./NomiroLocal.sol";

/// @dev What somebody can do who reads a step before it lands: copy its precommitment, or hand its Morpho signatures to Morpho.
contract NomiroHostileTest is NomiroLocal {
  uint256 internal constant OT = uint256(keccak256("one-time key"));
  uint256 internal constant EVIL = uint256(keccak256("evil key"));
  address internal oneTime = vm.addr(OT);
  address internal exitAt = makeAddr("exit");

  /// @dev A step ready to send.
  struct Pending {
    NomiroFlows.Proven p;
    bytes intent;
    NomiroFlows.Session s;
    uint256 nonce;
    uint256 deadline;
    Note source;
    Note change;
    Note out;
  }

  function setUp() public {
    _world(false);
  }

  function _openBytes(uint256 pk, Note memory out, bool keep) internal view returns (bytes memory) {
    NomiroFlows.OpenData memory d;
    d.marketId = id;
    d.oneTime = vm.addr(pk);
    d.borrowAssets = 200e6;
    d.outPrecommitment = _pre(out);
    d.outExit = exitAt;
    d.deadline = block.timestamp + 1 hours;
    d.authNonce = _nonce(pk);
    d.keepAuthorization = keep;
    return abi.encode(d);
  }

  function _closeBytes(Note memory back, Note memory rest, bool keep) internal view returns (bytes memory) {
    NomiroFlows.CloseData memory d;
    d.marketId = id;
    d.oneTime = oneTime;
    d.collateralAssets = type(uint256).max;
    d.collateralPrecommitment = _pre(back);
    d.collateralExit = exitAt;
    d.changePrecommitment = _pre(rest);
    d.changeExit = exitAt;
    d.deadline = block.timestamp + 1 hours;
    d.authNonce = _nonce(OT);
    d.keepAuthorization = keep;
    return abi.encode(d);
  }

  function _releaseData(uint256 assets, uint256 pre, address exit, uint256 nonce) internal view returns (NomiroFlows.ReleaseData memory d) {
    d.marketId = id;
    d.oneTime = oneTime;
    d.collateralAssets = assets;
    d.outPrecommitment = pre;
    d.outExit = exit;
    d.deadline = block.timestamp + 1 hours;
    d.authNonce = nonce;
    d.keepAuthorization = true;
  }

  function _ready(uint256 pk, Note memory n, string memory action, bytes memory data, bool keep) internal returns (Pending memory x) {
    x.source = n;
    x.nonce = _nonce(pk);
    x.deadline = block.timestamp + 1 hours;
    (x.p, x.change) = _withdraw(n, n.value, data);
    x.intent = _intent(pk, action, data, x.p.proof.pubSignals[1]);
    x.s = _session(pk, x.deadline);
    if (keep) delete x.s.revoke; // the switch-off signature is never published
  }

  function _prepareOpen(bool keep) internal returns (Pending memory x) {
    Note memory n = _deposit(alice, address(nvda), 4e18);
    _approve(n);
    return _prepareOpenWith(n, keep);
  }

  function _prepareOpenWith(Note memory n, bool keep) internal returns (Pending memory x) {
    Note memory out = _blank(address(usdg));
    x = _ready(OT, n, "open", _openBytes(OT, out, keep), keep);
    x.out = out;
  }

  function _runOpen(Pending memory x) internal {
    vm.prank(relayer);
    flows.open(x.p, x.intent, x.s);
    leaves[address(nvda)].push(_commit(x.change));
    _track(x.out, 200e6 - 0.2e6);
  }

  function _prepareClose(bool keep) internal returns (Pending memory x) {
    _runOpen(_prepareOpen(false));
    Note memory own = _deposit(alice, address(usdg), 250e6);
    _approve(own);
    x = _ready(OT, own, "close", _closeBytes(_blank(address(nvda)), _blank(address(usdg)), keep), keep);
  }

  function _useGrant(Pending memory x) internal {
    vm.prank(bob);
    MORPHO.setAuthorizationWithSig(Authorization(oneTime, address(flows), true, x.nonce, x.deadline), x.s.grant);
  }

  function _useRevoke(Pending memory x) internal {
    vm.prank(bob);
    MORPHO.setAuthorizationWithSig(Authorization(oneTime, address(flows), false, x.nonce + 1, x.deadline), x.s.revoke);
  }

  function _off() internal view {
    assertFalse(MORPHO.isAuthorized(oneTime, address(flows)), "authorisation left on");
  }

  function _position() internal view returns (uint256 shares, uint256 collateral) {
    (, shares, collateral) = MORPHO.position(id, oneTime);
  }

  // -------------------------------------------------------- copied precommitments

  function test_precommitmentReservedByADeposit() public {
    Pending memory x = _prepareOpen(false);
    vm.startPrank(bob);
    usdg.approve(address(vault), 1e6);
    vault.deposit(address(usdg), 1e6, _pre(x.out));
    vm.stopPrank();
    leaves[address(usdg)].push(_pool(address(usdg)).currentRoot()); // first leaf of the pool: root == leaf
    _runOpen(x);
    // the copy does not touch the real note: it still leaves through its own exit address
    ProofLib.RagequitProof memory proof = _exitProof(x.out);
    IPrivacyPool pool = _pool(address(usdg));
    vm.prank(exitAt);
    pool.ragequit(proof);
    assertEq(usdg.balanceOf(exitAt), x.out.value);
  }

  function test_publicDepositPrecommitmentReservedByAStranger() public {
    Note memory n = _blank(address(nvda));
    n.value = 1e18;
    uint256 pre = _pre(n); // a library call, so it must not sit between expectRevert and the call it watches
    vm.startPrank(bob);
    nvda.approve(address(vault), 0.01e18);
    (uint256 copyLabel,) = vault.deposit(address(nvda), 0.01e18, pre);
    vm.stopPrank();
    leaves[address(nvda)].push(_commit(Note(address(nvda), 0.01e18, copyLabel, n.nullifier, n.secret)));
    vm.startPrank(alice);
    nvda.approve(address(vault), 2e18);
    (n.label,) = vault.deposit(address(nvda), 1e18, pre);
    vm.expectRevert(NomiroVault.PrecommitmentUsed.selector); // her own second use is still refused
    vault.deposit(address(nvda), 1e18, pre);
    vm.stopPrank();
    leaves[address(nvda)].push(_commit(n));
    _approve(n);
    // private use of the original works although a copy with the same precommitment sits in the pool
    bytes memory data = abi.encode(NomiroFlows.CashOutData(exitAt, 0, block.timestamp + 1 hours));
    (NomiroFlows.Proven memory p,) = _withdraw(n, 1e18, data);
    flows.cashOut(p, address(nvda));
    assertEq(nvda.balanceOf(exitAt), 1e18);
  }

  /// @dev The stronger version: the attacker owns a private note and runs a flow naming the victim's precommitment and exit.
  function test_precommitmentReservedByAnotherFlow() public {
    Note memory evil = _deposit(bob, address(nvda), 4e18);
    _approve(evil);
    Pending memory x = _prepareOpen(false); // after this, labels and leaves are final for both proofs
    Pending memory a = _ready(EVIL, evil, "open", _openBytes(EVIL, x.out, false), false);
    vm.prank(bob);
    flows.open(a.p, a.intent, a.s);
    leaves[address(nvda)].push(_commit(a.change));
    Note memory copy = Note(address(usdg), 200e6 - 0.2e6, _labelNow(address(usdg)), x.out.nullifier, x.out.secret);
    leaves[address(usdg)].push(_commit(copy));
    _runOpen(x);
    assertTrue(copy.label != x.out.label);
    assertEq(_pool(address(usdg)).depositors(x.out.label), exitAt);
    _off();
  }

  function test_oneOwnerCannotUseAFlowPrecommitmentTwice() public {
    Pending memory x = _prepareOpen(false);
    _runOpen(x);
    Note memory n = _deposit(alice, address(nvda), 4e18);
    _approve(n);
    Pending memory y = _ready(OT, n, "open", _openBytes(OT, x.out, false), false);
    vm.expectRevert(NomiroVault.PrecommitmentUsed.selector);
    flows.open(y.p, y.intent, y.s);
  }

  /// @dev Bob makes a note with the precommitment of somebody else's deposit. He does not know its secrets.
  function _copyOf(Note memory n, uint256 value) internal returns (Note memory c) {
    c = Note(n.asset, value, 0, n.nullifier, n.secret);
    deal(n.asset, bob, value);
    vm.startPrank(bob);
    nvda.approve(address(vault), value);
    vault.deposit(n.asset, value, _pre(n));
    vm.stopPrank();
    c.label = _labelNow(n.asset);
    leaves[n.asset].push(_commit(c));
  }

  function _aliceDeposits(Note memory n) internal {
    vm.startPrank(alice);
    nvda.approve(address(vault), n.value);
    (n.label,) = vault.deposit(n.asset, n.value, _pre(n));
    vm.stopPrank();
    leaves[n.asset].push(_commit(n));
  }

  /// @dev Alice's note beside a copy of any size and order. The copy leaves her whole value usable on both ways out, and it
  /// gives its maker nothing: no exit, no use of her proofs, and his tokens stay in the pool.
  function _checkCopy(uint256 size, bool copyFirst) internal {
    Note memory n = _blank(address(nvda));
    n.value = 4e18;
    deal(address(nvda), alice, 4e18);
    Note memory c;
    if (copyFirst) c = _copyOf(n, size);
    _aliceDeposits(n);
    if (!copyFirst) c = _copyOf(n, size);
    assertTrue(c.label != n.label && _commit(c) != _commit(n), "same note twice");
    _approve(n);
    _approve(c);
    uint256 snap = vm.snapshotState();

    // Way out 1: the private withdrawal of the whole value.
    address to = makeAddr("somewhere else");
    (NomiroFlows.Proven memory p,) = _withdraw(n, n.value, abi.encode(to, uint256(0), block.timestamp + 1 hours));
    vm.prank(bob);
    flows.cashOut(p, address(nvda));
    assertEq(nvda.balanceOf(to), 4e18);
    assertEq(nvda.balanceOf(bob), 0);
    assertEq(nvda.balanceOf(address(_pool(address(nvda)))), size, "the copy is all that is left");
    vm.revertToState(snap);

    // Way out 2: the exit right. Her proofs are useless to Bob, for her note and for his copy.
    ProofLib.RagequitProof memory mine = _exitProof(n);
    vm.startPrank(bob);
    IPrivacyPool pool = _pool(address(nvda));
    vm.expectRevert(IPrivacyPool.OnlyOriginalDepositor.selector);
    pool.ragequit(mine);
    mine.pubSignals[3] = c.label;
    vm.expectRevert(IPrivacyPool.InvalidProof.selector);
    pool.ragequit(mine);
    mine.pubSignals[3] = n.label;
    vm.stopPrank();
    uint256 had = nvda.balanceOf(alice);
    vm.prank(alice);
    pool.ragequit(mine);
    assertEq(nvda.balanceOf(alice) - had, 4e18);
    assertEq(nvda.balanceOf(bob), 0);
    assertEq(nvda.balanceOf(address(pool)), size, "the copy is all that is left");
  }

  function test_smallerCopyBefore() public {
    _checkCopy(0.5e18, true);
  }

  function test_smallerCopyAfter() public {
    _checkCopy(0.5e18, false);
  }

  function test_largerCopyBefore() public {
    _checkCopy(9e18, true);
  }

  function test_largerCopyAfter() public {
    _checkCopy(9e18, false);
  }

  /// @dev Why the client must never use a copy, whatever its value: the owner of the secrets can spend it, and that burns the
  /// nullifier the original needs, on both ways out. The site derives secrets from the payer's address, so a copy made by
  /// another address never matches.
  function test_usingACopyBurnsTheOriginal() public {
    Note memory n = _blank(address(nvda));
    n.value = 4e18;
    deal(address(nvda), alice, 4e18);
    Note memory c = _copyOf(n, 0.5e18); // lands first, while Alice's deposit is still waiting
    _approve(c);
    (NomiroFlows.Proven memory p, Note memory rest) = _withdraw(c, c.value, abi.encode(alice, uint256(0), block.timestamp + 1 hours));
    flows.cashOut(p, address(nvda));
    leaves[address(nvda)].push(_commit(rest));
    _aliceDeposits(n);
    ProofLib.RagequitProof memory out = _exitProof(n);
    IPrivacyPool pool = _pool(address(nvda));
    vm.prank(alice);
    vm.expectRevert(IState.NullifierAlreadySpent.selector);
    pool.ragequit(out);
  }

  // ------------------------------------------------------------- Morpho signatures

  function test_openAfterGrantWasUsed() public {
    Pending memory x = _prepareOpen(false);
    _useGrant(x);
    _runOpen(x);
    _off();
  }

  function test_openRevokeCannotBeUsedFirst() public {
    Pending memory x = _prepareOpen(false);
    vm.expectRevert("invalid nonce");
    this.useRevoke(x);
    _runOpen(x);
    _off();
  }

  function useRevoke(Pending memory x) external {
    _useRevoke(x);
  }

  function test_openAfterBothWereUsedLosesNothingAndTheRetryCannotBeStopped() public {
    Pending memory x = _prepareOpen(false);
    _useGrant(x);
    _useRevoke(x);
    vm.expectRevert(NomiroFlows.AuthorizationSpent.selector);
    flows.open(x.p, x.intent, x.s);
    (, uint256 collateral) = _position();
    assertEq(collateral, 0);

    Pending memory y = _prepareOpenWith(x.source, true); // same note: its nullifier was not spent
    _useGrant(y); // all there is to front-run, and it helps
    _runOpen(y);
    (, collateral) = _position();
    assertEq(collateral, 4e18);
    assertTrue(MORPHO.isAuthorized(oneTime, address(flows)));
  }

  // ------------------------------------------------------------------- close

  function test_closeAfterGrantWasUsed() public {
    Pending memory x = _prepareClose(false);
    _useGrant(x);
    flows.close(x.p, x.intent, x.s);
    (uint256 shares, uint256 collateral) = _position();
    assertEq(shares + collateral, 0);
    _off();
  }

  function test_closeRevokeCannotBeUsedFirst() public {
    Pending memory x = _prepareClose(false);
    vm.expectRevert("invalid nonce");
    this.useRevoke(x);
    flows.close(x.p, x.intent, x.s);
    (uint256 shares, uint256 collateral) = _position();
    assertEq(shares + collateral, 0);
    _off();
  }

  function test_closeAfterBothWereUsedStillRepaysAndTheCollateralComesBackLater() public {
    Pending memory x = _prepareClose(false);
    _useGrant(x);
    _useRevoke(x);
    vm.prank(relayer);
    flows.close(x.p, x.intent, x.s);
    (uint256 shares, uint256 collateral) = _position();
    assertEq(shares, 0, "repaid");
    assertEq(collateral, 4e18, "collateral waits in the position");
    _off();
    _flowsEmpty(address(usdg));

    Note memory back = _blank(address(nvda));
    NomiroFlows.ReleaseData memory d = _releaseData(type(uint256).max, _pre(back), exitAt, _nonce(OT));
    Signature memory grant = _auth(OT, true, d.authNonce, d.deadline);
    vm.prank(bob);
    MORPHO.setAuthorizationWithSig(Authorization(oneTime, address(flows), true, d.authNonce, d.deadline), grant);
    NomiroFlows.Session memory s;
    s.grant = grant;
    flows.release(d, _intent(OT, "release", abi.encode(d), 0), s);
    (, collateral) = _position();
    assertEq(collateral, 0);
    _track(back, 4e18);
    ProofLib.RagequitProof memory proof = _exitProof(back);
    IPrivacyPool pool = _pool(address(nvda));
    vm.prank(exitAt);
    pool.ragequit(proof);
    assertEq(nvda.balanceOf(exitAt), 4e18);
  }

  /// @dev Repaying alone carries no signatures at all.
  function test_repayOnlyNeedsNoAuthorisation() public {
    _runOpen(_prepareOpen(false));
    Note memory own = _deposit(alice, address(usdg), 250e6);
    _approve(own);
    NomiroFlows.CloseData memory d = abi.decode(_closeBytes(_blank(address(nvda)), _blank(address(usdg)), false), (NomiroFlows.CloseData));
    d.collateralAssets = 0;
    Pending memory x = _ready(OT, own, "close", abi.encode(d), false);
    delete x.s;
    flows.close(x.p, x.intent, x.s);
    (uint256 shares, uint256 collateral) = _position();
    assertEq(shares, 0);
    assertEq(collateral, 4e18);
  }

  // ---------------------------------------------------- the sender's own tricks

  function test_senderCannotLeaveTheAuthorisationOn() public {
    Pending memory x = _prepareClose(false);
    NomiroFlows.Session memory stripped = x.s;
    delete stripped.revoke;
    vm.expectRevert("invalid signature");
    flows.close(x.p, x.intent, stripped);
    _off();
  }

  function test_standingAuthorisationDoesNothingWithoutANewIntent() public {
    _runOpen(_prepareOpen(true));
    assertTrue(MORPHO.isAuthorized(oneTime, address(flows)));
    NomiroFlows.ReleaseData memory d = _releaseData(1e18, 5, bob, _nonce(OT) + 9);
    NomiroFlows.Session memory none;
    bytes memory forged = _intent(EVIL, "release", abi.encode(d), 0);
    vm.prank(bob);
    vm.expectRevert(NomiroFlows.BadIntentSignature.selector);
    flows.release(d, forged, none);
    // the next ordinary step switches it off again
    Note memory own = _deposit(alice, address(usdg), 250e6);
    _approve(own);
    Pending memory x = _ready(OT, own, "close", _closeBytes(_blank(address(nvda)), _blank(address(usdg)), false), false);
    flows.close(x.p, x.intent, x.s);
    _off();
  }
}
