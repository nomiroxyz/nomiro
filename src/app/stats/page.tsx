import { Row } from "@/components/site/ui";
import { CONTRACTS, MARKETS, USDG, assetBy, depositsOpen, isDeployed } from "@/config/contracts";
import { explorerAddress, shortAddress } from "@/config/brand";
import { num, pct, units, usd, usdShort } from "@/lib/format";
import { pageMeta } from "@/lib/seo";
import { getSnapshot } from "@/lib/server/markets";

export const dynamic = "force-dynamic";
export const metadata = pageMeta({ path: "/stats", title: "Markets and pools | NOMIRO", description: "Prices, limits, liquidity and borrow rates of the four lending markets, and the real size of each NOMIRO pool, read from Robinhood Chain." });

export default async function Stats() {
  const s = await getSnapshot();
  return (
    <div className="wrap page">
      <h1>Markets and pools</h1>
      <p className="lede">Every number here is read from Robinhood Chain{s ? `, block ${num(s.block)}` : ""}. What cannot be read is shown as not read.</p>
      <h2 className="h2 mt-20">Lending markets</h2>
      <p className="body mt-4 max-w-[620px]">These are existing Morpho Blue markets that lend {USDG.symbol}. Other people&apos;s loans and deposits are part of these numbers.</p>
      <table className="tbl stack mt-8" data-testid="markets">
        <thead>
          <tr>
            <th>Collateral</th>
            <th className="r">Price</th>
            <th className="r">Limit</th>
            <th className="r">Lent out</th>
            <th className="r">Still available</th>
            <th className="r">Yearly borrow rate</th>
            <th className="r">Oracle</th>
          </tr>
        </thead>
        <tbody>
          {MARKETS.map((m) => {
            const a = assetBy(m.key)!;
            const r = s?.markets.find((x) => x.key === m.key);
            return (
              <tr key={m.key} id={m.key}>
                <td data-l="Collateral">
                  <span className="flex items-center gap-2">
                    <img src={`/tokens/${m.key}.webp`} alt="" width={20} height={20} className="rounded-full" />
                    {a.symbol}, {a.name}
                  </span>
                </td>
                <td data-l="Price" className="r">{usd(r?.price)}</td>
                <td data-l="Limit" className="r">{pct(m.lltv)}</td>
                <td data-l="Lent out" className="r">{usdShort(r?.borrowed)}</td>
                <td data-l="Still available" className="r">{usdShort(r?.available)}</td>
                <td data-l="Yearly borrow rate" className="r">{pct(r?.borrowRate)}</td>
                <td data-l="Oracle" className="r">
                  <a className="link" href={explorerAddress(m.oracle)} target="_blank" rel="noreferrer">
                    {shortAddress(m.oracle)}
                  </a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h2 className="h2 mt-20">Pools</h2>
      <p className="body mt-4 max-w-[620px]">The number of approved deposits is the most people you can hide among. The real number is lower when one person made several, or when your amount stands out.{isDeployed() && !depositsOpen() ? " The pools are live. Deposits are not open yet." : ""}</p>
      <table className="tbl stack mt-8" data-testid="pools">
        <thead>
          <tr>
            <th>Pool</th>
            <th className="r">Approved deposits</th>
            <th className="r">Held</th>
            <th className="r">Launch cap</th>
            <th className="r">Contract</th>
          </tr>
        </thead>
        <tbody>
          {(s?.pools ?? []).map((p) => {
            const a = assetBy(p.key)!;
            return (
              <tr key={p.key}>
                <td data-l="Pool">{a.symbol}</td>
                <td data-l="Approved deposits" className="r">{p.pool && p.approved === null ? "Not read" : (p.approved ?? 0)}</td>
                <td data-l="Held" className="r">{p.pool && p.held === null ? "Not read" : units(p.held ?? "0", a.decimals, 4)}</td>
                <td data-l="Launch cap" className="r">{units(p.cap ?? a.cap, a.decimals, 4)}</td>
                <td data-l="Contract" className="r">
                  {p.pool ? (
                    <a className="link" href={explorerAddress(p.pool)} target="_blank" rel="noreferrer">
                      {shortAddress(p.pool)}
                    </a>
                  ) : (
                    "Not deployed"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="rows mt-20">
        <Row title="Last approval">
          <p>{s?.lastPublishedAt ? `${new Date(s.lastPublishedAt * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC, ${num(s.setSize)} deposits approved in total` : isDeployed() && s?.lastPublishedAt !== 0 ? "Not read" : "None yet"}</p>
        </Row>
        <Row title="Same numbers as JSON">
          <p>
            <a className="link" href="/api/markets">
              /api/markets
            </a>{" "}
            {CONTRACTS.vault ? (
              <>
                every public pool event at{" "}
                <a className="link" href="/api/events">
                  /api/events
                </a>{" "}
                and every loan position at{" "}
                <a className="link" href="/api/loans">
                  /api/loans
                </a>
              </>
            ) : null}
          </p>
        </Row>
      </div>
    </div>
  );
}
