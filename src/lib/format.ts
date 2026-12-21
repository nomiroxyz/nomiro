const nf = (min: number, max: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });

export const usd = (n: number | null | undefined, digits = 2) => (n === null || n === undefined || !Number.isFinite(n) ? "Not read" : `$${nf(digits, digits).format(n)}`);
/** $9.8k, $1.2M; whole dollars below 1,000. */
export function usdShort(n: number | null | undefined) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "Not read";
  if (n >= 1e6) return `$${nf(0, 2).format(n / 1e6)}M`;
  if (n >= 1e3) return `$${nf(0, 1).format(n / 1e3)}k`;
  return `$${nf(0, 0).format(n)}`;
}
export const pct = (n: number | null | undefined, digits = 1) => (n === null || n === undefined || !Number.isFinite(n) ? "Not read" : `${nf(0, digits).format(n * 100)}%`);
export const num = (n: number | null | undefined, digits = 0) => (n === null || n === undefined ? "Not read" : nf(0, digits).format(n));

/** Token units to a plain decimal string, cut (never rounded up) at `digits`. */
export function units(v: bigint | string, decimals: number, digits = 6) {
  const b = BigInt(v);
  const base = 10n ** BigInt(decimals);
  const frac = (b % base).toString().padStart(decimals, "0").slice(0, digits).replace(/0+$/, "");
  const whole = nf(0, 0).format(b / base);
  if (!frac && b !== 0n && b / base === 0n) return `<0.${"0".repeat(Math.max(0, digits - 1))}1`;
  return frac ? `${whole}.${frac}` : whole;
}

/** "1.25" to token units; null when it is not a plain positive decimal with at most `decimals` places. */
export function parseUnits(text: string, decimals: number): bigint | null {
  const t = text.trim();
  if (!/^\d{1,18}(\.\d*)?$|^\.\d+$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  if (f.length > decimals) return null;
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt(f.padEnd(decimals, "0") || "0");
}
export const ago = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
};

/** A waiting time in words: 21600 gives "6 hours". */
export function waitText(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined) return "Not read";
  if (seconds === 0) return "None";
  const [n, unit] = seconds % 3600 === 0 ? [seconds / 3600, "hour"] : seconds % 60 === 0 ? [seconds / 60, "minute"] : [seconds, "second"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}
