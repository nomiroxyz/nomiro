import "server-only";
import { decodeEventLog, encodeEventTopics, type Abi, type Hex } from "viem";
import { ASSETS, CONTRACTS, isDeployed } from "@/config/contracts";
import { FLOWS_ABI, POOL_ABI, VAULT_ABI } from "@/lib/abi";
import { rpcBatch, rpcOn } from "@/lib/feeds/rpc";
import type { Events } from "@/lib/notes/scan";

/*
 * Every public event of the pools, the association set and the loan steps, in order. Each visitor downloads the same complete
 * list and searches it in the browser, so this server never learns which entries somebody cares about. Read in block ranges
 * from the first block of the deployment; the newest blocks are read again every time, so a late log is not missed.
 */

const EVENTS_ABI = [...VAULT_ABI, ...POOL_ABI, ...FLOWS_ABI].filter((x) => x.type === "event") as unknown as Abi;
const NAMES = ["NoteCreated", "LabelApproved", "LeafInserted", "Withdrawn", "Ragequit", "LoanOpened"] as const;
const TOPICS = NAMES.map((n) => encodeEventTopics({ abi: EVENTS_ABI, eventName: n } as never)[0] as Hex);
const TAIL = 600;
const FRESH_MS = 2_000;

type Log = { address: string; topics: Hex[]; data: Hex; blockNumber: string; logIndex: string; transactionHash: string };
export type AllEvents = Events & { loans: [string, string, number][] };

const hex = (n: number) => `0x${n.toString(16)}`;
const key = (l: Log) => Number(BigInt(l.blockNumber)) * 100_000 + Number(BigInt(l.logIndex));

const g = globalThis as typeof globalThis & { __nmEvents?: { logs: Log[]; upTo: number; step: number; at: number; view: AllEvents | null; busy: Promise<AllEvents> | null } };
const C = (g.__nmEvents ??= { logs: [], upTo: 0, step: 50_000, at: 0, view: null, busy: null });

async function range(from: number, to: number): Promise<Log[]> {
  const address = [CONTRACTS.vault, CONTRACTS.flows, ...Object.values(CONTRACTS.pools)];
  return rpcOn<Log[]>("rh", "eth_getLogs", [{ address, topics: [TOPICS], fromBlock: hex(from), toBlock: hex(to) }], 12_000_000);
}

export function shape(logs: Log[], block: number): AllEvents {
  const out: AllEvents = { block, notes: [], leaves: Object.fromEntries(ASSETS.map((a) => [a.key, []])), approved: [], spends: [], exits: [], loans: [] };
  const asset = new Map(ASSETS.map((a) => [a.address.toLowerCase(), a.key]));
  const pool = new Map(Object.entries(CONTRACTS.pools).map(([k, v]) => [v.toLowerCase(), k]));
  for (const l of [...logs].sort((a, b) => key(a) - key(b))) {
    const e = decodeEventLog({ abi: EVENTS_ABI, topics: l.topics as [Hex, ...Hex[]], data: l.data }) as unknown as { eventName: string; args: Record<string, bigint | string | boolean> };
    const a = e.args;
    const p = pool.get(l.address.toLowerCase());
    const at = Number(BigInt(l.blockNumber));
    if (e.eventName === "NoteCreated") {
      const k = asset.get(String(a.asset).toLowerCase());
      if (k) out.notes.push([k, String(a.origin), String(a.exitAddress), String(a.label), String(a.value), String(a.precommitment), a.fromFlows ? 1 : 0, at, l.transactionHash]);
    } else if (e.eventName === "LabelApproved") out.approved[Number(a.index)] = String(a.label);
    else if (e.eventName === "LoanOpened") out.loans.push([String(a.marketId), String(a.oneTime), at]);
    else if (!p) continue;
    else if (e.eventName === "LeafInserted") out.leaves[p].push(String(a._leaf));
    else if (e.eventName === "Withdrawn") out.spends.push([p, String(a._value), String(a._spentNullifier), String(a._newCommitment), l.transactionHash]);
    else if (e.eventName === "Ragequit") out.exits.push([p, String(a._label), l.transactionHash]);
  }
  return out;
}

async function load(): Promise<AllEvents> {
  const [headHex] = await rpcBatch<string>([{ method: "eth_blockNumber", params: [] }]);
  if (!headHex) throw new Error("No block number.");
  const head = Number(BigInt(headHex));
  let from = Math.max(CONTRACTS.fromBlock, C.upTo + 1);
  const settled = Math.max(from - 1, head - TAIL);
  let fresh: Log[] = [];
  while (from <= head) {
    const to = Math.min(head, from + C.step - 1);
    try {
      const got = await range(from, to);
      const keep = got.filter((l) => Number(BigInt(l.blockNumber)) <= settled);
      C.logs.push(...keep);
      fresh = fresh.concat(got.filter((l) => Number(BigInt(l.blockNumber)) > settled));
      C.upTo = Math.max(C.upTo, Math.min(to, settled));
      from = to + 1;
      C.step = Math.min(100_000, C.step * 2); // the official endpoint allows no more for several topics
    } catch (e) {
      // Too wide for this endpoint: try a smaller range, give up below 500 blocks.
      if (C.step <= 500) throw e;
      C.step = Math.max(500, Math.floor(C.step / 4));
    }
  }
  C.view = shape([...C.logs, ...fresh], head);
  C.at = Date.now();
  return C.view;
}

export async function getEvents(): Promise<AllEvents> {
  if (!isDeployed()) return shape([], 0);
  if (C.view && Date.now() - C.at < FRESH_MS) return C.view;
  C.busy ??= load().finally(() => (C.busy = null));
  return C.busy;
}
