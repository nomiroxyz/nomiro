// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20, SafeERC20} from "@oz/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@oz/utils/ReentrancyGuard.sol";
import {ECDSA} from "@oz/utils/cryptography/ECDSA.sol";
import {EIP712} from "@oz/utils/cryptography/EIP712.sol";
import {IPrivacyPool} from "interfaces/IPrivacyPool.sol";
import {ProofLib} from "contracts/lib/ProofLib.sol";
import {NomiroVault} from "./NomiroVault.sol";
import {IMorpho, IOracle, IOracleFactory, MarketParams, Authorization, Signature} from "./interfaces/IMorpho.sol";

/// @title NomiroFlows
/// @notice One-transaction loan steps between NOMIRO's private balance and existing Morpho Blue markets.
///
/// The position always belongs to the one-time address, never to this contract. This contract keeps no balance between
/// transactions, has no owner and cannot be changed. Every parameter that decides where money goes sits in `withdrawal.data`,
/// which the zero-knowledge proof binds (changing a byte makes the pool reject the withdrawal), and the one-time address signs
/// the same bytes. The Morpho authorisation a step needs is switched on by signature and, by default, switched off in the same
/// transaction. While it is on, this contract can still do nothing without a fresh intent signature by the one-time address.
/// Anyone may send the transaction; the sender receives the relay fee the user wrote into the data.
///
/// Morpho lets anyone add collateral to any position. That collateral passed no deposit limit and no screening, so it never
/// becomes a note and never backs a loan here: `credit` counts what came in through `open`, and only that is lent against or
/// returned. Collateral from outside stays with the one-time address, which can withdraw it from Morpho directly.
///
/// Enforced here: `credit` never exceeds what came in through `open` less what went out, nor the collateral present at a step, and
/// every loan and every release must be covered by it. NOT visible here: collateral that left on Morpho directly (the one-time
/// address may do that at any time, a liquidator too) and was replaced by somebody else's before the next step, and debt repaid
/// from outside. So the publisher adds up two things from the position's Morpho events: outside collateral, as far as collateral
/// also left outside this contract, and debt that others repaid. Above a small written amount it holds every later note of that
/// position until a person has looked. A held note can still leave in public through its exit address.
contract NomiroFlows is ReentrancyGuard, EIP712 {
  using SafeERC20 for IERC20;
  using ProofLib for ProofLib.WithdrawProof;

  struct Proven {
    IPrivacyPool.Withdrawal withdrawal;
    ProofLib.WithdrawProof proof;
  }

  /// @dev Private stock-token note -> collateral -> USDG loan -> private USDG note. borrowAssets 0 only adds collateral.
  struct OpenData {
    bytes32 marketId;
    address oneTime;
    uint256 borrowAssets;
    uint256 minHealth;
    uint256 outPrecommitment;
    address outExit;
    uint256 relayFeeCollateral;
    uint256 relayFeeUsdg;
    uint256 deadline;
    /// Morpho nonce of the one-time address that `grant` was signed for.
    uint256 authNonce;
    /// false: the step must end with the authorisation off. true: it stays on (see Session).
    bool keepAuthorization;
  }

  /// @dev Private USDG note -> repay -> collateral back to a private stock-token note, unused USDG back to a private note.
  struct CloseData {
    bytes32 marketId;
    address oneTime;
    /// USDG to repay; 0 repays the whole debt, whatever it is when the transaction lands.
    uint256 repayAssets;
    /// Collateral to take out; type(uint256).max takes all that came in through `open` and is still there, 0 only repays.
    uint256 collateralAssets;
    uint256 minHealth;
    uint256 collateralPrecommitment;
    address collateralExit;
    uint256 changePrecommitment;
    address changeExit;
    uint256 relayFeeUsdg;
    uint256 relayFeeCollateral;
    uint256 deadline;
    /// Morpho nonce of the one-time address that `grant` was signed for.
    uint256 authNonce;
    /// false: the step must end with the authorisation off. true: it stays on (see Session).
    bool keepAuthorization;
  }

  /// @dev Collateral out without repaying, e.g. after a liquidation or when the price rose. Needs no private balance.
  struct ReleaseData {
    bytes32 marketId;
    address oneTime;
    uint256 collateralAssets;
    uint256 minHealth;
    uint256 outPrecommitment;
    address outExit;
    uint256 relayFeeCollateral;
    uint256 deadline;
    uint256 authNonce;
    bool keepAuthorization;
  }

  /// @dev Private note -> any address.
  struct CashOutData {
    address recipient;
    uint256 relayFee;
    uint256 deadline;
  }

  /// @dev Morpho authorisation signatures by the one-time address: on (nonce `authNonce`), off (nonce `authNonce` + 1).
  /// Both are public once the transaction is sent, so anyone can hand them to Morpho first.
  ///  - Only the first one used: the authorisation is already on and the step continues.
  ///  - Both used: it is off and the signatures are spent. `close` still repays and leaves the collateral where it is; `open`
  ///    and `release` revert without spending anything. The user then signs again with `keepAuthorization`, which puts no
  ///    switch-off signature in the calldata, so there is nothing left to use against the step. The authorisation stays on
  ///    until a later step, or anyone holding the user's switch-off signature, turns it off.
  struct Session {
    Signature grant;
    Signature revoke;
  }

  bytes32 public constant INTENT_TYPEHASH = keccak256("Intent(string action,bytes32 dataHash,uint256 nullifierHash)");
  uint256 public constant WAD = 1e18;
  uint256 internal constant ORACLE_SCALE = 1e36;
  uint256 public constant MAX_LLTV = 0.77e18;
  uint256 public constant MAX_BORROW_FEE_BPS = 50;

  NomiroVault public immutable VAULT;
  IMorpho public immutable MORPHO;
  IERC20 public immutable USDG;
  address public immutable FEE_ROUTER;
  /// @notice Fee on the borrowed USDG, in basis points. Fixed at deployment.
  uint256 public immutable BORROW_FEE_BPS;

  bytes32[] internal _marketIds;
  mapping(bytes32 id => MarketParams) internal _markets;
  mapping(bytes32 digest => bool) public usedIntent;
  /// @notice Collateral of a position that came in through `open` and has not left, as of the last step or `sync`.
  mapping(bytes32 id => mapping(address oneTime => uint256)) public credit;

  event LoanOpened(
    bytes32 indexed marketId, address indexed oneTime, address indexed sender, uint256 collateral, uint256 borrowed, uint256 fee
  );
  event LoanReduced(
    bytes32 indexed marketId, address indexed oneTime, address indexed sender, uint256 repaid, uint256 collateralOut, uint256 change
  );
  event CreditLowered(bytes32 indexed marketId, address indexed oneTime, uint256 previous, uint256 current);
  event CashedOut(address indexed asset, address indexed recipient, address indexed sender, uint256 amount, uint256 relayFee);

  error ZeroAddress();
  error BadFee();
  error BadMarket(uint256 index);
  error UnknownMarket();
  error WrongPool();
  error WrongProcessor();
  error Expired();
  error BadIntentSignature();
  error IntentAlreadyUsed();
  error NothingWithdrawn();
  error FeeTooLarge();
  error HealthTooLow(uint256 health);
  error MoreThanCredit(uint256 credit);
  error AuthorizationLeftOn();
  error AuthorizationSpent();

  constructor(
    NomiroVault vault,
    IMorpho morpho,
    IERC20 usdg,
    address feeRouter,
    uint256 borrowFeeBps,
    address irm,
    IOracleFactory oracleFactory,
    bytes32[] memory marketIds
  ) EIP712("NomiroFlows", "1") {
    if (feeRouter == address(0) || address(vault) == address(0)) revert ZeroAddress();
    if (borrowFeeBps > MAX_BORROW_FEE_BPS) revert BadFee();
    if (vault.FLOWS() != address(this) || address(vault.poolOf(address(usdg))) == address(0)) revert WrongPool();
    VAULT = vault;
    MORPHO = morpho;
    USDG = usdg;
    FEE_ROUTER = feeRouter;
    BORROW_FEE_BPS = borrowFeeBps;
    for (uint256 i; i < marketIds.length; ++i) {
      (address loan, address collateral, address oracle, address marketIrm, uint256 lltv) = morpho.idToMarketParams(marketIds[i]);
      if (
        loan != address(usdg) || marketIrm != irm || lltv == 0 || lltv > MAX_LLTV || collateral == address(usdg)
          || address(vault.poolOf(collateral)) == address(0) || !oracleFactory.isMorphoChainlinkOracleV2(oracle)
          || _markets[marketIds[i]].loanToken != address(0)
      ) revert BadMarket(i);
      _markets[marketIds[i]] = MarketParams(loan, collateral, oracle, marketIrm, lltv);
      _marketIds.push(marketIds[i]);
    }
    usdg.forceApprove(address(vault), type(uint256).max);
  }

  // ------------------------------------------------------------------- steps

  /// @notice Opens a loan or adds collateral.
  function open(Proven calldata p, bytes calldata intent, Session calldata session) external nonReentrant {
    OpenData memory d = abi.decode(p.withdrawal.data, (OpenData));
    _deadline(d.deadline);
    MarketParams memory m = _market(d.marketId);
    _checkIntent("open", p.withdrawal.data, p.proof.existingNullifierHash(), d.oneTime, intent);

    uint256 collateral = _pull(p, m.collateralToken);
    collateral = _payRelay(IERC20(m.collateralToken), collateral, d.relayFeeCollateral);
    if (collateral == 0) revert NothingWithdrawn();
    IERC20(m.collateralToken).forceApprove(address(MORPHO), collateral);
    uint256 backing = sync(d.marketId, d.oneTime) + collateral; // before supplying, so nothing from outside is counted
    credit[d.marketId][d.oneTime] = backing;
    MORPHO.supplyCollateral(m, collateral, d.oneTime, "");

    uint256 fee;
    if (d.borrowAssets != 0) {
      if (!_grant(d.oneTime, d.authNonce, d.deadline, session)) revert AuthorizationSpent();
      uint256 before = USDG.balanceOf(address(this));
      MORPHO.borrow(m, d.borrowAssets, 0, d.oneTime, address(this));
      uint256 received = USDG.balanceOf(address(this)) - before;
      _revoke(d.oneTime, d.authNonce, d.deadline, d.keepAuthorization, session);

      fee = received * BORROW_FEE_BPS / 10_000;
      if (fee != 0) USDG.safeTransfer(FEE_ROUTER, fee);
      uint256 out = _payRelay(USDG, received - fee, d.relayFeeUsdg);
      if (out == 0) revert NothingWithdrawn();
      VAULT.depositFromFlows(address(USDG), out, d.outPrecommitment, d.outExit, d.oneTime);
    }
    // A loan made here must hold on this collateral alone, with all the debt the address already has.
    _requireHealth(d.marketId, m, d.oneTime, backing, d.borrowAssets != 0 && d.minHealth < WAD ? WAD : d.minHealth);
    emit LoanOpened(d.marketId, d.oneTime, msg.sender, collateral, d.borrowAssets, fee);
  }

  /// @notice Repays from a private USDG note and optionally returns collateral to a private note.
  /// @dev Repaying needs no Morpho authorisation and never waits for one: if both signatures were already spent, the debt is
  /// still repaid and `LoanReduced` reports 0 collateral out; `release` with new signatures returns it.
  function close(Proven calldata p, bytes calldata intent, Session calldata session) external nonReentrant {
    CloseData memory d = abi.decode(p.withdrawal.data, (CloseData));
    _deadline(d.deadline);
    MarketParams memory m = _market(d.marketId);
    _checkIntent("close", p.withdrawal.data, p.proof.existingNullifierHash(), d.oneTime, intent);

    uint256 available = _payRelay(USDG, _pull(p, address(USDG)), d.relayFeeUsdg);
    uint256 repaid = _repay(d.marketId, m, d.oneTime, d.repayAssets, available);
    uint256 collateralOut = _release(m, _collateralPart(d), session);
    uint256 change = available - repaid;
    if (change != 0) VAULT.depositFromFlows(address(USDG), change, d.changePrecommitment, d.changeExit, d.oneTime);
    emit LoanReduced(d.marketId, d.oneTime, msg.sender, repaid, collateralOut, change);
  }

  /// @notice Takes collateral out to a private note without repaying.
  function release(ReleaseData calldata d, bytes calldata intent, Session calldata session) external nonReentrant {
    _deadline(d.deadline);
    MarketParams memory m = _market(d.marketId);
    bytes32 digest = _checkIntent("release", abi.encode(d), 0, d.oneTime, intent);
    if (usedIntent[digest]) revert IntentAlreadyUsed();
    usedIntent[digest] = true;
    uint256 out = _release(m, d, session);
    if (out == 0) revert NothingWithdrawn();
    emit LoanReduced(d.marketId, d.oneTime, msg.sender, 0, out, 0);
  }

  /// @notice Sends a private note (or part of it) to any address.
  function cashOut(Proven calldata p, address asset) external nonReentrant {
    CashOutData memory d = abi.decode(p.withdrawal.data, (CashOutData));
    _deadline(d.deadline);
    if (d.recipient == address(0)) revert ZeroAddress();
    uint256 amount = _payRelay(IERC20(asset), _pull(p, asset), d.relayFee);
    if (amount == 0) revert NothingWithdrawn();
    IERC20(asset).safeTransfer(d.recipient, amount);
    emit CashedOut(asset, d.recipient, msg.sender, amount, d.relayFee);
  }

  /// @notice Lowers `credit` to the collateral that is left, e.g. after a liquidation. Every step does this first. Anyone may
  /// call it, so collateral that somebody adds later does not take the place of collateral that is gone.
  /// @dev Collateral that leaves and is replaced before anyone calls this cannot be noticed here, because Morpho keeps no history
  /// a contract can read. That case is the publisher's (see the top of this contract).
  function sync(bytes32 id, address oneTime) public returns (uint256 current) {
    (,, uint256 collateral) = _position(id, oneTime);
    current = credit[id][oneTime];
    if (current > collateral) {
      emit CreditLowered(id, oneTime, current, collateral);
      credit[id][oneTime] = current = collateral;
    }
  }

  // ------------------------------------------------------------------- views

  function marketIds() external view returns (bytes32[] memory) {
    return _marketIds;
  }

  function marketParams(bytes32 id) external view returns (MarketParams memory) {
    return _market(id);
  }

  function domainSeparator() external view returns (bytes32) {
    return _domainSeparatorV4();
  }

  /// @notice Health of a position as a WAD: 1e18 is the liquidation line. type(uint256).max without debt. Counts all its
  /// collateral, as Morpho does; the steps count `credit` only.
  /// @dev Uses the debt stored in Morpho at its last interest update.
  function health(bytes32 id, address user) external view returns (uint256) {
    (,, uint256 collateral) = _position(id, user);
    return _health(id, _market(id), user, collateral);
  }

  // ---------------------------------------------------------------- internals

  function _market(bytes32 id) internal view returns (MarketParams memory m) {
    m = _markets[id];
    if (m.loanToken == address(0)) revert UnknownMarket();
  }

  function _deadline(uint256 deadline) internal view {
    if (block.timestamp > deadline) revert Expired();
  }

  function _checkIntent(string memory action, bytes memory data, uint256 nullifierHash, address signer, bytes calldata signature)
    internal
    view
    returns (bytes32 digest)
  {
    digest = _hashTypedDataV4(keccak256(abi.encode(INTENT_TYPEHASH, keccak256(bytes(action)), keccak256(data), nullifierHash)));
    if (signer == address(0) || ECDSA.recover(digest, signature) != signer) revert BadIntentSignature();
  }

  /// @dev Runs the private withdrawal; the pool checks the proof, the nullifier and that `data` is the proven one.
  function _pull(Proven calldata p, address asset) internal returns (uint256 received) {
    if (p.withdrawal.processooor != address(this)) revert WrongProcessor();
    IPrivacyPool pool = VAULT.poolOf(asset);
    if (address(pool) == address(0)) revert WrongPool();
    uint256 before = IERC20(asset).balanceOf(address(this));
    pool.withdraw(p.withdrawal, p.proof);
    received = IERC20(asset).balanceOf(address(this)) - before;
    if (received == 0) revert NothingWithdrawn();
  }

  function _payRelay(IERC20 token, uint256 amount, uint256 fee) internal returns (uint256) {
    if (fee == 0) return amount;
    if (fee > amount) revert FeeTooLarge();
    token.safeTransfer(msg.sender, fee);
    return amount - fee;
  }

  function _repay(bytes32 id, MarketParams memory m, address oneTime, uint256 repayAssets, uint256 available)
    internal
    returns (uint256 repaid)
  {
    (, uint128 borrowShares,) = MORPHO.position(id, oneTime);
    if (borrowShares == 0) return 0;
    USDG.forceApprove(address(MORPHO), available);
    if (repayAssets == 0) (repaid,) = MORPHO.repay(m, 0, borrowShares, oneTime, "");
    else (repaid,) = MORPHO.repay(m, repayAssets, 0, oneTime, "");
    USDG.forceApprove(address(MORPHO), 0);
  }

  /// @dev The collateral half of a close, as the same request `release` takes.
  function _collateralPart(CloseData memory d) internal pure returns (ReleaseData memory r) {
    r.marketId = d.marketId;
    r.oneTime = d.oneTime;
    r.collateralAssets = d.collateralAssets;
    r.minHealth = d.minHealth;
    r.outPrecommitment = d.collateralPrecommitment;
    r.outExit = d.collateralExit;
    r.relayFeeCollateral = d.relayFeeCollateral;
    r.deadline = d.deadline;
    r.authNonce = d.authNonce;
    r.keepAuthorization = d.keepAuthorization;
  }

  /// @return out collateral turned into a note; 0 when none was asked for, none is left or the authorisation is spent
  function _release(MarketParams memory m, ReleaseData memory r, Session calldata session) internal returns (uint256 out) {
    uint256 left = sync(r.marketId, r.oneTime);
    uint256 assets = r.collateralAssets == type(uint256).max ? left : r.collateralAssets;
    if (assets > left) revert MoreThanCredit(left);
    if (assets == 0 || !_grant(r.oneTime, r.authNonce, r.deadline, session)) {
      _requireHealth(r.marketId, m, r.oneTime, left, r.minHealth);
      return 0;
    }
    left -= assets;
    credit[r.marketId][r.oneTime] = left;
    IERC20 token = IERC20(m.collateralToken);
    uint256 before = token.balanceOf(address(this));
    MORPHO.withdrawCollateral(m, assets, r.oneTime, address(this));
    out = token.balanceOf(address(this)) - before;
    _revoke(r.oneTime, r.authNonce, r.deadline, r.keepAuthorization, session);
    out = _payRelay(token, out, r.relayFeeCollateral);
    if (out == 0) revert NothingWithdrawn();
    token.forceApprove(address(VAULT), out);
    VAULT.depositFromFlows(address(token), out, r.outPrecommitment, r.outExit, r.oneTime);
    // What stays must carry the remaining debt alone; otherwise collateral from outside could take over the loan.
    _requireHealth(r.marketId, m, r.oneTime, left, r.minHealth < WAD ? WAD : r.minHealth);
  }

  function _position(bytes32 id, address user) internal view returns (uint256, uint256, uint256) {
    (uint256 supplyShares, uint128 borrowShares, uint128 collateral) = MORPHO.position(id, user);
    return (supplyShares, borrowShares, collateral);
  }

  /// @return on whether this contract may act on the position now
  function _grant(address oneTime, uint256 nonce, uint256 deadline, Session calldata s) internal returns (bool on) {
    if (MORPHO.nonce(oneTime) == nonce) {
      MORPHO.setAuthorizationWithSig(Authorization(oneTime, address(this), true, nonce, deadline), s.grant);
    }
    return MORPHO.isAuthorized(oneTime, address(this));
  }

  function _revoke(address oneTime, uint256 nonce, uint256 deadline, bool keep, Session calldata s) internal {
    if (keep) return;
    if (MORPHO.nonce(oneTime) == nonce + 1) {
      MORPHO.setAuthorizationWithSig(Authorization(oneTime, address(this), false, nonce + 1, deadline), s.revoke);
    }
    if (MORPHO.isAuthorized(oneTime, address(this))) revert AuthorizationLeftOn();
  }

  function _requireHealth(bytes32 id, MarketParams memory m, address user, uint256 collateral, uint256 minHealth) internal view {
    if (minHealth == 0) return;
    uint256 h = _health(id, m, user, collateral);
    if (h < minHealth) revert HealthTooLow(h);
  }

  function _health(bytes32 id, MarketParams memory m, address user, uint256 collateral) internal view returns (uint256) {
    (, uint256 borrowShares,) = _position(id, user);
    if (borrowShares == 0) return type(uint256).max;
    (,, uint128 totalBorrowAssets, uint128 totalBorrowShares,,) = MORPHO.market(id);
    // Same rounding as Morpho: debt up, with its virtual shares (1e6) and asset (1).
    uint256 num = borrowShares * (uint256(totalBorrowAssets) + 1);
    uint256 den = uint256(totalBorrowShares) + 1e6;
    uint256 debt = (num + den - 1) / den;
    return collateral * IOracle(m.oracle).price() / ORACLE_SCALE * m.lltv / debt;
  }
}
