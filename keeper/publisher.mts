/*
 * Approves new deposits: adds their labels to the association set in NomiroVault.
 *
 *   npm run publisher                 one look, prints what it would do, sends nothing
 *   npm run publisher -- --send       sends
 *   npm run publisher -- --send --loop   keeps going, at most once every 10 minutes (the contract's own limit)
 *
 * Environment: ROBINHOOD_RPC_URL (https or wss endpoint), PUBLISHER_KEY_FILE (path, file mode 600), SCREENING_FILE (path, one
 * address per line or a JSON array; required, an empty file means "nothing is flagged" and is then the operator's statement).
 * The key can only add labels of real deposits. It cannot move funds, remove a label or stop anyone from leaving.
 */
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { ASSETS, CONTRACTS, isDeployed } from "../src/config/contracts.ts";
import { CHAIN } from "../src/config/brand.ts";
import { VAULT_ABI } from "../src/lib/abi.ts";
import { accountFrom, choose, parseList, type Pending } from "./lib.mts";

const send = process.argv.includes("--send");
const loop = process.argv.includes("--loop");
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

if (!isDeployed()) throw new Error("The contracts are not deployed (src/config/contracts.ts).");
const url = process.env.ROBINHOOD_RPC_URL || CHAIN.publicRpc;
const chain = defineChain({ id: CHAIN.id, name: CHAIN.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [url] } } });
const pub = createPublicClient({ chain, transport: http(url) });
const account = accountFrom(process.env.PUBLISHER_KEY_FILE, "PUBLISHER_KEY_FILE");
const listPath = process.env.SCREENING_FILE;
if (!listPath) throw new Error("SCREENING_FILE is not set. The publisher does not run without a screening list.");
const vault = CONTRACTS.vault as `0x${string}`;
const keyOf = new Map(ASSETS.map((a) => [a.address.toLowerCase(), a]));

const notes: Pending[] = [];
const approved = new Set<string>();
let from = BigInt(CONTRACTS.fromBlock);
let step = 50_000n;
async function read() {
  const head = await pub.getBlockNumber();
  while (from <= head) {
    const to = from + step - 1n > head ? head : from + step - 1n;
    try {
      const [made, done] = await Promise.all([
        pub.getContractEvents({ address: vault, abi: VAULT_ABI, eventName: "NoteCreated", fromBlock: from, toBlock: to }),
        pub.getContractEvents({ address: vault, abi: VAULT_ABI, eventName: "LabelApproved", fromBlock: from, toBlock: to }),
      ]);
      for (const l of made) notes.push({ asset: l.args.asset!, label: String(l.args.label), origin: l.args.origin!, fromFlows: l.args.fromFlows!, block: Number(l.blockNumber) });
      for (const l of done) approved.add(String(l.args.label));
      from = to + 1n;
      step = step * 2n > 1_000_000n ? 1_000_000n : step * 2n;
    } catch (e) {
      if (step <= 500n) throw e;
      step /= 4n;
    }
  }
}

async function once() {
  await read();
  // The list is read again each time, so an update needs no restart.
  const flagged = parseList(readFileSync(listPath!, "utf8"));
  const { ok, held, left } = choose(notes.filter((n) => !approved.has(n.label)), flagged);
  for (const h of held) log("held", keyOf.get(h.asset.toLowerCase())?.symbol, h.label, "payer is on the screening list; the depositor can still leave with the exit right");
  if (!ok.length) return log("nothing to approve", `(${approved.size} approved, ${held.length} held)`);
  const [last, who] = await Promise.all([pub.readContract({ address: vault, abi: VAULT_ABI, functionName: "lastPublishedAt" }), pub.readContract({ address: vault, abi: VAULT_ABI, functionName: "publisher" })]);
  if (who.toLowerCase() !== account.address.toLowerCase()) throw new Error(`The vault's publisher is ${who}, this key is ${account.address}.`);
  const wait = Number(last) + 600 - Number((await pub.getBlock()).timestamp);
  if (wait > 0) return log(`next publication possible in ${wait} s, ${ok.length} waiting`);
  const entries = ok.map((p) => ({ asset: p.asset as `0x${string}`, label: BigInt(p.label) }));
  const { request } = await pub.simulateContract({ account, address: vault, abi: VAULT_ABI, functionName: "publish", args: [entries] });
  log(send ? "publishing" : "would publish", entries.length, "labels", left ? `(${left} more later)` : "");
  if (!send) return;
  const hash = await createWalletClient({ account, chain, transport: http(url) }).writeContract(request);
  const r = await pub.waitForTransactionReceipt({ hash });
  log(r.status, hash, "gas", r.gasUsed);
}

for (;;) {
  try {
    await once();
  } catch (e) {
    log("failed:", (e as Error).message?.split("\n")[0]);
    if (!loop) process.exit(1);
  }
  if (!loop) break;
  await new Promise((r) => setTimeout(r, 30_000));
}
