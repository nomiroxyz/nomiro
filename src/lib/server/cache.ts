import "server-only";
import { MemoryKV } from "@/lib/memkv";
import { getStore } from "@/lib/server/store";

/*
 * Read-through cache for chain reads that do not change (finished log windows, block timestamps, verified-source lookups).
 * Uses the shared store when configured (kv-gateway), else a bounded in-memory map per server instance.
 */
const mem = new MemoryKV(20_000, 64 * 1024 * 1024);

export async function cacheGet(key: string): Promise<string | null> {
  const store = getStore();
  if (store) {
    try {
      const v = await store.get(`c:${key}`);
      if (v !== null) return v;
    } catch {
      // fall through to memory
    }
  }
  return mem.get(key);
}

export async function cacheSet(key: string, value: string, ttlSec: number): Promise<void> {
  mem.set(key, value, ttlSec);
  const store = getStore();
  if (store) {
    try {
      await store.setEx(`c:${key}`, value, ttlSec);
    } catch {
      // memory copy is enough for this instance
    }
  }
}

export const cacheMode = () => (getStore() ? "shared store" : "memory of this server instance");
