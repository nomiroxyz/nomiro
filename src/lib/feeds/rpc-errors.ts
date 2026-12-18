/*
 * How an upstream JSON-RPC error becomes an error the site may show. Kept apart from rpc.ts (no server-only import) so it is
 * unit tested. No text from the upstream message is ever returned:
 *   - code 3 (a revert) -> the fixed message "execution reverted" plus the revert data, only when it is whole-byte hex of at
 *     most 4,096 characters (the browser decodes Error(string) and custom-error selectors from it);
 *   - anything else -> the fixed message "RPC refused the request", no data. For eth_sendRawTransaction and eth_estimateGas it
 *     is final (no other endpoint is tried); reads may still try the next endpoint and end with the same fixed message.
 */

export const GENERIC_REFUSAL = "RPC refused the request";
export const REVERTED = "execution reverted";
const HEX_DATA = /^0x([0-9a-fA-F]{2})*$/;

type Ctor<E> = new (message: string, revert?: boolean, data?: string | null, status?: number, final?: boolean) => E;

export function revertData(data: unknown): string | null {
  return typeof data === "string" && data.length <= 4_096 && HEX_DATA.test(data) ? data : null;
}

export function upstreamError<E>(error: { message?: string; code?: number; data?: unknown }, Err: Ctor<E>, method = ""): E {
  if (error.code === 3) return new Err(REVERTED, true, revertData(error.data), 0, true);
  const final = method === "eth_sendRawTransaction" || method === "eth_estimateGas";
  return new Err(GENERIC_REFUSAL, false, null, 0, final);
}
