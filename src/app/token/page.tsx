import Link from "next/link";
import { CopyCa } from "@/components/site/CopyCa";
import { Addr, List, Row } from "@/components/site/ui";
import { BRAND, TOKEN, chartUrl } from "@/config/brand";
import { CONTRACTS, EXTERNAL, PARAMS } from "@/config/contracts";
import { ROUTER_ABI } from "@/lib/abi";
import { num, units } from "@/lib/format";
import { pageMeta } from "@/lib/seo";
import { readBatch } from "@/lib/server/markets";

export const dynamic = "force-dynamic";
export const metadata = pageMeta({ path: "/token", title: "$NOMIRO | NOMIRO", description: "The $NOMIRO token: its address, what works without it, and how half of the borrow fee is set aside for burning it." });

export default async function Token() {
  const pot = CONTRACTS.feeRouter ? ((await readBatch([{ to: CONTRACTS.feeRouter, abi: ROUTER_ABI, fn: "burnPot" }]).catch(() => [null]))[0] as bigint | null) : null;
  const chart = chartUrl(BRAND.ca);
  return (
    <div className="wrap page">
      <h1>{BRAND.symbol}</h1>
      <p className="lede">The {BRAND.symbol} token of NOMIRO. Every part of the loan works without it.</p>
      <div className="mt-10 max-w-[520px]">
        <CopyCa light />
      </div>
      <p className="small mt-4 max-w-[520px] text-muted">
        {TOKEN.isLive ? "This is the only address of the token. Any other address with this name is not ours." : "The token does not exist yet. When it does, its only address appears here and on our X account at the same time. Anything offered under this name before that is not ours."}
      </p>
      <div className="rows mt-20">
        <Row title="Token features (Concept)">
          <List
            items={[
              `Half of the ${PARAMS.borrowFeeBps / 100}% borrow fee is set aside in NomiroFeeRouter. Once the token is named there, anyone can buy that USDG with ${BRAND.symbol} in a falling-price sale, and the ${BRAND.symbol} is sent to an address nobody controls.`,
              `A sale opens when at least ${PARAMS.minBurnLotUsdg} USDG has collected. That takes about ${num(PARAMS.minBurnLotUsdg / (PARAMS.borrowFeeBps / 10_000 / 2))} USDG of loans, so do not expect a first sale soon. The price asked falls by half every 6 hours until somebody takes it.`,
              "Until the token is named in the contract, this half just waits. Nobody can take it out.",
            ]}
          />
          <p>The burn part is written and tested, but it does nothing until the token is named in the contract, which takes a public wait of its own. That has not happened yet. A burn does not promise anything about the price.</p>
        </Row>
        <Row title="What it does not do">
          <p>It gives no share of fees, no claim on the pools and no vote. It does not change a loan&apos;s limit or price.</p>
        </Row>
        <Row title="Set aside now">
          <p>{CONTRACTS.feeRouter ? (pot === null ? "Not read" : `${units(pot, 6, 2)} USDG`) : "Nothing. The contract is not deployed yet."}</p>
          {CONTRACTS.feeRouter ? <Addr a={CONTRACTS.feeRouter} /> : null}
        </Row>
        {chart ? (
          <Row title="Chart">
            <p>
              <a className="link" href={chart} target="_blank" rel="noreferrer">
                DEXTools
              </a>
            </p>
          </Row>
        ) : null}
        <Row title="More">
          <p>
            The rest of the project is on the{" "}
            <Link className="link" href="/roadmap">
              roadmap
            </Link>
            . USDG, which the fee is paid in, is at <Addr a={EXTERNAL.usdg} />.
          </p>
        </Row>
      </div>
    </div>
  );
}
