"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { NAV } from "@/config/nav";
import { Wordmark } from "@/components/site/Logo";
import { NavWallet } from "@/components/wallet/WalletButton";

/** Floating bar with one full-width panel that opens under it on hover or click, and a full-screen sheet on small screens. */
export function SiteHeader() {
  const [open, setOpen] = useState<number | null>(null);
  const [last, setLast] = useState(0);
  const [sheet, setSheet] = useState(false);
  const path = usePathname();
  const [was, setWas] = useState(path);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);

  if (was !== path) {
    setWas(path);
    setOpen(null);
    setSheet(false);
  }

  const show = (i: number | null) => {
    clearTimeout(timer.current);
    setOpen(i);
    if (i !== null) setLast(i);
  };
  const later = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(null), 160);
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(null);
      setSheet(false);
    };
    const down = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down);
    };
  }, []);

  useEffect(() => {
    if (!sheet) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, [sheet]);

  const items = NAV[last].items ?? [];
  return (
    <div ref={root}>
      <header className="hd">
        <Link href="/" aria-label="NOMIRO home" className="shrink-0">
          <Wordmark height={22} />
        </Link>
        <nav className="hd-nav" aria-label="Main" data-open={open !== null} onPointerLeave={(e) => e.pointerType === "mouse" && later()}>
          {NAV.map((g, i) =>
            g.items ? (
              <button key={g.label} type="button" className="hd-item" data-on={open === i} aria-expanded={open === i} aria-controls="nav-panel" onPointerEnter={(e) => e.pointerType === "mouse" && show(i)} onClick={() => show(open === i ? null : i)}>
                {g.label}
              </button>
            ) : (
              <Link key={g.label} href={g.href!} className="hd-item" onPointerEnter={(e) => e.pointerType === "mouse" && show(null)}>
                {g.label}
              </Link>
            ),
          )}
        </nav>
        <NavWallet />
        <button type="button" className="hd-burger" aria-label={sheet ? "Close menu" : "Open menu"} aria-expanded={sheet} aria-controls="nav-sheet" onClick={() => setSheet((v) => !v)}>
          <i aria-hidden="true" />
        </button>
      </header>
      <div id="nav-panel" className="hd-panel d-only" data-open={open !== null} style={{ height: items.length * 52 + 16 }} onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={later}>
        <ul className="py-2">
          {items.map((x) => (
            <li key={x.href}>
              <Link href={x.href} prefetch={x.href.startsWith("/api") || x.href.endsWith(".txt") ? false : undefined} onClick={() => setOpen(null)}>
                {x.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <nav id="nav-sheet" className="hd-mobile m-only" aria-label="Menu" data-open={sheet} inert={!sheet}>
        {NAV.map((g) => (
          <div key={g.label}>
            {g.items ? <p className="eyebrow mb-2">{g.label}</p> : null}
            {(g.items ?? [{ href: g.href!, label: g.label }]).map((x) => (
              <Link key={x.href} href={x.href} onClick={() => setSheet(false)} className="flex min-h-11 items-center text-[20px] leading-6">
                {x.label}
              </Link>
            ))}
          </div>
        ))}
      </nav>
    </div>
  );
}
