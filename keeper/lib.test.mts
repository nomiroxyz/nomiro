import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Groth } from "../src/lib/notes/steps.ts";

// Contract addresses for this test only; they are read when the config loads, so it loads after this.
process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL = "http://127.0.0.1:1";
process.env.NEXT_PUBLIC_DEPLOYMENT = JSON.stringify({ flows: `0x${"f1".repeat(20)}`, vault: `0x${"a1".repeat(20)}` });
const { ASSETS, MARKETS } = await import("../src/config/contracts.ts");
const { cashOutCall, closeCall, encodeCashOut, encodeClose, encodeOpen, NO_SIG, openCall, releaseCall } = await import("../src/lib/notes/steps.ts");
const { accountFrom, choose, feeFor, parseReviewed, parseList, parseStep, payUsd6, OUTSIDE_DUST, released, replay, sameEvents, seenPay } = await import("./lib.mts");

const g: Groth = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["5", "6", "1"], publicSignals: ["1", "2", "3", "4", "5", "6", "7", "8"] };
const X = "0x00000000000000000000000000000000000A11cE" as const;
const s = { grant: NO_SIG, revoke: NO_SIG };
const common = { marketId: MARKETS[0].id, oneTime: X, minHealth: 0n, deadline: 99n, authNonce: 0n, keepAuthorization: false } as const;
const price = () => 100n * 10n ** 24n;

test("the relayer reads its pay from the bytes the proof binds, for each step", () => {
  const open = parseStep(openCall(encodeOpen({ ...common, borrowAssets: 1n, outPrecommitment: 1n, outExit: X, relayFeeCollateral: 10n ** 16n, relayFeeUsdg: 50_000n }), g, "0x", s));
  assert.deepEqual([open.step, open.deadline, payUsd6(open, price)], ["open", 99n, 1_050_000n]);
  const add = parseStep(openCall(encodeOpen({ ...common, borrowAssets: 0n, outPrecommitment: 1n, outExit: X, relayFeeCollateral: 0n, relayFeeUsdg: 50_000n }), g, "0x", s));
  assert.equal(payUsd6(add, price), 0n, "no USDG is paid when nothing is borrowed");
  const close = parseStep(closeCall(encodeClose({ ...common, repayAssets: 0n, collateralAssets: 1n, collateralPrecommitment: 1n, collateralExit: X, changePrecommitment: 1n, changeExit: X, relayFeeUsdg: 7n, relayFeeCollateral: 0n }), g, "0x", s));
  assert.deepEqual([close.step, close.deadline, payUsd6(close, price)], ["close", 99n, 7n]);
  const release = parseStep(releaseCall({ ...common, collateralAssets: 1n, outPrecommitment: 1n, outExit: X, relayFeeCollateral: 10n ** 16n }, "0x", s));
  assert.deepEqual([release.step, payUsd6(release, price)], ["release", 1_000_000n]);
  const cash = parseStep(cashOutCall(encodeCashOut({ recipient: X, relayFee: 9n, deadline: 99n }), g, ASSETS[0].address));
  assert.deepEqual([cash.step, payUsd6(cash, price)], ["cashOut", 9n]);
});

test("a close is never counted as paid in collateral, whatever it promises", () => {
  const d = { ...common, repayAssets: 0n, collateralPrecommitment: 1n, collateralExit: X, changePrecommitment: 1n, changeExit: X, relayFeeUsdg: 0n, relayFeeCollateral: 10n ** 18n };
  for (const collateralAssets of [0n, 2n ** 256n - 1n]) assert.equal(payUsd6(parseStep(closeCall(encodeClose({ ...d, collateralAssets }), g, "0x", s)), price), 0n);
  assert.equal(payUsd6(parseStep(closeCall(encodeClose({ ...d, collateralAssets: 0n, relayFeeUsdg: 50_000n }), g, "0x", s)), price), 50_000n, "repaying alone pays in USDG");
});

test("only pay that arrived in the trial run counts", () => {
  const open = parseStep(openCall(encodeOpen({ ...common, borrowAssets: 1n, outPrecommitment: 1n, outExit: X, relayFeeCollateral: 10n ** 16n, relayFeeUsdg: 50_000n }), g, "0x", s));
  assert.equal(payUsd6(seenPay(open, new Map()), price), 0n);
  assert.equal(payUsd6(seenPay(open, new Map([["usdg", 20_000n]])), price), 20_000n);
  assert.equal(payUsd6(seenPay(open, new Map([["usdg", 10n ** 12n], ["nvda", 10n ** 20n]])), price), 1_050_000n, "other income does not count");
  assert.equal(payUsd6(seenPay(open, new Map([["usdg", -5n]])), price), -5n);
});

