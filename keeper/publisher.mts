/*
 * Approves new deposits: adds their labels to the association set in NomiroVault.
 *
 *   npm run publisher                 one look, prints what it would do, sends nothing
 *   npm run publisher -- --send       sends
 *   npm run publisher -- --send --loop   keeps going, at most once every 10 minutes (the contract's own limit)
 *
 * Environment: ROBINHOOD_RPC_URL (https or wss endpoint), PUBLISHER_KEY_FILE (path, file mode 600), SCREENING_FILE (path, one
 * address per line or a JSON array; required, an empty file means "nothing is flagged" and is then the operator's statement).
 * REVIEWED_FILE (path, optional): held loan notes the operator has looked at and lets through, one per line: label and reason. When an
 * address on the screening list paid into the loan, that is not enough: it takes a second line, label, "override", that address and
 * the reason. Both files are read again on every run. A public deposit of a listed address can never be let through here.
 * CHECK_RPC_URL (optional, advised): a second, independent provider. Every event used here must be the same at both. A single
 * provider that leaves out a direct withdrawal together with an equal payment from outside cannot be caught in any other way.
 *
 * Loan notes: all Morpho events of the loan's one-time address are read and go through `replay` in lib.mts. Anything unread,
 * unmatched, different between the providers, different from the position on chain, or reorganised since it was read: nothing that
 * depends on it is approved.
 *
 * NomiroVault, NomiroFlows, the pools and Morpho Blue know each other through immutable values, so there is exactly one address of
 * each to read, for good. What can change by timelock is this publisher's key and the deposit caps. A new deployment would be a
 * new set of contracts with its own publisher run.
 *
 * The key can only add labels of real deposits. It cannot move funds, remove a label or stop anyone from leaving.
 */
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { ASSETS, CONTRACTS, EXTERNAL, isDeployed, MARKETS } from "../src/config/contracts.ts";
import { CHAIN } from "../src/config/brand.ts";
import { FLOWS_ABI, MORPHO_ABI, VAULT_ABI } from "../src/lib/abi.ts";
import { accountFrom, choose, parseList, parseReviewed, released, replay, sameEvents, type Move, type Pending, type Review, type Verdict } from "./lib.mts";

const send = process.argv.includes("--send");
const loop = process.argv.includes("--loop");
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

if (!isDeployed()) throw new Error("The contracts are not deployed (src/config/contracts.ts).");
const url = process.env.ROBINHOOD_RPC_URL || CHAIN.publicRpc;
const chain = defineChain({ id: CHAIN.id, name: CHAIN.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [url] } } });
const pub = createPublicClient({ chain, transport: http(url) });
const account = accountFrom(process.env.PUBLISHER_KEY_FILE, "PUBLISHER_KEY_FILE");
const listPath = process.env.SCREENING_FILE;
if (!listPath) throw new Error("SCREENING_FILE is not set. The publisher does not run without a screening list.");
const reviewedPath = process.env.REVIEWED_FILE;
const vault = CONTRACTS.vault as `0x${string}`;
const keyOf = new Map(ASSETS.map((a) => [a.address.toLowerCase(), a]));

const flows = CONTRACTS.flows as `0x${string}`;
const sender = createWalletClient({ account, chain, transport: http(url) });

const second = process.env.CHECK_RPC_URL ? createPublicClient({ chain, transport: http(process.env.CHECK_RPC_URL) }) : null;
type Client = typeof pub;

type Seen = { notes: Pending[]; approved: Set<string>; own: Map<string, Move[]>; morpho: Map<string, { next: bigint; moves: Move[] }>; next: bigint; head: { number: bigint; hash: string } | null };
const nothing = (): Seen => ({ notes: [], approved: new Set(), own: new Map(), morpho: new Map(), next: BigInt(CONTRACTS.fromBlock), head: null });
/** Everything read so far. Thrown away when a block it was read up to is no longer in the chain. */
let seen = nothing();

const place = (l: { blockNumber: bigint; logIndex: number }) => ({ block: Number(l.blockNumber), index: l.logIndex });

/** Asks both providers when there are two and accepts only the same answer, field by field. */
async function both<T extends object>(what: string, read: (c: Client) => Promise<T[]>): Promise<T[]> {
  const [a, b] = await Promise.all([read(pub), second ? read(second) : null]);
  if (b && !sameEvents(a, b)) throw new Error(`the two providers returned different ${what}`);
  return a;
}

async function sameChain() {
  if (!seen.head) return true;
  const { number, hash } = seen.head;
  const blocks = await Promise.all([pub, ...(second ? [second] : [])].map((c) => c.getBlock({ blockNumber: number })));
  return blocks.every((b) => b.hash === hash);
}

