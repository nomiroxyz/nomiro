// The two keeper programs against a local fork, with real proofs: what the relayer refuses to pay for, and which loan notes the
// publisher holds when money from outside got into a loan. Uses anvil's public dev accounts; refuses anything not on this machine.
//   NEXT_PUBLIC_DEPLOYMENT='{...}' NEXT_PUBLIC_ROBINHOOD_RPC_URL=http://127.0.0.1:7341 ROBINHOOD_RPC_URL=http://127.0.0.1:7341 \\
//     npx tsx --conditions=react-server scripts/e2e-keeper.mts [relayer program]
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { groth16 } from "snarkjs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, type Abi, type Hex, type LocalAccount } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { assetBy, ASSETS, CONTRACTS, EXTERNAL, MARKETS } from "../src/config/contracts.ts";
import { ERC20_ABI, MORPHO_ABI, POOL_ABI, VAULT_ABI } from "../src/lib/abi.ts";
import { depositSecrets, flowSecrets, keysFrom, newSeed, nullifierHashOf, oneTimeAccount, precommitmentOf } from "../src/lib/notes/crypto.ts";
import { scan, type Events, type Note } from "../src/lib/notes/scan.ts";
import { ALL, closeCall, contextFor, encodeClose, encodeOpen, encodeRelease, openCall, releaseCall, session, signAuthorization, signIntent, withdrawInputs } from "../src/lib/notes/steps.ts";
import { getEvents } from "../src/lib/server/events.ts";

const rpc = process.env.ROBINHOOD_RPC_URL ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(rpc)) throw new Error("local RPC only");
const program = process.argv[2] ?? "keeper/relayer.mts";
const MN = "test test test test test test test test test test test junk";
const acc = (i: number) => mnemonicToAccount(MN, { addressIndex: i });
const chain = { id: 4663, name: "anvil-4663", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } };
const pub = createPublicClient({ chain, transport: http(rpc, { timeout: 90_000 }), pollingInterval: 100 });
const raw = (method: string, params: unknown[]) => pub.request({ method, params } as never);
const flows = CONTRACTS.flows as Hex;
const vault = CONTRACTS.vault as Hex;
const nvda = assetBy("nvda")!;
const usdg = assetBy("usdg")!;
const market = MARKETS.find((m) => m.key === "nvda")!;
const ONE = 10n ** 18n;
const params = { loanToken: usdg.address, collateralToken: nvda.address, oracle: market.oracle, irm: EXTERNAL.irm, lltv: 625n * 10n ** 15n };
const MP = "struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }";
const MORE = parseAbi([MP, "function supplyCollateral(MarketParams m, uint256 assets, address onBehalf, bytes data)", "function withdrawCollateral(MarketParams m, uint256 assets, address onBehalf, address receiver)", "function liquidate(MarketParams m, address borrower, uint256 seizedAssets, uint256 repaidShares, bytes data) returns (uint256, uint256)", "function setAuthorizationWithSig((address authorizer, address authorized, bool isAuthorized, uint256 nonce, uint256 deadline) authorization, (uint8 v, bytes32 r, bytes32 s) signature)"]);

let passed = 0;
const failed: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  if (ok) passed++;
  else failed.push(name);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

async function tx(who: LocalAccount, to: string, data: Hex) {
  // 20% above the estimate, like the site and the relayer: the pool tree can need a little more than the estimate says.
  const gas = ((await pub.estimateGas({ account: who, to: to as Hex, data })) * 12n) / 10n;
  const hash = await createWalletClient({ account: who, chain, transport: http(rpc) }).sendTransaction({ to: to as Hex, data, gas });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error("a test transaction failed");
  return r;
}
const call = (who: LocalAccount, to: string, abi: Abi | readonly unknown[], functionName: string, args: unknown[]) => tx(who, to, encodeFunctionData({ abi, functionName, args } as never));
const position = (who: string) => pub.readContract({ address: EXTERNAL.morpho, abi: MORPHO_ABI, functionName: "position", args: [market.id, who as Hex] });
const nonce = (who: Hex) => pub.readContract({ address: EXTERNAL.morpho, abi: MORPHO_ABI, functionName: "nonce", args: [who] });
const held = (who: Hex) => pub.readContract({ address: usdg.address, abi: ERC20_ABI, functionName: "balanceOf", args: [who] });

