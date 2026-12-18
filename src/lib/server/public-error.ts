/*
 * Errors that reach a public response (/api/proof, /api/rpc, pages) are reduced to a fixed status here. The detail (a Redis or
 * kv-gateway message can carry a host, a URL with credentials or a token fragment; an RPC message can carry the RPC URL) is
 * written to the server log only.
 */

export type PublicFailure = "rpc busy" | "answer too large" | "failed";

/** A fixed word for an error, never its text. */
export function classify(e: unknown): PublicFailure {
  const m = String((e as Error)?.message ?? e ?? "");
  if (/\b429\b|busy|too many requests|rate limit/i.test(m)) return "rpc busy";
  if (/too many logs|more than \d+ (results|logs)|too large|response size/i.test(m)) return "answer too large";
  return "failed";
}

/** Logs the full error on the server and returns "<where>: <fixed status>" for a public response. */
export function publicError(where: string, e: unknown): string {
  console.error(`[nomiro] ${where}:`, e);
  return `${where}: ${classify(e)}`;
}
