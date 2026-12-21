import Link from "next/link";
import { ArtGlobe } from "@/components/home/ArtGlobe";
import { ArtHub } from "@/components/home/ArtHub";
import { ArtStack } from "@/components/home/ArtStack";
import { FlowDiagram } from "@/components/home/FlowDiagram";
import { HeroLines } from "@/components/home/HeroLines";
import { Markets } from "@/components/home/Markets";
import { Products } from "@/components/home/Products";
import { ProofBox } from "@/components/home/ProofBox";
import { Scene } from "@/components/home/Scene";
import { ASSETS, MARKETS, USDG, depositsOpen, isDeployed } from "@/config/contracts";
import { num, usdShort, waitText } from "@/lib/format";
import { HOME_DESCRIPTION, HOME_TITLE, pageMeta } from "@/lib/seo";
import { getSnapshot } from "@/lib/server/markets";

export const dynamic = "force-dynamic";
export const metadata = pageMeta({ path: "/", title: HOME_TITLE, description: HOME_DESCRIPTION });

const Chevron = () => (
  <svg width="7" height="12" viewBox="0 0 6 10" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <path d="M1 1l4 4-4 4" />
  </svg>
);

const STRIP: { text: string; icon?: string }[] = [
  ...ASSETS.filter((a) => a !== USDG).map((a) => ({ text: a.name, icon: a.key })),
  { text: USDG.name, icon: USDG.key },
  { text: "Morpho Blue" },
  { text: "Chainlink price feeds" },
  { text: "Robinhood Chain" },
];

const CARDS = [
  { title: "Private balance", text: "Put a stock token or USDG into a pool. Only your browser knows which note in it is yours.", href: "/loan#balance", art: <ArtGlobe /> },
  { title: "One-time address", text: "Each loan gets a new address. Its key is made in your browser and signs every step.", href: "/method", art: <ArtStack /> },
  { title: "Existing markets", text: "Loans sit on Morpho Blue, not with us. NOMIRO lends nothing and holds no position.", href: "/evidence", art: <ArtHub /> },
];

const BASICS = [
  { img: "pool", title: "What a pool hides, and what it does not", text: "Amounts and times are public. With few people in a pool, or an unusual amount, it is easy to guess who is who.", tag: "Privacy", href: "/method#public" },
  { img: "price", title: "When the price falls, the loan is liquidated", text: "Same rules as any Morpho loan. The site watches health while it is open and warns you, but it cannot stop a liquidation.", tag: "Liquidation", href: "/method#losses" },
  { img: "key", title: "Lose the key and the collateral is gone", text: "Nobody can reset it, including us. That is why the encrypted backup comes before the first deposit.", tag: "Backup", href: "/loan#backup" },
];

