import { CHAIN } from "@/config/brand";
import { depositsOpen, isDeployed, PUBLISHER_LIVE } from "@/config/contracts";
import { rpcBatch } from "@/lib/feeds/rpc";
import { allowPublic, tooMany } from "@/lib/guard";
import { cacheGet, cacheSet } from "@/lib/server/cache";
import { relayerUrl } from "@/lib/server/relayer";
import { ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/* GET /api/health: chain id and head block from the RPC, build commit. Full picture: /api/proof. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "health", 30, 600))) return tooMany();
  let p: { chainId: number | null; block: number | null } = { chainId: null, block: null };
  const hit = await cacheGet("health:v1");
  if (hit) p = JSON.parse(hit);
  else {
    try {
      const r = await rpcBatch<string>([{ method: "eth_chainId", params: [] }, { method: "eth_blockNumber", params: [] }]);
      p = { chainId: typeof r[0] === "string" ? Number(BigInt(r[0])) : null, block: typeof r[1] === "string" ? Number(BigInt(r[1])) : null };
      await cacheSet("health:v1", JSON.stringify(p), 15);
    } catch {
      // unreachable: reported as nulls
    }
  }
  return ok({ ok: p.chainId === CHAIN.id, chainId: p.chainId, expectedChainId: CHAIN.id, latestBlock: p.block, contractsDeployed: isDeployed(), publisherLive: PUBLISHER_LIVE, depositsOpen: depositsOpen(), relayerConfigured: Boolean(relayerUrl()), commit: process.env.VERCEL_GIT_COMMIT_SHA || process.env.SOURCE_COMMIT || process.env.NEXT_PUBLIC_COMMIT || null, proof: "/api/proof" });
}