type Own = { made: Pending & { index: number; value: bigint } } | { done: string } | { oneTime: string; move: Move };
async function ownEvents(c: Client, fromBlock: bigint, toBlock: bigint): Promise<Own[]> {
  const q = { fromBlock, toBlock } as const;
  const [made, done, opened, reduced] = await Promise.all([
    c.getContractEvents({ ...q, address: vault, abi: VAULT_ABI, eventName: "NoteCreated" }),
    c.getContractEvents({ ...q, address: vault, abi: VAULT_ABI, eventName: "LabelApproved" }),
    c.getContractEvents({ ...q, address: flows, abi: FLOWS_ABI, eventName: "LoanOpened" }),
    c.getContractEvents({ ...q, address: flows, abi: FLOWS_ABI, eventName: "LoanReduced" }),
  ]);
  return [
    ...made.map((l) => ({ made: { ...place(l), asset: l.args.asset!, label: String(l.args.label), origin: l.args.origin!, fromFlows: l.args.fromFlows!, value: l.args.value! } })),
    ...done.map((l) => ({ done: String(l.args.label) })),
    ...opened.map((l) => ({ oneTime: l.args.oneTime!, move: { ...place(l), kind: "opened" as const, id: l.args.marketId!, collateral: l.args.collateral!, borrowed: l.args.borrowed! } })),
    ...reduced.map((l) => ({ oneTime: l.args.oneTime!, move: { ...place(l), kind: "reduced" as const, id: l.args.marketId!, repaid: l.args.repaid!, out: l.args.collateralOut!, change: l.args.change! } })),
  ];
}

const keep = (oneTime: string, m: Move) => seen.own.set(oneTime.toLowerCase(), [...(seen.own.get(oneTime.toLowerCase()) ?? []), m]);
let step = 50_000n;
async function read() {
  if (!(await sameChain())) {
    log("the chain was reorganised since the last look; reading everything again");
    seen = nothing();
  }
  const head = await pub.getBlock();
  while (seen.next <= head.number) {
    const to = seen.next + step - 1n > head.number ? head.number : seen.next + step - 1n;
    let got: Own[];
    try {
      got = await both("events of our contracts", (c) => ownEvents(c, seen.next, to));
    } catch (e) {
      if (step <= 500n || /two providers/.test((e as Error).message)) throw e;
      step /= 4n;
      continue;
    }
    for (const x of got) {
      if ("done" in x) seen.approved.add(x.done);
      else if ("move" in x) keep(x.oneTime, x.move);
      else {
        const { index, value, ...note } = x.made;
        seen.notes.push(note);
        if (note.fromFlows) keep(note.origin, { block: note.block, index, kind: "note", label: note.label, asset: keyOf.get(note.asset.toLowerCase())!.key, value });
      }
    }
    seen.next = to + 1n;
    step = step * 2n > 9_000_000n ? 9_000_000n : step * 2n;
  }
  seen.head = { number: head.number, hash: head.hash };
}

async function morphoEvents(c: Client, oneTime: `0x${string}`, fromBlock: bigint, toBlock: bigint): Promise<Move[]> {
  const q = { address: EXTERNAL.morpho, abi: MORPHO_ABI, fromBlock, toBlock } as const;
  const mine = { ...q, args: { onBehalf: oneTime } } as const;
  const [supplied, withdrawn, borrowed, repaid, liquidated] = await Promise.all([
    c.getContractEvents({ ...mine, eventName: "SupplyCollateral" }),
    c.getContractEvents({ ...mine, eventName: "WithdrawCollateral" }),
    c.getContractEvents({ ...mine, eventName: "Borrow" }),
    c.getContractEvents({ ...mine, eventName: "Repay" }),
    c.getContractEvents({ ...q, eventName: "Liquidate", args: { borrower: oneTime } }),
  ]);
  return [
    ...supplied.map((l) => ({ ...place(l), kind: "supply" as const, id: l.args.id!, caller: l.args.caller!, assets: l.args.assets! })),
    ...withdrawn.map((l) => ({ ...place(l), kind: "withdraw" as const, id: l.args.id!, caller: l.args.caller!, assets: l.args.assets! })),
    ...borrowed.map((l) => ({ ...place(l), kind: "borrow" as const, id: l.args.id!, caller: l.args.caller!, assets: l.args.assets!, shares: l.args.shares! })),
    ...repaid.map((l) => ({ ...place(l), kind: "repay" as const, id: l.args.id!, caller: l.args.caller!, assets: l.args.assets!, shares: l.args.shares! })),
    ...liquidated.map((l) => ({ ...place(l), kind: "liquidate" as const, id: l.args.id!, caller: l.args.caller!, seized: l.args.seizedAssets!, shares: l.args.repaidShares! + l.args.badDebtShares! })),
  ].filter((m) => MARKETS.some((x) => x.id === m.id));
}

