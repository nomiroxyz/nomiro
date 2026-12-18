#!/usr/bin/env node
// Proves that the served proving keys belong to the Solidity verifiers:
// 1. sha256 of every circuit file equals the pinned list, 2. the verification key inside each .zkey equals the published .vkey,
// 3. every constant of the Solidity verifier equals that key.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { zKey } from "snarkjs";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "public/circuits");
const pinned = JSON.parse(fs.readFileSync(path.join(root, "src/config/circuits.json"), "utf8"));
let bad = 0;
const ok = (name, pass) => { console.log(pass ? "ok  " : "FAIL", name); if (!pass) bad++; };
for (const [file, hash] of Object.entries(pinned)) ok(`sha256 ${file}`, createHash("sha256").update(fs.readFileSync(path.join(dir, file))).digest("hex") === hash);
for (const [k, sol] of [["withdraw", "WithdrawalVerifier"], ["commitment", "CommitmentVerifier"]]) {
  const vkey = JSON.parse(fs.readFileSync(path.join(dir, `${k}.vkey.json`), "utf8"));
  const inside = JSON.parse(JSON.stringify(await zKey.exportVerificationKey(path.join(dir, `${k}.zkey`)), (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  for (const f of ["vk_alpha_1", "vk_beta_2", "vk_gamma_2", "vk_delta_2", "IC", "nPublic"]) ok(`${k}.zkey ${f} = ${k}.vkey`, JSON.stringify(inside[f]) === JSON.stringify(vkey[f]));
  const text = fs.readFileSync(path.join(root, `contracts/vendor/privacy-pools-core/contracts/verifiers/${sol}.sol`), "utf8");
  const c = (n) => text.match(new RegExp(`constant ${n}\\s*=\\s*(\\d+)`))?.[1];
  const want = { alphax: vkey.vk_alpha_1[0], alphay: vkey.vk_alpha_1[1] };
  for (const g of ["beta", "gamma", "delta"]) for (const [i, ax] of ["x", "y"].entries()) { want[`${g}${ax}1`] = vkey[`vk_${g}_2`][i][1]; want[`${g}${ax}2`] = vkey[`vk_${g}_2`][i][0]; }
  vkey.IC.forEach((p, i) => { want[`IC${i}x`] = p[0]; want[`IC${i}y`] = p[1]; });
  const miss = Object.entries(want).filter(([n, v]) => c(n) !== v);
  ok(`${sol}.sol: ${Object.keys(want).length} constants = ${k}.vkey`, miss.length === 0);
}
process.exit(bad ? 1 : 0);
