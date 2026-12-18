import { readFileSync, statSync } from "node:fs";
import { decodeAbiParameters, decodeFunctionData, decodeFunctionResult, encodeFunctionData, hexToBigInt, parseAbi, type Hex } from "viem";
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
export const GAS: Record<Step, bigint> = { open: 1_250_000n, close: 1_400_000n, release: 700_000n, cashOut: 600_000n };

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

/**
 * What a step certainly pays its sender when it lands, read from the bytes the proof binds. Throws when it is not one of the four
 * steps. A close pays a collateral fee only when it takes collateral out, and it skips that part without failing when there is
 * none or when its Morpho signatures were used first. So that fee never counts; a close is paid in USDG.
 */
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
    collateral(d[0]); // refuses an unknown market
    return { step: "close", marketId: d[0], deadline: d[11], pays: [{ asset: "usdg", amount: d[9] }] };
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

/** The part of the promised pay that a trial run of the exact call really brought to the sender. */
export function seenPay(p: Parsed, gains: Map<string, bigint>): Parsed {
  const least = (a: bigint, b: bigint) => (a < b ? a : b);
  return { ...p, pays: p.pays.map(({ asset, amount }) => ({ asset, amount: least(amount, gains.get(asset) ?? 0n) })) };
}

const TRIAL = parseAbi(["struct Call { address target; bool allowFailure; bytes callData; }", "struct Out { bool success; bytes returnData; }", "function aggregate3(Call[] calls) payable returns (Out[])", "function balanceOf(address) view returns (uint256)"]);
/**
 * One read-only call that runs a step exactly as `sender` would and reads the sender's token balances before and after. It puts
 * Multicall3's code at the sender's own address for this call only, so the step sees the real sender. Nothing is sent.
 */
export function trialCall(sender: Hex, flows: Hex, data: Hex, assets: string[]): Hex {
  const look = assets.map((a) => ({ target: assetBy(a)!.address as Hex, allowFailure: false, callData: encodeFunctionData({ abi: TRIAL, functionName: "balanceOf", args: [sender] }) }));
  return encodeFunctionData({ abi: TRIAL, functionName: "aggregate3", args: [[...look, { target: flows, allowFailure: false, callData: data }, ...look]] });
}
export function trialGains(result: Hex, assets: string[]): Map<string, bigint> {
  const out = decodeFunctionResult({ abi: TRIAL, functionName: "aggregate3", data: result });
  if (out.length !== assets.length * 2 + 1 || !out[assets.length].success) throw new Error("The trial run did not finish.");
  const at = (i: number) => decodeFunctionResult({ abi: TRIAL, functionName: "balanceOf", data: out[i].returnData });
  return new Map(assets.map((a, i) => [a, at(assets.length + 1 + i) - at(i)]));
}

export type Pending = { asset: string; label: string; origin: string; fromFlows: boolean; block: number };
/**
 * Which waiting notes to approve now, in the order they were made. A public deposit passes when the paying address is not on the
 * screening list. A loan note passes only when `clean` says so: its loan's events were read completely and nobody else paid into
 * the loan (see replay), or the operator let it through. A loan note without such a finding is held.
 */
export function choose(waiting: Pending[], flagged: Set<string>, clean: Set<string>, max = 64) {
  const ok: Pending[] = [];
  const held: Pending[] = [];
  for (const p of waiting) ((p.fromFlows ? clean.has(p.label) : !flagged.has(p.origin.toLowerCase())) ? ok : held).push(p);
  return { ok: ok.slice(0, max), held, left: Math.max(0, ok.length - max) };
}

/**
 * Money from outside NomiroFlows that is ignored, in total per loan position and asset: about one dollar or less at the prices of
 * December 2026. Without it anyone could hold up a stranger's notes with a worthless amount. More than this holds them.
 */
export const OUTSIDE_DUST: Record<string, bigint> = {
  usdg: 1_000_000n, // 1 USDG
  nvda: 5n * 10n ** 15n, // 0.005
  googl: 5n * 10n ** 15n, // 0.005
  spy: 10n ** 15n, // 0.001
  qqq: 10n ** 15n, // 0.001
};

