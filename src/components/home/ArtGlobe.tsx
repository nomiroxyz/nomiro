"use client";

import { useRef } from "react";
import { clamp, fit, inOut, useFrame } from "@/lib/motion";

/* A dotted sphere turning slowly. The land is noise, not a map: deposits can come from anywhere. Chips show the pool assets. */
const hash = (x: number, y: number, z: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return n - Math.floor(n);
};
function noise(x: number, y: number, z: number) {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const f = (v: number) => v * v * (3 - 2 * v);
  const [u, v, w] = [f(x - i), f(y - j), f(z - k)];
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const r = (dx: number, dy: number, dz: number) => hash(i + dx, j + dy, k + dz);
  return l(l(l(r(0, 0, 0), r(1, 0, 0), u), l(r(0, 1, 0), r(1, 1, 0), u), v), l(l(r(0, 0, 1), r(1, 0, 1), u), l(r(0, 1, 1), r(1, 1, 1), u), v), w);
}
type P3 = [number, number, number];
const LAND: P3[] = [];
for (let la = -88; la <= 88; la += 1.75) {
  const c = Math.cos((la * Math.PI) / 180);
  const n = Math.max(1, Math.round(206 * c));
  for (let q = 0; q < n; q++) {
    const lo = (q / n) * Math.PI * 2;
    const p: P3 = [c * Math.sin(lo), Math.sin((la * Math.PI) / 180), c * Math.cos(lo)];
    if (noise(p[0] * 1.9 + 4.2, p[1] * 1.9 + 9.1, p[2] * 1.9 + 2.7) * 0.72 + noise(p[0] * 5 + 1, p[1] * 5 + 5, p[2] * 5 + 8) * 0.28 > 0.53) LAND.push(p);
  }
}
const at = (la: number, lo: number): P3 => {
  const a = (la * Math.PI) / 180;
  const o = (lo * Math.PI) / 180;
  return [Math.cos(a) * Math.sin(o), Math.sin(a), Math.cos(a) * Math.cos(o)];
};
const TRIPS = [
  { from: at(56, -62), to: at(38, 34), label: "NVDA" },
  { from: at(34, 38), to: at(60, -40), label: "SPY" },
  { from: at(62, 20), to: at(20, -12), label: "USDG" },
  { from: at(30, -52), to: at(44, 26), label: "QQQ" },
  { from: at(18, 8), to: at(58, 44), label: "GOOGL" },
];

export function ArtGlobe() {
  const ref = useRef<HTMLCanvasElement>(null);
  useFrame(
    ref,
    (t) => {
      if (!ref.current) return;
      const { c, w, h } = fit(ref.current);
      const R = w * 0.53;
      const cx = w / 2;
      const cy = h * 0.73;
      const tilt = 0.46;
      const ct = Math.cos(tilt);
      const st = Math.sin(tilt);
      const proj = (p: P3, spin: number, lift = 1) => {
        const x = p[0] * Math.cos(spin) + p[2] * Math.sin(spin);
        const z = -p[0] * Math.sin(spin) + p[2] * Math.cos(spin);
        const y = p[1] * ct - z * st;
        return { x: cx + x * R * lift, y: cy - y * R * lift, z: p[1] * st + z * ct };
      };
      const spin = t * 0.06;
      c.fillStyle = "#000";
      for (const p of LAND) {
        const q = proj(p, spin);
        if (q.z < 0.02 || q.y > h) continue;
        const fade = clamp((h * 1.02 - q.y) / (h * 0.28));
        c.globalAlpha = (0.12 + 0.3 * Math.pow(1 - q.z, 1.2)) * fade;
        c.fillRect(q.x - 0.6, q.y - 0.6, 1.25, 1.25);
      }
      c.globalAlpha = 1;

      // Trips do not turn with the sphere, so labels stay readable. A new one leaves every 2.1 s.
      const every = 2.1;
      const life = 4.4;
      for (let k = Math.floor(t / every) - 2; k <= t / every; k++) {
        if (k < 0) continue;
        const age = t - k * every;
        if (age > life) continue;
        const trip = TRIPS[k % TRIPS.length];
        const go = inOut(age / 2.4);
        const out = clamp((life - age) / 0.5);
        const pt = (u: number) => {
          const v: P3 = [0, 1, 2].map((i) => trip.from[i] * (1 - u) + trip.to[i] * u) as P3;
          const len = Math.hypot(...v);
          return proj(v.map((n) => n / len) as P3, 0, 1 + 0.13 * Math.sin(Math.PI * u));
        };
        const tail = inOut((age - 0.7) / 2.4);
        const steps = 26;
        for (let i = 0; i < steps; i++) {
          const a = tail + ((go - tail) * i) / steps;
          const b = tail + ((go - tail) * (i + 1)) / steps;
          const p = pt(a);
          const q = pt(b);
          c.strokeStyle = `rgba(0,0,0,${(i / steps) * out})`;
          c.lineWidth = 1.2;
          c.beginPath();
          c.moveTo(p.x, p.y);
          c.lineTo(q.x, q.y);
          c.stroke();
        }
        const end = pt(1);
        c.globalAlpha = out;
        c.strokeStyle = "rgba(0,0,0,.45)";
        c.beginPath();
        c.arc(end.x, end.y, 3.4, 0, 7);
        c.stroke();
        const head = pt(go);
        c.fillStyle = "#000";
        c.beginPath();
        c.arc(head.x, head.y, 1.8, 0, 7);
        c.fill();
        c.font = '400 9.5px "Funnel Sans", sans-serif';
        const tw = c.measureText(trip.label).width + 16;
        const bx = clamp(head.x - tw / 2, 6, w - tw - 6);
        const by = head.y - 27;
        c.beginPath();
        c.roundRect(bx, by, tw, 18, 4);
        c.fill();
        c.fillStyle = "#fff";
        c.textBaseline = "middle";
        c.fillText(trip.label, bx + 8, by + 9.5);
        c.globalAlpha = 1;
      }
    },
    3.1,
  );
  return <canvas ref={ref} />;
}
