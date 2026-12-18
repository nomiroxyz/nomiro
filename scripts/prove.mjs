#!/usr/bin/env node
// Builds a Groth16 proof for the forge tests (ffi) and prints it ABI-encoded as uint256 words.
//   node scripts/prove.mjs withdraw '<json>'    -> pA(2) pB(4) pC(2) pubSignals(8)
//   node scripts/prove.mjs commitment '<json>'  -> pA(2) pB(4) pC(2) pubSignals(4)
import path from "node:path";
import { fileURLToPath } from "node:url";
import { groth16 } from "snarkjs";
import { LeanIMT } from "@zk-kit/lean-imt";
import { poseidon2 } from "poseidon-lite/poseidon2";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public/circuits");
const [kind, json] = process.argv.slice(2);
const a = JSON.parse(json);
const big = (v) => BigInt(v);
const merkle = (leaves, leaf) => {
  const tree = new LeanIMT((x, y) => poseidon2([x, y]), leaves.map(big));
  const p = tree.generateProof(tree.indexOf(big(leaf)));
  return { root: tree.root, depth: tree.depth, index: Number.isNaN(p.index) ? 0 : p.index, siblings: [...p.siblings, ...Array(32 - p.siblings.length).fill(0n)] };
};
let input;
if (kind === "withdraw") {
  const s = merkle(a.stateLeaves, a.commitment);
  const l = merkle(a.labels, a.label);
  input = {
    withdrawnValue: big(a.withdrawn), stateRoot: s.root, stateTreeDepth: BigInt(s.depth), ASPRoot: l.root, ASPTreeDepth: BigInt(l.depth), context: big(a.context),
    label: big(a.label), existingValue: big(a.value), existingNullifier: big(a.nullifier), existingSecret: big(a.secret), newNullifier: big(a.newNullifier), newSecret: big(a.newSecret),
    stateSiblings: s.siblings, stateIndex: BigInt(s.index), ASPSiblings: l.siblings, ASPIndex: BigInt(l.index),
  };
} else input = { value: big(a.value), label: big(a.label), nullifier: big(a.nullifier), secret: big(a.secret) };
const { proof, publicSignals } = await groth16.fullProve(input, path.join(dir, `${kind}.wasm`), path.join(dir, `${kind}.zkey`));
const b = proof.pi_b;
const words = [proof.pi_a[0], proof.pi_a[1], b[0][1], b[0][0], b[1][1], b[1][0], proof.pi_c[0], proof.pi_c[1], ...publicSignals];
process.stdout.write("0x" + words.map((w) => BigInt(w).toString(16).padStart(64, "0")).join(""));
process.exit(0);
