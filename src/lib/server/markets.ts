import "server-only";
import { decodeFunctionResult, encodeFunctionData, type Abi } from "viem";
import { ASSETS, CONTRACTS, EXTERNAL, MARKETS, assetBy, isDeployed } from "@/config/contracts";
import { ERC20_ABI, IRM_ABI, MORPHO_ABI, ORACLE_ABI, POOL_ABI, TIMELOCK_ABI, VAULT_ABI } from "@/lib/abi";
import { rpcBatch } from "@/lib/feeds/rpc";
import type { MarketRow, PoolRow, Snapshot } from "@/lib/types";

/*
 * The four lending markets and the pools, read from Robinhood Chain in one or two JSON-RPC batches. One snapshot is shared by
 * every visitor for CACHE_MS; when a refresh fails, the last good snapshot is returned with its own read time.
 */

const CACHE_MS = 20_000;
const YEAR = 365 * 24 * 3600;

type Call = { to: string; abi: Abi; fn: string; args?: readonly unknown[] };
export async function readBatch(calls: Call[]): Promise<unknown[]> {
  const raw = await rpcBatch<string>(
    calls.map((c) => ({ method: "eth_call", params: [{ to: c.to, data: encodeFunctionData({ abi: c.abi, functionName: c.fn, args: c.args ?? [] } as never) }, "latest"] })),
  );
  return raw.map((r, i) => {
    if (!r || r === "0x") return null;
    try {
      return decodeFunctionResult({ abi: calls[i].abi, functionName: calls[i].fn, data: r as `0x${string}` } as never);
    } catch {
      return null;
    }
  });
}

type Params = readonly [string, string, string, string, bigint];
type State = readonly [bigint, bigint, bigint, bigint, bigint, bigint];
const params = new Map<string, Params>();

async function load(): Promise<Snapshot> {
  const missing = MARKETS.filter((m) => !params.has(m.id));
  if (missing.length) {
    const got = await readBatch(missing.map((m) => ({ to: EXTERNAL.morpho, abi: MORPHO_ABI, fn: "idToMarketParams", args: [m.id] })));
    got.forEach((p, i) => {
      if (p) params.set(missing[i].id, p as Params);
    });
    if (params.size !== MARKETS.length) throw new Error("Markets could not be read.");
  }
  const deployed = isDeployed();
  const calls: Call[] = MARKETS.flatMap((m) => [
    { to: EXTERNAL.morpho, abi: MORPHO_ABI as Abi, fn: "market", args: [m.id] },
    { to: params.get(m.id)![2], abi: ORACLE_ABI as Abi, fn: "price" },
  ]);
  const poolKeys = deployed ? ASSETS.filter((a) => CONTRACTS.pools[a.key]) : [];
  for (const a of poolKeys)
    calls.push(
      { to: CONTRACTS.pools[a.key], abi: POOL_ABI, fn: "nonce" },
      { to: CONTRACTS.vault, abi: VAULT_ABI, fn: "approvedCount", args: [a.address] },
      { to: a.address, abi: ERC20_ABI, fn: "balanceOf", args: [CONTRACTS.pools[a.key]] },
      { to: CONTRACTS.vault, abi: VAULT_ABI, fn: "depositCap", args: [a.address] },
    );
  if (deployed) calls.push({ to: CONTRACTS.vault, abi: VAULT_ABI, fn: "setSize" }, { to: CONTRACTS.vault, abi: VAULT_ABI, fn: "lastPublishedAt" }, { to: CONTRACTS.timelock, abi: TIMELOCK_ABI, fn: "getMinDelay" });
  const [head, r] = await Promise.all([rpcBatch<string>([{ method: "eth_blockNumber", params: [] }]), readBatch(calls)]);
  if (!head[0]) throw new Error("No block number.");

  const states = MARKETS.map((_, i) => r[i * 2] as State | null);
  if (states.every((s) => !s)) throw new Error("Markets could not be read.");
  const rates = await readBatch(
    MARKETS.map((m, i) => {
      const p = params.get(m.id)!;
      const s = states[i] ?? ([0n, 0n, 0n, 0n, 0n, 0n] as const);
      return {
        to: EXTERNAL.irm,
        abi: IRM_ABI as Abi,
        fn: "borrowRateView",
        args: [
          { loanToken: p[0], collateralToken: p[1], oracle: p[2], irm: p[3], lltv: p[4] },
          { totalSupplyAssets: s[0], totalSupplyShares: s[1], totalBorrowAssets: s[2], totalBorrowShares: s[3], lastUpdate: s[4], fee: s[5] },
        ],
      };
    }),
  ).catch(() => MARKETS.map(() => null));

  const markets: MarketRow[] = MARKETS.map((m, i) => {
    const s = states[i];
    const price = r[i * 2 + 1] as bigint | null;
    const rate = rates[i] as bigint | null;
    return {
      key: m.key,
      symbol: assetBy(m.key)!.symbol,
      id: m.id,
      lltv: m.lltv,
      oracle: params.get(m.id)![2],
      // Oracle scale: 36 + loan decimals - collateral decimals = 24, so price / 1e24 is USDG per whole token.
      price: price === null ? null : Number(price) / 1e24,
      supplied: s ? Number(s[0]) / 1e6 : null,
      borrowed: s ? Number(s[2]) / 1e6 : null,
      available: s ? Number(s[0] - s[2]) / 1e6 : null,
      borrowRate: rate === null ? null : Math.expm1((Number(rate) / 1e18) * YEAR),
    };
  });
  const base = MARKETS.length * 2;
  const pools: PoolRow[] = ASSETS.map((a) => {
    const k = poolKeys.indexOf(a);
    const at = (j: number) => (k < 0 ? null : (r[base + k * 4 + j] as bigint | null));
    return {
      key: a.key,
      symbol: a.symbol,
      pool: k < 0 ? "" : CONTRACTS.pools[a.key],
      notes: at(0) === null ? null : Number(at(0)),
      approved: at(1) === null ? null : Number(at(1)),
      held: at(2)?.toString() ?? null,
      cap: (at(3) ?? a.cap).toString(),
    };
  });
  const tail = base + poolKeys.length * 4;
  return {
    block: Number(BigInt(head[0])),
    readAt: Date.now(),
    deployed,
    markets,
    pools,
    setSize: deployed && r[tail] !== null ? Number(r[tail]) : null,
    lastPublishedAt: deployed && r[tail + 1] !== null ? Number(r[tail + 1]) : null,
    settingsDelay: deployed && r[tail + 2] !== null ? Number(r[tail + 2]) : null,
  };
}

const g = globalThis as typeof globalThis & { __nmSnap?: { good: Snapshot | null; triedAt: number; busy: Promise<Snapshot> | null } };
const C = (g.__nmSnap ??= { good: null, triedAt: 0, busy: null });

/** Latest snapshot, or null when the chain has never answered. Waits at most `wait` ms for a first answer. */
export async function getSnapshot(wait = 4_000): Promise<Snapshot | null> {
  const fresh = C.good && Date.now() - C.good.readAt < CACHE_MS;
  // After a failed try, wait 5 s before the next one.
  if (!fresh && !C.busy && Date.now() - C.triedAt > 5_000) {
    C.triedAt = Date.now();
    C.busy = load()
      .then((s) => (C.good = s))
      .finally(() => (C.busy = null));
    C.busy.catch(() => undefined);
  }
  if (fresh || (C.good && C.busy)) return C.good;
  if (!C.busy) return C.good;
  return Promise.race([C.busy.catch(() => C.good), new Promise<Snapshot | null>((r) => setTimeout(() => r(C.good), wait))]);
}
