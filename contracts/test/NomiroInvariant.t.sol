// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@oz/token/ERC20/IERC20.sol";
import {IPrivacyPool} from "interfaces/IPrivacyPool.sol";
import {ProofLib} from "contracts/lib/ProofLib.sol";
import {NomiroFlows} from "../src/NomiroFlows.sol";
import {NomiroVault} from "../src/NomiroVault.sol";
import {NomiroFeeRouter} from "../src/NomiroFeeRouter.sol";
import {IMorpho, Authorization, MarketParams, Signature} from "../src/interfaces/IMorpho.sol";
import {TestOracle} from "./mocks/Mocks.sol";
import {NomiroLocal} from "./NomiroLocal.sol";
import {IMorphoAdmin} from "./NomiroBase.sol";

/// @dev Random deposits, loans, repayments, releases, cash outs, price moves and time. Proofs always verify here, so the handler
/// itself only spends value that exists, and the suite checks that the contracts never hold or lose money.
contract FlowHandler is Test {
  NomiroVault public vault;
  NomiroFlows public flows;
  IMorpho public morpho;
  TestOracle public oracle;
  address public usdg;
  address public nvda;
  bytes32 public id;
  address public publisher;
  uint256 internal n;
  uint256 public ok;
  /// Set when the last step that used Morpho's authorisation asked to keep it on.
  bool public kept;
  uint256 public attacked;
  mapping(address => uint256) public owed; // value of unspent notes per asset
  uint256 public paidIn; // NVDA that entered through public deposits
  uint256 public ownLeft; // NVDA that came in through open, less what steps released
  uint256 public outflow; // NVDA that left the position without NomiroFlows: direct withdrawals and liquidations
  bool public uncovered; // a loan or a release ended with debt the credit does not carry
  uint256 internal constant PK = 0xA11CE;

  constructor(NomiroVault v, NomiroFlows f, IMorpho m, TestOracle o, address u, address s, bytes32 i, address p) {
    vault = v;
    flows = f;
    morpho = m;
    oracle = o;
    usdg = u;
    nvda = s;
    id = i;
    publisher = p;
  }

  function _next() internal returns (uint256) {
    return uint256(keccak256(abi.encode("x", ++n))) >> 8;
  }

  function deposit(bool stock, uint256 v) public {
    address a = stock ? nvda : usdg;
    v = stock ? bound(v, 0.01e18, 5e18) : bound(v, 1e6, 500e6);
    IERC20(a).approve(address(vault), v);
    (uint256 label,) = vault.deposit(a, v, _next());
    owed[a] += v;
    if (stock) paidIn += v;
    if (block.timestamp >= vault.lastPublishedAt() + 10 minutes) {
      NomiroVault.Entry[] memory e = new NomiroVault.Entry[](1);
      e[0] = NomiroVault.Entry(a, label);
      vm.prank(publisher);
      vault.publish(e);
    }
  }

  function _proven(address asset, uint256 v, bytes memory data) internal returns (NomiroFlows.Proven memory p) {
    IPrivacyPool pool = vault.poolOf(asset);
    p.withdrawal = IPrivacyPool.Withdrawal(address(flows), data);
    p.proof.pubSignals[0] = _next();
    p.proof.pubSignals[1] = _next();
    p.proof.pubSignals[2] = v;
    p.proof.pubSignals[3] = pool.currentRoot();
    p.proof.pubSignals[5] = vault.latestRoot();
    p.proof.pubSignals[7] = uint256(keccak256(abi.encode(p.withdrawal, pool.SCOPE())))
      % 21888242871839275222246405745257275088548364400416034343698204186575808495617;
  }

  function _sign(string memory action, bytes memory data, uint256 nh) internal view returns (bytes memory) {
    bytes32 s = keccak256(abi.encode(flows.INTENT_TYPEHASH(), keccak256(bytes(action)), keccak256(data), nh));
    (uint8 v, bytes32 r, bytes32 ss) = vm.sign(PK, keccak256(abi.encodePacked("\x19\x01", flows.domainSeparator(), s)));
    return abi.encodePacked(r, ss, v);
  }

  function _auth(bool on, uint256 nonce) internal view returns (Signature memory s) {
    bytes32 h = keccak256(
      abi.encode(
        keccak256("Authorization(address authorizer,address authorized,bool isAuthorized,uint256 nonce,uint256 deadline)"),
        vm.addr(PK), address(flows), on, nonce, type(uint256).max
      )
    );
    (s.v, s.r, s.s) = vm.sign(PK, keccak256(abi.encodePacked("\x19\x01", morpho.DOMAIN_SEPARATOR(), h)));
  }

  function _session() internal view returns (NomiroFlows.Session memory s) {
    uint256 at = morpho.nonce(vm.addr(PK));
    s.grant = _auth(true, at);
    s.revoke = _auth(false, at + 1);
  }

  function _openData(uint256 borrow, uint256 fee, bool keep) internal returns (bytes memory) {
    NomiroFlows.OpenData memory d;
    d.marketId = id;
    d.oneTime = vm.addr(PK);
    d.borrowAssets = borrow;
    d.outPrecommitment = _next();
    d.outExit = address(0xE);
    d.relayFeeUsdg = fee;
    d.deadline = type(uint256).max;
    d.authNonce = morpho.nonce(d.oneTime);
    d.keepAuthorization = keep;
    return abi.encode(d);
  }

  function _closeData(uint256 repay, uint256 coll, bool keep) internal returns (bytes memory) {
    NomiroFlows.CloseData memory d;
    d.marketId = id;
    d.oneTime = vm.addr(PK);
    d.repayAssets = repay;
    d.collateralAssets = coll;
    d.collateralPrecommitment = _next();
    d.collateralExit = address(0xE);
    d.changePrecommitment = _next();
    d.changeExit = address(0xE);
    d.deadline = type(uint256).max;
    d.authNonce = morpho.nonce(d.oneTime);
    d.keepAuthorization = keep;
    return abi.encode(d);
  }

  /// @dev A stranger hands the step's signatures to Morpho first: 1 = the grant, 2 = both (when the switch-off one is there).
  function _attack(uint8 how, bool keep) internal {
    if (how % 3 == 0) return;
    NomiroFlows.Session memory s = _session();
    address a = vm.addr(PK);
    uint256 at = morpho.nonce(a);
    morpho.setAuthorizationWithSig(Authorization(a, address(flows), true, at, type(uint256).max), s.grant);
    if (how % 3 == 2 && !keep) morpho.setAuthorizationWithSig(Authorization(a, address(flows), false, at + 1, type(uint256).max), s.revoke);
    kept = morpho.isAuthorized(a, address(flows));
    ++attacked;
  }

  function open(uint256 v, uint256 b, uint256 fee, bool keep, uint8 how) public {
    v = bound(v, 0, owed[nvda]);
    if (v == 0) return;
    b = bound(b, 0, v * oracle.price() / 1e36 * 60 / 100);
    if (b != 0 && b < 2e6) return;
    fee = bound(fee, 0, b / 4);
    bytes memory data = _openData(b, b == 0 ? 0 : fee, keep);
    NomiroFlows.Proven memory p = _proven(nvda, v, data);
    uint256 before = IERC20(usdg).balanceOf(address(vault.poolOf(usdg)));
    NomiroFlows.Session memory ses = _session();
    _attack(how, keep);
    try flows.open(p, _sign("open", data, p.proof.pubSignals[1]), ses) {
      if (b != 0) {
        kept = keep;
        _covered();
      }
      owed[nvda] -= v;
      ownLeft += v;
      owed[usdg] += IERC20(usdg).balanceOf(address(vault.poolOf(usdg))) - before;
      ++ok;
    } catch {}
  }

  function close(uint256 v, uint256 coll, bool all, bool keep, uint8 how) public {
    v = bound(v, 0, owed[usdg]);
    if (v == 0) return;
    (,, uint128 c) = morpho.position(id, vm.addr(PK));
    coll = all ? type(uint256).max : bound(coll, 0, c);
    bytes memory data = _closeData(all ? 0 : v, coll, keep);
    NomiroFlows.Proven memory p = _proven(usdg, v, data);
    uint256 u = IERC20(usdg).balanceOf(address(vault.poolOf(usdg)));
    uint256 s = IERC20(nvda).balanceOf(address(vault.poolOf(nvda)));
    _tryClose(p, data, keep, how, u, s);
  }

  function _tryClose(NomiroFlows.Proven memory p, bytes memory data, bool keep, uint8 how, uint256 u, uint256 s) internal {
    NomiroFlows.Session memory ses = _session();
    _attack(how, keep);
    try flows.close(p, _sign("close", data, p.proof.pubSignals[1]), ses) {
      if (IERC20(nvda).balanceOf(address(vault.poolOf(nvda))) != s) {
        kept = keep;
        _covered();
      }
      owed[usdg] = owed[usdg] + IERC20(usdg).balanceOf(address(vault.poolOf(usdg))) - u;
      owed[nvda] += IERC20(nvda).balanceOf(address(vault.poolOf(nvda))) - s;
      ownLeft -= IERC20(nvda).balanceOf(address(vault.poolOf(nvda))) - s;
      ++ok;
    } catch {}
  }

  function cashOut(bool stock, uint256 v) public {
    address a = stock ? nvda : usdg;
    v = bound(v, 0, owed[a]);
    if (v == 0) return;
    NomiroFlows.Proven memory p = _proven(a, v, abi.encode(NomiroFlows.CashOutData(address(this), 0, type(uint256).max)));
    try flows.cashOut(p, a) {
      owed[a] -= v;
      ++ok;
    } catch {}
  }

  /// @dev Debt against credit alone, computed here again instead of asking the contract.
  function _covered() internal {
    address a = vm.addr(PK);
    (, uint128 shares,) = morpho.position(id, a);
    if (shares == 0) return;
    (,, uint128 assets, uint128 all,,) = morpho.market(id);
    uint256 debt = uint256(shares) * assets / all;
    if (flows.credit(id, a) * oracle.price() / 1e36 * 625 / 1000 + 1 < debt) uncovered = true;
  }

  function donate(uint256 v) public {
    v = bound(v, 1, 20e18);
    MarketParams memory m = flows.marketParams(id);
    IERC20(nvda).approve(address(morpho), v);
    morpho.supplyCollateral(m, v, vm.addr(PK), "");
  }

  function takeDirectly(uint256 v) public {
    (,, uint128 c) = morpho.position(id, vm.addr(PK));
    v = bound(v, 0, c);
    if (v == 0) return;
    MarketParams memory m = flows.marketParams(id);
    vm.prank(vm.addr(PK));
    try morpho.withdrawCollateral(m, v, vm.addr(PK), vm.addr(PK)) {
      outflow += v;
    } catch {}
  }

  function liquidate(uint256 v) public {
    (,, uint128 c) = morpho.position(id, vm.addr(PK));
    v = bound(v, 0, c);
    if (v == 0) return;
    MarketParams memory m = flows.marketParams(id);
    IERC20(usdg).approve(address(morpho), type(uint256).max);
    try IMorphoAdmin(address(morpho)).liquidate(m, vm.addr(PK), v, 0, "") {
      outflow += v;
    } catch {}
  }

  function price(uint256 p) public {
    oracle.set(bound(p, 60e24, 260e24));
  }

  function time(uint256 t) public {
    vm.warp(block.timestamp + bound(t, 1, 3 days));
  }
}

