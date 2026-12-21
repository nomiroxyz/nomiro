import type { TeamLoan } from "@/config/contracts";
import { units } from "@/lib/format";

/** What the "Our own loan" box says about the position just read. A repaid loan holds nothing, which must not look like a failure. */
export function teamLines(team: TeamLoan, position: { collateral: bigint; debt: bigint }, asset: { symbol: string; decimals: number }): string[] {
  if (position.collateral === 0n && position.debt === 0n)
    return [team.closingTx ? "Closed: the debt is repaid and the collateral is out" : "This address has no collateral and no debt in this market now"];
  return [`Collateral ${units(position.collateral, asset.decimals)} ${asset.symbol}`, `Debt ${units(position.debt, 6, 2)} USDG`];
}
