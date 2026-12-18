"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";
export function useReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(QUERY);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}

/**
 * Calls `draw(seconds, dt)` every frame while `ref` is on screen and the tab is visible. The clock only counts visible time.
 * Under reduced motion it draws once, at `still` seconds, and again on resize.
 */
export function useFrame(ref: React.RefObject<Element | null>, draw: (t: number, dt: number) => void, still = 2, on = true) {
  const fn = useRef(draw);
  useEffect(() => {
    fn.current = draw;
  });
  const reduced = useReducedMotion();
  const clock = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      const once = () => fn.current(still, 0);
      once();
      const ro = new ResizeObserver(once);
      ro.observe(el);
      return () => ro.disconnect();
    }
    let raf = 0;
    let last = 0;
    let seen = false;
    const tick = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      clock.current += dt;
      fn.current(clock.current, dt);
      raf = requestAnimationFrame(tick);
    };
    const update = () => {
      const run = on && seen && document.visibilityState === "visible";
      if (run && !raf) {
        last = 0;
        raf = requestAnimationFrame(tick);
      } else if (!run && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const io = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      update();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", update);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", update);
      cancelAnimationFrame(raf);
    };
  }, [ref, reduced, still, on]);
}

/** Sizes a canvas to its box (DPR capped) and returns a context scaled to CSS pixels. */
export function fit(canvas: HTMLCanvasElement, cap = 2) {
  const dpr = Math.min(cap, window.devicePixelRatio || 1);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const W = Math.round(w * dpr);
  const H = Math.round(h * dpr);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const c = canvas.getContext("2d")!;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  return { c, w, h };
}

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const ease = (t: number) => 1 - Math.pow(1 - clamp(t), 3);
export const inOut = (t: number) => {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
