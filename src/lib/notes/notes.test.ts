import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, hexToBigInt, keccak256, type Hex } from "viem";
import { lock, parseBackup, unlock } from "./backup";
import { changeSecrets, commitmentOf, depositSecrets, exitAccount, FIELD, flowSecrets, keysFrom, newSeed, nullifierHashOf, oneTimeAccount, oneTimeKey, precommitmentOf, proofOf, treeOf, type Secrets } from "./crypto";
import { debtOf, healthOf, liquidationPrice, maxDebt, payoff, WAD } from "./loan";
import { GAP, isSeen, MAX_AHEAD, scan, type Events } from "./scan";
import { encodeOpen, withdrawInputs } from "./steps";

const SEED = `0x${"11".repeat(32)}` as Hex;
const K = keysFrom(SEED);
const ALICE = "0x00000000000000000000000000000000000A11cE";
const BOB = "0x0000000000000000000000000000000000000B0b";
const SCOPES = [{ key: "usdg", scope: 111n }, { key: "nvda", scope: 222n }];

/** A small copy of the chain: the same bookkeeping as the vault and the pools. */
function chain() {
  const e: Events = { block: 1, notes: [], leaves: { usdg: [], nvda: [] }, approved: [], spends: [], exits: [] };
  let nonce = 0;
  const note = (asset: string, origin: string, value: bigint, pre: bigint, flow = false, exit = origin) => {
    const label = hexToBigInt(keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }], [asset, BigInt(++nonce)]))) % FIELD;
    e.notes.push([asset, origin, exit, String(label), String(value), String(pre), flow ? 1 : 0, nonce, `0x${nonce}`]);
    return label;
  };
  const use = (asset: string, label: bigint, value: bigint, s: Secrets, out: bigint, n: number) => {
    const rest = changeSecrets(K, label, n);
    e.spends.push([asset, String(out), String(nullifierHashOf(s)), String(commitmentOf(value - out, label, rest)), "0x"]);
    return rest;
  };
  return { e, note, use };
}
const run = (e: Events) => scan(K, e, SCOPES);

test("a copy of my deposit that lands first is not mine, whatever its size", () => {
  for (const size of [1n, 5_000n, 10n ** 30n]) {
    const c = chain();
    const pre = precommitmentOf(depositSecrets(K, ALICE, 222n, 0));
    c.note("nvda", BOB, size, pre); // Bob read the pending deposit and was faster
    const mine = c.note("nvda", ALICE, 700n, pre);
    c.note("nvda", BOB, size, pre);
    const s = run(c.e);
    assert.equal(s.notes.length, 1);
    assert.equal(s.notes[0].label, mine);
    assert.equal(s.notes[0].value, 700n);
    assert.equal(s.copies, 2);
  }
});

test("while only the copy is on chain, nothing is offered: using it would burn the deposit that is still waiting", () => {
  const c = chain();
  const pre = precommitmentOf(depositSecrets(K, ALICE, 222n, 0));
  c.note("nvda", BOB, 10n ** 20n, pre);
  assert.deepEqual(run(c.e).notes, []);
  assert.ok(isSeen(c.e, pre));
  c.note("nvda", ALICE, 700n, pre);
  assert.equal(run(c.e).notes[0].value, 700n);
});

test("values of notes that share a nullifier are never added up", () => {
  const c = chain();
  const pre = precommitmentOf(depositSecrets(K, ALICE, 222n, 0));
  c.note("nvda", ALICE, 700n, pre);
  for (let i = 0; i < 5; i++) c.note("nvda", BOB, 700n, pre);
  const s = run(c.e);
  assert.equal(s.notes.reduce((a, n) => a + n.value, 0n), 700n);
  assert.equal(new Set(s.notes.map((n) => nullifierHashOf(n.secrets))).size, s.notes.length);
});

