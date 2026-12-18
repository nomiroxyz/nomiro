import "server-only";
import { readCappedResponse } from "@/lib/server/capped";
import { endpointsFor, type ChainKey } from "@/lib/feeds/endpoints";
import { GENERIC_REFUSAL, upstreamError } from "@/lib/feeds/rpc-errors";

/*
 * JSON-RPC reads from the server against Robinhood Chain. The configured endpoint is tried first,
 * then the public fallbacks. Reads only: nothing here signs or sends a transaction.
 *
 * Error rule (the browser sees these through /api/rpc): only a real revert (code 3 or a "revert" message) is passed on, with its
 * revert data (fixed message, validated hex). Any other upstream error is reported with a fixed message, never the node's own
 * words, which can carry the provider URL or key. See rpc-errors.ts.
 */

export class RpcError extends Error {
  constructor(message: string, readonly revert = false, readonly data: string | null = null, readonly status = 0, readonly final = false) {
    super(message);
  }
}

const isLocal = (url: string) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(url);
const timeoutFor = (url: string, live: number) => (isLocal(url) ? 45_000 : live);
const BUSY_RETRIES = [500, 1500, 3500];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const MAX_RESPONSE_BYTES = 2_000_000;
const preferred: Record<ChainKey, number> = { rh: 0 };

/** A JSON-RPC answer whose error is a rate limit (code 429 or "too many requests"). */
export function isBusyBody(body: unknown): boolean {
  const e = (body as { error?: { code?: number; message?: string } } | null)?.error;
  return Boolean(e && (e.code === 429 || /too many requests|rate limit/i.test(e.message ?? "")));
}

async function post(url: string, body: unknown, maxBytes = MAX_RESPONSE_BYTES) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutFor(url, 9_000));
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: ctrl.signal });
    if (!res.ok || !res.body) {
      if (res.body) await res.body.cancel().catch(() => undefined);
      throw new RpcError(`RPC HTTP ${res.status}`, false, null, res.status);
    }
    const text = await readCappedResponse(res, maxBytes);
    if (text === null) {
      ctrl.abort();
      throw new RpcError("Upstream response too large.", false, null, 0, true);
    }
    const parsed = JSON.parse(text);
    if (isBusyBody(parsed)) throw new RpcError("RPC 429", false, null, 429);
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

async function postPatient(url: string, body: unknown, maxBytes?: number) {
  for (let k = 0; ; k++) {
    try {
      return await post(url, body, maxBytes);
    } catch (e) {
      if (!(e instanceof RpcError && e.status === 429) || k >= BUSY_RETRIES.length) throw e;
      await sleep(BUSY_RETRIES[k] + Math.floor(Math.random() * 200));
    }
  }
}

export async function rpcOn<T>(chain: ChainKey, method: string, params: unknown[], maxBytes?: number): Promise<T> {
  const list = endpointsFor(chain);
  let last: unknown;
  for (let n = 0; n < list.length; n++) {
    const i = (preferred[chain] + n) % list.length;
    try {
      const body = (await postPatient(list[i], { jsonrpc: "2.0", id: 1, method, params }, maxBytes)) as {
        result?: T;
        error?: { message?: string; code?: number; data?: unknown };
      };
      if (body.error) throw upstreamError(body.error, RpcError, method);
      preferred[chain] = i;
      return body.result as T;
    } catch (error) {
      if (error instanceof RpcError && (error.revert || error.final)) throw error;
      last = error;
    }
  }
  throw last instanceof RpcError && last.message === GENERIC_REFUSAL ? last : new RpcError(GENERIC_REFUSAL);
}

/** Robinhood Chain read. */
export const rpc = <T>(method: string, params: unknown[]) => rpcOn<T>("rh", method, params);

export async function rpcBatch<T>(calls: { method: string; params: unknown[] }[], chain: ChainKey = "rh"): Promise<(T | null)[]> {
  if (calls.length === 0) return [];
  const list = endpointsFor(chain);
  let last: unknown;
  for (let n = 0; n < list.length; n++) {
    const i = (preferred[chain] + n) % list.length;
    try {
      const body = (await postPatient(list[i], calls.map((c, id) => ({ jsonrpc: "2.0", id, ...c })))) as { id: number; result?: T; error?: unknown }[];
      if (!Array.isArray(body)) throw new RpcError("batch unsupported");
      preferred[chain] = i;
      const out: (T | null)[] = calls.map(() => null);
      for (const entry of body) if (typeof entry.id === "number" && !entry.error && entry.result !== undefined) out[entry.id] = entry.result;
      return out;
    } catch (error) {
      last = error;
    }
  }
  void last;
  throw new RpcError(GENERIC_REFUSAL);
}

export const ethCall = (to: string, data: string, chain: ChainKey = "rh") => rpcOn<string>(chain, "eth_call", [{ to, data }, "latest"]);

export function words(hex: string) {
  const body = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out: string[] = [];
  for (let i = 0; i + 64 <= body.length; i += 64) out.push(body.slice(i, i + 64));
  return out;
}
export const uint = (word: string) => BigInt(`0x${word}`);
export const pad = (n: number | bigint) => BigInt(n).toString(16).padStart(64, "0");