// ---- notes of one visitor
const keys = keysFrom(newSeed());
const scopes = await Promise.all(ASSETS.map(async (a) => ({ key: a.key, scope: await pub.readContract({ address: CONTRACTS.pools[a.key] as Hex, abi: POOL_ABI, functionName: "SCOPE" }) })));
const scopeOf = (k: string) => scopes.find((s) => s.key === k)!.scope;
const used: Record<string, number> = {};
const secretFor = (kind: "deposit" | "flow", origin: string, key: string) => {
  const id = `${origin.toLowerCase()}:${key}`;
  const i = (used[id] = (used[id] ?? -1) + 1);
  return precommitmentOf((kind === "deposit" ? depositSecrets : flowSecrets)(keys, origin.toLowerCase(), scopeOf(key), i));
};
async function look() {
  const head = Number(await pub.getBlockNumber());
  let e = await getEvents();
  while (e.block < head) {
    await new Promise((r) => setTimeout(r, 300));
    e = await getEvents();
  }
  return { e: e as Events & { loans: [string, string, number][] }, s: scan(keys, e, scopes, e.loans.map((l) => l[1])) };
}
const noteAt = async (pick: (n: Note) => boolean) => {
  const { e, s } = await look();
  const n = s.notes.filter(pick).sort((x, y) => (x.value < y.value ? -1 : 1))[0]; // the smallest that fits
  if (!n) throw new Error("a note is missing");
  return { e, n };
};
const deposit = async (key: string, v: bigint) => {
  const a = assetBy(key)!;
  await call(acc(0), a.address, ERC20_ABI, "approve", [vault, v]);
  await call(acc(0), vault, VAULT_ABI, "deposit", [a.address, v, secretFor("deposit", acc(0).address, key)]);
};
const prove = async (n: Note, v: bigint, data: Hex, e: Events) => {
  const inputs = withdrawInputs(keys, n, v, contextFor(data, scopeOf(n.asset)), e.leaves[n.asset].map(BigInt), e.approved.map(BigInt));
  const r = await groth16.fullProve(inputs, "public/circuits/withdraw.wasm", "public/circuits/withdraw.zkey");
  return { ...r.proof, publicSignals: r.publicSignals };
};
const deadline = async () => (await pub.getBlock()).timestamp + 100_000n;

