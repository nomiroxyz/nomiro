import { BRAND, isAddress } from "@/config/brand";
import { ASSETS, CONTRACTS, EXTERNAL, MARKETS } from "@/config/contracts";

/*
 * Rules for the JSON-RPC relay (/api/rpc), kept apart from the route so they can be tested. Every request is priced in units;
 * each network has a budget and the whole site has a ceiling. Only the request shapes the site itself issues pass:
 *   - eth_call to the pool assets, Morpho Blue, the markets' oracles, the rate model, NOMIRO's contracts, and $NOMIRO;
 *   - eth_estimateGas to NOMIRO's contracts, the pool assets and $NOMIRO;
 *   - receipts, transactions, blocks (without full transactions), balance, fees, chain id;
 *   - nothing is ever sent, no state overrides, no eth_getLogs (the app reads events from /api/events).
 */

export const MAX_CALLS = 20;
export const MAX_GAS = 4_000_000;
export const MAX_BODY = 60_000;
export const BUDGET = { units: 2_000, windowSec: 600, siteUnits: 40_000 };
export const MAX_CALL_DATA = 12_000;

const GAS_CAP_HEX = `0x${MAX_GAS.toString(16)}`;
const CALL_KEYS = new Set(["from", "to", "gas", "gasPrice", "maxFeePerGas", "maxPriorityFeePerGas", "value", "data", "input", "nonce", "type", "chainId"]);
const BLOCK_TAG = /^(latest|pending|safe|finalized|0x[0-9a-fA-F]{1,16})$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;

function shapeTx(tx: Record<string, unknown>, allowValue = false): string | null {
  // The node decodes field names case-insensitively ("TO" would override "to"), so only these exact names pass.
  for (const k of Object.keys(tx)) if (!CALL_KEYS.has(k)) return `Unsupported call field: ${k.slice(0, 32)}`;
  if (tx.input !== undefined) {
    if (tx.data !== undefined && tx.data !== tx.input) return "data and input disagree.";
    tx.data = tx.input;
    delete tx.input;
  }
  if (tx.data !== undefined && (typeof tx.data !== "string" || !/^0x[0-9a-fA-F]*$/.test(tx.data))) return "Call data must be hex.";
  if (tx.value !== undefined) {
    if (typeof tx.value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(tx.value)) return "Value must be hex.";
    if (!allowValue && !/^0x0*$/.test(tx.value)) return "Calls with value are not relayed.";
  }
  if (tx.gas === undefined) tx.gas = GAS_CAP_HEX;
  return null;
}

export const COST: Record<string, number> = {
  eth_call: 2,
  eth_getTransactionReceipt: 1,
  eth_getTransactionByHash: 1,
  eth_blockNumber: 1,
  eth_getBalance: 1,
  eth_chainId: 1,
  eth_gasPrice: 1,
  eth_getBlockByNumber: 1,
  eth_getTransactionCount: 1,
  eth_maxPriorityFeePerGas: 1,
  eth_estimateGas: 3,
};

const set = (list: string[]) => new Set(list.filter((a) => isAddress(a)).map((a) => a.toLowerCase()));
const own = () => [CONTRACTS.vault, CONTRACTS.flows, CONTRACTS.feeRouter, CONTRACTS.timelock, ...Object.values(CONTRACTS.pools)];

/** Contracts the browser reads. */
export const readTargets = () => set([BRAND.ca, ...ASSETS.map((a) => a.address), ...MARKETS.map((m) => m.oracle), EXTERNAL.morpho, EXTERNAL.irm, ...own()]);
/** Contracts the browser may ask a gas estimate for. */
export const writeTargets = () => set([BRAND.ca, ...ASSETS.map((a) => a.address), ...own()]);

export type Call = { jsonrpc?: string; id?: unknown; method: string; params?: unknown[] };
const gasOf = (g: unknown) => (typeof g === "string" && /^0x[0-9a-fA-F]{1,16}$/.test(g) ? Number(BigInt(g)) : Infinity);

