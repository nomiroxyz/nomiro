import { List, Row } from "@/components/site/ui";
import { BRAND, TOKEN } from "@/config/brand";
import { isDeployed, PUBLISHER_LIVE, TEAM_PROOF } from "@/config/contracts";
import { pageMeta } from "@/lib/seo";
import { relayerUrl } from "@/lib/server/relayer";

// The relayer line follows the running server, not the build.
export const dynamic = "force-dynamic";
export const metadata = pageMeta({ path: "/roadmap", title: "Roadmap | NOMIRO", description: "What is built, what is missing before deposits open, and what is only planned." });

export default function Roadmap() {
  const live = isDeployed();
  const relayer = Boolean(relayerUrl());
  return (
    <div className="wrap page">
      <h1>Roadmap</h1>
      <p className="lede">Built means the code exists and its tests pass. Planned means nobody has started. No dates, because we would be guessing.</p>
      <div className="rows mt-20">
        <Row title="Stage 1, built">
          <List
            items={[
              "Pools for USDG, NVDA, GOOGL, SPY and QQQ, with the exit right",
              "Loans on four Morpho Blue markets from one-time addresses: open, add, repay, take out, cash out",
              "Key, encrypted backup and proofs in the browser, and recovery from the backup alone",
              "Publisher and relayer programs",
            ]}
          />
        </Row>
        <Row title="Before we invite deposits">
          <List
            items={[
              live ? "Contracts deployed on Robinhood Chain and their source verified: done" : "Deploy the contracts on Robinhood Chain",
              PUBLISHER_LIVE ? "Publisher running with a screening list, deposits open: done" : "Run the publisher with a screening list. Deposits stay closed until then",
              relayer ? "Relayer set up: done" : "Run the relayer. Until then a step can only be sent from a wallet of your own",
              TEAM_PROOF.length ? "The team's own small loan: done" : "Open the team's own small loan and list it under Evidence",
              TOKEN.isLive ? `${BRAND.symbol}: exists` : `${BRAND.symbol}: does not exist yet`,
            ]}
          />
        </Row>
        <Row title="Stage 2, planned">
          <List
            items={[
              "Use several notes in one step",
              "Health warnings that reach you while the page is closed",
              "More than one independent relayer",
              "A second team that approves deposits, so no single key can hold one back",
              "More collateral, only where an existing market has enough liquidity",
            ]}
          />
        </Row>
      </div>
    </div>
  );
}
