"use client";

import { useEffect, useRef } from "react";
import { clamp, ease, fit, useFrame } from "@/lib/motion";

/*
 * Four large double arcs that sink behind the headline. They draw themselves in from the right as thick pale strokes that thin
 * out, then small breaks travel along them, each joined by a short slanted tick. The stroke darkens near the pointer.
 * Each arc is a circle given by its lowest point (x, y) and where its right side leaves the top edge, on a 1440 px wide stage.
 */
const ARCS = [
  { x: 215, y: 66, r: 335 },
  { x: 495, y: 145, r: 832 },
  { x: 640, y: 185, r: 1185 },
  { x: 730, y: 200, r: 1395 },
].map((a) => {
  const dx = a.r - a.x;
  const R = (dx * dx + a.y * a.y) / (2 * a.y);
  return { cx: a.x, cy: a.y - R, R, start: Math.atan2(R - a.y, dx) };
});
const GAP = 5;

export function HeroLines() {
  const ref = useRef<HTMLCanvasElement>(null);
  const mouse = useRef({ x: -999, y: -999, on: 0 });

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const b = ref.current?.getBoundingClientRect();
      if (!b) return;
      mouse.current = { x: e.clientX - b.left, y: e.clientY - b.top, on: e.clientY - b.top < b.height + 120 ? 1 : 0 };
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, []);

  const glow = useRef(0);
  useFrame(
    ref,
    (t, dt) => {
      if (!ref.current) return;
      const { c, w, h } = fit(ref.current);
      const s = Math.max(0.62, w / 1440);
      const ox = w / 2 - 720 * s;
      const m = mouse.current;
      glow.current += ((m.on ? 1 : 0) - glow.current) * Math.min(1, dt * 5);

      const base = c.createLinearGradient(0, h * 0.9, w, 0);
      base.addColorStop(0, "rgba(120,120,120,0.10)");
      base.addColorStop(0.45, "rgba(110,110,110,0.30)");
      base.addColorStop(1, "rgba(90,90,90,0.72)");
      const near = c.createRadialGradient(m.x, m.y, 0, m.x, m.y, 210);
      near.addColorStop(0, `rgba(0,0,0,${0.75 * glow.current})`);
      near.addColorStop(1, "rgba(0,0,0,0)");

      ARCS.forEach((a, i) => {
        const grow = ease((t - 0.25 - i * 0.16) / 1.9);
        if (grow <= 0) return;
        const cx = ox + a.cx * s;
        const cy = a.cy * s;
        const from = a.start;
        const span = Math.PI - 2 * a.start;
        const settle = ease((t - 1.1 - i * 0.16) / 1.6);
        // Breaks: two per arc, always moving from right to left.
        const speed = 0.028 + i * 0.004;
        const breaks = [0, 0.5].map((o) => (((t * speed + o + i * 0.21) % 1) + 1) % 1).map((v) => from + span * v);
        for (const side of [0, 1]) {
          const r = (a.R + side * GAP) * s;
          const half = 7 / r;
          const cuts = breaks.map((b) => b + (side ? 9 / r : 0)).filter((b) => b > from && b < from + span * grow).sort((p, q) => p - q);
          for (const paint of glow.current > 0.02 ? [base, near] : [base]) {
            c.strokeStyle = paint;
            c.lineWidth = 1 + (1 - settle) * 2.6;
            let at = from;
            for (const b of [...cuts, Infinity]) {
              const to = Math.min(from + span * grow, b - half);
              if (to > at) {
                c.beginPath();
                c.arc(cx, cy, r, at, to);
                c.stroke();
              }
              at = b + half;
            }
          }
        }
        c.strokeStyle = base;
        c.lineWidth = 1;
        for (const b of breaks) {
          if (b > from + span * grow) continue;
          const p = (ang: number, r: number) => [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r] as const;
          const r0 = a.R * s;
          const r1 = (a.R + GAP) * s;
          c.globalAlpha = clamp(settle);
          c.beginPath();
          c.moveTo(...p(b - 7 / r0, r0));
          c.lineTo(...p(b + 2 / r1, r1));
          c.moveTo(...p(b + 7 / r0, r0));
          c.lineTo(...p(b + 16 / r1, r1));
          c.stroke();
          c.globalAlpha = 1;
        }
      });
    },
    4,
  );
  return <canvas ref={ref} className="hero-lines" aria-hidden="true" />;
}
