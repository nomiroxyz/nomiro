#!/usr/bin/env node
// Real browser, real proofs, real contracts on a local fork: key, backup, deposit, a copied deposit, approval, loan, partial
// repayment, full close, cash out, exit right, restore in a clean browser, wallet dialog, widths.
//   node scripts/e2e-browser.mjs <site> <anvil> <deploy.json> <path to playwright> [--privacy]   (--privacy stops after the request check)
// Uses anvil's public dev accounts. Refuses anything that is not on this machine.
import { createRequire } from "node:module";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, toFunctionSelector } from "viem";
import { mnemonicToAccount } from "viem/accounts";

const [site, rpc, deployFile, pwPath] = process.argv.slice(2);
for (const u of [site, rpc]) if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(u)) throw new Error("local URLs only");
const { chromium } = createRequire(import.meta.url)(pwPath);
const D = JSON.parse(readFileSync(deployFile, "utf8")).deployment;
const MN = "test test test test test test test test test test test junk";
const acc = (i) => mnemonicToAccount(MN, { addressIndex: i });
const hexKeyOf = (i) => `0x${Buffer.from(acc(i).getHdKey().privateKey).toString("hex")}`;
const chain = { id: 4663, name: "anvil-4663", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } };
const pub = createPublicClient({ chain, transport: http(rpc) });
const NVDA = "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const erc = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
const vaultAbi = parseAbi(["function deposit(address,uint256,uint256) returns (uint256,uint256)", "event LoanOpened(bytes32 indexed marketId, address indexed oneTime, address indexed sender, uint256 collateral, uint256 borrowed, uint256 fee)", "event Withdrawn(address indexed _processooor, uint256 _value, uint256 _spentNullifier, uint256 _newCommitment)", "event NoteCreated(address indexed asset, address indexed origin, address indexed exitAddress, uint256 label, uint256 commitment, uint256 value, uint256 precommitment, bool fromFlows)"]);
const bal = (t, a) => pub.readContract({ address: t, abi: erc, functionName: "balanceOf", args: [a] });