test("a loan note copied by a stranger's loan, or by a public deposit, stays mine only once", () => {
  const c = chain();
  const one = oneTimeAccount(K, 0).address;
  const pre = precommitmentOf(flowSecrets(K, one, 111n, 0));
  const exit = exitAccount(K, 0, 0, 0).address;
  c.note("usdg", BOB, 9_999n, pre, true, BOB);
  c.note("usdg", BOB, 1n, pre);
  const mine = c.note("usdg", one, 200n, pre, true, exit);
  const s = run(c.e);
  assert.deepEqual(s.notes.map((n) => [n.label, n.value, n.loan]), [[mine, 200n, 0]]);
  assert.deepEqual(s.notes[0].exitPath, [0, 0, 0]);
  assert.equal(s.copies, 2);
});

test("the same wallet and the same one-time address never share secrets across pools, kinds or indexes", () => {
  const seen = new Set<bigint>();
  let n = 0;
  for (const who of [ALICE, BOB]) for (const scope of [111n, 222n]) for (let i = 0; i < 4; i++) for (const f of [depositSecrets, flowSecrets]) {
    const s = f(K, who, scope, i);
    seen.add(s.nullifier).add(s.secret);
    n += 2;
  }
  assert.equal(seen.size, n);
});

test("partial uses are followed to the note that is left, and a spent one is gone", () => {
  const c = chain();
  const s0 = depositSecrets(K, ALICE, 222n, 0);
  const label = c.note("nvda", ALICE, 1000n, precommitmentOf(s0));
  const s1 = c.use("nvda", label, 1000n, s0, 300n, 1);
  let r = run(c.e);
  assert.equal(r.notes[0].value, 700n);
  assert.equal(r.notes[0].used, 1);
  assert.equal(r.notes[0].commitment, commitmentOf(700n, label, s1));
  c.use("nvda", label, 700n, s1, 700n, 2);
  r = run(c.e);
  assert.equal(r.notes.length, 0);
  assert.equal(r.gone, 1);
});

test("a note that left through the exit right is gone, its copy still is not offered", () => {
  const c = chain();
  const pre = precommitmentOf(depositSecrets(K, ALICE, 222n, 0));
  const label = c.note("nvda", ALICE, 1000n, pre);
  c.note("nvda", BOB, 5n, pre);
  c.e.exits.push(["nvda", String(label), "0x"]);
  const r = run(c.e);
  assert.deepEqual([r.notes.length, r.gone, r.copies], [0, 1, 1]);
});

test("a key on a new computer finds notes past every index gap the app allows, and loans past a gap", () => {
  assert.ok(MAX_AHEAD < GAP);
  const c = chain();
  c.note("nvda", ALICE, 5n, precommitmentOf(depositSecrets(K, ALICE, 222n, MAX_AHEAD)));
  c.note("nvda", ALICE, 6n, precommitmentOf(depositSecrets(K, ALICE, 222n, MAX_AHEAD * 2)));
  c.note("usdg", oneTimeAccount(K, 7).address, 8n, precommitmentOf(flowSecrets(K, oneTimeAccount(K, 7).address, 111n, 3)), true);
  const r = run(c.e);
  assert.deepEqual(r.notes.map((n) => n.value), [5n, 6n, 8n]);
  assert.equal(r.next[`${ALICE.toLowerCase()}:nvda`], MAX_AHEAD * 2 + 1);
  assert.equal(r.lastLoan, 7);
});

test("crowd and equal amounts count other people's deposits", () => {
  const c = chain();
  const a = c.note("nvda", ALICE, 50n, precommitmentOf(depositSecrets(K, ALICE, 222n, 0)));
  const b = c.note("nvda", BOB, 50n, 77n);
  c.note("nvda", BOB, 51n, 78n);
  c.e.approved = [String(a), String(b)];
  const r = run(c.e);
  assert.equal(r.sameAmount[String(a)], 1);
  assert.equal(r.crowd.nvda, 2);
  assert.ok(r.notes[0].approved);
});