test("a price that cannot be read counts as no pay", () => {
  const release = parseStep(releaseCall({ ...common, collateralAssets: 1n, outPrecommitment: 1n, outExit: X, relayFeeCollateral: 10n ** 18n }, "0x", s));
  assert.equal(payUsd6(release, () => null), 0n);
});

test("other calls and markets are refused", () => {
  assert.throws(() => parseStep("0x12345678"));
  assert.throws(() => parseStep(releaseCall({ ...common, marketId: `0x${"00".repeat(32)}`, collateralAssets: 1n, outPrecommitment: 1n, outExit: X, relayFeeCollateral: 1n }, "0x", s)));
});

test("fees cover the gas with 30% on top and never go below a cent", () => {
  // 1.25M gas at 0.1 gwei and $4,000: $0.50 cost, $0.65 asked.
  assert.equal(feeFor("open", 100_000_000n, 4_000n * 10n ** 8n), 650_000n);
  assert.equal(feeFor("open", 1n, 4_000n * 10n ** 8n), 10_000n);
});

test("screening holds flagged payers and every loan note without a clean replay, and keeps the order", () => {
  const n = (label: string, origin: string, fromFlows = false) => ({ asset: "a", label, origin, fromFlows, block: 1 });
  const flagged = parseList(`# list\n${X}\n`);
  const r = choose([n("1", "0x1"), n("2", X.toLowerCase()), n("3", X, true), n("4", "0x4"), n("5", "0x5", true)], flagged, new Set(["3"]), 2);
  assert.deepEqual([r.ok.map((x) => x.label), r.held.map((x) => x.label), r.left], [["1", "3"], ["2", "5"], 1]);
  assert.equal(parseList(`["${X}"]`).size, 1);
  assert.equal(parseList("").size, 0);
  assert.throws(() => parseList("nope"));
});

test("a key file others can read is refused", () => {
  const f = join(mkdtempSync(join(tmpdir(), "nm-")), "k");
  writeFileSync(f, `0x${"11".repeat(32)}\n`);
  chmodSync(f, 0o644);
  assert.throws(() => accountFrom(f, "K"), /chmod 600/);
  chmodSync(f, 0o600);
  assert.match(accountFrom(f, "K").address, /^0x/);
  assert.throws(() => accountFrom(undefined, "K"), /not set/);
});

test("a refusal of the contracts reaches the visitor in plain words", async () => {
  const { refusalWords } = await import("../src/lib/errors.ts");
  const { encodeErrorResult } = await import("viem");
  const { FLOWS_ABI } = await import("../src/lib/abi.ts");
  assert.match(refusalWords(encodeErrorResult({ abi: FLOWS_ABI, errorName: "AuthorizationSpent" }))!, /stronger setting/);
  assert.equal(refusalWords("0xdeadbeef"), null);
  assert.equal(refusalWords(undefined), null);
});

// ---- which loan notes wait for a person
const F = `0x${"f1".repeat(20)}`;
const BOB = "0x0000000000000000000000000000000000000b0b";
const ME = "0x00000000000000000000000000000000000000fe";
type M = Parameters<typeof replay>[0][number];
type Bare<T> = T extends unknown ? Omit<T, "block" | "index"> : never;
type B = Bare<M>;
const DUST = { nvda: 100n, usdg: 100n };
const inOrder = (l: B[]) => l.map((x, i) => ({ ...x, block: 1 + (i >> 2), index: i % 4 }) as M);
const life = (...m: (B | B[])[]) => replay(inOrder(m.flat()).reverse(), F, () => "nvda", DUST);
const supply = (caller: string, assets: bigint, id = "m"): B => ({ kind: "supply", id, caller, assets });
const take = (caller: string, assets: bigint, id = "m"): B => ({ kind: "withdraw", id, caller, assets });
const borrow = (caller: string, v: bigint, id = "m"): B => ({ kind: "borrow", id, caller, assets: v, shares: v });
const pay = (caller: string, v: bigint, id = "m"): B => ({ kind: "repay", id, caller, assets: v, shares: v });
const liquidate = (seized: bigint, shares: bigint): B => ({ kind: "liquidate", id: "m", caller: BOB, seized, shares });
const note = (label: string, asset: string, value: bigint): B => ({ kind: "note", label, asset, value });
/** The events of one whole step, in the order the contracts emit them. A tenth of the proceeds goes to fees. */
const open = (label: string, c: bigint, b = 0n, id = "m"): B[] => [supply(F, c, id), ...(b ? [borrow(F, b, id), note(label, "usdg", b - b / 10n)] : []), { kind: "opened", id, collateral: c, borrowed: b }];
const close = (label: string, repaid: bigint, out: bigint, change = 0n, id = "m"): B[] => [
  ...(repaid ? [pay(F, repaid, id)] : []),
  ...(out ? [take(F, out + 1n, id), note(`${label}-c`, "nvda", out)] : []),
  ...(change ? [note(`${label}-u`, "usdg", change)] : []),
  { kind: "reduced", id, repaid, out, change },
];
const oks = (r: ReturnType<typeof life>) => Object.fromEntries([...r.notes].map(([k, v]) => [k, v.ok]));

