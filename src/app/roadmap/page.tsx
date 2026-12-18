import { List, Row } from "@/components/site/ui";
import { BRAND, TOKEN } from "@/config/brand";
import { isDeployed, TEAM_PROOF } from "@/config/contracts";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta({ path: "/roadmap", title: "Roadmap | NOMIRO", description: "What is built, what is missing before launch, and what is only planned." });

export default function Roadmap() {
  const live = isDeployed();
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
        <Row title="Before the first deposit">
          <List
            items={[
              live ? "Contracts deployed on Robinhood Chain: done" : "Deploy the contracts on Robinhood Chain",
              TEAM_PROOF.length ? "The team's own small loan: done" : "Open the team's own small loan and list it under Evidence",
              "Run the publisher with a screening list, and the relayer",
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