type Open = { j: number; collateral: bigint; borrow: bigint };
async function openLoan({ j, collateral, borrow }: Open) {
  const who = oneTimeAccount(keys, j);
  const { e, n } = await noteAt((x) => x.asset === "nvda" && x.approved && x.value >= collateral && x.origin.toLowerCase() === acc(0).address.toLowerCase());
  const end = await deadline();
  const authNonce = await nonce(who.address);
  const data = encodeOpen({ marketId: market.id, oneTime: who.address, borrowAssets: borrow, minHealth: 0n, outPrecommitment: borrow ? secretFor("flow", who.address, "usdg") : 1n, outExit: acc(3).address, relayFeeCollateral: 0n, relayFeeUsdg: 0n, deadline: end, authNonce, keepAuthorization: false });
  const g = await prove(n, collateral, data, e);
  await tx(acc(2), flows, openCall(data, g, await signIntent(who, "open", data, nullifierHashOf(n.secrets)), await session(who, authNonce, end, false)));
  return who;
}
async function buildClose(j: number, o: { spend: bigint; repay: bigint; collateral: bigint; feeUsdg: bigint; feeCollateral: bigint }) {
  const who = oneTimeAccount(keys, j);
  const { e, n } = await noteAt((x) => x.asset === "usdg" && x.approved && x.value >= o.spend);
  const end = await deadline();
  const authNonce = await nonce(who.address);
  const data = encodeClose({ marketId: market.id, oneTime: who.address, repayAssets: o.repay, collateralAssets: o.collateral, minHealth: 0n, collateralPrecommitment: secretFor("flow", who.address, "nvda"), collateralExit: acc(3).address, changePrecommitment: secretFor("flow", who.address, "usdg"), changeExit: acc(3).address, relayFeeUsdg: o.feeUsdg, relayFeeCollateral: o.feeCollateral, deadline: end, authNonce, keepAuthorization: false });
  const g = await prove(n, o.spend, data, e);
  return closeCall(data, g, await signIntent(who, "close", data, nullifierHashOf(n.secrets)), await session(who, authNonce, end, false));
}
async function release(j: number, assets: bigint) {
  const who = oneTimeAccount(keys, j);
  const end = await deadline();
  const authNonce = await nonce(who.address);
  const d = { marketId: market.id, oneTime: who.address, collateralAssets: assets, minHealth: 0n, outPrecommitment: secretFor("flow", who.address, "nvda"), outExit: acc(3).address, relayFeeCollateral: 0n, deadline: end, authNonce, keepAuthorization: false };
  await tx(acc(2), flows, releaseCall(d, await signIntent(who, "release", encodeRelease(d), 0n), await session(who, authNonce, end, false)));
}
const outside = async (j: number, v: bigint) => {
  await call(acc(1), nvda.address, ERC20_ABI, "approve", [EXTERNAL.morpho, v]);
  await call(acc(1), EXTERNAL.morpho, MORE, "supplyCollateral", [params, v, oneTimeAccount(keys, j).address, "0x"]);
};
const takeDirectly = async (j: number, v: bigint) => {
  const who = oneTimeAccount(keys, j);
  await raw("anvil_setBalance", [who.address, "0xde0b6b3a7640000"]);
  await call(who, EXTERNAL.morpho, MORE, "withdrawCollateral", [params, v, who.address, who.address]);
};

// ---- programs
const keyFile = (i: number, n: string) => {
  const f = join(tmpdir(), `nomiro-keeper-${n}-${process.pid}`);
  writeFileSync(f, `0x${Buffer.from(acc(i).getHdKey().privateKey!).toString("hex")}`, { mode: 0o600 });
  return f;
};
const list = join(tmpdir(), `nomiro-keeper-list-${process.pid}`);
const reviewed = join(tmpdir(), `nomiro-keeper-reviewed-${process.pid}`);
writeFileSync(list, "# nobody\n");
writeFileSync(reviewed, "");
const env = { ...process.env, RELAYER_KEY_FILE: keyFile(4, "relayer"), PUBLISHER_KEY_FILE: keyFile(6, "publisher"), SCREENING_FILE: list, REVIEWED_FILE: reviewed, RELAYER_PORT: "7342" };
const publish = (url = rpc, send = true, check = "") =>
  new Promise<string>((done) => {
    const c = spawn("node", ["--import", "tsx", "keeper/publisher.mts", ...(send ? ["--send"] : [])], { env: { ...env, ROBINHOOD_RPC_URL: url, CHECK_RPC_URL: check } });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    c.on("close", () => done(out));
  });
const wait = async () => {
  await raw("evm_increaseTime", [601]);
  await raw("evm_mine", []);
};
let relayer: ChildProcess | null = null;
let looping: ChildProcess | null = null;
let relayLog = "";
const post = async (data: Hex) => {
  const r = await fetch("http://127.0.0.1:7342/send", { method: "POST", body: JSON.stringify({ data }) });
  return (await r.json()) as { hash?: Hex; error?: string };
};