contract NomiroInvariantTest is NomiroLocal {
  FlowHandler internal h;

  function setUp() public {
    _world(true);
    h = new FlowHandler(vault, flows, MORPHO, oracle, address(usdg), address(nvda), id, publisher);
    usdg.mint(address(h), 1e15);
    nvda.mint(address(h), 1e24);
    h.deposit(true, 5e18);
    h.deposit(false, 500e6);
    targetContract(address(h));
  }

  function invariant_contractsHoldNothingBetweenTransactions() public view {
    _flowsEmpty(address(usdg));
    _flowsEmpty(address(nvda));
  }

  function invariant_poolsCoverEveryNote() public view {
    assertGe(usdg.balanceOf(address(_pool(address(usdg)))), h.owed(address(usdg)));
    assertGe(nvda.balanceOf(address(_pool(address(nvda)))), h.owed(address(nvda)));
  }

  /// @dev Deposit limits: whatever strangers add, no more stock tokens sit in the pool or count as credit than were deposited.
  function invariant_noStockEntersExceptByDeposit() public view {
    assertLe(nvda.balanceOf(address(_pool(address(nvda)))) + flows.credit(id, vm.addr(0xA11CE)), h.paidIn());
  }

  /// @dev What the publisher builds on: without an outflow, credit is exactly the collateral that came in here and is still there,
  /// whatever strangers add. With one, it can be too high by that outflow at most.
  function invariant_creditIsWrongByTheOutflowAtMost() public view {
    uint256 credit = flows.credit(id, vm.addr(0xA11CE));
    assertLe(credit, h.ownLeft());
    assertLe(h.ownLeft() - credit, h.outflow());
  }

  function invariant_loansStandOnCreditAlone() public view {
    assertFalse(h.uncovered());
  }

  /// @dev Off unless the user asked to keep it, or a stranger switched it on and the step then failed (it holds no power alone).
  function invariant_authorisationIsOnlyOnWhenAsked() public view {
    if (!h.kept()) assertFalse(MORPHO.isAuthorized(vm.addr(0xA11CE), address(flows)));
  }

  /// @dev Guards against a suite that passes because nothing ever runs.
  function test_handlerReallyRuns() public {
    h.open(2e18, 100e6, 0, false, 1);
    h.close(150e6, 0, true, false, 2);
    h.cashOut(true, 1e18);
    assertEq(h.ok(), 3);
    assertEq(h.attacked(), 2);
    assertEq(usdg.balanceOf(address(MORPHO)) >= 800_000e6, true, "debt repaid although both signatures were spent");
  }
}