export default async function Home() {
  const snap = await getSnapshot();
  const by = new Map(snap?.markets.map((m) => [m.key, m]));
  const available = snap?.markets.reduce<number | null>((s, m) => (m.available === null || s === null ? null : s + m.available), 0) ?? null;
  const notes = snap?.deployed ? snap.pools.reduce<number | null>((s, p) => (p.approved === null || s === null ? null : s + p.approved), 0) : null;
  const soon = isDeployed() && !depositsOpen();
  return (
    <>
      <section className="hero">
        <HeroLines />
        <h1>Borrow from a one-time address</h1>
        <p className="hero-sub">USDG loans against stock tokens, opened from your private balance.{soon ? <span className="block">Deposits are not open yet.</span> : null}</p>
        <div className="hero-cta">
          <Link href="/loan" className="btn btn-black">
            Open a loan
          </Link>
          <Link href="/method" className="btn btn-grey">
            How it works
          </Link>
        </div>
        <div className="marquee" role="img" aria-label={`Tokens and contracts this site uses: ${STRIP.map((s) => s.text).join(", ")}`}>
          <div className="marquee-track" aria-hidden="true">
            {[0, 1].flatMap((k) =>
              STRIP.map((s) => (
                <span key={`${k}${s.text}`}>
                  {s.icon ? <img src={`/tokens/${s.icon}.webp`} alt="" /> : null}
                  {s.text}
                </span>
              )),
            )}
          </div>
        </div>
      </section>

      <Scene />

      <section className="sec wrap">
        <p className="eyebrow">How it fits together</p>
        <h2 className="h2 max-w-[420px]">A loan that does not point at your main wallet</h2>
        <div className="grid3 mt-12">
          {CARDS.map((c) => (
            <Link key={c.title} href={c.href} className="card sol">
              <div className="sol-text">
                <h3 className="h3">
                  {c.title} <Chevron />
                </h3>
                <p className="body">{c.text}</p>
              </div>
              <div className="sol-art">{c.art}</div>
            </Link>
          ))}
        </div>
      </section>

      <Products market={by.get("nvda")} />

      <Markets rows={MARKETS.map((m) => ({ ...m, symbol: ASSETS.find((a) => a.key === m.key)!.symbol, name: ASSETS.find((a) => a.key === m.key)!.name, live: by.get(m.key) ?? null }))} />

      <section className="sec wrap">
        <p className="eyebrow">Read from the chain{snap ? `, block ${num(snap.block)}` : ""}</p>
        <h2 className="h2">What is there right now</h2>
        <dl className="grid3 mt-12">
          <div className="stat flex flex-col-reverse justify-end">
            <dt className="small">USDG that can be borrowed across the four markets</dt>
            <dd>{usdShort(available)}</dd>
          </div>
          <div className="stat flex flex-col-reverse justify-end">
            <dt className="small">{!isDeployed() ? "Pool deposits. The pools are not deployed yet" : soon ? "Pool deposits approved for private use. The contracts are live, deposits are not open yet" : "Pool deposits approved for private use. Fewer means easier to guess"}</dt>
            <dd>{!isDeployed() ? "None yet" : notes === null ? "Not read" : num(notes)}</dd>
          </div>
          <div className="stat flex flex-col-reverse justify-end">
            <dt className="small">Public wait before a setting changes. The owner can change it too, after the same wait</dt>
            <dd>{waitText(snap?.settingsDelay)}</dd>
          </div>
        </dl>
        <ProofBox />
      </section>

      <section className="quote">
        <img src="/art/quote.webp" alt="" loading="lazy" className="drift" />
        <p className="relative text-[18px] leading-6 tracking-[-0.2px]">In one sentence</p>
        <blockquote>The position is public. Your wallet is not written on it.</blockquote>
        <p className="relative mt-10 text-white/65">
          Timing and amounts
          <br />
          can still give it away
        </p>
        <Link href="/method#public" className="btn btn-dark relative mt-10">
          Read the limits
        </Link>
      </section>

      <section className="sec-gap wrap">
        <p className="eyebrow">One transaction</p>
        <h2 className="h2">Every part of a step, or none of it</h2>
        <div className="mt-12 grid gap-6 lg:grid-cols-[411px_minmax(0,1fr)]">
          <div className="order-2 lg:order-1">
            <article className="acc">
              <h3 className="h3">NomiroFlows</h3>
              <p className="body mt-3 max-w-[290px]">Withdraws, supplies, borrows and puts the USDG back in a pool. It has no owner and keeps no balance.</p>
              <Link href="/method" className="more mt-3">
                Step by step <Chevron />
              </Link>
            </article>
            <article className="acc">
              <h3 className="h3">Any sender</h3>
              <p className="body mt-3 max-w-[290px]">The proof fixes every amount and address, so whoever sends the transaction cannot change it. A relayer is paid from the loan. If you send it from your own wallet, everyone sees that wallet.</p>
              <Link href="/method#sender" className="more mt-3">
                Who can send it <Chevron />
              </Link>
            </article>
          </div>
          <div className="order-1 border-t border-line pt-8 lg:order-2">
            <FlowDiagram />
          </div>
        </div>
      </section>

      <section className="sec-gap wrap">
        <p className="eyebrow">Before you start</p>
        <h2 className="h2 max-w-[420px]">Three things to know about a loan like this</h2>
        <div className="grid3 mt-12">
          {BASICS.map((b) => (
            <Link key={b.img} href={b.href} className="block">
              <div className="shot pic">
                <img src={`/art/basics-${b.img}.webp`} alt="" loading="lazy" />
              </div>
              <h3 className="h3 mt-6 max-w-[320px]">{b.title}</h3>
              <p className="small mt-3 max-w-[330px]">{b.text}</p>
              <p className="eyebrow mt-4">{b.tag}</p>
            </Link>
          ))}
        </div>
      </section>

      <section className="sec-gap wrap">
        <p className="eyebrow">Next</p>
        <h2 className="h2 max-w-[420px]">Borrow, or check our work first</h2>
        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          <div className="cta">
            <p className="eyebrow">Borrowers</p>
            <h3 className="h3 mt-12">Open a loan</h3>
            <p className="body mt-3 max-w-[370px]">Make a key, save the backup, put a stock token in and choose how much USDG to borrow.{soon ? " Deposits are not open yet; the key, the backup and the loan calculator already work." : ""}</p>
            <Link href="/loan" className="btn btn-black btn-sm mt-auto">
              Open a loan
            </Link>
          </div>
          <div className="cta">
            <p className="eyebrow">Everyone else</p>
            <h3 className="h3 mt-12">Check it yourself</h3>
            <p className="body mt-3 max-w-[370px]">Every address, market and proof file this site relies on, with buttons that read them again from your browser.</p>
            <Link href="/evidence" className="btn btn-grey btn-sm mt-auto">
              See the evidence
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
