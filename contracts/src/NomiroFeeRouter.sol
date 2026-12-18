// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20, SafeERC20} from "@oz/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@oz/utils/ReentrancyGuard.sol";

/// @title NomiroFeeRouter
/// @notice Receives the USDG borrow fee. Half goes to a fixed treasury address, half waits for a burn of the NOMIRO token.
///
/// The burn is a falling-price sale that needs no exchange and no price feed: anyone sends NOMIRO to the burn address and takes
/// the waiting USDG. The NOMIRO amount asked per USDG halves every six hours until someone accepts, then doubles for the next lot.
/// The clock runs only while a full lot is for sale: it starts in the first `split()` (or `setToken`) that finds the token set and
/// at least 25 USDG waiting, and stops at each sale. A cheap sale lowers the next starting price to a quarter at most.
/// Until the token address is set, the burn half only waits here. The timelock can set the token once; nobody can withdraw the
/// burn half in any other way.
contract NomiroFeeRouter is ReentrancyGuard {
  using SafeERC20 for IERC20;

  address public constant BURN = 0x000000000000000000000000000000000000dEaD;
  uint256 public constant HALF_LIFE = 6 hours;
  /// @notice Smallest lot (25 USDG), so nobody can push the price up with dust.
  uint256 public constant MIN_LOT = 25e6;
  uint256 internal constant ONE_USDG = 1e6;
  uint256 internal constant MAX_HALVINGS = 40;
  /// @notice One sale can lower the next starting price to 1/4 of its own starting price at most.
  uint256 public constant MAX_STEP_DOWN = 4;

  IERC20 public immutable USDG;
  address public immutable TREASURY;
  address public immutable TIMELOCK;

  IERC20 public token;
  uint256 public burnPot;
  /// @notice NOMIRO units asked per 1 USDG at `startedAt`.
  uint256 public startRate;
  /// @notice When the current lot went on sale; 0 while there is no full lot.
  uint256 public startedAt;
  uint256 public totalBurned;
  uint256 public totalToTreasury;

  event Split(uint256 toTreasury, uint256 toBurnPot);
  event TokenSet(address indexed token, uint256 startRate);
  event LotOpened(uint256 usdg, uint256 rate);
  event Burned(address indexed taker, uint256 usdgOut, uint256 tokenBurned);

  error OnlyTimelock();
  error ZeroAddress();
  error TokenAlreadySet();
  error TokenNotSet();
  error BadRate();
  error LotTooSmall();
  error AskedMore(uint256 asked);
  error BurnShort();

  constructor(IERC20 usdg, address treasury, address timelock) {
    if (address(usdg) == address(0) || treasury == address(0) || timelock == address(0)) revert ZeroAddress();
    USDG = usdg;
    TREASURY = treasury;
    TIMELOCK = timelock;
  }

  /// @notice Splits USDG that arrived since the last call. Anyone may call it.
  function split() public nonReentrant {
    _split();
  }

  function _split() internal {
    _divide();
    if (startedAt == 0 && burnPot >= MIN_LOT && address(token) != address(0)) {
      startedAt = block.timestamp;
      emit LotOpened(burnPot, startRate);
    }
  }

  function _divide() internal {
    uint256 fresh = USDG.balanceOf(address(this)) - burnPot;
    if (fresh < 2) return;
    uint256 toTreasury = fresh / 2;
    burnPot += fresh - toTreasury;
    totalToTreasury += toTreasury;
    USDG.safeTransfer(TREASURY, toTreasury);
    emit Split(toTreasury, fresh - toTreasury);
  }

  function setToken(IERC20 token_, uint256 startRate_) external nonReentrant {
    if (msg.sender != TIMELOCK) revert OnlyTimelock();
    if (address(token) != address(0)) revert TokenAlreadySet();
    if (address(token_) == address(0) || address(token_) == address(USDG)) revert ZeroAddress();
    if (startRate_ == 0 || startRate_ > type(uint128).max) revert BadRate();
    token = token_;
    startRate = startRate_;
    emit TokenSet(address(token_), startRate_);
    _split();
  }

  /// @notice NOMIRO units asked right now per 1 USDG. The starting price while no full lot is on sale.
  function rate() public view returns (uint256) {
    if (address(token) == address(0)) revert TokenNotSet();
    if (startedAt == 0) return startRate;
    uint256 elapsed = block.timestamp - startedAt;
    uint256 halvings = elapsed / HALF_LIFE;
    if (halvings >= MAX_HALVINGS) return _atLeastOne(startRate >> MAX_HALVINGS);
    uint256 high = startRate >> halvings;
    return _atLeastOne(high - high * (elapsed % HALF_LIFE) / (2 * HALF_LIFE));
  }

  /// @notice Takes the whole burn half for NOMIRO sent to the burn address.
  function burn(uint256 maxTokenIn) external nonReentrant returns (uint256 usdgOut, uint256 tokenIn) {
    _split();
    uint256 current = rate();
    usdgOut = burnPot;
    if (usdgOut < MIN_LOT) revert LotTooSmall();
    tokenIn = (usdgOut * current + ONE_USDG - 1) / ONE_USDG;
    if (tokenIn > maxTokenIn) revert AskedMore(tokenIn);

    burnPot = 0;
    totalBurned += tokenIn;
    startRate = _nextStart(current);
    startedAt = 0;

    uint256 before = token.balanceOf(BURN);
    token.safeTransferFrom(msg.sender, BURN, tokenIn);
    if (token.balanceOf(BURN) - before < tokenIn) revert BurnShort();
    USDG.safeTransfer(msg.sender, usdgOut);
    emit Burned(msg.sender, usdgOut, tokenIn);
  }

  function _nextStart(uint256 current) internal view returns (uint256 next) {
    next = current * 2;
    uint256 floor = startRate / MAX_STEP_DOWN;
    if (next < floor) next = floor;
    if (next > type(uint128).max) next = type(uint128).max;
  }

  function _atLeastOne(uint256 v) internal pure returns (uint256) {
    return v == 0 ? 1 : v;
  }
}
