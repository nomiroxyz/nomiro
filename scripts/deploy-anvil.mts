// Local chain only: on an anvil node forking Robinhood Chain, deploys the whole plan with anvil's public dev accounts and gives
// test wallets tokens taken from Morpho Blue's balance. Prints JSON for NEXT_PUBLIC_DEPLOYMENT with gas per contract.
// Refuses any RPC that is not on localhost.
//   npx tsx scripts/deploy-anvil.mts http://127.0.0.1:7341
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, type Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { ASSETS, EXTERNAL } from "../src/config/contracts.ts";
import { deployment, plan } from "../src/lib/contracts/plan.ts";

const url = process.argv[2] ?? "http://127.0.0.1:7341";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) throw new Error("local RPC only");
const MNEMONIC = "test test test test test test test test test test test junk"; // printed by anvil itself
const acc = (i: number) => mnemonicToAccount(MNEMONIC, { addressIndex: i });
const chain = { id: 4663, name: "anvil-4663", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [url] } } };
const pub = createPublicClient({ chain, transport: http(url, { timeout: 90_000 }) });
const raw = (method: string, params: unknown[]) => pub.request({ method, params } as never);
const creation = JSON.parse(readFileSync(new URL("../src/lib/contracts/creation.json", import.meta.url), "utf8"));
const deployer = acc(9);
for (let i = 0; i < 10; i++) {
  await raw("anvil_setCode", [acc(i).address, "0x"]);
  await raw("anvil_setBalance", [acc(i).address, "0x56bc75e2d63100000"]);
}
const wallet = createWalletClient({ chain, transport: http(url), account: deployer });
const nonce = await pub.getTransactionCount({ address: deployer.address });
const steps = plan(creation, { deployer: deployer.address, nonce, owner: acc(8).address, treasury: acc(7).address, publisher: acc(6).address });
const fromBlock = Number(await pub.getBlockNumber());
const gas: Record<string, number> = {};
const txs: string[] = [];
for (const s of steps) {
  const hash = await wallet.sendTransaction({ data: s.data });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success" || r.contractAddress?.toLowerCase() !== s.address.toLowerCase()) throw new Error(`${s.name} failed`);
  gas[s.name] = Number(r.gasUsed);
  txs.push(hash);
}
const erc = parseAbi(["function transfer(address,uint256) returns (bool)"]);
await raw("anvil_impersonateAccount", [EXTERNAL.morpho]);
await raw("anvil_setBalance", [EXTERNAL.morpho, "0x56bc75e2d63100000"]);
const give: Record<string, bigint> = { usdg: 400_000_000n, nvda: 6n * 10n ** 18n };
for (const a of ASSETS.filter((x) => give[x.key]))
  for (const to of [acc(0), acc(1)]) {
    const hash = (await raw("eth_sendTransaction", [{ from: EXTERNAL.morpho, to: a.address, data: encodeFunctionData({ abi: erc, args: [to.address, give[a.key]] }) }])) as Hex;
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`no ${a.symbol}`);
  }
await raw("anvil_stopImpersonatingAccount", [EXTERNAL.morpho]);
console.log(JSON.stringify({ deployment: deployment(steps, fromBlock, txs), gas, total: Object.values(gas).reduce((a, b) => a + b, 0) }));