/** A provider that fails on Morpho's events, pretends there are none, or leaves out those that NomiroFlows did not cause. */
let fault: "error" | "drop" | "outside" = "error";
const proxy = createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const one = (q: { id: number; method: string; params: { address?: string }[] }) => q.method === "eth_getLogs" && String(q.params[0].address).toLowerCase() === EXTERNAL.morpho.toLowerCase();
  const q = JSON.parse(body);
  res.setHeader("content-type", "application/json");
  if (!Array.isArray(q) && one(q) && fault === "outside") {
    const r = (await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body })).json()) as { result?: unknown[] };
    if (!r.result) return res.end(JSON.stringify(r)); // an error of the real provider, e.g. too many requests
    return res.end(JSON.stringify({ ...r, result: r.result.filter((l) => JSON.stringify(l).toLowerCase().includes(flows.slice(2).toLowerCase())) }));
  }
  if (!Array.isArray(q) && one(q)) return res.end(JSON.stringify(fault === "drop" ? { jsonrpc: "2.0", id: q.id, result: [] } : { jsonrpc: "2.0", id: q.id, error: { code: -32000, message: "range not available" } }));
  res.end(await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body })).text());
}).listen(0, "127.0.0.1");

try {
  relayer = spawn("node", ["--import", "tsx", program, "--send"], { env });
  for (const s of [relayer.stdout!, relayer.stderr!]) s.on("data", (d) => (relayLog += d));
  for (let i = 0; i < 100 && !/relayer 0x/.test(relayLog); i++) await new Promise((r) => setTimeout(r, 200));

  for (let i = 0; i < 4; i++) await deposit("nvda", ONE);
  await deposit("nvda", (2n * ONE) / 100n);
  await deposit("usdg", 100_000_000n);
  await deposit("usdg", 100_000_000n);
  await deposit("usdg", 100_000_000n);
  await wait();
  check("public deposits are approved", /publishing 8 labels/.test(await publish()));

  // ------------------------------------------------------------------ relayer
  const R = acc(4).address;
  const sentBy = () => pub.getTransactionCount({ address: R });
  const quote = BigInt(Math.ceil(((await (await fetch("http://127.0.0.1:7342/quote")).json()) as { fees: { close: number } }).fees.close));
  await openLoan({ j: 0, collateral: ONE, borrow: 60_000_000n });
  let before = await sentBy();
  const free = await post(await buildClose(0, { spend: 10_000_000n, repay: 5_000_000n, collateral: 0n, feeUsdg: 0n, feeCollateral: ONE }));
  check("a close that promises collateral and takes none out is not sent", !free.hash && (await sentBy()) === before, free.error ?? "it was sent");

  const spent = await buildClose(0, { spend: 10_000_000n, repay: 5_000_000n, collateral: ONE / 10n, feeUsdg: 0n, feeCollateral: ONE / 20n });
  const ot = oneTimeAccount(keys, 0);
  const at = await nonce(ot.address);
  const end = await deadline();
  for (const on of [true, false]) await call(acc(1), EXTERNAL.morpho, MORE, "setAuthorizationWithSig", [{ authorizer: ot.address, authorized: flows, isAuthorized: on, nonce: at + (on ? 0n : 1n), deadline: end }, await signAuthorization(ot, on, at + (on ? 0n : 1n), end)]);
  before = await sentBy();
  const unpaid = await post(spent);
  check("a close whose Morpho signatures were used first is not sent for a collateral fee", !unpaid.hash && (await sentBy()) === before, unpaid.error ?? "it was sent");

  const fee = quote + quote / 10n;
  const good = await buildClose(0, { spend: 5_000_000n + fee, repay: 5_000_000n, collateral: 0n, feeUsdg: fee, feeCollateral: 0n });
  before = await sentBy();
  const had = await held(R);
  const twice = await Promise.all([post(good), post(good)]);
  const hashes = twice.filter((x) => x.hash);
  if (hashes[0]?.hash) await pub.waitForTransactionReceipt({ hash: hashes[0].hash });
  check("repaying alone, with a USDG fee, is sent and paid", (await held(R)) - had === fee, twice.map((x) => x.error ?? "sent").join(" / "));
  check("the same step handed in twice at once costs gas once", hashes.length === 1 && (await sentBy()) === before + 1);
  relayer.kill();
  if (process.argv[2]) throw new Error("only the relayer part was asked for");

  // ---------------------------------------------------------------- publisher
  // 1: withdrawn directly, filled up by a stranger, released
  await openLoan({ j: 1, collateral: ONE, borrow: 0n });
  await takeDirectly(1, ONE);
  await outside(1, ONE);
  await release(1, ALL);
  // 2: the same, then a loan against it, with a dust note
  await openLoan({ j: 2, collateral: ONE, borrow: 0n });
  await takeDirectly(2, ONE);
  await outside(2, ONE);
  await openLoan({ j: 2, collateral: ONE / 100n, borrow: 50_000_000n });
  // 0: an ordinary loan to which a stranger adds a lot of collateral, closed
  await outside(0, ONE);
  await tx(acc(2), flows, await buildClose(0, { spend: 60_000_000n, repay: 0n, collateral: ALL, feeUsdg: 0n, feeCollateral: 0n }));
  // 3: liquidated; the rest comes back before anyone else pays in
  await openLoan({ j: 3, collateral: ONE, borrow: 60_000_000n });
  const real = await pub.getCode({ address: market.oracle });
  const low = (70n * 10n ** 24n).toString(16).padStart(64, "0");
  await raw("anvil_setCode", [market.oracle, `0x7f${low}60005260206000f3`]);
  const victim = oneTimeAccount(keys, 3).address;
  await call(acc(1), usdg.address, ERC20_ABI, "approve", [EXTERNAL.morpho, 10n ** 12n]);
  await call(acc(1), EXTERNAL.morpho, MORE, "liquidate", [params, victim, ONE / 2n, 0n, "0x"]);
  await raw("anvil_setCode", [market.oracle, real]);

  await wait();
  const url = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
  for (const f of ["error", "drop"] as const) {
    fault = f;
    const out = await publish(url, false);
    check(f === "error" ? "events that cannot be read: every loan note is held" : "events silently left out: every loan note is held", (out.match(/could not be checked completely/g) ?? []).length === 6 && !/would publish/.test(out), `${(out.match(/ held /g) ?? []).length} held`);
  }
  fault = "outside";
  const cross = await publish(url, false, rpc);
  check("only the outside events left out: the second provider shows it, both refilled loans are held", (cross.match(/two providers returned different loan events/g) ?? []).length >= 2 && !/would publish [56] /.test(cross), cross.match(/would publish .*/)?.[0] ?? "nothing to publish");
  const dry = await publish(rpc, false);
  const line = (n: Note) => dry.split("\n").find((l) => l.includes(` ${n.label} `) || l.includes(` ${n.label} its`)) ?? "";
  const all = (await look()).s.notes;
  const of = (j: number, key: string) => all.filter((n) => n.loan === j && n.asset === key);
  check("direct withdrawal, refill, release: held, the supplier is named", of(1, "nvda").length === 1 && line(of(1, "nvda")[0]).includes(acc(1).address.toLowerCase()), line(of(1, "nvda")[0]).slice(25, 60));
  check("direct withdrawal, refill, loan: the USDG note is held", of(2, "usdg").length === 1 && /somebody else put collateral in/.test(line(of(2, "usdg")[0])));
  check("a stranger who only adds collateral, 1 NVDA here, holds nothing", [...of(0, "nvda"), ...of(0, "usdg")].every((n) => !line(n)), `${of(0, "nvda").length + of(0, "usdg").length} notes`);

  const first = await publish();
  check("the clean notes are approved", /publishing 4 labels/.test(first), first.match(/publishing .*/)?.[0]);
  // a partial release, then a stranger's refill, then the rest: the contract returns what came in, the publisher holds the last part
  await release(3, ONE / 10n);
  await outside(3, ONE / 2n);
  await tx(acc(2), flows, await buildClose(3, { spend: 60_000_000n, repay: 0n, collateral: ALL, feeUsdg: 0n, feeCollateral: 0n }));
  const back = (await look()).s.notes.filter((n) => n.loan === 3 && n.asset === "nvda");
  check("after a liquidation only what was left becomes notes, the refill stays outside", back.length === 2 && back[0].value + back[1].value === ONE / 2n && (await position(victim))[2] === ONE / 2n);

  // the operator looks at a held note and writes down why it may pass
  const [a, b] = [of(1, "nvda")[0].label, of(2, "usdg")[0].label];
  writeFileSync(list, `${acc(1).address}\n`);
  await wait();
  const listed = await publish(rpc, false);
  check("a held note says when its payer is on the screening list", /on the screening list/.test(listed.split("\n").find((l) => l.includes(`${a}`)) ?? ""));
  writeFileSync(reviewed, `${a}\n`);
  check("a label without a reason approves nothing", /neither "label reason"/.test(await publish(rpc, false)));
  writeFileSync(reviewed, `${a} own second wallet, seen by the team\n`);
  check("a review does not pass the screening list", !/released/.test(await publish(rpc, false)));
  writeFileSync(reviewed, `${a} own second wallet, seen by the team\n${a} override ${acc(1).address} listed by mistake\n`);
  check("with an entry for that address it does, and both reasons are logged", /released by the operator \d+ reason: own second wallet.*override 0x[0-9a-f]{40}: listed by mistake/.test(await publish()));
  const now = (await look()).s.notes;
  const ok = (label: bigint) => now.find((n) => n.label === label)!.approved;
  check("a note the operator reviewed is approved, the other one still waits", ok(a) && !ok(b));
  const three = now.filter((n) => n.loan === 3 && n.asset === "nvda");
  check("after the liquidation: the note made before the stranger paid in is approved, the one after it waits", three.filter((n) => n.approved).map((n) => n.value).join() === String(ONE / 10n) && three.length === 2);


  // blocks the publisher has already read disappear
  const snap = await raw("evm_snapshot", []);
  await deposit("usdg", 1_000_000n);
  const loopLog = { text: "" };
  looping = spawn("node", ["--import", "tsx", "keeper/publisher.mts", "--loop"], { env });
  for (const o of [looping.stdout!, looping.stderr!]) o.on("data", (d) => (loopLog.text += d));
  const until = async (re: RegExp, s: number) => {
    for (let i = 0; i < s * 5 && !re.test(loopLog.text); i++) await new Promise((r) => setTimeout(r, 200));
    return re.test(loopLog.text);
  };
  await until(/would publish|next publication|nothing to approve/, 60);
  await raw("evm_revert", [snap]);
  await raw("anvil_mine", ["0x10"]);
  check("after a reorganisation the publisher forgets what it read and starts again", await until(/reorganised since the last look/, 60));
} catch (e) {
  if (!/only the relayer part/.test((e as Error).message)) {
    failed.push(`stopped: ${(e as Error).message.split("\n")[0]}`);
    console.log("STOPPED", (e as Error).stack?.slice(0, 900), relayLog.slice(-500));
  }
} finally {
  relayer?.kill();
  looping?.kill();
  proxy.close();
  for (const f of [env.RELAYER_KEY_FILE, env.PUBLISHER_KEY_FILE, list, reviewed]) rmSync(f, { force: true });
}
console.log(`\n${passed} checks passed, ${failed.length} failed`);
for (const f of failed) console.log("  -", f);
process.exit(failed.length ? 1 : 0);
