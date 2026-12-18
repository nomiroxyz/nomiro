import { LeanIMT } from "@zk-kit/lean-imt";
import { poseidon1 } from "poseidon-lite/poseidon1";
import { poseidon2 } from "poseidon-lite/poseidon2";
import { poseidon3 } from "poseidon-lite/poseidon3";
import { poseidon4 } from "poseidon-lite/poseidon4";
import { poseidon5 } from "poseidon-lite/poseidon5";
import { encodeAbiParameters, hexToBigInt, keccak256, toHex, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

/*
 * Everything a visitor owns comes from one random 32-byte seed. Nothing here touches the network.
 *
 * The secrets of a note include the address that made it (the paying wallet, or the one-time address). Anyone can copy a
 * precommitment from the chain and make a note with it, but that copy has a different origin, so the owner's scan derives other
 * secrets for it and never picks it. Spending such a copy would burn the nullifier of the real note.
 */

export const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

export type Keys = { seed: Hex; nullifier: bigint; secret: bigint };
export type Secrets = { nullifier: bigint; secret: bigint };

const tagged = (tag: string, seed: Hex, ...nums: number[]) => keccak256(encodeAbiParameters([{ type: "string" }, { type: "bytes32" }, { type: "uint256[]" }], [`nomiro/1/${tag}`, seed, nums.map(BigInt)]));
const SECP_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

export const isSeed = (v: unknown): v is Hex => typeof v === "string" && /^0x[0-9a-f]{64}$/.test(v);
export function newSeed(): Hex {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}
export function keysFrom(seed: Hex): Keys {
  if (!isSeed(seed)) throw new Error("This is not a NOMIRO key.");
  return { seed, nullifier: poseidon1([hexToBigInt(tagged("nullifier", seed)) % FIELD]), secret: poseidon1([hexToBigInt(tagged("secret", seed)) % FIELD]) };
}

const PUBLIC = 1n;
const FLOW = 2n;
const CHANGE = 3n;
const made = (k: Keys, kind: bigint, origin: string, scope: bigint, index: number): Secrets => {
  const args = [kind, BigInt(origin), scope, BigInt(index)];
  return { nullifier: poseidon5([k.nullifier, ...args]), secret: poseidon5([k.secret, ...args]) };
};
/** Secrets of the index-th note `payer` makes in a pool with a public deposit. */
export const depositSecrets = (k: Keys, payer: string, scope: bigint, index: number) => made(k, PUBLIC, payer, scope, index);
/** Secrets of the index-th note a loan step of `oneTime` makes in a pool. */
export const flowSecrets = (k: Keys, oneTime: string, scope: bigint, index: number) => made(k, FLOW, oneTime, scope, index);
/** Secrets of what is left of a note after its n-th partial use (n starts at 1). */
export const changeSecrets = (k: Keys, label: bigint, n: number): Secrets => {
  const args = [CHANGE, label, BigInt(n)];
  return { nullifier: poseidon4([k.nullifier, ...args]), secret: poseidon4([k.secret, ...args]) };
};

export const precommitmentOf = (s: Secrets) => poseidon2([s.nullifier, s.secret]);
export const commitmentOf = (value: bigint, label: bigint, s: Secrets) => poseidon3([value, label, precommitmentOf(s)]);
export const nullifierHashOf = (s: Secrets) => poseidon1([s.nullifier]);

function privateKey(tag: string, seed: Hex, ...nums: number[]): Hex {
  for (let salt = 0; ; salt++) {
    const key = tagged(tag, seed, ...nums, salt);
    const n = hexToBigInt(key);
    if (n > 0n && n < SECP_N) return key;
  }
}
/** Private keys as hex: for signing here, and for the visitor's own export. */
export const oneTimeKey = (k: Keys, j: number) => privateKey("one-time", k.seed, j);
export const exitKey = (k: Keys, j: number, pool: number, index: number) => privateKey("exit", k.seed, j, pool, index);

const accounts = new Map<Hex, PrivateKeyAccount>();
const account = (key: Hex) => {
  let a = accounts.get(key);
  if (!a) accounts.set(key, (a = privateKeyToAccount(key)));
  return a;
};
export const oneTimeAccount = (k: Keys, j: number) => account(oneTimeKey(k, j));
/** Exit address of the index-th note that loan j makes in pool number `pool`: a fresh one each time, so leaving one note does not tie notes together. */
export const exitAccount = (k: Keys, j: number, pool: number, index: number) => account(exitKey(k, j, pool, index));

export type MerkleProof = { root: bigint; depth: number; index: number; siblings: bigint[] };
export const DEPTH = 32;
export function treeOf(leaves: bigint[]) {
  return new LeanIMT<bigint>((a, b) => poseidon2([a, b]), leaves);
}
export function proofOf(tree: LeanIMT<bigint>, leaf: bigint): MerkleProof {
  const at = tree.indexOf(leaf);
  if (at < 0) throw new Error("This note is not in the tree that was read. Scan again.");
  const p = tree.generateProof(at);
  // A tree with one leaf has no path; the library then reports no index.
  const index = Number.isFinite(p.index) ? Number(p.index) : 0;
  return { root: tree.root, depth: tree.depth, index, siblings: [...p.siblings, ...Array<bigint>(DEPTH - p.siblings.length).fill(0n)] };
}

/** What the pool compares with the proof: a hash of the exact withdrawal data and the pool. */
export function contextOf(processooor: Hex, data: Hex, scope: bigint) {
  const raw = encodeAbiParameters(
    [{ type: "tuple", components: [{ name: "processooor", type: "address" }, { name: "data", type: "bytes" }] }, { type: "uint256" }],
    [{ processooor, data }, scope],
  );
  return hexToBigInt(keccak256(raw)) % FIELD;
}
