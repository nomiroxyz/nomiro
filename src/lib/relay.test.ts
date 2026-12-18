import { test } from "node:test";
import assert from "node:assert/strict";
import { ASSETS, EXTERNAL, MARKETS } from "@/config/contracts";
import { checkBatch, MAX_CALLS, runRelay, type Call } from "./relay";

const call = (to: string, data = "0x", extra: Record<string, unknown> = {}, method = "eth_call"): Call => ({ method, params: [{ to, data, ...extra }, "latest"] });
const ok = (c: Call | Call[]) => "units" in checkBatch([c].flat());

test("the site's own reads pass, other targets do not", () => {
  for (const to of [EXTERNAL.morpho, EXTERNAL.irm, ASSETS[1].address, MARKETS[3].oracle]) assert.ok(ok(call(to, "0x12345678")));
  assert.ok(!ok(call("0x000000000000000000000000000000000000dead", "0x12345678")));
});

test("estimates go only to contracts the site writes to, or plain transfers", () => {
  assert.ok(ok(call(ASSETS[0].address, "0x12345678", {}, "eth_estimateGas")));
  assert.ok(!ok(call(EXTERNAL.morpho, "0x12345678", {}, "eth_estimateGas")));
  assert.ok(ok(call("0x000000000000000000000000000000000000dead", "0x", { value: "0x1" }, "eth_estimateGas")));
});

test("overrides, value reads, sending, logs, odd fields and high gas are refused", () => {
  const t = EXTERNAL.morpho;
  assert.ok(!ok({ method: "eth_call", params: [{ to: t }, "latest", {}] }));
  assert.ok(!ok(call(t, "0x", { value: "0x1" })));
  assert.ok(!ok({ method: "eth_sendRawTransaction", params: ["0x02"] }));
  assert.ok(!ok({ method: "eth_getLogs", params: [{}] }));
  assert.ok(!ok(call(t, "0x", { TO: t })));
  assert.ok(!ok(call(t, "0x", { gas: "0xffffffff" })));
  assert.ok(!ok(call(t, `0x${"00".repeat(7000)}`)));
  assert.ok(!ok({ method: "eth_getBlockByNumber", params: ["latest", true] }));
  assert.ok(!ok(Array.from({ length: MAX_CALLS + 1 }, () => call(t))));
  assert.ok(!ok({ method: "toString" }));
});

test("a refused request never reaches the budget or the RPC; a busy one never reaches the RPC", async () => {
  let charged = 0;
  let sent = 0;
  const deps = (refuse: string | null) => ({ charge: async () => (charged++, refuse), one: async () => (sent++, { result: "0x" }), many: async () => (sent++, []) });
  assert.equal((await runRelay({ method: "eth_getLogs" }, deps(null))).status, 400);
  assert.deepEqual([charged, sent], [0, 0]);
  assert.equal((await runRelay({ method: "eth_blockNumber" }, deps("busy"))).status, 429);
  assert.deepEqual([charged, sent], [1, 0]);
  assert.equal((await runRelay({ method: "eth_blockNumber" }, deps(null))).status, 200);
  assert.equal(sent, 1);
});
