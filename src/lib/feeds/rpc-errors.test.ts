import { test } from "node:test";
import assert from "node:assert/strict";
import { GENERIC_REFUSAL, REVERTED, upstreamError } from "./rpc-errors";

class E extends Error {
  constructor(message: string, readonly revert = false, readonly data: string | null = null, readonly status = 0, readonly final = false) {
    super(message);
  }
}
const shown = (e: E) => JSON.stringify({ message: e.message, data: e.data });

test("(1) a code 3 revert carries only the fixed text and hex data", () => {
  const e = upstreamError({ code: 3, message: "execution reverted: https://x.alchemy.com/v2/SECRETKEY123456789012345", data: "0x08c379a0" }, E);
  assert.equal(e.revert, true);
  assert.equal(e.message, REVERTED);
  assert.equal(e.data, "0x08c379a0");
  assert.ok(!shown(e).includes("alchemy") && !shown(e).includes("SECRET"));
});

test("(2) any other code with a URL in the message gives the generic text only", () => {
  const e = upstreamError({ code: -32000, message: "execution reverted via https://x.alchemy.com/v2/SECRETKEY123456789012345", data: "0x1234" }, E, "eth_estimateGas");
  assert.equal(e.revert, false);
  assert.equal(e.message, GENERIC_REFUSAL);
  assert.equal(e.data, null);
  assert.equal(e.final, true);
  assert.ok(!shown(e).includes("alchemy") && !shown(e).includes("SECRET"));
  assert.equal(upstreamError({ code: -32000, message: "x" }, E, "eth_call").final, false);
});

test("(3) non-hex, odd-length or oversized revert data is dropped", () => {
  assert.equal(upstreamError({ code: 3, message: "r", data: "https://x.alchemy.com/v2/SECRET" }, E).data, null);
  assert.equal(upstreamError({ code: 3, message: "r", data: "0x123" }, E).data, null);
  assert.equal(upstreamError({ code: 3, message: "r", data: "0x" + "ab".repeat(2_048) }, E).data, null);
  assert.equal(upstreamError({ code: 3, message: "r", data: "0x" + "ab".repeat(2_047) }, E).data?.length, 4_096);
});
