"use client";

import type { Hex } from "viem";
import type { Events, Scan, Scopes } from "@/lib/notes/scan";
import type { Groth, Inputs } from "@/lib/notes/steps";

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();

function get() {
  if (worker) return worker;
  worker = new Worker(new URL("./prover.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
    const w = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (e.data.error) w?.no(new Error(e.data.error));
    else w?.ok(e.data.result);
  };
  worker.onerror = () => {
    for (const w of waiting.values()) w.no(new Error("The proof worker stopped. Reload the page and try again."));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}
function job<T>(data: object): Promise<T> {
  const id = ++seq;
  return new Promise<T>((ok, no) => {
    waiting.set(id, { ok: ok as (v: unknown) => void, no });
    get().postMessage({ id, ...data });
  });
}
export const scanInWorker = (seed: Hex, events: Events, scopes: Scopes, loans: string[]) => job<Scan>({ kind: "scan", seed, events, scopes, loans });
export const proveInWorker = (circuit: "withdraw" | "commitment", inputs: Inputs) => job<Groth>({ kind: "prove", circuit, inputs });
/** Downloads the named circuit files and checks their sha256. */
export const checkFiles = (files: string[]) => job<[string, number][]>({ kind: "check", files });