test("the encrypted backup opens only with its passphrase and refuses changed files", async () => {
  const seed = newSeed();
  const b = await lock(seed, "correct horse battery", 1000);
  assert.ok(!JSON.stringify(b).includes(seed.slice(2)));
  assert.equal(await unlock(parseBackup(JSON.stringify(b)), "correct horse battery"), seed);
  await assert.rejects(unlock(b, "correct horse batter"), /Wrong passphrase/);
  await assert.rejects(unlock({ ...b, data: `0x00${b.data.slice(4)}` as Hex }, "correct horse battery"), /Wrong passphrase/);
  await assert.rejects(lock(seed, "short"), /at least/);
  assert.throws(() => parseBackup("{}"));
  assert.throws(() => parseBackup("no"));
});

test("one-time keys: stable, distinct, and the exported key is the signing key", async () => {
  const { privateKeyToAccount } = await import("viem/accounts");
  assert.equal(privateKeyToAccount(oneTimeKey(K, 3)).address, oneTimeAccount(K, 3).address);
  assert.notEqual(oneTimeAccount(K, 3).address, oneTimeAccount(K, 4).address);
  assert.notEqual(oneTimeAccount(K, 3).address, oneTimeAccount(keysFrom(newSeed()), 3).address);
});

test("tree proofs: a single leaf has index 0, and inputs refuse what cannot be proven", () => {
  const p = proofOf(treeOf([9n]), 9n);
  assert.deepEqual([p.root, p.depth, p.index, p.siblings.length], [9n, 0, 0, 32]);
  assert.throws(() => proofOf(treeOf([9n]), 8n));
  const c = chain();
  const s = depositSecrets(K, ALICE, 222n, 0);
  c.note("nvda", ALICE, 50n, precommitmentOf(s));
  const note = run(c.e).notes[0];
  assert.throws(() => withdrawInputs(K, note, 10n, 1n, [note.commitment], [note.label]), /not approved/);
  assert.throws(() => withdrawInputs(K, { ...note, approved: true }, 51n, 1n, [note.commitment], [note.label]), /larger/);
  assert.equal(withdrawInputs(K, { ...note, approved: true }, 10n, 1n, [note.commitment], [note.label]).stateIndex, "0");
});

test("step data is eleven 32-byte words in the contract's order", () => {
  const d = encodeOpen({ marketId: `0x${"01".repeat(32)}`, oneTime: ALICE, borrowAssets: 3n, minHealth: 4n, outPrecommitment: 5n, outExit: BOB, relayFeeCollateral: 7n, relayFeeUsdg: 8n, deadline: 9n, authNonce: 10n, keepAuthorization: true });
  const w = d.slice(2).match(/.{64}/g)!;
  assert.equal(w.length, 11);
  assert.deepEqual([2, 3, 4, 6, 7, 8, 9, 10].map((i) => Number(`0x${w[i]}`)), [3, 4, 5, 7, 8, 9, 10, 1]);
});

test("loan arithmetic", () => {
  // 2 tokens at $100, limit 62.5%, debt $50: worth 200, health 200 * 0.625 / 50 = 2.5, liquidated at $40.
  const m = { totalBorrowAssets: 1_000_000_000n, totalBorrowShares: 1_000_000_000_000_000n, price: 100n * 10n ** 24n, lltv: 625n * 10n ** 15n };
  const c = 2n * WAD;
  assert.equal(healthOf(c, 50_000_000n, m), (25n * WAD) / 10n);
  assert.equal(liquidationPrice(c, 50_000_000n, m), 40);
  assert.equal(maxDebt(c, WAD, m), 125_000_000n);
  assert.equal(healthOf(c, 0n, m), null);
  assert.equal(debtOf({ borrowShares: 0n, collateral: c }, m), 0n);
  assert.ok(debtOf({ borrowShares: 50_000_000_000_000n, collateral: c }, m) >= 50_000_000n);
  const p = payoff(50_000_000n, 0.1);
  assert.ok(p > 50_000_000n && p < 50_100_000n);
});
