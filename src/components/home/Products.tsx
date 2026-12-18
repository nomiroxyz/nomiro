"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { MarketRow } from "@/lib/types";
import { clamp, ease, useFrame } from "@/lib/motion";
import { pct, usd } from "@/lib/format";
import { CheckIcon } from "@/components/site/Icons";

const ITEMS = [
  { key: "open", title: "Open", text: "Pick a stock token from your private balance and how much USDG to borrow. One transaction supplies the collateral and takes the loan.", href: "/loan", link: "Open a loan" },
  { key: "repay", title: "Repay", text: "Repay from your private USDG. The collateral returns to your private balance in the same transaction.", href: "/loan#repay", link: "Repay and close" },
  { key: "see", title: "See", text: "The position is public. The wallet that paid in is not written next to it. Here is who can read what.", href: "/method#public", link: "What stays public" },
];
const Chevron = () => (
  <svg width="6" height="10" viewBox="0 0 6 10" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <path d="M1 1l4 4-4 4" />
  </svg>
);

/** Health of a loan on 1 share as its price falls: plain arithmetic on the price and limit read from the chain. */
function OpenPanel({ m }: { m: MarketRow | undefined }) {
  const LTV = [0.25, 0.4, 0.55];
  const [k, setK] = useState(1);
  const grow = useRef(0);
  const bars = useRef<HTMLDivElement>(null);
  const n = 56;
  const price = m?.price ?? null;
  const limit = m?.lltv ?? 0.625;
  useFrame(bars, (_, dt) => {
    grow.current = Math.min(1, grow.current + dt / 1.4);
    const el = bars.current!;
    for (let i = 0; i < n; i++) (el.children[i] as HTMLElement).style.transform = `scaleY(${ease(grow.current * 1.8 - (i / n) * 0.8).toFixed(3)})`;
  }, 9);
  useEffect(() => {
    grow.current = 0.15;
  }, [k]);
  const h = limit / LTV[k];
  return (
    <div className="mini">
      <div className="flex items-center justify-between text-muted">
        <span>Borrow against 1 {m?.symbol ?? "NVDA"}</span>
        <span className="chip">Limit {pct(limit)}</span>
      </div>
      <p className="mt-2 text-[24px] leading-7 tracking-[-0.5px] tabular-nums">{price === null ? "Price not read" : usd(price * LTV[k])}</p>
      <div ref={bars} className="mt-auto flex h-[34%] items-end gap-[2px]" aria-hidden="true">
        {Array.from({ length: n }, (_, i) => {
          const fall = 1 - (i / (n - 1)) * 0.6;
          const v = h * fall;
          return <i key={i} className="block flex-1" style={{ height: `${clamp(v / (limit / LTV[0])) * 100}%`, background: v < 1 ? "#dcdcdc" : "var(--violet)", transformOrigin: "bottom" }} />;
        })}
      </div>
      <div className="mt-2 flex justify-between text-muted">
        <span>Price now</span>
        <span>liquidated below {price === null ? "" : usd((price * LTV[k]) / limit)}</span>
        <span>-60%</span>
      </div>
      <div className="mt-4">
        <span className="seg" role="group" aria-label="Loan size as a share of the collateral">
          {LTV.map((v, i) => (
            <button key={v} type="button" aria-pressed={k === i} onClick={() => setK(i)}>
              {Math.round(v * 100)}%
            </button>
          ))}
        </span>
      </div>
    </div>
  );
}

function RepayPanel({ m, on }: { m: MarketRow | undefined; on: boolean }) {
  const [done, setDone] = useState(false);
  const was = useRef(false);
  useEffect(() => {
    if (!on) {
      was.current = false;
      const r = setTimeout(() => setDone(false), 700);
      return () => clearTimeout(r);
    }
    if (was.current) return;
    was.current = true;
    const t = setTimeout(() => setDone(true), 2200);
    return () => clearTimeout(t);
  }, [on]);
  const price = m?.price ?? null;
  const row = (label: string, value: string, token: string, icon: string) => (
    <div className="mt-2 flex items-center justify-between rounded-[9px] border border-[#ececec] px-3 py-2">
      <span>
        <span className="block text-muted">{label}</span>
        <span className="block text-[18px] leading-6 tracking-[-0.3px] tabular-nums">{value}</span>
      </span>
      <span className="flex items-center gap-1.5 text-[11px]">
        <img src={`/tokens/${icon}.webp`} alt="" width={16} height={16} className="rounded-full" /> {token}
      </span>
    </div>
  );
  const debt = price === null ? null : price * 0.4;
  return (
    <div className="mini">
      <div className="flex items-center justify-between">
        <span className="text-[12px] leading-4">Repay</span>
        <span className="text-muted">Illustration</span>
      </div>
      {row("Pay from the pool", debt === null ? "Not read" : debt.toFixed(2), "USDG", "usdg")}
      {row("Returns to the pool", "1", m?.symbol ?? "NVDA", m?.key ?? "nvda")}
      <div className="mt-2 flex items-center justify-between rounded-[7px] bg-[#f4f4f4] px-3 py-1.5">
        <span className="text-muted">Price</span>
        <span>
          1 {m?.symbol ?? "NVDA"} = {usd(price)}
        </span>
      </div>
      <button type="button" onClick={() => setDone((v) => !v)} className="mt-auto flex h-8 w-full items-center justify-center gap-1.5 rounded-full text-[10px]" style={{ background: done ? "var(--good-bg)" : "#000", color: done ? "var(--good)" : "#fff", transition: "background-color .5s var(--ease), color .5s var(--ease)" }}>
        {done ? (
          <>
            <CheckIcon size={11} /> Debt 0, collateral out
          </>
        ) : (
          "Repay and close"
        )}
      </button>
    </div>
  );
}

