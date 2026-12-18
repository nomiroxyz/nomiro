import { hexToBytes, toHex, type Hex } from "viem";
import { isSeed } from "@/lib/notes/crypto";

/*
 * The only copy of a visitor's key that ever leaves memory: AES-256-GCM under a passphrase (PBKDF2-SHA-256). The same text is
 * kept in this browser and downloaded as the backup file. NOMIRO never receives it.
 */
export const ITERATIONS = 600_000;
export const MIN_PASS = 10;
export type Backup = { nomiro: 1; kdf: "PBKDF2-SHA256"; iterations: number; salt: Hex; iv: Hex; data: Hex };

const b = (x: Uint8Array) => x as Uint8Array<ArrayBuffer>;
async function keyOf(pass: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey("raw", b(new TextEncoder().encode(pass.normalize("NFKC"))), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: b(salt), iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function lock(seed: Hex, pass: string, iterations = ITERATIONS): Promise<Backup> {
  if (pass.length < MIN_PASS) throw new Error(`Use at least ${MIN_PASS} characters.`);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv: b(iv) }, await keyOf(pass, salt, iterations), b(hexToBytes(seed)));
  return { nomiro: 1, kdf: "PBKDF2-SHA256", iterations, salt: toHex(salt), iv: toHex(iv), data: toHex(new Uint8Array(data)) };
}

export function parseBackup(text: string): Backup {
  let v: Partial<Backup>;
  try {
    v = JSON.parse(text) as Partial<Backup>;
  } catch {
    throw new Error("This file is not a NOMIRO backup.");
  }
  const hex = (x: unknown, bytes: number) => typeof x === "string" && new RegExp(`^0x[0-9a-f]{${bytes * 2}}$`).test(x);
  if (v?.nomiro !== 1 || v.kdf !== "PBKDF2-SHA256" || !Number.isInteger(v.iterations) || v.iterations! < 1 || v.iterations! > 5_000_000 || !hex(v.salt, 16) || !hex(v.iv, 12) || !hex(v.data, 48))
    throw new Error("This file is not a NOMIRO backup.");
  return v as Backup;
}

export async function unlock(backup: Backup, pass: string): Promise<Hex> {
  const key = await keyOf(pass, hexToBytes(backup.salt), backup.iterations);
  let raw: ArrayBuffer;
  try {
    raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b(hexToBytes(backup.iv)) }, key, b(hexToBytes(backup.data)));
  } catch {
    throw new Error("Wrong passphrase, or the file was changed.");
  }
  const seed = toHex(new Uint8Array(raw));
  if (!isSeed(seed)) throw new Error("This file is not a NOMIRO backup.");
  return seed;
}
