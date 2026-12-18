// Writes the Blockscout verification kit: one standard JSON input per contract with only the files it needs, VERIFY.txt, and the
// constructor arguments of a deployment.
//   npx tsx scripts/explorer-kit.mts --out <dir> [--file deployment.json] [--solc <path to solc 0.8.28>]
// With --solc it compiles every JSON and checks that the creation code equals src/lib/contracts/creation.json.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { ASSETS } from "../src/config/contracts.ts";
import type { Creation, deployment } from "../src/lib/contracts/plan.ts";
import { rpc } from "./rhrpc.mjs";

const args: Record<string, string> = {};
process.argv.forEach((v, i, all) => v.startsWith("--") && (args[v.slice(2)] = all[i + 1]));
if (!args.out) throw new Error("--out <dir> is needed");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const contracts = join(root, "contracts");
const out = args.out;
mkdirSync(out, { recursive: true });
const nm = join(root, "node_modules");
// Source names inside the JSON -> where the file is here. The longest prefix wins.
const MAP: [string, string][] = [
  ["@oz/", `${nm}/@openzeppelin/contracts/`],
  ["@openzeppelin/contracts/", `${nm}/@openzeppelin/contracts/`],
  ["lean-imt/", `${nm}/@zk-kit/lean-imt.sol/`],
  ["poseidon/", `${nm}/poseidon-solidity/`],
  ["poseidon-solidity/", `${nm}/poseidon-solidity/`],
  ["contracts/", `${contracts}/vendor/privacy-pools-core/contracts/`],
  ["interfaces/", `${contracts}/vendor/privacy-pools-core/interfaces/`],
  ["src/", `${contracts}/src/`],
];
const onDisk = (name: string) => {
  const m = MAP.find(([p]) => name.startsWith(p));
  if (!m) throw new Error(`no path for ${name}`);
  return m[1] + name.slice(m[0].length);
};
const closure = (entry: string) => {
  const files: Record<string, { content: string }> = {};
  const visit = (name: string) => {
    if (files[name]) return;
    const file = onDisk(name);
    if (!existsSync(file)) throw new Error(`${name} is missing at ${file}`);
    const content = readFileSync(file, "utf8");
    files[name] = { content };
    for (const m of content.matchAll(/^\s*(?:import|\}\s*from|[^/\n]*\bfrom)\s*(?:[^"';]*from\s*)?["']([^"']+)["']\s*;/gm)) visit(m[1].startsWith(".") ? normalize(join(dirname(name), m[1])) : m[1]);
  };
  visit(entry);
  return files;
};
const V = "contracts/verifiers/";
const ENTRY: Record<string, string> = {
  WithdrawalVerifier: `${V}WithdrawalVerifier.sol`,
  CommitmentVerifier: `${V}CommitmentVerifier.sol`,
  NomiroTimelock: "src/NomiroTimelock.sol",
  NomiroFeeRouter: "src/NomiroFeeRouter.sol",
  PrivacyPoolComplex: "contracts/implementations/PrivacyPoolComplex.sol",
  NomiroVault: "src/NomiroVault.sol",
  NomiroFlows: "src/NomiroFlows.sol",
};
const creation = JSON.parse(readFileSync(join(root, "src/lib/contracts/creation.json"), "utf8")) as Creation;
let bad = 0;
for (const [name, entry] of Object.entries(ENTRY)) {
  const sources = closure(entry);
  const libraries: Record<string, Record<string, string>> = {};
  for (const s of Object.keys(sources)) {
    if (s.endsWith("PoseidonT3.sol")) libraries[s] = { PoseidonT3: "0x3333333C0A88F9BE4fd23ed0536F9B6c427e3B93" };
    if (s.endsWith("PoseidonT4.sol")) libraries[s] = { PoseidonT4: "0x4443338EF595F44e0121df4C21102677B142ECF0" };
  }
  const input = {
    language: "Solidity",
    sources,
    settings: { optimizer: { enabled: true, runs: 1000 }, evmVersion: "cancun", metadata: { bytecodeHash: "none", appendCBOR: false }, libraries, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } } },
  };
  writeFileSync(join(out, `${name}.json`), JSON.stringify(input, null, 1));
  if (args.solc) {
    const r = JSON.parse(execFileSync(args.solc, ["--standard-json"], { input: JSON.stringify(input), maxBuffer: 64 << 20, stdio: ["pipe", "pipe", "ignore"] }).toString());
    const code = r.contracts?.[entry]?.[name]?.evm.bytecode.object;
    const ok = `0x${code}`.toLowerCase() === creation[name].code.toLowerCase();
    if (!ok) bad++;
    console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${Object.keys(sources).length} files${ok ? ", same creation code" : `, ${code ? "different code" : JSON.stringify(r.errors?.filter((e: { severity: string }) => e.severity === "error").slice(0, 2))}`}`);
  }
}
const D = args.file ? (JSON.parse(readFileSync(args.file, "utf8")) as ReturnType<typeof deployment>) : null;
const list: [string, string, string | undefined][] = [
  ["WithdrawalVerifier", "WithdrawalVerifier", D?.withdrawalVerifier],
  ["CommitmentVerifier", "CommitmentVerifier", D?.commitmentVerifier],
  ["NomiroTimelock", "NomiroTimelock", D?.timelock],
  ["NomiroFeeRouter", "NomiroFeeRouter", D?.feeRouter],
  ...ASSETS.map((a): [string, string, string | undefined] => [`Pool${a.symbol}`, "PrivacyPoolComplex", D?.pools[a.key]]),
  ["NomiroVault", "NomiroVault", D?.vault],
  ["NomiroFlows", "NomiroFlows", D?.flows],
];
const lines = ["NOMIRO verification kit (Robinhood Chain 4663) for Blockscout", "Compiler: v0.8.28+commit.7893614a", "Optimizer: enabled, 1000 runs; EVM version cancun; metadata bytecodeHash none, no CBOR", ""];
for (const [i, [label, name, address]] of list.entries()) {
  let a = "(written after deploy)";
  if (D) {
    const tx = await rpc("eth_getTransactionByHash", [D.deployTxs[i]]);
    const code = creation[name].code.toLowerCase();
    if (!tx.input.toLowerCase().startsWith(code)) throw new Error(`${label}: the transaction carries other code`);
    const enc = tx.input.slice(code.length);
    if (enc) writeFileSync(join(out, `${label}.args.txt`), enc);
    a = enc ? `${label}.args.txt (${enc.length / 2} bytes, ABI-encoded, no 0x)` : "none (leave empty)";
  }
  lines.push(label, `  Address:              ${address ?? "(fill in after deploy: npx tsx scripts/explorer-kit.mts --out <dir> --file deployment.json)"}`, `  Contract (file:name): ${ENTRY[name]}:${name}`, `  Standard JSON input:  ${name}.json`, `  License:              ${/Verifier$/.test(name) ? "GPL-3.0" : name === "PrivacyPoolComplex" ? "Apache-2.0" : "MIT"}`, `  Constructor args:     ${a}`, "");
}
writeFileSync(join(out, "VERIFY.txt"), lines.join("\n"));
console.log(`kit written to ${out}`);
process.exit(bad ? 1 : 0);