test("an ordinary loan passes from start to end, with a liquidation and a direct withdrawal too", () => {
  const r = life(open("a", 1_000n, 500n), open("b", 100n), close("c", 200n, 99n, 7n), liquidate(300n, 250n), take(ME, 100n), close("d", 50n, 599n));
  assert.deepEqual([r.complete, oks(r)], [true, { a: true, "c-c": true, "c-u": true, "d-c": true }]);
  assert.deepEqual(r.places.get("m"), { collateral: 0n, shares: 0n });
});

test("direct withdrawal, refill from outside, release: held, with the real payer named", () => {
  const r = life(open("", 1_000n), take(ME, 1_000n), supply(BOB, 1_000n), close("r", 0n, 999n));
  assert.deepEqual([r.notes.get("r-c")!.ok, [...r.notes.get("r-c")!.paid.keys()]], [false, [BOB]]);
});

test("the order of refill and withdrawal makes no difference", () => {
  const way = (...x: B[]) => oks(life(open("", 1_000n), x, close("r", 0n, 999n)));
  assert.deepEqual(way(take(ME, 1_000n), supply(BOB, 1_000n)), way(supply(BOB, 1_000n), take(ME, 1_000n)));
  assert.deepEqual(way(supply(BOB, 1_000n), liquidate(1_000n, 0n)), { "r-c": false });
  assert.deepEqual(way(liquidate(1_000n, 0n), supply(BOB, 1_000n)), { "r-c": false });
});

test("direct withdrawal, refill, then a loan against it: that note and all later ones of the position are held, other markets are not", () => {
  const r = life(open("", 1_000n), take(ME, 1_000n), supply(BOB, 1_000n), open("x", 10n, 500n), close("y", 500n, 9n, 3n), open("z", 1_000n, 500n, "other"));
  assert.deepEqual(oks(r), { x: false, "y-c": false, "y-u": false, z: true });
});

test("a partial release with debt left counts outside collateral like any other step", () => {
  const r = life(open("a", 1_000n, 400n), take(ME, 300n), supply(BOB, 300n), close("p", 0n, 199n));
  assert.deepEqual(oks(r), { a: true, "p-c": false });
});

test("a stranger who only adds collateral holds nothing, however much it is", () => {
  assert.deepEqual(oks(life(open("a", 1_000n, 500n), supply(BOB, 900_000n), open("b", 10n, 5n), close("c", 505n, 1_008n))), { a: true, b: true, "c-c": true });
});

test("the smaller of refill and outflow counts; dust holds nothing, and it adds up", () => {
  const way = (inn: bigint, out: bigint) => oks(life(open("", 1_000n), supply(BOB, inn), take(ME, out), close("r", 0n, 99n)))["r-c"];
  assert.deepEqual([way(900n, 100n), way(100n, 900n), way(101n, 900n), way(900n, 101n)], [true, true, false, false]);
  assert.deepEqual(oks(life(open("", 1_000n), take(ME, 60n), supply(BOB, 60n), close("b", 0n, 1n), take(ME, 41n), supply(BOB, 41n), close("c", 0n, 1n))), { "b-c": true, "c-c": false });
});

test("liquidation then refill is held; the liquidation alone is not", () => {
  const start = [...open("a", 1_000n, 500n), liquidate(500n, 400n)];
  assert.deepEqual(oks(life(start, close("c", 100n, 499n))), { a: true, "c-c": true });
  assert.deepEqual(oks(life(start, supply(BOB, 500n), close("c", 100n, 499n))), { a: true, "c-c": false });
});

