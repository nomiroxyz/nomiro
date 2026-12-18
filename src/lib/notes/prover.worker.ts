/// <reference lib="webworker" />
import { groth16 } from "snarkjs";
import circuits from "@/config/circuits.json";
import { keysFrom } from "@/lib/notes/crypto";
import { scan, type Events, type Scopes } from "@/lib/notes/scan";
import type { Inputs } from "@/lib/notes/steps";

/*
 * Heavy work off the page: reading the events and making proofs. Circuit files come from this site's own origin and are used
 * only when their sha256 is the one compiled into the page.
 */
type Job =
  | { id: number; kind: "scan"; seed: `0x${string}`; events: Events; scopes: Scopes; loans: string[] }
  | { id: number; kind: "check"; files: string[] }
  | { id: number; kind: "prove"; circuit: "withdraw" | "commitment"; inputs: Inputs };

const files = new Map<string, Promise<Uint8Array>>();
const hexOf = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
function load(name: string) {
  let f = files.get(name);
  if (!f) {
    f = (async () => {
      const res = await fetch(`/circuits/${name}`);
      if (!res.ok) throw new Error(`Could not load ${name}.`);
      const body = await res.arrayBuffer();
      if (hexOf(await crypto.subtle.digest("SHA-256", body)) !== (circuits as Record<string, string>)[name]) throw new Error(`${name} does not match its published checksum, so it was not used.`);
      return new Uint8Array(body);
    })();
    f.catch(() => files.delete(name));
    files.set(name, f);
  }
  return f;
}

self.onmessage = async (e: MessageEvent<Job>) => {
  const j = e.data;
  try {
    let result: unknown;
    if (j.kind === "scan") result = scan(keysFrom(j.seed), j.events, j.scopes, j.loans);
    else if (j.kind === "check") result = await Promise.all(j.files.map(async (f) => [f, (await load(f)).byteLength]));
    else {
      const [wasm, zkey, vkey] = await Promise.all([load(`${j.circuit}.wasm`), load(`${j.circuit}.zkey`), load(`${j.circuit}.vkey.json`)]);
      const { proof, publicSignals } = await groth16.fullProve(j.inputs, wasm, zkey);
      const good = await groth16.verify(JSON.parse(new TextDecoder().decode(vkey)), publicSignals, proof);
      if (!good) throw new Error("The proof made here did not verify, so nothing was sent.");
      result = { pi_a: proof.pi_a, pi_b: proof.pi_b, pi_c: proof.pi_c, publicSignals };
    }
    postMessage({ id: j.id, result });
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err);
    postMessage({ id: j.id, error: /assert|constraint/i.test(m) ? "The proof inputs do not fit together. Scan your balance again." : m });
  }
};
