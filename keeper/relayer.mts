/*
 * Sends finished NomiroFlows steps and is paid by them. It holds only ETH for gas. The proof fixes every amount and address, so
 * it can refuse a step or delay it, and nothing else.
 *
 *   npm run relayer                   answers quotes and checks steps, sends nothing
 *   npm run relayer -- --send         sends
 *
 * Environment: ROBINHOOD_RPC_URL, RELAYER_KEY_FILE (path, file mode 600), RELAYER_PORT (default 7342, listens on 127.0.0.1
 * unless RELAYER_HOST is set), RELAYER_TOKEN (optional, the site sends it as a bearer token).
 * It logs the kind of step, its gas and its transaction hash, which are public anyway. It never logs who called or the step's data.
 */
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Hex } from "viem";
import { CHAIN } from "../src/config/brand.ts";
import { CONTRACTS, EXTERNAL, isDeployed, MARKETS } from "../src/config/contracts.ts";
import { ORACLE_ABI } from "../src/lib/abi.ts";
import { refusalWords } from "../src/lib/errors.ts";
import { accountFrom, feeFor, GAS, parseStep, payUsd6, STEPS } from "./lib.mts";

const send = process.argv.includes("--send");
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);
if (!isDeployed()) throw new Error("The contracts are not deployed (src/config/contracts.ts).");
const url = process.env.ROBINHOOD_RPC_URL || CHAIN.publicRpc;
const chain = defineChain({ id: CHAIN.id, name: CHAIN.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [url] } } });
const pub = createPublicClient({ chain, transport: http(url) });
const account = accountFrom(process.env.RELAYER_KEY_FILE, "RELAYER_KEY_FILE");
const wallet = createWalletClient({ account, chain, transport: http(url) });
const token = process.env.RELAYER_TOKEN ?? "";

const FEED = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);
let cached: { at: number; gasPrice: bigint; eth: bigint; prices: Map<string, bigint> } | null = null;
async function market() {
  if (cached && Date.now() - cached.at < 15_000) return cached;
  const [gasPrice, eth, ...p] = await Promise.all([
    pub.getGasPrice(),
    pub.readContract({ address: EXTERNAL.ethUsd, abi: FEED, functionName: "latestRoundData" }),
    ...MARKETS.map((m) => pub.readContract({ address: m.oracle, abi: ORACLE_ABI, functionName: "price" })),
  ]);
  if (eth[1] <= 0n) throw new Error("No ETH price.");
  cached = { at: Date.now(), gasPrice, eth: eth[1], prices: new Map(MARKETS.map((m, i) => [m.key, p[i]])) };
  return cached;
}

class Refused extends Error {}
/** One at a time, so two steps never share a nonce. */
let line: Promise<unknown> = Promise.resolve();
const inLine = <T,>(f: () => Promise<T>) => {
  const p = line.then(f, f);
  line = p.catch(() => undefined);
  return p;
};

async function relay(data: Hex) {
  let step;
  try {
    step = parseStep(data);
  } catch {
    throw new Refused("This is not a step the relayer sends.");
  }
  if (step.deadline < BigInt(Math.floor(Date.now() / 1000)) + 15n) throw new Refused("The step expired. Build it again.");
  const m = await market();
  const tx = { account, to: CONTRACTS.flows as Hex, data };
  let gas: bigint;
  try {
    gas = await pub.estimateGas(tx);
  } catch (e) {
    // The contract's own reason, so the browser does not have to ask an RPC provider about this step first.
    let words: string | null = null;
    for (let x = e as { data?: unknown; cause?: unknown } | undefined; x && !words; x = x.cause as typeof x) words = refusalWords(typeof x.data === "object" && x.data ? (x.data as { data?: unknown }).data : x.data);
    throw new Refused(words ?? "The chain refuses this step now. Scan your balance and build it again.");
  }
  // Paid at least the real cost with 5% on top; the quote asks for more, so small price moves do not stop a step.
  const need = (feeFor(step.step, m.gasPrice, m.eth, gas) * 105n) / 130n;
  const paid = payUsd6(step, (k) => m.prices.get(k) ?? null);
  if (paid < need) throw new Refused("The relay fee no longer covers the gas. Build the step again.");
  if (!send) throw new Refused("The relayer is in check mode and sends nothing.");
  const limit = (gas * 12n) / 10n;
  const hash = await wallet.sendTransaction({ ...tx, gas: limit > GAS[step.step] * 2n ? GAS[step.step] * 2n : limit });
  log(step.step, "gas", gas, hash);
  return hash;
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const server = createServer(async (req, res) => {
  const out = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body, (_, v) => (typeof v === "bigint" ? Number(v) : v)));
  };
  try {
    if (token && !same(req.headers.authorization ?? "", `Bearer ${token}`)) return out(401, { error: "Not allowed." });
    if (req.method === "GET" && req.url === "/quote") {
      const m = await market();
      return out(200, { address: account.address, fees: Object.fromEntries(STEPS.map((s) => [s, feeFor(s, m.gasPrice, m.eth)])), at: m.at });
    }
    if (req.method === "POST" && req.url === "/send") {
      let body = "";
      for await (const c of req) {
        body += c;
        if (body.length > 14_000) return out(413, { error: "Too large." });
      }
      const data = (JSON.parse(body) as { data?: unknown }).data;
      if (typeof data !== "string" || !/^0x([0-9a-f]{2})+$/i.test(data)) return out(400, { error: "Call data needed." });
      return out(200, { hash: await inLine(() => relay(data as Hex)) });
    }
    out(404, { error: "Not found." });
  } catch (e) {
    if (e instanceof Refused) return out(422, { error: e.message });
    log("failed:", (e as Error).message?.split("\n")[0]);
    out(502, { error: "The relayer could not reach the chain. Nothing was sent." });
  }
});
const port = Number(process.env.RELAYER_PORT || 7342);
server.listen(port, process.env.RELAYER_HOST || "127.0.0.1", () => log("relayer", account.address, "port", port, send ? "sending" : "check mode, sends nothing"));
