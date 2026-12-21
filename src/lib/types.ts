/** One lending market as read from the chain. Amounts are decimal strings (JSON-safe). */
export type MarketRow = {
  key: string;
  symbol: string;
  id: string;
  lltv: number;
  oracle: string;
  /** USDG per whole token. */
  price: number | null;
  supplied: number | null;
  borrowed: number | null;
  available: number | null;
  /** Yearly borrow rate, continuous compounding, e.g. 0.041. */
  borrowRate: number | null;
};
export type PoolRow = { key: string; symbol: string; pool: string; notes: number | null; approved: number | null; held: string | null; cap: string | null };
export type Snapshot = { block: number; readAt: number; deployed: boolean; markets: MarketRow[]; pools: PoolRow[]; setSize: number | null; lastPublishedAt: number | null; /** Seconds a change of a setting waits in NomiroTimelock now. */ settingsDelay: number | null };
/** [market id, one-time address, collateral, borrow shares, Morpho signature counter, 1 when NomiroFlows is authorised, part of the
 * collateral that came in through NomiroFlows] */
export type LoanRow = [string, string, string, string, string, 0 | 1, string];
/** Every loan position, the same for every visitor. `block`: the rows are at least this new. */
export type LoanTable = { block: number; rows: LoanRow[] };
