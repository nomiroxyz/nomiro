"use client";

import { useState } from "react";
import { EXTERNAL, MARKETS, TEAM_PROOF, assetBy, depositsOpen, isDeployed } from "@/config/contracts";
import { explorerAddress, explorerTx, shortAddress } from "@/config/brand";
import { MORPHO_ABI, ORACLE_ABI } from "@/lib/abi";
import { readMany } from "@/lib/client";
import { usd } from "@/lib/format";
import { teamLines } from "@/lib/team";

type Out = { at: string; lines: string[] };

/** One click, no wallet: the visitor's browser reads the team's one-time position, or (until one exists) a market's terms. */
export function ProofBox() {
  const [out, setOut] = useState<Out | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const team = TEAM_PROOF[0];
  const market = MARKETS.find((m) => m.id === team?.marketId) ?? MARKETS[0];
  const asset = assetBy(market.key)!;

  async function run() {
    setBusy(true);
    setError("");
    try {
      const [params, pos, state] = (await readMany([
        { to: EXTERNAL.morpho, abi: MORPHO_ABI, fn: "idToMarketParams", args: [market.id] },
        { to: EXTERNAL.morpho, abi: MORPHO_ABI, fn: "position", args: [market.id, team?.oneTime ?? "0x0000000000000000000000000000000000000001"] },
        { to: EXTERNAL.morpho, abi: MORPHO_ABI, fn: "market", args: [market.id] },
      ])) as [readonly [string, string, string, string, bigint] | null, readonly [bigint, bigint, bigint] | null, readonly bigint[] | null];
      if (!params || !pos || !state) throw new Error("The chain did not answer. Try again.");
      const [price] = (await readMany([{ to: params[2], abi: ORACLE_ABI, fn: "price" }])) as [bigint | null];
      const lines = team
        ? teamLines(team, { collateral: pos[2], debt: state[3] === 0n ? 0n : (pos[1] * (state[2] + 1n)) / (state[3] + 1_000_000n) }, asset)
        : [`Collateral token ${params[1].toLowerCase() === asset.address.toLowerCase() ? `is the ${asset.symbol} token this site uses` : "does not match"}`, `Loan limit ${Number(params[4]) / 1e16}%`];
      lines.push(`Price now ${price === null ? "not read" : usd(Number(price) / 1e24)}`);
      setOut({ at: new Date().toLocaleTimeString(), lines });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The chain did not answer. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-12 flex flex-col gap-6 border-t border-line pt-8 lg:flex-row lg:items-start lg:justify-between" data-testid="proof-box">
      <div className="max-w-[560px]">
        <h3 className="h3">{team ? "Our own loan, read by your browser" : "Read a market from your browser"}</h3>
        <p className="body mt-3">
          {team ? (
            <>
              The one-time address{" "}
              <a className="link" href={explorerAddress(team.oneTime)} target="_blank" rel="noreferrer">
                {shortAddress(team.oneTime)}
              </a>{" "}
              was funded from a pool in{" "}
              <a className="link" href={explorerTx(team.fundingTx)} target="_blank" rel="noreferrer">
                this transaction
              </a>
              {team.closingTx ? (
                <>
                  , and the loan was repaid and closed in{" "}
                  <a className="link" href={explorerTx(team.closingTx)} target="_blank" rel="noreferrer">
                    this one
                  </a>
                </>
              ) : null}
              .
            </>
          ) : (
            `${!isDeployed() ? "No NOMIRO loan exists yet, because the contracts are not deployed." : !depositsOpen() ? "The contracts are live, but deposits are not open yet, so no NOMIRO loan has been opened." : "The team has not opened its own example loan yet."} Until then this button reads the ${asset.symbol} market the contracts ${isDeployed() ? "use" : "will use"}.`
          )}
        </p>
      </div>
      <div className="min-w-[280px]">
        <button type="button" className="btn btn-grey btn-sm" onClick={run} disabled={busy} data-testid="proof-run">
          {busy ? "Reading" : out ? "Read again" : "Read it now, no wallet"}
        </button>
        <div aria-live="polite" className="small mt-4">
          {error || (out ? [...out.lines, `Read at ${out.at}`].map((l) => <p key={l}>{l}</p>) : null)}
        </div>
      </div>
    </div>
  );
}