/** One event in the life of the positions of one one-time address, with its place in the chain. `caller` is who called Morpho. */
export type Move = { block: number; index: number } & (
  | { kind: "supply"; id: string; caller: string; assets: bigint }
  | { kind: "withdraw"; id: string; caller: string; assets: bigint }
  | { kind: "borrow"; id: string; caller: string; assets: bigint; shares: bigint }
  | { kind: "repay"; id: string; caller: string; assets: bigint; shares: bigint }
  | { kind: "liquidate"; id: string; caller: string; seized: bigint; shares: bigint }
  | { kind: "opened"; id: string; collateral: bigint; borrowed: bigint }
  | { kind: "reduced"; id: string; repaid: bigint; out: bigint; change: bigint }
  | { kind: "note"; label: string; asset: string; value: bigint }
);
export type Place = { collateral: bigint; shares: bigint };
/** `paid`: what each outside payer put in, in base units, collateral and repaid debt apart. Filled only when the note is held. */
export type Paid = Map<string, { collateral: bigint; debt: bigint }>;
export type Verdict = { ok: boolean; why: string; asset: string; paid: Paid };

/**
 * Decides for each note that the loan steps of one one-time address made.
 *
 * Two sums per position (market and address), over its whole life up to the note. Either one above the dust limit holds that note
 * and every later one:
 *  - min(collateral others put in, collateral that left outside NomiroFlows by direct withdrawal or liquidation). The contract's
 *    `credit` is what came in through it less what it released. It can be wrong only by collateral that left without it, and only
 *    as far as outside collateral took its place. Without such an outflow a stranger's collateral cannot come out here or carry a
 *    loan here, so it holds nothing (invariant_creditIsWrongByTheOutflowAtMost in the contract tests);
 *  - debt that others repaid, because that frees collateral.
 * The sums only grow, so the order of events cannot change the result, and nothing tries to tell whose unit is whose.
 *
 * `complete` is false when a step of NomiroFlows does not find exactly its own Morpho events and notes before it, or when some are
 * left over. Then no verdict may be used. The caller also compares `places` with the chain.
 */
export function replay(moves: Move[], flows: string, assetOf: (marketId: string) => string, dust: Record<string, bigint> = OUTSIDE_DUST) {
  const fresh = () => ({ supply: 0n, borrow: 0n, repay: 0n, withdraw: 0n });
  type P = Place & { step: ReturnType<typeof fresh>; collateralIn: bigint; collateralOut: bigint; debtPaid: bigint; paid: Paid };
  const at = new Map<string, P>();
  const of = (id: string) => at.get(id) ?? at.set(id, { collateral: 0n, shares: 0n, step: fresh(), collateralIn: 0n, collateralOut: 0n, debtPaid: 0n, paid: new Map() }).get(id)!;
  const notes = new Map<string, Verdict>();
  let made: Extract<Move, { kind: "note" }>[] = [];
  let complete = true;
  for (const m of [...moves].sort((a, b) => a.block - b.block || a.index - b.index)) {
    if (m.kind === "note") {
      made.push(m);
      continue;
    }
    const p = of(m.id);
    const asset = assetOf(m.id);
    if (m.kind === "opened" || m.kind === "reduced") {
      const s = p.step;
      const sum = (key: string) => made.filter((n) => n.asset === key).reduce((t, n) => t + n.value, 0n);
      const [stock, usdg] = [sum(asset), sum("usdg")];
      const fits =
        m.kind === "opened"
          ? s.supply === m.collateral && s.borrow === m.borrowed && !s.repay && !s.withdraw && !stock && usdg <= m.borrowed && usdg > 0n === m.borrowed > 0n
          : s.repay === m.repaid && !s.supply && !s.borrow && s.withdraw >= m.out && s.withdraw > 0n === m.out > 0n && stock === m.out && usdg === m.change;
      if (!fits || made.some((n) => n.asset !== asset && n.asset !== "usdg")) complete = false;
      const why = [
        (p.collateralIn < p.collateralOut ? p.collateralIn : p.collateralOut) > (dust[asset] ?? 0n) ? "collateral left this loan directly and somebody else put collateral in" : "",
        p.debtPaid > (dust.usdg ?? 0n) ? "somebody else repaid debt of this loan" : "",
      ].filter(Boolean);
      for (const n of made) notes.set(n.label, { ok: !why.length, why: why.join(" and "), asset, paid: new Map(why.length ? [...p.paid].map(([who, x]) => [who, { ...x }]) : []) });
      made = [];
      p.step = fresh();
      continue;
    }
    if (m.kind === "supply") p.collateral += m.assets;
    else if (m.kind === "withdraw") p.collateral -= m.assets;
    else if (m.kind === "borrow") p.shares += m.shares;
    else if (m.kind === "repay") p.shares -= m.shares;
    else {
      p.collateral -= m.seized;
      p.collateralOut += m.seized;
      p.shares -= m.shares;
      continue;
    }
    if (m.caller.toLowerCase() === flows.toLowerCase()) p.step[m.kind] += m.assets;
    else if (m.kind === "withdraw") p.collateralOut += m.assets;
    else if (m.kind === "supply" || m.kind === "repay") {
      const who = p.paid.get(m.caller.toLowerCase()) ?? { collateral: 0n, debt: 0n };
      if (m.kind === "supply") [p.collateralIn, who.collateral] = [p.collateralIn + m.assets, who.collateral + m.assets];
      else [p.debtPaid, who.debt] = [p.debtPaid + m.assets, who.debt + m.assets];
      p.paid.set(m.caller.toLowerCase(), who);
    }
  }
  if (made.length || [...at.values()].some((p) => Object.values(p.step).some((v) => v !== 0n))) complete = false;
  return { notes, complete, places: new Map<string, Place>([...at].map(([id, p]) => [id, { collateral: p.collateral, shares: p.shares }])) };
}