let passed = 0;
const failed = [];
const check = (name, ok, detail = "") => {
  if (ok) passed++;
  else failed.push(name);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

// ---- programs the site talks to
const kids = [];
const keyFile = (i, n) => {
  const f = join(tmpdir(), `nomiro-e2e-${n}-${process.pid}`);
  writeFileSync(f, hexKeyOf(i), { mode: 0o600 });
  return f;
};
const screening = join(tmpdir(), `nomiro-e2e-list-${process.pid}`);
writeFileSync(screening, `# flagged payer in this test\n${acc(5).address}\n`);
const env = { ...process.env, ROBINHOOD_RPC_URL: rpc, NEXT_PUBLIC_ROBINHOOD_RPC_URL: rpc, NEXT_PUBLIC_DEPLOYMENT: JSON.stringify(D), RELAYER_KEY_FILE: keyFile(4, "relayer"), PUBLISHER_KEY_FILE: keyFile(6, "publisher"), SCREENING_FILE: screening, RELAYER_PORT: "7342" };
const run = (file, ...args) =>
  new Promise((done) => {
    const c = spawn("npx", ["tsx", file, ...args], { env });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    c.on("close", (code) => done({ code, out }));
  });
const jump = async (s) => {
  await pub.request({ method: "evm_increaseTime", params: [s] });
  await pub.request({ method: "evm_mine", params: [] });
};
const publish = async () => {
  await jump(601);
  const r = await run("keeper/publisher.mts", "--send");
  if (r.code !== 0 || !/success/.test(r.out)) console.log(r.out);
  return r;
};

const relayer = spawn("node", ["--import", "tsx", "keeper/relayer.mts", "--send"], { env });
kids.push(relayer);
let relayLog = "";
relayer.stdout.on("data", (d) => (relayLog += d));
relayer.stderr.on("data", (d) => (relayLog += d));

const b = await chromium.launch({ channel: "chrome" });

// ---- what left the browser: every request of every page, with headers and body
const all = [];
const bare = (a) => a.toLowerCase().replace(/^0x/, "");
/** Requests that tie one-time addresses together, or one to the main wallet. */
const ties = (requests, oneTimes, main) =>
  requests.filter((r) => {
    const n = oneTimes.filter((a) => r.text.includes(bare(a))).length;
    return n > 1 || (n === 1 && r.text.includes(bare(main)));
  });
async function requestChecks(when) {
  const from = { address: D.flows, abi: vaultAbi, fromBlock: BigInt(D.fromBlock) };
  const opened = await pub.getContractEvents({ ...from, eventName: "LoanOpened" });
  const oneTimes = [...new Set(opened.map((l) => l.args.oneTime))];
  const main = acc(0).address;
  check(`${when}: the user has two or more one-time addresses`, oneTimes.length >= 2, `${oneTimes.length} addresses, ${all.length} requests recorded`);
  check(`${when}: the detector finds a batch with two of them, and one next to the main wallet`, ties([{ text: oneTimes.slice(0, 2).join(" ").toLowerCase() }, { text: `${oneTimes[0]} ${main}`.toLowerCase() }, { text: main.toLowerCase() }], oneTimes, main).length === 2);
  const bad = ties(all, oneTimes, main);
  check(`${when}: no request holds two one-time addresses, or one with the main wallet`, bad.length === 0, bad.length ? `${bad.length}, first ${bad[0].what}` : "");
  const named = all.filter((r) => r.what !== "POST /api/relay" && oneTimes.some((a) => r.text.includes(bare(a))));
  check(`${when}: a one-time address leaves the browser only inside its own step`, named.length === 0, [...new Set(named.map((r) => r.what))].join(", "));
  const word = (n) => [n.toString(), n.toString(16).padStart(64, "0")];
  const made = await pub.getContractEvents({ ...from, address: D.vault, eventName: "NoteCreated" });
  const used = await pub.getContractEvents({ ...from, address: Object.values(D.pools), eventName: "Withdrawn" });
  const ids = [...made.flatMap((l) => word(l.args.label)), ...used.flatMap((l) => [...word(l.args._spentNullifier), bare(l.transactionHash)])];
  // The exit right is a public withdrawal by the depositing wallet: its one transaction has to carry that deposit's own label.
  const exitCall = bare(toFunctionSelector("ragequit((uint256[2],uint256[2][2],uint256[2],uint256[4]))"));
  const labels = made.map((l) => word(l.args.label)[1]);
  const ownExit = (r) => r.text.includes(`0x${exitCall}`) && labels.filter((x) => r.text.includes(x)).length === 1 && !oneTimes.some((a) => r.text.includes(bare(a)));
  const asked = all.filter((r) => r.what !== "POST /api/relay" && ids.some((x) => r.text.includes(x)));
  const odd = asked.filter((r) => !ownExit(r));
  check(`${when}: no request asks for a label, a nullifier or a relayed transaction`, odd.length === 0, odd.length ? [...new Set(odd.map((r) => r.what))].join(", ") : `${asked.length} requests belong to the exit transaction itself`);
}
const END = Symbol("end");

/** Two announced wallets: a MetaMask that does not know the chain yet, and Phantom. */
const fake = (account) => `(() => {
  const st = { chain: "0x1", known: false, on: {} };
  const rpc = async (method, params = []) => { const r = await fetch("${rpc}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((x) => x.json()); if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code, data: r.error.data }); return r.result; };
  window.__calls = []; window.__decline = false;
  const provider = { isMetaMask: true, on: (e, f) => { (st.on[e] ||= []).push(f); }, removeListener: () => {}, request: async ({ method, params }) => {
    window.__calls.push(method);
    if (method === "eth_requestAccounts" || method === "eth_accounts") return ["${account}"];
    if (method === "eth_chainId") return st.chain;
    if (method === "wallet_switchEthereumChain") { if (!st.known) throw Object.assign(new Error("Unrecognized chain"), { code: 4902 }); st.chain = params[0].chainId; (st.on.chainChanged || []).forEach((f) => f(st.chain)); return null; }
    if (method === "wallet_addEthereumChain") { window.__added = params[0]; st.known = true; st.chain = params[0].chainId; (st.on.chainChanged || []).forEach((f) => f(st.chain)); return null; }
    if (method === "eth_sendTransaction") { if (window.__decline) throw Object.assign(new Error("User rejected"), { code: 4001 }); return rpc(method, params); }
    if (method === "wallet_getCapabilities") return {};
    return rpc(method, params);
  } };
  const say = () => { for (const [name, rdns] of [["MetaMask", "io.metamask"], ["Phantom", "app.phantom"]]) window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: rdns, name, rdns, icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>" }, provider }) })); };
  window.addEventListener("eip6963:requestProvider", say); say();
})();`;
const open = async (i = 0, opts = {}) => {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...opts });
  await ctx.addInitScript(fake(acc(i).address));
  ctx.on("request", (r) => all.push({ what: `${r.method()} ${r.url().replace(site, "")}`, text: `${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ""}`.toLowerCase() }));
  const p = await ctx.newPage();
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(e.message));
  p.on("console", (m) => m.type() === "error" && !/status of (4|5)\d\d/.test(m.text()) && p.errors.push(m.text()));
  p.on("request", (r) => {
    (p.sent ??= []).push(`${r.method()} ${r.url()} ${r.postData() ?? ""}`);
  });
  return p;
};
const t = (p, id) => p.getByTestId(id);
const step = async (p, want = /./) => {
  await p.waitForFunction(() => document.querySelector('[data-testid="done"],[data-testid="error"]'), null, { timeout: 180_000 });
  const err = await t(p, "error").textContent().catch(() => null, { timeout: 100 });
  const ok = (await t(p, "done").count()) ? await t(p, "done").textContent() : null;
  if (!ok) throw new Error(`step failed: ${err}`);
  return want.test(ok);
};
const notes = (p) => p.getByTestId("note").evaluateAll((l) => l.map((x) => ({ asset: x.dataset.asset, approved: x.dataset.approved === "true", value: x.dataset.value })));
const untilNotes = (p, f) => p.waitForFunction(f, null, { timeout: 60_000 });
const connect = async (p) => {
  await t(p, "nav-connect").click();
  await p.getByRole("dialog").locator("button", { hasText: "MetaMask" }).first().click();
  await p.waitForFunction(() => window.__added, null, { timeout: 10_000 });
};
const PASS = "a long test passphrase";