test("debt repaid from outside counts as outside money", () => {
  assert.deepEqual(oks(life(open("a", 1_000n, 500n), pay(BOB, 500n), close("c", 0n, 999n))), { a: true, "c-c": false });
  assert.deepEqual(oks(life(open("a", 1_000n, 500n), pay(BOB, 100n), close("c", 400n, 999n))), { a: true, "c-c": true });
});

test("a review lets a held note through, but not past the screening list without an entry for that address", () => {
  const v = life(open("", 1_000n), take(ME, 1_000n), supply(BOB, 600n), supply(ME, 400n), close("r", 0n, 999n)).notes.get("r-c")!;
  const list = new Set([BOB.toLowerCase()]);
  const text = "# note\n12 friend of the owner\n13 override " + BOB + " cleared by counsel\n\n12 override " + BOB + " cleared by counsel # x\n14 own wallet\n";
  const file = parseReviewed(text);
  assert.deepEqual(released(v, file.get("14"), new Set(), DUST), { ok: true, open: [] });
  assert.deepEqual(released(v, file.get("14"), list, DUST), { ok: false, open: [BOB] }, "the list changed after the review");
  assert.deepEqual(released(v, file.get("12"), list, DUST), { ok: true, open: [] });
  assert.equal(released(v, file.get("13"), list, DUST).ok, false, "an override alone is not a review");
  assert.equal(released(v, undefined, new Set(), DUST).ok, false);
  assert.equal(released(v, file.get("12"), new Set([BOB, ME].map((x) => x.toLowerCase())), DUST).ok, false, "every listed payer needs one");
  const little = life(open("", 1_000n), take(ME, 1_000n), supply(BOB, 100n), supply(ME, 900n), close("r", 0n, 999n)).notes.get("r-c")!;
  assert.equal(released(little, file.get("14"), list, DUST).ok, true, "dust from a listed address is not material");
  for (const bad of ["12", "12 override", "12 override because", "12 override 0x12 reason", `12 override ${BOB}`]) assert.throws(() => parseReviewed(bad), /review file/, bad);
});

test("a public deposit of a listed address cannot be let through by anything", () => {
  const p = { asset: "a", label: "7", origin: BOB, fromFlows: false, block: 1 };
  assert.deepEqual(choose([p], new Set([BOB.toLowerCase()]), new Set(["7"])).ok, []);
});

test("a gap in the events is noticed: by the step it belongs to or by the end state", () => {
  const full = [...open("a", 1_000n, 500n), take(ME, 300n), supply(BOB, 300n), ...close("c", 500n, 999n, 4n)];
  const ref = life(full);
  assert.ok(ref.complete);
  const fits = (r: typeof ref) => r.complete && r.places.get("m")?.collateral === 0n && r.places.get("m")?.shares === 0n;
  assert.ok(fits(ref));
  full.forEach((x, i) => assert.ok(!fits(life(full.filter((_, k) => k !== i))), `without ${x.kind} ${i}`));
  // Not checked exactly: the size of the note from a loan, because fees come off it first. It must not exceed the loan, and no
  // decision uses it.
  const loose = (x: B) => x.kind === "note" && x.label === "a";
  full.filter((x) => !loose(x)).forEach((x) => {
    const i = full.indexOf(x);
    for (const f of ["assets", "value", "collateral", "borrowed", "repaid", "out", "change"]) if (f in x) assert.ok(!fits(life(full.map((y, k) => (k === i ? ({ ...y, [f]: (y as Record<string, unknown>)[f] as bigint + 1n } as B) : y)))), `${x.kind}.${f} changed`);
  });
  assert.ok(!life([take(F, 5n)]).complete && !life([note("x", "nvda", 5n)]).complete, "left over");
  // The limit: a direct withdrawal and an equal payment left out together. Only a second provider shows it (CHECK_RPC_URL).
  assert.ok(fits(life(full.filter((x) => !("caller" in x) || x.caller === F))));
});

test("two providers must agree on every field", () => {
  const all = inOrder([...open("a", 1_000n, 500n), take(ME, 300n), supply(BOB, 300n), liquidate(5n, 6n), ...close("c", 494n, 600n, 4n)]);
  assert.ok(sameEvents(all, [...all].reverse().map((x) => ({ ...x }))));
  assert.ok(!sameEvents(all, all.slice(1)) && !sameEvents(all, []));
  for (const [i, x] of all.entries())
    for (const f of Object.keys(x)) {
      const v = (x as Record<string, unknown>)[f];
      const other = typeof v === "bigint" ? v + 1n : typeof v === "number" ? v + 1 : `${v}0`;
      assert.ok(!sameEvents(all, all.map((y, k) => (k === i ? { ...y, [f]: other } : y))), `${x.kind}.${f}`);
    }
});

