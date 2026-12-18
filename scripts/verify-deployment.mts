// Compares a deployment with this repository, using only the chain:
//   npm run verify-deployment -- --file deployment.json     (the JSON printed by /deploy; without it: DEPLOYED in the source)
// For each of the eleven contracts: the creation transaction exists and succeeded, created the expected address, and carried this
// repository's creation code with exactly the constructor arguments that plan() computes. Then the contracts' own getters are read.
// The team's addresses (owner, treasury, publisher) are read from the chain and printed, because only the team can say if they are right.
// RPC: VERIFY_RPC_URL if set, otherwise the official Robinhood Chain RPC. Exit code 0 only when every check passes.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { decodeFunctionResult, encodeFunctionData, keccak256, parseAbi, stringToHex, type Hex } from "viem";
import { ASSETS, DEPLOYED, EXTERNAL, MARKETS, PARAMS } from "../src/config/contracts.ts";
import { deployment, plan, type Creation } from "../src/lib/contracts/plan.ts";
import { rpc as official } from "./rhrpc.mjs";

const at = process.argv.indexOf("--file");
const D = (at > 0 ? JSON.parse(readFileSync(process.argv[at + 1], "utf8")) : DEPLOYED) as ReturnType<typeof deployment> | null;
if (!D?.vault) {
  console.log("Nothing to check: no deployment is recorded in src/config/contracts.ts and no --file was given.");
  process.exit(2);
}
const url = process.env.VERIFY_RPC_URL;
const rpc = async (method: string, params: unknown[] = []) => {
  if (!url) return official(method, params as never);
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((x) => x.json());
  if (r.error) throw new Error(`${method} refused`);
  return r.result;
};
let fails = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};
const low = (x: unknown) => String(x).toLowerCase();
const abi = parseAbi([
  "function VAULT() view returns (address)",
  "function FLOWS() view returns (address)",
  "function publisher() view returns (address)",
  "function TIMELOCK() view returns (address)",
  "function hasRole(bytes32,address) view returns (bool)",
  "function getMinDelay() view returns (uint256)",
  "function TREASURY() view returns (address)",
  "function ENTRYPOINT() view returns (address)",
  "function ASSET() view returns (address)",
]);
const get = async (to: string, functionName: "VAULT" | "FLOWS" | "publisher" | "TIMELOCK" | "TREASURY" | "ENTRYPOINT" | "ASSET") => decodeFunctionResult({ abi, functionName, data: await rpc("eth_call", [{ to, data: encodeFunctionData({ abi, functionName }) }, "latest"]) }) as string;

const creation = JSON.parse(readFileSync(new URL("../src/lib/contracts/creation.json", import.meta.url), "utf8")) as Creation;
for (const [n, c] of Object.entries(creation)) check(`${n} creation code has its recorded sha256`, createHash("sha256").update(Buffer.from(c.code.slice(2), "hex")).digest("hex") === c.sha256, c.sha256);
check("chain id is 4663", Number(BigInt(await rpc("eth_chainId"))) === 4663);

const first = await rpc("eth_getTransactionByHash", [D.deployTxs[0]]);
if (!first) throw new Error("the first deployment transaction was not found");
// Address argument number `word` of creation transaction `i`. The publisher can be replaced later and the timelock has roles, not an
// owner, so the original values come from the creation input.
const argument = async (i: number, contract: string, word: number) => {
  const start = creation[contract].code.length + word * 64 + 24;
  return `0x${low((await rpc("eth_getTransactionByHash", [D.deployTxs[i]]))?.input).slice(start, start + 40)}` as Hex;
};
const [owner, firstPublisher, treasury, publisher] = await Promise.all([argument(2, "NomiroTimelock", 0), argument(4 + ASSETS.length, "NomiroVault", 2), get(D.feeRouter, "TREASURY"), get(D.vault, "publisher")]);
console.log(`info owner at deployment ${owner}\ninfo treasury ${treasury}\ninfo publisher now ${publisher}`);
const steps = plan(creation, { deployer: first.from, nonce: Number(BigInt(first.nonce)), owner: owner as Hex, treasury: treasury as Hex, publisher: firstPublisher });
check("eleven transactions are listed", D.deployTxs.length === steps.length);
for (const [i, s] of steps.entries()) {
  const [tx, rc] = await Promise.all([rpc("eth_getTransactionByHash", [D.deployTxs[i]]), rpc("eth_getTransactionReceipt", [D.deployTxs[i]])]);
  check(`${s.name}: created by this code with the expected arguments`, rc?.status === "0x1" && low(rc.contractAddress) === low(s.address) && low(tx?.input) === low(s.data), s.address);
}
const want = deployment(steps, D.fromBlock, D.deployTxs);
check("the recorded addresses are these contracts", low(JSON.stringify(want)) === low(JSON.stringify({ ...want, ...D, pools: { ...want.pools, ...D.pools } })));
check("vault and flows name each other", low(await get(D.vault, "FLOWS")) === low(D.flows) && low(await get(D.flows, "VAULT")) === low(D.vault));
check("the vault and the fee router answer to the timelock", low(await get(D.vault, "TIMELOCK")) === low(D.timelock) && low(await get(D.feeRouter, "TIMELOCK")) === low(D.timelock));
const call = async (data: Hex) => BigInt(await rpc("eth_call", [{ to: D.timelock, data }, "latest"]));
check("that owner can still propose, and the wait is at least 6 hours", (await call(encodeFunctionData({ abi, functionName: "hasRole", args: [keccak256(stringToHex("PROPOSER_ROLE")), owner] }))) === 1n && (await call(encodeFunctionData({ abi, functionName: "getMinDelay" }))) >= 21600n);
for (const a of ASSETS) check(`pool ${a.symbol}: right token, run by the vault`, low(await get(D.pools[a.key], "ASSET")) === low(a.address) && low(await get(D.pools[a.key], "ENTRYPOINT")) === low(D.vault));
console.log(`info Morpho ${EXTERNAL.morpho}, ${MARKETS.length} markets, borrow fee ${PARAMS.borrowFeeBps} bps are part of the arguments checked above`);
console.log(fails ? `\n${fails} check(s) failed` : "\nall checks passed");
process.exit(fails ? 1 : 0);