const SEEN = [
  ["Deposit", "Amount, time", "Your wallet"],
  ["Loan opened", "Amount, time", "One-time"],
  ["Position", "Size, limit", "One-time"],
  ["Liquidation", "Amount, time", "One-time"],
  ["Pool note", "", "Yours"],
  ["Link of the two", "", "Yours"],
];
function SeePanel({ on }: { on: boolean }) {
  const [mine, setMine] = useState(false);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setMine((v) => !v), 3600);
    return () => clearInterval(t);
  }, [on]);
  return (
    <div className="mini">
      <div className="flex items-center justify-between">
        <span className="text-[12px] leading-4">Who reads what</span>
        <span className="seg" role="group" aria-label="Point of view">
          <button type="button" aria-pressed={!mine} onClick={() => setMine(false)}>
            Anyone
          </button>
          <button type="button" aria-pressed={mine} onClick={() => setMine(true)}>
            You
          </button>
        </span>
      </div>
      <div className="mt-4 grid grid-cols-[1.25fr_1.1fr_1fr_auto] text-muted">
        <span>Record</span>
        <span>Shows</span>
        <span>Address</span>
        <span>On chain</span>
      </div>
      {SEEN.map(([a, b, c], i) => {
        const hidden = i > 3 && !mine;
        const dots = <span className="tracking-[2px] text-[#8a8a8a]">••••••</span>;
        return (
          <div key={a} className="grid grid-cols-[1.25fr_1.1fr_1fr_auto] items-center border-t border-[#f0f0f0] py-[7px] first-of-type:mt-2" style={{ transition: `opacity .5s ${i * 0.05}s` }}>
            <span>{a}</span>
            <span>{i < 4 ? b : hidden ? dots : i === 4 ? "Value, secret" : "Your backup"}</span>
            <span>{hidden ? dots : c}</span>
            <span style={{ color: i < 4 ? "var(--warn)" : "var(--good)" }}>{i < 4 ? "Public" : "Not linked"}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Products({ market }: { market?: MarketRow }) {
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const SCROLL = 2025;
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 1000px)");
    const read = () => {
      const el = track.current;
      if (!el || !wide.matches) return;
      const top = el.getBoundingClientRect().top - 177;
      setAt(Math.min(ITEMS.length - 1, Math.max(0, Math.floor((-top / SCROLL) * ITEMS.length))));
    };
    read();
    window.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => {
      window.removeEventListener("scroll", read);
      window.removeEventListener("resize", read);
    };
  }, []);
  const go = (i: number) => {
    const el = track.current;
    if (!el) return;
    window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 177 + (SCROLL / ITEMS.length) * (i + 0.4), behavior: "smooth" });
  };
  const panel = (i: number, on: boolean) => (i === 0 ? <OpenPanel m={market} /> : i === 1 ? <RepayPanel m={market} on={on} /> : <SeePanel on={on} />);
  const head = (
    <>
      <p className="eyebrow">What you can do</p>
      <h2 className="h2 max-w-[420px]">Borrow and repay without naming your wallet</h2>
    </>
  );
  return (
    <section className="sec wrap" id="steps">
      <div ref={track} className="prod-track d-only" style={{ height: 640 + SCROLL }}>
        <div className="prod-sticky">
          {head}
          <div className="prod">
            <div>
              {ITEMS.map((x, i) => (
                <div key={x.key} className="acc" data-on={at === i}>
                  <h3>
                    <button type="button" aria-expanded={at === i} onClick={() => go(i)}>
                      {x.title}
                    </button>
                  </h3>
                  <div className="acc-body">
                    <div>
                      <p className="body">{x.text}</p>
                      <Link href={x.href} className="more">
                        {x.link} <Chevron />
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div className="stage">
              {ITEMS.map((x, i) => (
                <div key={x.key} className="stage-panel" data-pos={i === at ? "now" : i < at ? "past" : "next"} inert={i !== at}>
                  {panel(i, i === at)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="m-only">
        {head}
        <div className="mt-8">
          {ITEMS.map((x, i) => (
            <div key={x.key} className="acc" data-on="true">
              <h3>{x.title}</h3>
              <p className="body mt-3">{x.text}</p>
              <Link href={x.href} className="more mt-3">
                {x.link} <Chevron />
              </Link>
              <div className="stage-m">{panel(i, true)}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