/** One value per topic, so providers allow wide ranges. */
const SPAN = 9_999_999n;
async function judge(oneTime: `0x${string}`): Promise<Map<string, Verdict>> {
  const head = seen.head!.number;
  const h = seen.morpho.get(oneTime) ?? { next: BigInt(EXTERNAL.marketsFromBlock), moves: [] };
  seen.morpho.set(oneTime, h); // a failed range keeps what was read and continues there next time
  while (h.next <= head) {
    const to = h.next + SPAN > head ? head : h.next + SPAN;
    h.moves.push(...(await both("loan events", (c) => morphoEvents(c, oneTime, h.next, to))));
    h.next = to + 1n;
  }
  const r = replay([...h.moves, ...(seen.own.get(oneTime) ?? [])], flows, (id) => MARKETS.find((m) => m.id === id)!.key);
  const now = await pub.multicall({
    multicallAddress: EXTERNAL.multicall3,
    allowFailure: false,
    blockNumber: head,
    contracts: MARKETS.map((m) => ({ address: EXTERNAL.morpho, abi: MORPHO_ABI, functionName: "position", args: [m.id, oneTime] }) as const),
  });
  const fits = MARKETS.every((m, i) => (r.places.get(m.id)?.collateral ?? 0n) === now[i][2] && (r.places.get(m.id)?.shares ?? 0n) === now[i][1]);
  if (r.complete && fits) return r.notes;
  seen.morpho.delete(oneTime); // read again from the start next time
  throw new Error(r.complete ? "the events do not add up to the position on chain" : "the events of a loan step are missing or do not match it");
}

async function once() {
  await read();
  // The list is read again each time, so an update needs no restart.
  const flagged = parseList(readFileSync(listPath!, "utf8"));
  const reviewed = reviewedPath ? parseReviewed(readFileSync(reviewedPath, "utf8")) : new Map<string, Review>();
  const waiting = seen.notes.filter((n) => !seen.approved.has(n.label));
  const clean = new Set<string>();
  const why = new Map<string, string>();
  for (const a of new Set(waiting.filter((n) => n.fromFlows).map((n) => n.origin.toLowerCase() as `0x${string}`))) {
    const found = await judge(a).catch((e) => (e as Error).message?.split("\n")[0] || "unknown error");
    for (const n of waiting.filter((x) => x.fromFlows && x.origin.toLowerCase() === a)) {
      const v = typeof found === "string" ? null : found.get(n.label);
      if (!v) why.set(n.label, `its loan could not be checked completely (${typeof found === "string" ? found : "note not found"})`);
      else if (v.ok) clean.add(n.label);
      else {
        const who = `${v.why}: ${[...v.paid.keys()].map((x) => (flagged.has(x) ? `${x} (on the screening list)` : x)).join(", ")}`;
        const review = reviewed.get(n.label);
        const r = released(v, review, flagged);
        if (r.ok) {
          clean.add(n.label);
          log("released by the operator", n.label, `reason: ${review!.reason}; ${[...review!.overrides].map(([x, y]) => `override ${x}: ${y}; `).join("")}${who}`);
        } else why.set(n.label, `${who}; ${review && r.open.length ? `reviewed, but ${r.open.join(", ")} needs an override entry` : "waits for the operator"}`);
      }
    }
  }
  const { ok, held, left } = choose(waiting, flagged, clean);
  for (const h of held) log("held", keyOf.get(h.asset.toLowerCase())?.symbol, h.label, `${why.get(h.label) ?? "payer is on the screening list"}. The exit address can still take it out.`);
  if (!ok.length) return log("nothing to approve", `(${seen.approved.size} approved, ${held.length} held)`);
  const [last, who] = await Promise.all([pub.readContract({ address: vault, abi: VAULT_ABI, functionName: "lastPublishedAt" }), pub.readContract({ address: vault, abi: VAULT_ABI, functionName: "publisher" })]);
  if (who.toLowerCase() !== account.address.toLowerCase()) throw new Error(`The vault's publisher is ${who}, this key is ${account.address}.`);
  const wait = Number(last) + 600 - Number((await pub.getBlock()).timestamp);
  if (wait > 0) return log(`next publication possible in ${wait} s, ${ok.length} waiting`);
  const entries = ok.map((p) => ({ asset: p.asset as `0x${string}`, label: BigInt(p.label) }));
  const { request } = await pub.simulateContract({ account, address: vault, abi: VAULT_ABI, functionName: "publish", args: [entries] });
  log(send ? "publishing" : "would publish", entries.length, "labels", left ? `(${left} more later)` : "");
  if (!send) return;
  if (!(await sameChain())) throw new Error("the chain was reorganised while checking; nothing was published");
  const hash = await sender.writeContract(request);
  const r = await pub.waitForTransactionReceipt({ hash });
  log(r.status, hash, "gas", r.gasUsed);
}

for (;;) {
  try {
    await once();
  } catch (e) {
    log("failed:", (e as Error).message?.split("\n")[0]);
    if (!loop) process.exit(1);
  }
  if (!loop) break;
  await new Promise((r) => setTimeout(r, 30_000));
}
