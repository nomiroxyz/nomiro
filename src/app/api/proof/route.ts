import { BRAND, CHAIN, TOKEN } from "@/config/brand";
import circuits from "@/config/circuits.json";
import { ASSETS, CONTRACTS, depositsOpen, EXTERNAL, isDeployed, MARKETS, PARAMS, PUBLISHER_LIVE, TEAM_PROOF } from "@/config/contracts";
import creation from "@/lib/contracts/creation.json";
import { allowPublic, tooMany } from "@/lib/guard";
import { getSnapshot } from "@/lib/server/markets";
import { relayerUrl } from "@/lib/server/relayer";
import { ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/* GET /api/proof: everything the site claims, with the address or number behind it. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "proof", 20, 400))) return tooMany();
  const snapshot = await getSnapshot();
  return ok(
    {
      project: BRAND.name,
      what: BRAND.description,
      chain: { name: CHAIN.name, id: CHAIN.id },
      contracts: { deployed: isDeployed(), ...CONTRACTS, creationCodeSha256: Object.fromEntries(Object.entries(creation).map(([n, c]) => [n, c.sha256])) },
      status: { depositsOpen: depositsOpen(), publisherLive: PUBLISHER_LIVE, relayerConfigured: Boolean(relayerUrl()) },
      external: EXTERNAL,
      markets: MARKETS,
      assets: ASSETS.map((a) => ({ ...a, cap: String(a.cap), min: String(a.min) })),
      parameters: PARAMS,
      proofFilesSha256: circuits,
      teamLoan: TEAM_PROOF.length ? TEAM_PROOF : null,
      token: { symbol: BRAND.symbol, exists: TOKEN.isLive, address: TOKEN.isLive ? BRAND.ca : null },
      powers: {
        publisher: "adds labels of real deposits to the approved set; cannot remove one, move funds or stop the exit right",
        owner: "after a public wait in the timelock (6 hours at deployment, now.settingsDelay is the current value in seconds): replace the publisher, change deposit caps, name the token for the burn once, change the length of the wait itself and the timelock roles. A shorter wait must first wait the current time; later changes then wait only the new time",
        relayer: "sends finished steps; cannot change them",
        nobody: "pause, upgrade, change fees or markets, move pool funds",
      },
      limits: [
        "The position, its size and its liquidation price are public under the one-time address.",
        "Deposits and exits are public with amount and time; only the link between them is not published and it can be guessed in a small pool.",
        "Losing the key or its passphrase means losing deposits and collateral.",
        "Loans can be liquidated, and token issuers can pause, block or burn.",
      ],
      now: snapshot,
    },
    15,
  );
}
