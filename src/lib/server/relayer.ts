import "server-only";
import { readCappedResponse } from "@/lib/server/capped";

/*
 * The relayer is a separate program (keeper/relayer.mts) that pays gas for private steps and is paid from them. The site only
 * passes requests to it. RELAYER_URL is server-side; without it the app says so and offers sending from another wallet.
 */
export const relayerUrl = () => {
  const u = process.env.RELAYER_URL ?? "";
  return /^https?:\/\/[^\s]+$/.test(u) ? u.replace(/\/$/, "") : null;
};

export type Quote = { address: string; fees: Record<"open" | "close" | "release" | "cashOut", number>; at: number };

export async function relayerFetch<T>(path: string, body?: string): Promise<{ status: number; body: T | { error: string } }> {
  const base = relayerUrl();
  if (!base) return { status: 503, body: { error: "No relayer is configured for this site yet." } };
  try {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(process.env.RELAYER_TOKEN ? { authorization: `Bearer ${process.env.RELAYER_TOKEN}` } : {}) },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(body ? 45_000 : 8_000),
    });
    const text = await readCappedResponse(res, 20_000);
    return { status: res.status, body: JSON.parse(text ?? "null") ?? { error: "The relayer gave no answer." } };
  } catch {
    return { status: 502, body: { error: "The relayer could not be reached. Nothing was sent." } };
  }
}
