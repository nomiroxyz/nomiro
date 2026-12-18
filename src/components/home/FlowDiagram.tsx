"use client";

import { useRef } from "react";
import { clamp, inOut, useFrame } from "@/lib/motion";

/*
 * One private note on the left fans out into everything a loan step contains; every line passes the same proof gate, and all of
 * them land in one transaction on the lending market at the bottom. If one line fails, none of them happens.
 */
const ROWS = [80, 104, 128, 152, 176, 200, 224, 248, 272];
const MAIN = 4;
const fan = (y: number) => `M98 176H130C250 176 280 ${y} 400 ${y}`;
const drop = (i: number) => {
  const y = ROWS[i];
  const x = 920 - i * 24;
  const r = Math.min(x - 640, 352 - y, 196 - i * 18);
  return `H${x - r}A${r} ${r} 0 0 1 ${x} ${y + r}V352`;
};
const whole = (i: number) => `${fan(ROWS[i])}${drop(i)}`;
const HALF = [92, 116, 140, 164, 188, 212, 236, 260];

export function FlowDiagram() {
  const svg = useRef<SVGSVGElement>(null);
  useFrame(
    svg,
    (t) => {
      const el = svg.current;
      if (!el) return;
      const TURN = 4.6;
      const paths = el.querySelectorAll<SVGPathElement>("[data-run]");
      const dots = el.querySelectorAll<SVGCircleElement>("[data-dot]");
      paths.forEach((p, i) => {
        const row = Number(p.dataset.run);
        const late = row === MAIN ? 0 : (0.12 + ((row * 7) % 5) * 0.09) * 1;
        const part = (t % TURN) / TURN;
        const u = inOut((part - late * 0.5) / 0.62);
        const tail = inOut((part - 0.16 - late * 0.5) / 0.7);
        const len = p.getTotalLength();
        p.setAttribute("stroke-dasharray", `${Math.max(0.01, (u - tail) * len)} ${len * 2}`);
        p.setAttribute("stroke-dashoffset", String(-tail * len));
        const q = p.getPointAtLength(len * u);
        dots[i].setAttribute("cx", String(q.x));
        dots[i].setAttribute("cy", String(q.y));
        dots[i].setAttribute("opacity", u > 0.01 && u < 0.995 ? "1" : "0");
        const gate = el.querySelector(`[data-gate="${row}"]`)!;
        const x = q.x;
        gate.setAttribute("stroke", `rgba(0,0,0,${(0.35 + 0.65 * clamp(1 - Math.abs(x - 512) / 60)).toFixed(2)})`);
      });
      const beat = clamp(1 - Math.abs(((t % TURN) / TURN) - 0.66) * 9);
      el.querySelector("#nm-land")!.setAttribute("r", String(13 + beat * 5));
      el.querySelector("#nm-land")!.setAttribute("stroke", `rgba(0,0,0,${0.4 + beat * 0.6})`);
    },
    2.1,
  );
  const runs = [MAIN, 0, 2, 6, 7];
  return (
    <svg ref={svg} viewBox="0 0 1000 440" className="w-full" role="img" aria-label="One private note pays for every part of a loan step. All parts pass one proof check and land together in one transaction on Morpho Blue.">
      <defs>
        <linearGradient id="nm-base" x1="0" x2="1">
          <stop offset="0" stopColor="#f5f5f5" />
          <stop offset=".12" stopColor="#939393" />
          <stop offset=".93" stopColor="#939393" />
          <stop offset="1" stopColor="#f5f5f5" />
        </linearGradient>
        <linearGradient id="nm-tail" x1="1" x2="0">
          <stop offset="0" stopColor="#c4c4c4" />
          <stop offset="1" stopColor="#f5f5f5" />
        </linearGradient>
      </defs>
      <g fill="none">
        <rect x="24" y="175.500" width="54" height="1" fill="url(#nm-tail)" />
        <path d="M400 40V72M400 280V340" stroke="#d9d9d9" />
        <path d="M472 100V262M552 100V262" stroke="#cfcfcf" strokeDasharray="3 4" />
        {HALF.map((y) => (
          <path key={y} d={fan(y)} stroke="#dedede" />
        ))}
        {ROWS.map((_, i) => (
          <path key={i} d={whole(i)} stroke="#c9c9c9" />
        ))}
        <path d="M472 68V60H552V68M492 60V64M512 60V68M532 60V64" stroke="#939393" />
        <path d="M472 284V292H552V284M492 292V288M512 292V284M532 292V288" stroke="#939393" />
        <rect x="24" y="351.500" width="968" height="1" fill="url(#nm-base)" />
        <rect x="24" y="357.500" width="968" height="1" fill="url(#nm-base)" opacity=".5" />
        {ROWS.map((_, i) => (
          <path key={i} d={`M${920 - i * 24} 352V358`} stroke="#939393" />
        ))}
        {runs.map((r) => (
          <path key={r} data-run={r} d={whole(r)} stroke="#000" strokeWidth={r === MAIN ? 1.8 : 1.3} strokeDasharray="0.01 9999" />
        ))}
      </g>
      {[...ROWS, ...HALF].map((y) => (
        <circle key={y} cx={400} cy={y} r={2.4} fill="#f5f5f5" stroke="#939393" />
      ))}
      {ROWS.map((y, i) => (
        <circle key={y} data-gate={i} cx={512} cy={y} r={5.5} fill="#f5f5f5" stroke="rgba(0,0,0,.35)" strokeWidth={1.2} />
      ))}
      {runs.map((r) => (
        <circle key={r} data-dot r={3} opacity={0} />
      ))}
      <circle cx={78} cy={176} r={11} fill="#f5f5f5" stroke="#939393" />
      <circle cx={78} cy={176} r={3.2} />
      <circle id="nm-land" cx={824} cy={355} r={13} fill="#f5f5f5" stroke="rgba(0,0,0,.4)" />
      <circle cx={824} cy={355} r={3.6} />
      <g fontSize={13} letterSpacing={0.4}>
        <text x={78} y={150} textAnchor="middle">
          NOTE
        </text>
        <text x={512} y={48} textAnchor="middle">
          ONE PROOF
        </text>
        <text x={824} y={398} textAnchor="middle">
          MORPHO BLUE
        </text>
      </g>
    </svg>
  );
}