test("random lives in any order: held exactly when min(outside in, outflow) or outside repayment is above dust", () => {
  let x = 20_261_218;
  const rnd = (n: number) => (x = (x * 48_271) % 2_147_483_647) % n;
  const count = { ok: 0, held: 0 };
  for (let run = 0; run < 3_000; run++) {
    const dust = rnd(2) === 0; // half of the lives keep at least one of in and out, and the repayments, at dust
    const side = rnd(2); // which of the two
    const list: B[] = [];
    const expect = new Map<string, boolean>();
    let [coll, debt, inC, outC, inD] = [0n, 0n, 0n, 0n, 0n];
    const big = (max: bigint) => (max <= 0n ? 0n : 1n + (BigInt(rnd(1_000_000)) * max) / 1_000_000n);
    const good = () => (inC <= DUST.nvda || outC <= DUST.nvda) && inD <= DUST.usdg;
    const room = (v: bigint, had: bigint) => (v > DUST.nvda - had ? DUST.nvda - had : v);
    for (let k = 0; k < 2 + rnd(40); k++) {
      const label = `${run}.${k}`;
      const what = rnd(7);
      if (what === 0) {
        const [c, b] = [big(5_000n), rnd(2) ? 10n + big(900n) : 0n];
        list.push(...open(label, c, b));
        if (b) expect.set(label, good());
        [coll, debt] = [coll + c, debt + b];
      } else if (what === 1 || what === 2) {
        const [r, o, ch] = [rnd(2) ? big(debt - 1n) : 0n, coll > 3n && rnd(2) ? big(coll - 3n) : 0n, rnd(2) ? big(50n) : 0n];
        if (!r && !o && !ch) continue;
        list.push(...close(label, r, o, ch));
        if (o) expect.set(`${label}-c`, good());
        if (ch) expect.set(`${label}-u`, good());
        [coll, debt] = [coll - (o ? o + 1n : 0n), debt - r];
      } else if (what === 3 && coll > 1n) {
        const v = dust && side ? room(big(coll - 1n), outC) : big(coll - 1n);
        if (!v) continue;
        list.push(take(rnd(2) ? ME : BOB, v));
        [coll, outC] = [coll - v, outC + v];
      } else if (what === 4) {
        const v = dust && !side ? room(big(4_000n), inC) : big(4_000n);
        if (!v) continue;
        list.push(supply(rnd(2) ? ME : BOB, v));
        [coll, inC] = [coll + v, inC + v];
      } else if (what === 5) {
        const v = dust ? big((debt - 1n < DUST.usdg - inD ? debt : DUST.usdg - inD) - 1n) : big(debt - 1n);
        if (v > 0n) {
          list.push(pay(BOB, v));
          [debt, inD] = [debt - v, inD + v];
        } else if (rnd(2)) {
          list.push(borrow(ME, 25n));
          debt += 25n;
        }
      } else if (what === 6 && coll > 1n && debt > 1n) {
        const [c, d] = [dust && side ? room(big(coll - 1n), outC) : big(coll - 1n), big(debt - 1n)];
        list.push(liquidate(c, d));
        [coll, debt, outC] = [coll - c, debt - d, outC + c];
      }
    }
    const r = life(list);
    assert.ok(r.complete, `run ${run} complete`);
    assert.deepEqual(r.places.get("m") ?? { collateral: 0n, shares: 0n }, { collateral: coll, shares: debt }, `run ${run} end state`);
    assert.deepEqual(oks(r), Object.fromEntries(expect), `run ${run}`);
    if (dust) assert.ok([...expect.values()].every(Boolean), "nothing is held in the dust half");
    for (const v of expect.values()) count[v ? "ok" : "held"]++;
  }
  assert.ok(count.ok > 2_000 && count.held > 500, JSON.stringify(count));
});

test("every pool asset has a written dust limit, none above the smallest public deposit", () => {
  for (const a of ASSETS) assert.ok(OUTSIDE_DUST[a.key] > 0n && OUTSIDE_DUST[a.key] <= a.min, a.key);
});
