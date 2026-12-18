import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_FEE_FLOOR_WEI, PRIORITY_FEE_WEI, buildTxFees, formatEth, gasShortfall, maxGasCostWei } from "./txfees";

test("gas gets a 30% buffer, rounded up", () => {
  assert.equal(BigInt(buildTxFees("0x3c0f0", "0x1").gas), 319_800n); // 246,000 gas
  assert.equal(BigInt(buildTxFees(21_001n, 1n).gas), 27_302n); // 27,301.3 rounds up
});

test("max fee is twice the base fee plus the tip, never below the floor", () => {
  const busy = buildTxFees(100_000n, 1_000_000_000n); // 1 gwei base fee
  assert.equal(BigInt(busy.maxFeePerGas), 2_000_000_000n + PRIORITY_FEE_WEI);
  const quiet = buildTxFees(100_000n, "0x1314e50"); // 0.02001 gwei, as seen on Robinhood Chain
  assert.equal(BigInt(quiet.maxFeePerGas), MAX_FEE_FLOOR_WEI + PRIORITY_FEE_WEI);
  assert.ok(BigInt(quiet.maxFeePerGas) >= 0x1314e50n + PRIORITY_FEE_WEI);
});

test("fields are hex, the tip is non-zero and the type is EIP-1559", () => {
  const f = buildTxFees(50_000n, 0n);
  assert.equal(f.type, "0x2");
  assert.equal(BigInt(f.maxPriorityFeePerGas), 1_000_000n);
  for (const v of [f.gas, f.maxFeePerGas, f.maxPriorityFeePerGas]) assert.match(v, /^0x[0-9a-f]+$/);
});

test("bad inputs are refused instead of producing a guess", () => {
  assert.throws(() => buildTxFees("0x0", 1n));
  assert.throws(() => buildTxFees("12", 1n));
  assert.throws(() => buildTxFees(1n, "nope"));
});

test("max gas cost is gas limit times max fee", () => {
  const f = buildTxFees(100_000n, 0n); // gas 130,000, max fee 0.051 gwei
  assert.equal(maxGasCostWei(f), 130_000n * (MAX_FEE_FLOOR_WEI + PRIORITY_FEE_WEI));
});

test("ETH amounts read as short decimals", () => {
  assert.equal(formatEth(0n), "0");
  assert.equal(formatEth(10n ** 18n), "1");
  assert.equal(formatEth(1_234_567_000_000_000_000n), "1.2345");
  assert.equal(formatEth(6_630_000_000_000n), "0.00000663");
  assert.equal(formatEth(1n), "0.000000000000000001");
  assert.throws(() => formatEth(-1n));
});

test("a wallet without enough ETH for gas is stopped before it opens", () => {
  const f = buildTxFees(246_000n, "0x1314e50");
  const need = maxGasCostWei(f);
  const msg = gasShortfall("0x0", f, "Robinhood Chain");
  assert.ok(msg);
  assert.match(msg!, /^This wallet has 0 ETH on Robinhood Chain; this step needs about 0\.0000\d+ ETH for gas/);
  assert.equal(gasShortfall(need - 1n, f, "Robinhood Chain") !== null, true);
  assert.equal(gasShortfall(need, f, "Robinhood Chain"), null);
  assert.equal(gasShortfall(`0x${(need * 2n).toString(16)}`, f, "Robinhood Chain"), null);
  assert.throws(() => gasShortfall("lots", f, "Robinhood Chain"));
});
