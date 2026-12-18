"use client";

import { useRef } from "react";
import { clamp, ease, inOut, useFrame } from "@/lib/motion";

/* Three sheets that take turns in front: SUPPLY (an arc carries a chip), BORROW (a key sheet sends), REPAY (debt falls). */
const NAMES = ["SUPPLY", "BORROW", "REPAY"];
const TURN = 3.4;
const X = 248;
const W = 504;

export function ArtStack() {
  const svg = useRef<SVGSVGElement>(null);
  useFrame(
    svg,
    (t) => {
      const el = svg.current;
      if (!el) return;
      const k = Math.floor(t / TURN);
      const part = t - k * TURN;
      const move = inOut((part - (TURN - 0.75)) / 0.75);
      NAMES.forEach((_, i) => {
        const g = el.querySelector<SVGGElement>(`[data-sheet="${i}"]`)!;
        const depth = (((i - k) % 3) + 3) % 3; // 0 front, 1 middle, 2 back
        // The front sheet drops away and returns at the back; the others step forward.
        const d = depth - move;
        const leaving = depth === 0 && move > 0;
        const y = leaving ? move * 34 : -d * 52;
        const scale = leaving ? 1 : 1 - Math.max(0, d) * 0.055;
        const a = leaving ? 1 - clamp(move * 1.6) : depth === 2 ? 0.35 + move * 0.3 : depth === 1 ? 0.62 + move * 0.38 : 1;
        g.setAttribute("transform", `translate(${500 - 500 * scale} ${y + 360 * (1 - scale)}) scale(${scale})`);
        g.setAttribute("opacity", a.toFixed(3));
        g.style.zIndex = String(3 - depth);
        const inner = g.querySelector<SVGGElement>("[data-in]")!;
        inner.setAttribute("opacity", depth === 0 ? (leaving ? 1 - move : ease(part / 0.5)).toFixed(3) : depth === 1 ? move.toFixed(3) : "0");
      });
      const order = [2, 1, 0].map((d) => ((k % 3) + d) % 3);
      const root = el.querySelector("[data-root]")!;
      const now = [...root.children].map((c) => Number((c as SVGElement).dataset.sheet));
      if (now.join() !== order.join()) order.forEach((i) => root.appendChild(el.querySelector(`[data-sheet="${i}"]`)!));

      // SUPPLY: chip along the arc
      const arc = el.querySelector<SVGPathElement>("#nm-arc")!;
      const len = arc.getTotalLength();
      const u = (k % 3 === 0 ? inOut((part - 0.3) / 1.9) : k % 3 === 1 ? 1 : 0) * len;
      const p = arc.getPointAtLength(u);
      el.querySelector("#nm-chip")!.setAttribute("transform", `translate(${p.x} ${p.y})`);
      el.querySelector("#nm-arc-on")!.setAttribute("stroke-dashoffset", String(len - u));
      el.querySelector("#nm-arc-on")!.setAttribute("stroke-dasharray", String(len));
      // BORROW: waves
      el.querySelectorAll("[data-wave]").forEach((w, i) => {
        const v = k % 3 === 1 ? clamp(1 - Math.abs(((part * 1.1 - i * 0.16) % 1.5) - 0.55) * 2.4) : 0;
        w.setAttribute("stroke-opacity", (0.18 + 0.82 * v).toFixed(2));
      });
      // REPAY: debt line
      const line = el.querySelector<SVGPathElement>("#nm-debt")!;
      const L = line.getTotalLength();
      const v = (k % 3 === 2 ? inOut((part - 0.25) / 2.1) : 0) * L;
      line.setAttribute("stroke-dasharray", String(L));
      line.setAttribute("stroke-dashoffset", String(L - v));
      const q = line.getPointAtLength(v);
      const dot = el.querySelector("#nm-debt-dot")!;
      dot.setAttribute("cx", String(q.x));
      dot.setAttribute("cy", String(q.y));
    },
    1.6,
  );
  const sheet = (i: number, children: React.ReactNode) => (
    <g data-sheet={i} key={i}>
      <rect x={X} y={372} width={W} height={352} rx={26} fill="#fff" stroke="#bdbdbd" strokeWidth={2.4} />
      <rect x={X} y={360} width={W} height={352} rx={26} fill="#fff" stroke="#8a8a8a" strokeWidth={2.4} />
      <text x={X + 22} y={396} fontSize={19} letterSpacing={1} fill="#7a7a7a">
        {NAMES[i]}
      </text>
      <g data-in>{children}</g>
    </g>
  );
  return (
    <svg ref={svg} viewBox="0 0 1000 1000" aria-hidden="true">
      <g data-root>
        {sheet(
          2,
          <>
            {[456, 494, 532, 570, 608].map((y) => (
              <path key={y} d={`M300 ${y}H700`} stroke="#ededed" strokeWidth={2} />
            ))}
            <path d="M300 650H700M400 643V657M500 643V657M600 643V657" stroke="#a5a5a5" strokeWidth={2} />
            <path id="nm-debt" d="M300 450C420 456 520 500 590 580C630 626 660 646 700 648" fill="none" stroke="#000" strokeWidth={3} />
            <circle id="nm-debt-dot" r={6} />
          </>,
        )}
        {sheet(
          1,
          <>
            <rect x={322} y={452} width={302} height={188} rx={20} fill="#fff" stroke="#777" strokeWidth={2.4} />
            <circle cx={366} cy={502} r={17} fill="none" stroke="#777" strokeWidth={2.4} />
            <path d="M383 502H432M418 502V516M430 502V513" stroke="#777" strokeWidth={2.4} />
            <path d="M350 576H384M400 576H434M450 576H484M500 576H534M350 606H430" stroke="#b4b4b4" strokeWidth={2.4} />
            {[0, 1, 2].map((i) => (
              <path key={i} data-wave d={`M${650 + i * 15} ${524 - i * 11}q${14 + i * 5} ${22 + i * 11} 0 ${44 + i * 22}`} fill="none" stroke="#000" strokeWidth={3.4} strokeLinecap="round" />
            ))}
          </>,
        )}
        {sheet(
          0,
          <>
            <path id="nm-arc" d="M338 572C395 470 590 470 648 572" fill="none" stroke="#d2d2d2" strokeWidth={2.4} />
            <path id="nm-arc-on" d="M338 572C395 470 590 470 648 572" fill="none" stroke="#777" strokeWidth={2.4} />
            <circle cx={338} cy={572} r={7} fill="#fff" stroke="#777" strokeWidth={2.4} />
            <path d="M338 606V640M338 622H648M648 606V640" stroke="#dcdcdc" strokeWidth={2} fill="none" />
            <g id="nm-chip">
              <rect x={-42} y={-19} width={84} height={38} rx={9} />
              <text textAnchor="middle" y={7} fontSize={20} letterSpacing={0.8} fill="#fff">
                NVDA
              </text>
            </g>
          </>,
        )}
      </g>
    </svg>
  );
}
