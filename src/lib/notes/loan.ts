/* Loan arithmetic with the same rounding as Morpho Blue and NomiroFlows, in integers. */

export const WAD = 10n ** 18n;
const ORACLE_SCALE = 10n ** 36n;
const YEAR = 365 * 24 * 3600;

export type MarketState = { totalBorrowAssets: bigint; totalBorrowShares: bigint; price: bigint; lltv: bigint };
export type Position = { borrowShares: bigint; collateral: bigint };

export function debtOf(p: Position, m: MarketState) {
  if (p.borrowShares === 0n) return 0n;
  const num = p.borrowShares * (m.totalBorrowAssets + 1n);
  const den = m.totalBorrowShares + 1_000_000n;
  return (num + den - 1n) / den;
}
/** Collateral value in loan units. */
export const valueOf = (collateral: bigint, m: MarketState) => (collateral * m.price) / ORACLE_SCALE;
/** Health as a WAD; null without debt. 1e18 is the liquidation line. */
export function healthOf(collateral: bigint, debt: bigint, m: MarketState) {
  return debt === 0n ? null : (valueOf(collateral, m) * m.lltv) / debt;
}
/** Largest debt that keeps `health` (a WAD). */
export const maxDebt = (collateral: bigint, health: bigint, m: MarketState) => (valueOf(collateral, m) * m.lltv) / health;
/** USDG price of one whole 18-decimal token at which the loan can be liquidated; null without debt. */
export const liquidationPrice = (collateral: bigint, debt: bigint, m: MarketState) =>
  collateral === 0n || debt === 0n ? null : Number(debt) / 1e6 / ((Number(collateral) / 1e18) * (Number(m.lltv) / 1e18));
/**
 * A private USDG note large enough to repay the whole debt later: interest for `seconds` at the yearly rate, plus 0.02% and one
 * cent for rounding. What is left comes back as a note.
 */
export function payoff(debt: bigint, yearlyRate: number, seconds = 2 * 3600) {
  const grow = Math.expm1(Math.log1p(Math.max(0, yearlyRate)) * (seconds / YEAR)) + 0.0002;
  return debt + (debt * BigInt(Math.ceil(grow * 1e9))) / 1_000_000_000n + 10_000n;
}
export const healthText = (h: bigint | null) => (h === null ? "No debt" : (Number(h / 10n ** 14n) / 10_000).toFixed(2));