/** True when two providers returned the same events: every field, in the same places. */
export function sameEvents(a: object[], b: object[]) {
  const text = (l: object[]) => l.map((m) => JSON.stringify(Object.entries(m).sort(([x], [y]) => (x < y ? -1 : 1)), (_, v) => (typeof v === "bigint" ? `${v}n` : typeof v === "string" ? v.toLowerCase() : v))).sort();
  return JSON.stringify(text(a)) === JSON.stringify(text(b));
}

/** Addresses from a screening list: a JSON array, or text with one address per line (# starts a comment). */
export function parseList(text: string) {
  const items = text.trim().startsWith("[") ? (JSON.parse(text) as unknown[]).map(String) : text.split("\n").map((l) => l.split("#")[0].trim()).filter(Boolean);
  const bad = items.find((x) => !/^0x[0-9a-fA-F]{40}$/.test(x));
  if (bad !== undefined) throw new Error(`Not an address in the screening list: ${bad.slice(0, 60)}`);
  return new Set(items.map((x) => x.toLowerCase()));
}
export type Review = { reason: string; overrides: Map<string, string> };
/**
 * The operator's decisions on held loan notes, one per line (# starts a comment):
 *   <label> <reason>                      lets the note through, unless an address on the screening list paid in
 *   <label> override <address> <reason>   in addition, for one such address
 */
export function parseReviewed(text: string) {
  const out = new Map<string, Review>();
  for (const line of text.split("\n").map((l) => l.split("#")[0].trim()).filter(Boolean)) {
    const over = /^(\d{1,78})\s+override\s+(0x[0-9a-fA-F]{40})\s+(\S.*)$/i.exec(line);
    const plain = /^(\d{1,78})\s+(?!override\b)(\S.*)$/i.exec(line);
    const label = (over ?? plain)?.[1];
    if (!label) throw new Error(`A line of the review file is neither "label reason" nor "label override address reason": ${line.slice(0, 60)}`);
    const r = out.get(label) ?? { reason: "", overrides: new Map() };
    if (over) r.overrides.set(over[2].toLowerCase(), over[3]);
    else r.reason = plain![2];
    out.set(label, r);
  }
  return out;
}

/** Addresses on the list that paid into the loan, when together they paid more than dust. Asked again with the current list each run. */
export function listedPayers(v: Verdict, flagged: Set<string>, dust: Record<string, bigint> = OUTSIDE_DUST) {
  const bad = [...v.paid].filter(([a]) => flagged.has(a));
  const sum = (k: "collateral" | "debt") => bad.reduce((t, [, x]) => t + x[k], 0n);
  return sum("collateral") > (dust[v.asset] ?? 0n) || sum("debt") > (dust.usdg ?? 0n) ? bad.map(([a]) => a) : [];
}
/** Whether the operator's entry lets a held loan note through now; `open` are listed payers without an entry of their own. */
export function released(v: Verdict, review: Review | undefined, flagged: Set<string>, dust?: Record<string, bigint>) {
  const open = listedPayers(v, flagged, dust).filter((a) => !review?.overrides.has(a));
  return { ok: Boolean(review?.reason) && !open.length, open };
}
export const toBig = (h: Hex) => hexToBigInt(h);
