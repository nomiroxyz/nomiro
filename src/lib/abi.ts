import { parseAbi } from "viem";

/* Every contract call the site makes, written out so it can be compared with contracts/src. */

const STRUCTS = [
  "struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }",
  "struct Signature { uint8 v; bytes32 r; bytes32 s; }",
  "struct Session { Signature grant; Signature revoke; }",
  "struct Withdrawal { address processooor; bytes data; }",
  "struct WithdrawProof { uint256[2] pA; uint256[2][2] pB; uint256[2] pC; uint256[8] pubSignals; }",
  "struct RagequitProof { uint256[2] pA; uint256[2][2] pB; uint256[2] pC; uint256[4] pubSignals; }",
  "struct Proven { Withdrawal withdrawal; WithdrawProof proof; }",
  "struct ReleaseData { bytes32 marketId; address oneTime; uint256 collateralAssets; uint256 minHealth; uint256 outPrecommitment; address outExit; uint256 relayFeeCollateral; uint256 deadline; uint256 authNonce; bool keepAuthorization; }",
] as const;

export const ERC20_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
]);

export const MORPHO_ABI = parseAbi([
  "function idToMarketParams(bytes32) view returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)",
  "function market(bytes32) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)",
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
  "function nonce(address) view returns (uint256)",
  "function isAuthorized(address authorizer, address authorized) view returns (bool)",
  "event SupplyCollateral(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets)",
  "event WithdrawCollateral(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets)",
  "event Borrow(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)",
  "event Repay(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares)",
  "event Liquidate(bytes32 indexed id, address indexed caller, address indexed borrower, uint256 repaidAssets, uint256 repaidShares, uint256 seizedAssets, uint256 badDebtAssets, uint256 badDebtShares)",
]);

export const IRM_ABI = parseAbi([
  ...STRUCTS.slice(0, 1),
  "struct MarketState { uint128 totalSupplyAssets; uint128 totalSupplyShares; uint128 totalBorrowAssets; uint128 totalBorrowShares; uint128 lastUpdate; uint128 fee; }",
  "function borrowRateView(MarketParams marketParams, MarketState market) view returns (uint256)",
] as const);

export const ORACLE_ABI = parseAbi(["function price() view returns (uint256)"]);

export const VAULT_ABI = parseAbi([
  "function deposit(address asset, uint256 value, uint256 precommitment) returns (uint256 label, uint256 commitment)",
  "function poolOf(address) view returns (address)",
  "function depositCap(address) view returns (uint256)",
  "function minDeposit(address) view returns (uint256)",
  "function approvedCount(address) view returns (uint256)",
  "function setSize() view returns (uint256)",
  "function lastPublishedAt() view returns (uint256)",
  "function publisher() view returns (address)",
  "function latestRoot() view returns (uint256)",
  "function isApproved(uint256) view returns (bool)",
  "function TIMELOCK() view returns (address)",
  "function FLOWS() view returns (address)",
  "struct Entry { address asset; uint256 label; }",
  "function publish(Entry[] entries)",
  "event NoteCreated(address indexed asset, address indexed origin, address indexed exitAddress, uint256 label, uint256 commitment, uint256 value, uint256 precommitment, bool fromFlows)",
  "event LabelApproved(uint256 indexed index, address indexed asset, uint256 label)",
  "event SetPublished(uint256 root, uint256 size)",
  "error ZeroAddress()",
  "error UnknownAsset()",
  "error BelowMinimum()",
  "error CapReached()",
  "error PrecommitmentUsed()",
  "error BadPrecommitment()",
  "error TooSoon(uint256 nextAt)",
  "error BadBatch()",
  "error NotADeposit(uint256 label)",
  "error NothingPublished()",
  "error WrongAmountReceived()",
  "error OnlyPublisher()",
  "error OnlyTimelock()",
]);

export const POOL_ABI = parseAbi([
  ...STRUCTS,
  "function SCOPE() view returns (uint256)",
  "function nonce() view returns (uint256)",
  "function currentRoot() view returns (uint256)",
  "function currentTreeSize() view returns (uint256)",
  "function nullifierHashes(uint256) view returns (bool)",
  "function ragequit(RagequitProof proof)",
  "event LeafInserted(uint256 _index, uint256 _leaf, uint256 _root)",
  "event Withdrawn(address indexed _processooor, uint256 _value, uint256 _spentNullifier, uint256 _newCommitment)",
  "event Ragequit(address indexed _ragequitter, uint256 _commitment, uint256 _label, uint256 _value)",
  "error ContextMismatch()",
  "error InvalidProof()",
  "error InvalidProcessooor()",
  "error UnknownStateRoot()",
  "error IncorrectASPRoot()",
  "error NullifierAlreadySpent()",
  "error OnlyOriginalDepositor()",
  "error InvalidCommitment()",
]);

export const FLOWS_ABI = parseAbi([
  ...STRUCTS,
  "function open(Proven p, bytes intent, Session session)",
  "function close(Proven p, bytes intent, Session session)",
  "function release(ReleaseData d, bytes intent, Session session)",
  "function cashOut(Proven p, address asset)",
  "function sync(bytes32 id, address oneTime) returns (uint256 current)",
  "function credit(bytes32 id, address oneTime) view returns (uint256)",
  "function marketIds() view returns (bytes32[])",
  "function BORROW_FEE_BPS() view returns (uint256)",
  "function VAULT() view returns (address)",
  "function MORPHO() view returns (address)",
  "function FEE_ROUTER() view returns (address)",
  "event LoanOpened(bytes32 indexed marketId, address indexed oneTime, address indexed sender, uint256 collateral, uint256 borrowed, uint256 fee)",
  "event LoanReduced(bytes32 indexed marketId, address indexed oneTime, address indexed sender, uint256 repaid, uint256 collateralOut, uint256 change)",
  "event CreditLowered(bytes32 indexed marketId, address indexed oneTime, uint256 previous, uint256 current)",
  "event CashedOut(address indexed asset, address indexed recipient, address indexed sender, uint256 amount, uint256 relayFee)",
  "error Expired()",
  "error UnknownMarket()",
  "error WrongPool()",
  "error WrongProcessor()",
  "error BadIntentSignature()",
  "error IntentAlreadyUsed()",
  "error NothingWithdrawn()",
  "error FeeTooLarge()",
  "error HealthTooLow(uint256 health)",
  "error MoreThanCredit(uint256 credit)",
  "error AuthorizationLeftOn()",
  "error AuthorizationSpent()",
]);

export const TIMELOCK_ABI = parseAbi(["function getMinDelay() view returns (uint256)"]);
export const ROUTER_ABI = parseAbi([
  "function burnPot() view returns (uint256)",
  "function totalBurned() view returns (uint256)",
  "function totalToTreasury() view returns (uint256)",
  "function token() view returns (address)",
  "function startedAt() view returns (uint256)",
]);

export const ALL_ERRORS = [...VAULT_ABI, ...POOL_ABI, ...FLOWS_ABI].filter((x) => x.type === "error");
