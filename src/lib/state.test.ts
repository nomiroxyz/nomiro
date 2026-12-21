import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress } from "viem";
import { ASSETS, CONTRACTS, DEPLOYED, depositsOpen, isDeployed, PUBLISHER_LIVE } from "@/config/contracts";
import { waitText } from "@/lib/format";
import { teamLines } from "@/lib/team";

test("the recorded deployment is complete: checksummed, different addresses, one pool per asset, eleven transactions", () => {
  const { pools, fromBlock, deployTxs, ...rest } = DEPLOYED;
  const all = [...Object.values(rest), ...Object.values(pools)];
  for (const a of all) assert.equal(getAddress(a), a);
  assert.equal(new Set(all).size, 11);
  assert.deepEqual(Object.keys(pools), ASSETS.map((a) => a.key));
  assert.equal(new Set(deployTxs.filter((h) => /^0x[0-9a-f]{64}$/.test(h))).size, 11);
  assert.ok(fromBlock > 0);
});

test("contracts are live, and deposits open only together with the publisher", () => {
  assert.equal(CONTRACTS.vault, DEPLOYED.vault);
  assert.equal(isDeployed(), true);
  assert.equal(depositsOpen(), PUBLISHER_LIVE);
});

test("a waiting time is written in the largest whole unit", () => {
  assert.deepEqual([21600, 3600, 5400, 45, 0, null].map((x) => waitText(x)), ["6 hours", "1 hour", "90 minutes", "45 seconds", "None", "Not read"]);
});

test("a repaid team loan reads as closed, not as an empty result", () => {
  const nvda = { symbol: "NVDA", decimals: 18 };
  const team = { oneTime: "0x1", marketId: "0x2", fundingTx: "0x3", label: "Team loan" };
  const none = { collateral: 0n, debt: 0n };
  assert.deepEqual(teamLines({ ...team, closingTx: "0x4" }, none, nvda), ["Closed: the debt is repaid and the collateral is out"]);
  assert.match(teamLines(team, none, nvda)[0], /no collateral and no debt/);
  assert.deepEqual(teamLines(team, { collateral: 10n ** 18n, debt: 20_000_000n }, nvda), ["Collateral 1 NVDA", "Debt 20 USDG"]);
});
