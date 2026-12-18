import { readFileSync, statSync } from "node:fs";
import { decodeAbiParameters, decodeFunctionData, hexToBigInt, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { FLOWS_ABI } from "../src/lib/abi.ts";
import { assetBy, MARKETS } from "../src/config/contracts.ts";

/* Shared by the publisher and the relayer. Pure decisions first, so they are tested without a chain. */

/** Reads a private key from a file only its owner can read. The key itself never goes into an environment variable or a log. */
export function accountFrom(path: string | undefined, name: string) {
  if (!path) throw new Error(`${name} is not set (path of a file holding the private key).`);
  const st = statSync(path);
  if ((st.mode & 0o077) !== 0) throw new Error(`${path} can be read by others. Run: chmod 600 ${path}`);
  const key = readFileSync(path, "utf8").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${path} does not hold a private key (0x and 64 hex characters).`);
  return privateKeyToAccount(key as Hex);
}

export const STEPS = ["open", "close", "release", "cashOut"] as const;
export type Step = (typeof STEPS)[number];
/** Gas limits used for prices: the highest seen in the forge gas report, rounded up. */
export const GAS: Record<Step, bigint> = { open: 1_250_000n, close: 1_250_000n, release: 650_000n, cashOut: 600_000n };

/** Price of one step in millionths of a dollar: gas cost with 30% on top, at least one cent. */
export function feeFor(step: Step, gasPrice: bigint, ethUsd8: bigint, gas = GAS[step]) {
  const usd6 = (gas * gasPrice * ethUsd8 * 130n) / (100n * 10n ** 20n);
  return usd6 < 10_000n ? 10_000n : usd6;
}

const W = { type: "uint256" } as const;
const B = { type: "bytes32" } as const;
const A = { type: "address" } as const;
const OPEN = [B, A, W, W, W, A, W, W, W, W, { type: "bool" }] as const;
const CLOSE = [B, A, W, W, W, W, A, W, A, W, W, W, W, { type: "bool" }] as const;

export type Parsed = { step: Step; marketId: Hex | null; deadline: bigint; pays: { asset: string; amount: bigint }[] };

/** What a step pays its sender, read from the bytes the proof binds. Throws when it is not one of the four steps. */
export function parseStep(data: Hex): Parsed {
  const { functionName, args } = decodeFunctionData({ abi: FLOWS_ABI, data });
  const collateral = (id: Hex) => {
    const m = MARKETS.find((x) => x.id === id.toLowerCase());
    if (!m) throw new Error("Unknown market.");
    return m.key;
  };
  if (functionName === "release") {
    const d = (args as unknown as [{ marketId: Hex; relayFeeCollateral: bigint; deadline: bigint }])[0];
    return { step: "release", marketId: d.marketId, deadline: d.deadline, pays: [{ asset: collateral(d.marketId), amount: d.relayFeeCollateral }] };
  }
  const bytes = (args as unknown as [{ withdrawal: { data: Hex } }])[0].withdrawal.data;
  if (functionName === "open") {
    const d = decodeAbiParameters(OPEN, bytes);
    return { step: "open", marketId: d[0], deadline: d[8], pays: [{ asset: collateral(d[0]), amount: d[6] }, { asset: "usdg", amount: d[2] === 0n ? 0n : d[7] }] };
  }
  if (functionName === "close") {
    const d = decodeAbiParameters(CLOSE, bytes);
    return { step: "close", marketId: d[0], deadline: d[11], pays: [{ asset: "usdg", amount: d[9] }, { asset: collateral(d[0]), amount: d[10] }] };
  }
  if (functionName === "cashOut") {
    const d = decodeAbiParameters([A, W, W], bytes);
    const asset = assetBy((args as unknown as [unknown, string])[1]);
    if (!asset) throw new Error("Unknown asset.");
    return { step: "cashOut", marketId: null, deadline: d[2], pays: [{ asset: asset.key, amount: d[1] }] };
  }
  throw new Error("Not a step this relayer sends.");
}

/** Value of the sender's pay in millionths of a dollar. `price` is USDG per whole token at Morpho's 1e24 scale. */
export function payUsd6(p: Parsed, price: (assetKey: string) => bigint | null) {
  let sum = 0n;
  for (const { asset, amount } of p.pays) {
    if (amount === 0n) continue;
    if (asset === "usdg") sum += amount;
    else sum += (amount * (price(asset) ?? 0n)) / 10n ** 36n;
  }
  return sum;
}

export type Pending = { asset: string; label: string; origin: string; fromFlows: boolean; block: number };
/**
 * Which waiting deposits to approve now. Loan notes come from notes that were approved before, so they always pass. Public
 * deposits pass when the paying address is not on the screening list. Order stays the order of deposit.
 */
export function choose(waiting: Pending[], flagged: Set<string>, max = 64) {
  const ok: Pending[] = [];
  const held: Pending[] = [];
  for (const p of waiting) (p.fromFlows || !flagged.has(p.origin.toLowerCase()) ? ok : held).push(p);
  return { ok: ok.slice(0, max), held, left: Math.max(0, ok.length - max) };
}

/** Addresses from a screening list: a JSON array, or text with one address per line (# starts a comment). */
export function parseList(text: string) {
  const items = text.trim().startsWith("[") ? (JSON.parse(text) as unknown[]).map(String) : text.split("\n").map((l) => l.split("#")[0].trim()).filter(Boolean);
  const bad = items.find((x) => !/^0x[0-9a-fA-F]{40}$/.test(x));
  if (bad !== undefined) throw new Error(`Not an address in the screening list: ${bad.slice(0, 60)}`);
  return new Set(items.map((x) => x.toLowerCase()));
}
export const toBig = (h: Hex) => hexToBigInt(h);
