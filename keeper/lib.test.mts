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
const { accountFrom, choose, feeFor, parseList, parseStep, payUsd6 } = await import("./lib.mts");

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

test("screening holds flagged payers, never a loan note, and keeps the order", () => {
  const n = (label: string, origin: string, fromFlows = false) => ({ asset: "a", label, origin, fromFlows, block: 1 });
  const flagged = parseList(`# list\n${X}\n`);
  const r = choose([n("1", "0x1"), n("2", X.toLowerCase()), n("3", X, true), n("4", "0x4")], flagged, 2);
  assert.deepEqual([r.ok.map((x) => x.label), r.held.map((x) => x.label), r.left], [["1", "3"], ["2"], 1]);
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