try {
  // ------------------------------------------------------------ wallet dialog
  const p = await open(0);
  await p.goto(`${site}/loan`, { waitUntil: "networkidle" });
  await t(p, "nav-connect").click();
  const dlg = p.getByRole("dialog");
  const text = await dlg.innerText();
  check("dialog order: detected wallets, WalletConnect, others", text.toLowerCase().indexOf("detected") < text.indexOf("WalletConnect") && text.indexOf("WalletConnect") < text.indexOf("Rabby"));
  check("Phantom is listed and disabled", await dlg.locator("button", { hasText: "Phantom" }).first().isDisabled());
  check("WalletConnect without an id says so", /not configured/i.test(text));
  await p.keyboard.press("Escape");
  check("Escape closes the dialog", (await p.getByRole("dialog").count()) === 0);
  await connect(p);
  const added = await p.evaluate(() => window.__added);
  check("connecting adds Robinhood Chain", added.chainId === "0x1237" && added.rpcUrls.length > 0, added.chainName);
  const chip = t(p, "account-chip");
  await chip.waitFor();
  await chip.click();
  const menu = await p.locator(".nm-menu").innerText();
  check("account menu: balance, network, copy, explorer, disconnect", ["ETH", "Robinhood Chain", "Copy", "explorer", "Disconnect"].every((x) => menu.includes(x)));
  await p.keyboard.press("Escape");

  // -------------------------------------------------------------------- key
  await t(p, "tab-balance").click();
  await t(p, "pass").fill(PASS);
  await t(p, "pass-again").fill(`${PASS}x`);
  check("two different passphrases are refused", await t(p, "make-key").isDisabled());
  await t(p, "pass-again").fill(PASS);
  await t(p, "make-key").click();
  await t(p, "key-unsaved").waitFor();
  check("deposits stay off until the backup is checked", (await t(p, "deposit").count()) === 0);
  const [dl] = await Promise.all([p.waitForEvent("download"), t(p, "download").click()]);
  const backup = join(tmpdir(), `nomiro-e2e-backup-${process.pid}.json`);
  await dl.saveAs(backup);
  await t(p, "check-file").setInputFiles(backup);
  await t(p, "check-pass").fill("wrong passphrase");
  await t(p, "check-backup").click();
  await t(p, "error").waitFor();
  check("a wrong passphrase does not pass the backup check", /Wrong passphrase/.test(await t(p, "error").textContent()));
  await t(p, "check-pass").fill(PASS);
  await t(p, "check-backup").click();
  await t(p, "deposit").waitFor();
  const store = await p.evaluate(() => JSON.stringify({ ...localStorage }));
  check("storage holds the encrypted backup, no addresses next to note counters", store.includes("PBKDF2") && !/one-?time/i.test(store));

  // ---------------------------------------------------------------- deposit
  await t(p, "asset-nvda").click();
  await t(p, "deposit-amount").fill("0.001");
  check("an amount below the minimum is refused in words", await t(p, "deposit").isDisabled());
  await t(p, "deposit-amount").fill("2");
  await p.evaluate(() => (window.__decline = true));
  await t(p, "deposit").click();
  await t(p, "error").waitFor();
  check("a declined request is explained and sends nothing", /declined/.test(await t(p, "error").textContent()));
  await p.evaluate(() => (window.__decline = false));
  await t(p, "deposit").click();
  check("deposit of 2 NVDA", await step(p, /Deposited/));
  await untilNotes(p, () => document.querySelectorAll('[data-testid="note"]').length === 1);

  // A stranger copies the public precommitment, with a larger amount.
  const bob = createWalletClient({ account: acc(1), chain, transport: http(rpc) });
  const logs = await pub.getContractEvents({ address: D.vault, abi: vaultAbi, eventName: "NoteCreated", fromBlock: BigInt(D.fromBlock) });
  const mine = logs.find((l) => l.args.origin.toLowerCase() === acc(0).address.toLowerCase());
  const w = async (to, abi, functionName, args, who = bob) => pub.waitForTransactionReceipt({ hash: await who.sendTransaction({ to, data: encodeFunctionData({ abi, functionName, args }) }) });
  await w(NVDA, erc, "approve", [D.vault, 10n ** 20n]);
  await w(D.vault, vaultAbi, "deposit", [NVDA, 5n * 10n ** 18n, mine.args.precommitment]);
  await t(p, "scan").click();
  await t(p, "copies").waitFor({ timeout: 30_000 });
  const own = await notes(p);
  check("a larger copied deposit is reported, not shown and not counted", own.length === 1 && own[0].value === "2000000000000000000");

  // USDG from another public wallet, so the loan can be repaid in full later.
  await t(p, "asset-usdg").click();
  await t(p, "deposit-amount").fill("120");
  await t(p, "deposit").click();
  check("deposit of 120 USDG", await step(p, /Deposited/));
  // A flagged payer deposits too: the publisher must hold that one.
  const flagged = createWalletClient({ account: acc(5), chain, transport: http(rpc) });
  await w(USDG, parseAbi(["function transfer(address,uint256) returns (bool)"]), "transfer", [acc(5).address, 20_000_000n]);
  await w(USDG, erc, "approve", [D.vault, 20_000_000n], flagged);
  await w(D.vault, vaultAbi, "deposit", [USDG, 20_000_000n, 12345n], flagged);

  const dry = await run("keeper/publisher.mts");
  check("publisher without --send only says what it would do", dry.code === 0 && /would publish/.test(dry.out));
  const r1 = await publish();
  check("publisher approves deposits and holds the flagged one", /publishing 3 labels/.test(r1.out) && /held USDG/.test(r1.out));
  await t(p, "scan").click();
  await untilNotes(p, () => [...document.querySelectorAll('[data-testid="note"]')].every((x) => x.dataset.approved === "true"));

  // ------------------------------------------------------------------- loan
  await t(p, "tab-open").click();
  await t(p, "collateral").fill("1.5");
  await t(p, "borrow").fill("900");
  check("a loan over the limit is stopped before anything is signed", await t(p, "open").isDisabled());
  await t(p, "borrow").fill("60");
  await t(p, "via-wallet").click();
  check("sending from the depositing wallet shows the linkage warning", /made one of your deposits/.test(await t(p, "link-warning").textContent()));
  await t(p, "via-relay").click();
  const feeRouterBefore = await bal(USDG, D.feeRouter);
  p.sent = [];
  await p.waitForFunction(() => !document.querySelector('[data-testid="open"]').disabled, null, { timeout: 20_000 });
  const txs = await pub.getTransactionCount({ address: acc(0).address });
  const t0 = Date.now();
  await t(p, "open").click();
  check("loan opened through the relayer with a proof made in the browser", await step(p, /Loan opened/), `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check("fee router received exactly 0.10%", (await bal(USDG, D.feeRouter)) - feeRouterBefore === 60_000n);
  const seed = JSON.parse(readFileSync(backup, "utf8"));
  const bodies = p.sent.join("\n");
  check("no request carried the key, the backup or the passphrase", !bodies.includes(seed.data.slice(2, 40)) && !bodies.includes(PASS));
  check("the visitor's wallet sent nothing for the loan", (await pub.getTransactionCount({ address: acc(0).address })) === txs);
  await t(p, "tab-repay").click();
  const loan = t(p, "loan").first();
  await loan.waitFor();
  const L = await loan.evaluate((x) => ({ ...x.dataset }));
  check("position belongs to the one-time address with the right size", L.collateral === "1500000000000000000" && BigInt(L.debt) >= 60_000_000n && BigInt(L.debt) < 60_001_000n, `health ${L.health}`);

  // A second loan from what is left of the same note, so requests could tie two loans together.
  await t(p, "tab-open").click();
  await t(p, "collateral").fill("0.4");
  await t(p, "borrow").fill("15");
  await p.waitForFunction(() => !document.querySelector('[data-testid="open"]').disabled, null, { timeout: 20_000 });
  await t(p, "open").click();
  check("second loan, from another one-time address", await step(p, /Loan opened/));
  await t(p, "tab-repay").click();
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="loan"]').length === 2, null, { timeout: 30_000 });
  await requestChecks("two loans open");
  if (process.argv.includes("--privacy")) throw END;

  // ------------------------------------------------------- repay a part, then all
  const card = t(p, "loan").first();
  const ready = () => p.waitForFunction(() => !document.querySelector('[data-testid="loan-go"]').disabled, null, { timeout: 20_000 });
  await card.getByTestId("repay-amount").fill("20");
  await ready();
  await card.getByTestId("loan-go").click();
  check("partial repayment", await step(p, /Repaid\./));
  await p.waitForFunction(() => Number(document.querySelector('[data-testid="loan"]')?.dataset.debt ?? 1e9) < 41e6, null, { timeout: 30_000 });
  await card.getByTestId("mode-release").click();
  await card.getByTestId("release-amount").fill("0.2");
  await ready();
  await card.getByTestId("loan-go").click();
  check("collateral taken out while the loan is open", await step(p, /taken out/));
  await card.getByTestId("mode-repay").click();
  await ready();
  await card.getByTestId("loan-go").click();
  check("full repayment returns the collateral", await step(p, /Repaid\. The collateral/));
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="loan"]').length === 1, null, { timeout: 30_000 });
  // A stranger adds collateral to the second loan on Morpho.
  const second = (await pub.getContractEvents({ address: D.flows, abi: vaultAbi, eventName: "LoanOpened", fromBlock: BigInt(D.fromBlock) })).at(-1).args;
  const morpho = parseAbi(["struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }", "function idToMarketParams(bytes32) view returns (address, address, address, address, uint256)", "function supplyCollateral(MarketParams m, uint256 assets, address onBehalf, bytes data)"]);
  const MORPHO = "0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010";
  const mp = await pub.readContract({ address: MORPHO, abi: morpho, functionName: "idToMarketParams", args: [second.marketId] });
  await w(NVDA, erc, "approve", [MORPHO, 10n ** 17n]);
  await w(MORPHO, morpho, "supplyCollateral", [{ loanToken: mp[0], collateralToken: mp[1], oracle: mp[2], irm: mp[3], lltv: mp[4] }, 10n ** 17n, second.oneTime, "0x"]);
  await p.waitForFunction(() => document.querySelector('[data-testid="loan"]')?.dataset.outside === "100000000000000000", null, { timeout: 45_000 });
  check("collateral from a stranger is shown apart and not counted", (await card.evaluate((x) => x.dataset.collateral)) === "400000000000000000");
  await ready();
  await card.getByTestId("loan-go").click();
  check("second loan repaid and closed", await step(p, /Repaid\. The collateral/));
  await p.waitForFunction(() => !document.querySelector('[data-testid="loan-go"]'), null, { timeout: 30_000 });
  const rest = await card.evaluate((x) => ({ ...x.dataset }));
  check("no open loan is left; the stranger's collateral stays with the one-time address", rest.collateral === "0" && rest.debt === "0" && rest.outside === "100000000000000000" && (await card.getByText("cannot become a private note").count()) === 1);

  const r2 = await publish();
  check("the publisher approves every loan note although a stranger added collateral", /success/.test(r2.out) && !/cannot|could not|waits for the operator/.test(r2.out));
  await t(p, "tab-balance").click();
  await t(p, "scan").click();
  await untilNotes(p, () => document.querySelectorAll('[data-testid="note"]').length > 3 && [...document.querySelectorAll('[data-testid="note"]')].every((x) => x.dataset.approved === "true"));
  const after = await notes(p);
  const nv = after.filter((x) => x.asset === "nvda").reduce((a, x) => a + BigInt(x.value), 0n);
  check("all 2 NVDA are back in the private balance, less the relay fee of the release", nv <= 2n * 10n ** 18n && nv > 199n * 10n ** 16n, String(nv));

  // --------------------------------------------------------------- cash out
  const far = "0x00000000000000000000000000000000000face1";
  const farBefore = await bal(USDG, far);
  await t(p, "tab-cash").click();
  const opt = await t(p, "cash-note").locator("option").evaluateAll((l) => l.find((o) => /USDG/.test(o.textContent))?.value);
  await t(p, "cash-note").selectOption(opt);
  await t(p, "cash-amount").fill("5");
  await t(p, "cash-to").fill(far);
  await p.waitForFunction(() => !document.querySelector('[data-testid="cash"]').disabled, null, { timeout: 20_000 });
  const asked = (await (await fetch(`${site}/api/relay`)).json()).fees.cashOut;
  await t(p, "cash").click();
  check("cash out to a fresh address", await step(p, /Sent/));
  const got = (await bal(USDG, far)) - farBefore;
  // The local chain's gas price is far above the real one, so the fee is compared with the relayer's own quote.
  const paid = 5_000_000 - Number(got);
  check("it received 5 USDG less the relay fee that was quoted", paid > 0 && Math.abs(paid - asked) <= asked * 0.1 + 1_000, `paid ${paid}, quoted ${Math.round(asked)}`);

  // ------------------------------------------------- restore in a clean browser
  const q = await open(0);
  await q.goto(`${site}/loan#balance`, { waitUntil: "networkidle" });
  await t(q, "toggle-restore").click();
  await t(q, "restore-file").setInputFiles(backup);
  await t(q, "pass").fill(PASS);
  await t(q, "restore").click();
  await untilNotes(q, () => document.querySelectorAll('[data-testid="note"]').length > 0);
  await p.reload({ waitUntil: "load" });
  await t(p, "tab-balance").click();
  await t(p, "unlock-pass").fill(PASS);
  await t(p, "unlock").click();
  await untilNotes(p, () => document.querySelectorAll('[data-testid="note"]').length > 0);
  const key = (l) => l.map((x) => `${x.asset}${x.value}`).sort().join();
  check("another browser finds the same notes from the backup alone", key(await notes(q)) === key(await notes(p)), `${(await notes(q)).length} notes`);

  // -------------------------------------------------------------- exit right
  await connect(q);
  const before = await bal(NVDA, acc(0).address);
  const direct = q.locator('[data-testid="note"][data-asset="nvda"]', { hasText: "from deposit" }).first();
  const val = BigInt(await direct.getAttribute("data-value"));
  await direct.getByTestId("exit-toggle").click();
  await direct.getByTestId("exit").click();
  check("exit right on the original deposit, with a copy in the pool", await step(q, /Taken out to your wallet/));
  check("the wallet received the whole note", (await bal(NVDA, acc(0).address)) - before === val, String(val));

  await requestChecks("whole visit, with a restored browser");

  // ------------------------------------------------------------ after connect
  for (const width of [360, 390, 768, 1000, 1100, 1440]) {
    await q.setViewportSize({ width, height: 800 });
    const over = await q.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const hd = await q.locator("header.hd").evaluate((h) => [...h.children].filter((c) => getComputedStyle(c).display !== "none").every((c) => c.getBoundingClientRect().right <= h.getBoundingClientRect().right + 1));
    check(`connected, ${width}px: no sideways scroll, header fits`, over <= 0 && hd, `${over}px`);
  }
  await q.setViewportSize({ width: 1440, height: 900 });
  await t(q, "account-chip").click();
  await t(q, "account-disconnect").click();
  check("disconnect returns the Connect button", await t(q, "nav-connect").isVisible());
  check("no script errors", p.errors.length + q.errors.length === 0, [...p.errors, ...q.errors].slice(0, 3).join(" | "));
} catch (e) {
  if (e !== END) {
  failed.push(`stopped: ${e.message.split("\n")[0]}`);
  console.log("STOPPED", e.message.slice(0, 600));
  for (const c of b.contexts()) for (const [i, pg] of c.pages().entries()) await pg.screenshot({ path: join(tmpdir(), `nomiro-e2e-stop-${i}.png`), fullPage: true }).catch(() => {});
  console.log(relayLog.slice(-600));
  }
} finally {
  await b.close();
  for (const k of kids) k.kill();
  for (const f of [env.RELAYER_KEY_FILE, env.PUBLISHER_KEY_FILE, screening, join(tmpdir(), `nomiro-e2e-backup-${process.pid}.json`)]) rmSync(f, { force: true });
}
console.log(`\n${passed} checks passed, ${failed.length} failed`);
for (const f of failed) console.log("  -", f);
process.exit(failed.length ? 1 : 0);
