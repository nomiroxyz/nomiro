#!/usr/bin/env node
// Copies the creation bytecode of every contract in the deployment from the forge build (contracts/out) into
// src/lib/contracts/creation.json, with the sha256 of each. The two Poseidon libraries already exist on Robinhood Chain at their
// deterministic addresses, so they are linked here and not deployed again. Used by /deploy, the local deploy script and verify-deployment.
//   node scripts/contracts-artifacts.mjs            write
//   node scripts/contracts-artifacts.mjs --check    write nothing; exit 1 if the committed file differs from the build
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const NAMES = ["WithdrawalVerifier", "CommitmentVerifier", "NomiroTimelock", "NomiroFeeRouter", "PrivacyPoolComplex", "NomiroVault", "NomiroFlows"];
const LIBS = { PoseidonT3: "0x3333333C0A88F9BE4fd23ed0536F9B6c427e3B93", PoseidonT4: "0x4443338EF595F44e0121df4C21102677B142ECF0" };
const link = ({ object, linkReferences }) => {
  let code = object.slice(2);
  for (const file of Object.values(linkReferences ?? {}))
    for (const [lib, places] of Object.entries(file)) {
      if (!LIBS[lib]) throw new Error(`unknown library ${lib}`);
      for (const { start } of places) code = code.slice(0, start * 2) + LIBS[lib].slice(2).toLowerCase() + code.slice(start * 2 + 40);
    }
  return `0x${code}`;
};
const all = Object.fromEntries(
  NAMES.map((n) => {
    const code = link(JSON.parse(readFileSync(join(root, "contracts", "out", `${n}.sol`, `${n}.json`), "utf8")).bytecode);
    if (!/^0x[0-9a-f]+$/.test(code)) throw new Error(`${n}: unlinked or missing bytecode`);
    return [n, { code, sha256: createHash("sha256").update(Buffer.from(code.slice(2), "hex")).digest("hex") }];
  }),
);
const body = JSON.stringify(all) + "\n";
const file = join(root, "src", "lib", "contracts", "creation.json");
if (process.argv.includes("--check")) {
  let now = "";
  try {
    now = readFileSync(file, "utf8");
  } catch {}
  if (now !== body) {
    console.log("FAIL src/lib/contracts/creation.json differs from contracts/out (run npm run contracts:artifacts)");
    process.exit(1);
  }
  console.log("PASS src/lib/contracts/creation.json matches the forge build");
} else {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}
for (const n of NAMES) console.log(`${n} ${all[n].code.length / 2 - 1} bytes, sha256 ${all[n].sha256}`);
