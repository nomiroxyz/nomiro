"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import type { MarketRow } from "@/lib/types";
import { pct, usdShort } from "@/lib/format";

const wideNow = () => window.innerWidth >= 1000;
const onSize = (cb: () => void) => {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
};
const Chevron = ({ back = false }: { back?: boolean }) => (
  <svg width="6" height="10" viewBox="0 0 6 10" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <path d={back ? "M5 1L1 5l4 4" : "M1 1l4 4-4 4"} />
  </svg>
);

/** One slide per lending market; the slide in front is the wide one. */
export function Markets({ rows }: { rows: { key: string; symbol: string; name: string; lltv: number; live: MarketRow | null }[] }) {
  const [at, setAt] = useState(0);
  const wide = useSyncExternalStore(onSize, wideNow, () => true);
  const narrow = useSyncExternalStore(onSize, () => Math.min(270, window.innerWidth * 0.78), () => 270);
  const step = (wide ? 455 : narrow) + 16;
  return (
    <section className="sec">
      <div className="wrap">
        <p className="eyebrow">Markets</p>
        <h2 className="h2 max-w-[440px]">Four lending markets that already exist</h2>
        <div className="mt-6 flex items-center justify-between">
          <Link href="/stats" className="btn btn-grey btn-sm">
            All market numbers
          </Link>
          <div className="flex gap-2">
            <button type="button" className="arrow" aria-label="Previous market" disabled={at === 0} onClick={() => setAt((v) => v - 1)}>
              <Chevron back />
            </button>
            <button type="button" className="arrow" aria-label="Next market" disabled={at === rows.length - 1} onClick={() => setAt((v) => v + 1)}>
              <Chevron />
            </button>
          </div>
        </div>
      </div>
      <div className="car">
        <div className="car-row" style={{ transform: `translateX(${-at * step}px)` }}>
          {rows.map((r, i) => (
            <Link key={r.key} href={`/stats#${r.key}`} className="slide" data-wide={i === at} onFocus={() => setAt(i)}>
              <img className="bg" src={`/art/market-${r.key}.webp`} alt="" loading="lazy" />
              <div className="top-8 flex items-center gap-3 text-[20px] leading-6">
                <img src={`/tokens/${r.key}.webp`} alt="" width={28} height={28} className="rounded-[8px]" />
                {r.symbol}
              </div>
              <div className="bottom-8 max-w-[360px] text-[20px] leading-6 tracking-[-0.2px]">
                Borrow up to {pct(r.lltv)} of the value of {r.name}
                <span className="mt-1 block text-[14px] leading-5 tracking-normal text-white/75">
                  {r.live?.available == null ? "Market not read right now" : `${usdShort(r.live.available)} USDG available, ${pct(r.live.borrowRate)} yearly borrow rate`}
                </span>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
