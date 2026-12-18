#!/usr/bin/env node
// Clicks through the local deploy page on a local fork: eleven transactions, a reload in the middle, then writes the printed JSON
// for verify-deployment.   node scripts/e2e-deploy.mjs <site> <anvil> <path to playwright> <out.json>
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { mnemonicToAccount } from "viem/accounts";

const [site, rpc, pwPath, out] = process.argv.slice(2);
for (const u of [site, rpc]) if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(u)) throw new Error("local URLs only");
const { chromium } = createRequire(import.meta.url)(pwPath);
const acc = (i) => mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: i }).address;
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(`(() => {
  const provider = { isMetaMask: true, on() {}, removeListener() {}, request: async ({ method, params = [] }) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts") return ["${acc(3)}"];
    if (method === "eth_chainId") return "0x1237";
    if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
    const r = await fetch("${rpc}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((x) => x.json());
    if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
    return r.result;
  } };
  const say = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: "m", name: "MetaMask", rdns: "io.metamask", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>" }, provider }) }));
  window.addEventListener("eip6963:requestProvider", say); say();
})();`);
const p = await ctx.newPage();
await p.goto(`${site}/deploy`, { waitUntil: "load" });
await p.getByTestId("nav-connect").click();
await p.getByRole("dialog").locator("button", { hasText: "MetaMask" }).first().click();
await p.getByTestId("account-chip").waitFor();
for (const [k, i] of [["owner", 8], ["treasury", 7], ["publisher", 6]]) await p.getByTestId(`deploy-${k}`).fill(acc(i));
await p.getByTestId("deploy-prepare").click();
for (let i = 0; i < 11; i++) {
  const next = p.getByTestId("deploy-next");
  await next.waitFor();
  await p.waitForFunction(() => !document.querySelector('[data-testid="deploy-next"]').disabled);
  const name = await next.textContent();
  await next.click();
  await p.waitForFunction((n) => !document.querySelector('[data-testid="deploy-next"]') || document.querySelector('[data-testid="deploy-next"]').textContent !== n || /failed|Start over:|declined/.test(document.querySelector('[data-testid="deploy-status"]').textContent), name, { timeout: 60_000 });
  console.log(await p.getByTestId("deploy-status").textContent());
  if (i === 4) await p.reload({ waitUntil: "load" });
}
writeFileSync(out, await p.getByTestId("deploy-json").textContent());
console.log("ok   eleven contracts deployed from the page, with a reload after the fifth");
await b.close();
