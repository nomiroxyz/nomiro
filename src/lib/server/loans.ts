import "server-only";
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from "viem";
import { CONTRACTS, EXTERNAL, isDeployed } from "@/config/contracts";
import { FLOWS_ABI, MORPHO_ABI } from "@/lib/abi";
import { rpcBatch, rpcOn } from "@/lib/feeds/rpc";
import { getEvents } from "@/lib/server/events";
import type { LoanRow, LoanTable } from "@/lib/types";

/*
 * Position, signature counter and Morpho permission of EVERY one-time address that ever opened a loan. Each visitor downloads the
 * same table and looks up his own rows in the browser. Asking for single addresses would tell this server, and the RPC provider
 * behind it, which addresses belong together.
 */

const MULTICALL = EXTERNAL.multicall3;
const ABI = parseAbi(["struct Call { address target; bool allowFailure; bytes callData; }", "struct Out { bool success; bytes returnData; }", "function aggregate3(Call[] calls) payable returns (Out[])"]);
const PAIRS = 100;
const FRESH_MS = 3_000;

const g = globalThis as typeof globalThis & { __nmLoans?: { at: number; view: LoanTable | null; busy: Promise<LoanTable> | null } };
const C = (g.__nmLoans ??= { at: 0, view: null, busy: null });

async function load(): Promise<LoanTable> {
  const events = await getEvents();
  const pairs = [...new Map(events.loans.map((l) => [`${l[0]}:${l[1]}`.toLowerCase(), [l[0] as Hex, l[1] as Hex] as const])).values()];
  // Taken before the reads, so the table is never older than it says.
  const [head] = await rpcBatch<string>([{ method: "eth_blockNumber", params: [] }]);
  if (!head) throw new Error("No block number.");
  const rows: LoanRow[] = [];
  for (let i = 0; i < pairs.length; i += PAIRS) {
    const part = pairs.slice(i, i + PAIRS);
    const calls = part.flatMap(([id, a]) =>
      [
        [EXTERNAL.morpho, encodeFunctionData({ abi: MORPHO_ABI, functionName: "position", args: [id, a] })],
        [EXTERNAL.morpho, encodeFunctionData({ abi: MORPHO_ABI, functionName: "nonce", args: [a] })],
        [EXTERNAL.morpho, encodeFunctionData({ abi: MORPHO_ABI, functionName: "isAuthorized", args: [a, CONTRACTS.flows as Hex] })],
        [CONTRACTS.flows, encodeFunctionData({ abi: FLOWS_ABI, functionName: "credit", args: [id, a] })],
      ].map(([target, callData]) => ({ target: target as Hex, allowFailure: false, callData: callData as Hex })),
    );
    const raw = await rpcOn<Hex>("rh", "eth_call", [{ to: MULTICALL, data: encodeFunctionData({ abi: ABI, functionName: "aggregate3", args: [calls] }) }, "latest"]);
    const out = decodeFunctionResult({ abi: ABI, functionName: "aggregate3", data: raw });
    part.forEach(([id, a], k) => {
      const [, borrowShares, collateral] = decodeFunctionResult({ abi: MORPHO_ABI, functionName: "position", data: out[k * 4].returnData });
      const nonce = decodeFunctionResult({ abi: MORPHO_ABI, functionName: "nonce", data: out[k * 4 + 1].returnData });
      const on = decodeFunctionResult({ abi: MORPHO_ABI, functionName: "isAuthorized", data: out[k * 4 + 2].returnData });
      const credit = decodeFunctionResult({ abi: FLOWS_ABI, functionName: "credit", data: out[k * 4 + 3].returnData });
      rows.push([id, a, String(collateral), String(borrowShares), String(nonce), on ? 1 : 0, String(credit)]);
    });
  }
  C.view = { block: Number(BigInt(head)), rows };
  C.at = Date.now();
  return C.view;
}

export async function getLoans(): Promise<LoanTable> {
  if (!isDeployed()) return { block: 0, rows: [] };
  if (C.view && Date.now() - C.at < FRESH_MS) return C.view;
  C.busy ??= load().finally(() => (C.busy = null));
  return C.busy;
}
