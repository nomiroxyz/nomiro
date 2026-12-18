// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20, SafeERC20} from "@oz/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@oz/utils/ReentrancyGuard.sol";
import {InternalLeanIMT, LeanIMTData} from "lean-imt/InternalLeanIMT.sol";
import {IPrivacyPool} from "interfaces/IPrivacyPool.sol";

/// @title NomiroVault
/// @notice Entry contract of NOMIRO's own privacy pools (one per asset). It takes deposits, forwards them to the pool, and keeps
/// the association set: the on-chain list of deposit labels that may be withdrawn privately.
///
/// What nobody can do here: there is no owner, no upgrade, no pause, no call that moves pool funds, and no call that closes a
/// pool (the pools' own `windDown` can only be called by this contract, which never does).
/// What the publisher can do: add labels of real deposits to the association set. It can delay or leave out a label; it cannot
/// remove one, invent one, or touch funds. A depositor whose label is missing can always leave with `ragequit` on the pool.
/// What the timelock (6 hours) can do: replace the publisher and change deposit caps. Caps never apply to loan proceeds or
/// returned collateral, so a cap cannot trap a loan.
contract NomiroVault is ReentrancyGuard {
  using SafeERC20 for IERC20;
  using InternalLeanIMT for LeanIMTData;

  uint256 internal constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
  /// @notice Seconds between two publications, so a proof built against the latest set has time to land.
  uint256 public constant MIN_PUBLISH_INTERVAL = 10 minutes;
  uint256 public constant MAX_PUBLISH = 64;
  uint256 public constant MAX_SET_DEPTH = 32;

  struct Entry {
    address asset;
    uint256 label;
  }

  address public immutable TIMELOCK;
  address public immutable FLOWS;

  address public publisher;
  uint256 public lastPublishedAt;

  address[] internal _assets;
  mapping(address asset => IPrivacyPool) public poolOf;
  /// @notice Largest balance a pool may reach through public deposits.
  mapping(address asset => uint256) public depositCap;
  mapping(address asset => uint256) public minDeposit;
  mapping(address asset => uint256) public approvedCount;
  /// @notice Guards a depositor against using one secret twice (two notes with one nullifier: only one could be spent).
  /// The key includes who made the note, so nobody can reserve somebody else's precommitment.
  ///
  /// A stranger can still make a note with a copied precommitment, smaller or larger, before or after the original. That copy has
  /// its own label and commitment, so it leaves the original fully usable through `withdraw` and `ragequit`, and its maker can
  /// never take the tokens back, because he does not know the secrets. But both notes share ONE nullifier. Wallet software must
  /// therefore never spend a copy, whatever its value: doing so burns the nullifier of the original. The NOMIRO client derives the
  /// secrets from the payer's address (from the one-time address for notes made by a flow), so a copy with another `origin` never
  /// matches; it shows one note per nullifier and never adds the two values up.
  mapping(bytes32 key => bool) public usedPrecommitment;

  LeanIMTData internal _set;
  uint256 internal _latestRoot;

  event PoolAdded(address indexed asset, address indexed pool, uint256 scope, uint256 cap, uint256 minDeposit);
  /// @param origin the caller for public deposits, the one-time address for notes made by a flow
  event NoteCreated(
    address indexed asset,
    address indexed origin,
    address indexed exitAddress,
    uint256 label,
    uint256 commitment,
    uint256 value,
    uint256 precommitment,
    bool fromFlows
  );
  event LabelApproved(uint256 indexed index, address indexed asset, uint256 label);
  event SetPublished(uint256 root, uint256 size);
  event PublisherChanged(address indexed previous, address indexed current);
  event DepositCapChanged(address indexed asset, uint256 previous, uint256 current);

  error OnlyTimelock();
  error OnlyPublisher();
  error OnlyFlows();
  error ZeroAddress();
  error BadPool(uint256 index);
  error UnknownAsset();
  error BelowMinimum();
  error CapReached();
  error PrecommitmentUsed();
  error BadPrecommitment();
  error TooSoon(uint256 nextAt);
  error BadBatch();
  error NotADeposit(uint256 label);
  error NothingPublished();
  error SetFull();
  error WrongAmountReceived();

  constructor(
    address timelock,
    address flows,
    address publisher_,
    address verifierWithdraw,
    address verifierExit,
    IPrivacyPool[] memory pools,
    uint256[] memory caps,
    uint256[] memory minimums
  ) {
    if (timelock == address(0) || flows == address(0) || publisher_ == address(0)) revert ZeroAddress();
    if (pools.length == 0 || pools.length != caps.length || pools.length != minimums.length) revert BadPool(0);
    TIMELOCK = timelock;
    FLOWS = flows;
    publisher = publisher_;
    for (uint256 i; i < pools.length; ++i) {
      IPrivacyPool pool = pools[i];
      address asset = pool.ASSET();
      if (
        address(pool.ENTRYPOINT()) != address(this) || address(poolOf[asset]) != address(0)
          || address(pool.WITHDRAWAL_VERIFIER()) != verifierWithdraw || address(pool.RAGEQUIT_VERIFIER()) != verifierExit
          || pool.nonce() != 0 || minimums[i] == 0
      ) revert BadPool(i);
      poolOf[asset] = pool;
      depositCap[asset] = caps[i];
      minDeposit[asset] = minimums[i];
      _assets.push(asset);
      IERC20(asset).forceApprove(address(pool), type(uint256).max);
      emit PoolAdded(asset, address(pool), pool.SCOPE(), caps[i], minimums[i]);
    }
    emit PublisherChanged(address(0), publisher_);
  }

  // ------------------------------------------------------------------ deposits

  /// @notice Public deposit. The caller is recorded as the exit address of the note and can always ragequit it.
  function deposit(address asset, uint256 value, uint256 precommitment)
    external
    nonReentrant
    returns (uint256 label, uint256 commitment)
  {
    IPrivacyPool pool = _pool(asset);
    if (value < minDeposit[asset]) revert BelowMinimum();
    if (IERC20(asset).balanceOf(address(pool)) + value > depositCap[asset]) revert CapReached();
    return _note(pool, asset, value, precommitment, msg.sender, msg.sender, false);
  }

  /// @notice Note created by a NOMIRO flow (loan proceeds, returned collateral, change). No cap and no minimum, so a loan can
  /// always be closed. `exitAddress` was chosen by the user inside the proof that started the flow. `origin` is the one-time
  /// address whose signature the flow checked; it keeps other people's flows out of this note's precommitment namespace.
  function depositFromFlows(address asset, uint256 value, uint256 precommitment, address exitAddress, address origin)
    external
    nonReentrant
    returns (uint256 label, uint256 commitment)
  {
    if (msg.sender != FLOWS) revert OnlyFlows();
    if (exitAddress == address(0)) revert ZeroAddress();
    return _note(_pool(asset), asset, value, precommitment, exitAddress, origin, true);
  }

  function _note(
    IPrivacyPool pool,
    address asset,
    uint256 value,
    uint256 precommitment,
    address exitAddress,
    address origin,
    bool fromFlows
  ) internal returns (uint256 label, uint256 commitment) {
    if (precommitment == 0 || precommitment >= FIELD) revert BadPrecommitment();
    bytes32 key = precommitmentKey(fromFlows, origin, precommitment);
    if (usedPrecommitment[key]) revert PrecommitmentUsed();
    usedPrecommitment[key] = true;

    uint256 before = IERC20(asset).balanceOf(address(pool));
    IERC20(asset).safeTransferFrom(msg.sender, address(this), value);
    commitment = pool.deposit(exitAddress, value, precommitment);
    if (IERC20(asset).balanceOf(address(pool)) != before + value) revert WrongAmountReceived();

    label = uint256(keccak256(abi.encodePacked(pool.SCOPE(), pool.nonce()))) % FIELD;
    emit NoteCreated(asset, origin, exitAddress, label, commitment, value, precommitment, fromFlows);
  }

  function precommitmentKey(bool fromFlows, address origin, uint256 precommitment) public pure returns (bytes32) {
    return keccak256(abi.encode(fromFlows, origin, precommitment));
  }

  // ---------------------------------------------------------- association set

  /// @notice Adds labels of existing deposits to the association set. Append only.
  function publish(Entry[] calldata entries) external {
    if (msg.sender != publisher) revert OnlyPublisher();
    if (entries.length == 0 || entries.length > MAX_PUBLISH) revert BadBatch();
    if (block.timestamp < lastPublishedAt + MIN_PUBLISH_INTERVAL) revert TooSoon(lastPublishedAt + MIN_PUBLISH_INTERVAL);
    lastPublishedAt = block.timestamp;

    uint256 root;
    for (uint256 i; i < entries.length; ++i) {
      Entry calldata entry = entries[i];
      if (_pool(entry.asset).depositors(entry.label) == address(0)) revert NotADeposit(entry.label);
      emit LabelApproved(_set.size, entry.asset, entry.label);
      root = _set._insert(entry.label);
      ++approvedCount[entry.asset];
    }
    if (_set.depth > MAX_SET_DEPTH) revert SetFull();
    _latestRoot = root;
    emit SetPublished(root, _set.size);
  }

  /// @notice Read by the pools on every private withdrawal.
  function latestRoot() external view returns (uint256) {
    if (_latestRoot == 0) revert NothingPublished();
    return _latestRoot;
  }

  function setSize() external view returns (uint256) {
    return _set.size;
  }

  function setDepth() external view returns (uint256) {
    return _set.depth;
  }

  function isApproved(uint256 label) external view returns (bool) {
    return _set._has(label);
  }

  function assets() external view returns (address[] memory) {
    return _assets;
  }

  // ----------------------------------------------------------------- timelock

  function setPublisher(address next) external {
    if (msg.sender != TIMELOCK) revert OnlyTimelock();
    if (next == address(0)) revert ZeroAddress();
    emit PublisherChanged(publisher, next);
    publisher = next;
  }

  function setDepositCap(address asset, uint256 cap) external {
    if (msg.sender != TIMELOCK) revert OnlyTimelock();
    _pool(asset);
    emit DepositCapChanged(asset, depositCap[asset], cap);
    depositCap[asset] = cap;
  }

  function _pool(address asset) internal view returns (IPrivacyPool pool) {
    pool = poolOf[asset];
    if (address(pool) == address(0)) revert UnknownAsset();
  }
}
