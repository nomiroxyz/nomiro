import { NextResponse } from "next/server";
import { toFunctionSelector, type AbiFunction } from "viem";
import { FLOWS_ABI } from "@/lib/abi";
import { allowPublic, badBody, readBody, tooLarge, tooMany } from "@/lib/guard";
import { relayerFetch, type Quote } from "@/lib/server/relayer";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STEPS = new Set(FLOWS_ABI.filter((x): x is Extract<(typeof FLOWS_ABI)[number], { type: "function" }> => x.type === "function" && x.stateMutability === "nonpayable").map((x) => toFunctionSelector(x as AbiFunction)));
const noStore = { headers: { "cache-control": "no-store" } };

/* GET: the relayer's fees. POST {data}: one finished NomiroFlows call. The proof fixes amounts and addresses, so neither this route nor the relayer can change them. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "relay-quote", 40, 600))) return tooMany();
  const r = await relayerFetch<Quote>("/quote");
  return NextResponse.json(r.body, { status: r.status, ...noStore });
}

export async function POST(request: Request) {
  if (!(await allowPublic(getStore(), request, "relay-send", 10, 120))) return tooMany();
  const b = await readBody<{ data?: unknown }>(request, 14_000);
  if (!b.ok) return b.tooLarge ? tooLarge() : badBody();
  const data = b.value?.data;
  if (typeof data !== "string" || !/^0x([0-9a-f]{2})+$/i.test(data) || !STEPS.has(data.slice(0, 10).toLowerCase() as `0x${string}`)) return badBody();
  const r = await relayerFetch<{ hash: string }>("/send", JSON.stringify({ data }));
  return NextResponse.json(r.body, { status: r.status, ...noStore });
}
