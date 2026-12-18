"use client";

import { useRef } from "react";
import { clamp, inOut, useFrame } from "@/lib/motion";

/* Five pool assets on the left, the lending market in the middle, five things the market keeps per position on the right. */
const L = [230, 380, 530, 680, 830].map((y, i) => `M186 ${y}C274 ${y} 266 ${514 + i * 8} 395 ${514 + i * 8}L450 ${514 + i * 8}`);
const RIGHT = [230, 380, 530, 680, 830].map((y, i) => `M550 ${514 + i * 8}L605 ${514 + i * 8}C730 ${514 + i * 8} 723 ${y} 808 ${y}`);
const ASSET = ["nvda", "googl", "usdg", "spy", "qqq"];
const WORDS = ["Debt", "Price", "Health", "Limit", "Rate"];
const ROUTE = [
  [0, 2],
  [3, 0],
  [1, 4],
  [4, 1],
  [0, 3],
  [3, 2],
];
const LABEL = ["NVDA", "GOOGL", "USDG", "SPY", "QQQ"];
const TURN = 2.9;

export function ArtHub() {
  const svg = useRef<SVGSVGElement>(null);
  useFrame(
    svg,
    (t) => {
      const el = svg.current;
      if (!el) return;
      const k = Math.floor(t / TURN) % ROUTE.length;
      const part = (t % TURN) / TURN;
      const [a, b] = ROUTE[k];
      const legs = [
        { side: "l", i: a, u: inOut(part / 0.42), tail: inOut((part - 0.2) / 0.5) },
        { side: "r", i: b, u: inOut((part - 0.46) / 0.42), tail: inOut((part - 0.62) / 0.38) },
      ];
      el.querySelectorAll<SVGPathElement>("[data-on]").forEach((p) => {
        const leg = legs.find((x) => `${x.side}${x.i}` === p.dataset.on);
        const len = p.getTotalLength();
        if (!leg || leg.u <= 0) return p.setAttribute("stroke-opacity", "0");
        p.setAttribute("stroke-opacity", "1");
        p.setAttribute("stroke-dasharray", `${Math.max(0.01, (leg.u - leg.tail) * len)} ${len * 2}`);
        p.setAttribute("stroke-dashoffset", String(-leg.tail * len));
      });
      const live = part < 0.44 ? legs[0] : legs[1];
      const path = el.querySelector<SVGPathElement>(`[data-on="${live.side}${live.i}"]`)!;
      const q = path.getPointAtLength(path.getTotalLength() * live.u);
      const dot = el.querySelector("#nm-hub-dot")!;
      dot.setAttribute("cx", String(q.x));
      dot.setAttribute("cy", String(q.y));
      dot.setAttribute("opacity", live.u > 0 && live.u < 1 ? "1" : "0");
      el.querySelectorAll<SVGRectElement>("[data-node]").forEach((r) => {
        const hit = Number(r.dataset.node) === b ? clamp(1 - Math.abs(part - 0.93) * 8) : 0;
        r.setAttribute("stroke", `rgba(0,0,0,${(0.12 + hit * 0.7).toFixed(2)})`);
      });
      const label = part < 0.44 ? LABEL[ROUTE[(k + ROUTE.length - 1) % ROUTE.length][0]] : LABEL[a];
      const text = el.querySelector("#nm-hub-text")!;
      if (text.textContent !== label) text.textContent = label;
      text.setAttribute("opacity", clamp(Math.abs(part - 0.44) * 14).toFixed(2));
    },
    0.85,
  );
  return (
    <svg ref={svg} viewBox="0 0 1000 1000" aria-hidden="true">
      <g fill="none" stroke="#d4d4d4" strokeWidth={2.2}>
        {[...L, ...RIGHT].map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <g fill="none" stroke="#000" strokeWidth={2.8}>
        {L.map((d, i) => (
          <path key={d} data-on={`l${i}`} d={d} strokeOpacity={0} />
        ))}
        {RIGHT.map((d, i) => (
          <path key={d} data-on={`r${i}`} d={d} strokeOpacity={0} />
        ))}
      </g>
      {ASSET.map((a, i) => (
        <image key={a} href={`/tokens/${a}.webp`} x={124} y={204 + i * 150} width={52} height={52} clipPath="inset(0 round 12px)" />
      ))}
      {WORDS.map((w, i) => (
        <g key={w}>
          <rect data-node={i} x={812} y={208 + i * 150} width={88} height={44} rx={11} fill="#fff" stroke="rgba(0,0,0,.12)" strokeWidth={2.2} />
          <text x={856} y={237 + i * 150} textAnchor="middle" fontSize={20}>
            {w}
          </text>
        </g>
      ))}
      <rect x={424} y={502} width={152} height={56} rx={14} />
      <text id="nm-hub-text" x={500} y={538} textAnchor="middle" fontSize={22} letterSpacing={0.8} fill="#fff">
        NVDA
      </text>
      <circle id="nm-hub-dot" r={7} opacity={0} />
    </svg>
  );
}