/** Checks a batch and returns its cost in units, or the reason it is refused. */
export function checkBatch(calls: Call[], reads = readTargets(), writes = writeTargets()): { units: number } | { error: string } {
  if (calls.length === 0 || calls.length > MAX_CALLS) return { error: `Between 1 and ${MAX_CALLS} calls per request.` };
  let units = 0;
  for (const c of calls) {
    if (!c || typeof c.method !== "string" || !Object.hasOwn(COST, c.method)) return { error: `Method not allowed: ${String(c?.method).slice(0, 40)}` };
    if (c.params !== undefined && !Array.isArray(c.params)) return { error: "params must be an array." };
    const params = c.params ?? [];
    units += COST[c.method];
    if (c.method === "eth_call" || c.method === "eth_estimateGas") {
      if (params.length > 2) return { error: "State overrides are not relayed." };
      const tx = params[0] as Record<string, unknown> | undefined;
      if (!tx || typeof tx !== "object" || typeof tx.to !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(tx.to)) return { error: `${c.method} needs a target address.` };
      const estimate = c.method === "eth_estimateGas";
      const shaped = shapeTx(tx, estimate);
      if (shaped) return { error: shaped };
      const data = typeof tx.data === "string" ? tx.data : "0x";
      // A plain ETH transfer may be estimated to any address.
      if (!(estimate ? writes : reads).has(tx.to.toLowerCase()) && !(estimate && data === "0x")) return { error: `${c.method} target not served by this relay.` };
      if (params[1] !== undefined && !(typeof params[1] === "string" && BLOCK_TAG.test(params[1]))) return { error: "Unsupported block tag." };
      if (gasOf(tx.gas) > MAX_GAS) return { error: "Gas above the relay cap." };
      if (data.length > MAX_CALL_DATA) return { error: "Call data too large." };
    }
    if (c.method === "eth_getBlockByNumber") {
      if (params[1] !== false) return { error: "eth_getBlockByNumber is relayed only with full transactions off (false)." };
      if (!(typeof params[0] === "string" && BLOCK_TAG.test(params[0]))) return { error: "Unsupported block tag." };
    }
    if ((c.method === "eth_getTransactionReceipt" || c.method === "eth_getTransactionByHash") && !(typeof params[0] === "string" && HASH.test(params[0]))) return { error: "A transaction hash is needed." };
  }
  return { units };
}

export type RpcAnswer = { result: unknown } | { error: { code: number; message: string; data?: string } } | { down: true };
export type RelayDeps = {
  /** Charges the caller's budgets; returns the refusal message, or null when allowed. */
  charge: (units: number) => Promise<string | null>;
  one: (method: string, params: unknown[]) => Promise<RpcAnswer>;
  many: (calls: { method: string; params: unknown[] }[]) => Promise<(unknown | null)[]>;
};

/** The relay's whole decision, without I/O of its own: shape and price, then the budget, and only then the upstream RPC. */
export async function runRelay(body: Call | Call[], deps: RelayDeps): Promise<{ status: number; body: unknown }> {
  const calls = Array.isArray(body) ? body : [body];
  const checked = checkBatch(calls);
  if ("error" in checked) return { status: 400, body: { error: checked.error } };
  const refused = await deps.charge(checked.units);
  if (refused) return { status: 429, body: { error: refused } };
  if (!Array.isArray(body)) {
    const a = await deps.one(body.method, body.params ?? []);
    if ("down" in a) return { status: 502, body: { error: "The chain could not be reached." } };
    return { status: 200, body: { jsonrpc: "2.0", id: body.id ?? null, ...a } };
  }
  try {
    const results = await deps.many(calls.map((c) => ({ method: c.method, params: c.params ?? [] })));
    return { status: 200, body: calls.map((c, i) => ({ jsonrpc: "2.0", id: c.id ?? null, ...(results[i] === null ? { error: { code: -32000, message: "RPC refused the request" } } : { result: results[i] }) })) };
  } catch {
    return { status: 502, body: { error: "The chain could not be reached." } };
  }
}
