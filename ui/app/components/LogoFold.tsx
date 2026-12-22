"use client";
// The logo fold (.pHive/brand/logo/ariadne-fold.html): a tangle of lines folds into the letter A and the
// thread. It plays once, on the first-run home only (no crawl sets yet), when the page loads; the owner's
// pass-1 brief allows exactly that one exception to "nothing animates beyond the progress bar" (since 2026-12-19, to the motion budget of app/motion.css). Under
// prefers-reduced-motion it does not play: it draws the last frame at once. The motion is a
// requestAnimationFrame loop that sets SVG attributes for 2.8 s and stops; no CSS animation, no inline
// style. test/ui-fold-guard.test.ts keeps it the only such loop in ui/app and on the home page only.
import { useEffect, useRef } from "react";

const N = 40;
const DURATION_MS = 2800;
const THREAD = "M67.5 66.2C58.5 65.4 47.2 67.6 47.4 75.4C47.6 82.6 53.6 84.6 58.2 82.0C65.6 77.8 71.0 66.4 78.2 60.6C82.6 57.0 87.0 55.6 91.2 55.4";
type P = [number, number];

const ext = (a: P, b: P, k: number): [P, P] => [a, [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]];
const line = (a: P, b: P): P[] => Array.from({ length: N }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / (N - 1), a[1] + ((b[1] - a[1]) * i) / (N - 1)] as P);
const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (t: number): number => Math.max(0, Math.min(1, t));

function rng(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function tangle(seed: number, ph: number): P[] {
  const r = rng(seed);
  const a = [...Array(4)].map(() => [r() * 3 + 1, r() * 6.28, r() * 14 + 6]);
  const b = [...Array(4)].map(() => [r() * 3 + 1, r() * 6.28, r() * 14 + 6]);
  return Array.from({ length: N }, (_, i) => {
    const t = (i / (N - 1)) * 6.28;
    let x = 60;
    let y = 60;
    for (const [f, p, m] of a) x += m * Math.sin(f * t + p + ph);
    for (const [f, p, m] of b) y += m * Math.cos(f * t + p + ph * 0.7);
    return [x, y] as P;
  });
}

function curve(pts: P[]): string {
  let d = `M${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(2)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(2)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(2)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(2)} ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  return d;
}

function fold(from: P[], to: P[], t: number, stagger: number): P[] {
  return from.map((p, i) => {
    const k = ease(clamp((t - (stagger * i) / (N - 1)) / (1 - stagger)));
    return [p[0] + (to[i][0] - p[0]) * k, p[1] + (to[i][1] - p[1]) * k] as P;
  });
}

// The timeline (ms), as the brand tokens --fold-* name it: legs, thread, node, clip.
const D = { L: [500, 900], R: [900, 900], T: [1400, 1100], K: [2450, 300], C: [1300, 700] } as const;
const phase = (k: keyof typeof D, ms: number): number => clamp((ms - D[k][0]) / D[k][1]);

export function LogoFold({ id = "logo-fold" }: { id?: string }) {
  const svg = useRef<SVGSVGElement>(null);
  const thread = useRef<SVGPathElement>(null);

  useEffect(() => {
    const root = svg.current;
    const guide = thread.current;
    if (!root || !guide) return;
    const $ = (name: string) => root.querySelector<SVGElement>(`[data-part="${name}"]`)!;
    const L1 = line(...ext([20.6, 111.6], [60.1, 20], 1.15));
    const R1 = line(...ext([99.6, 111.6], [60.1, 20], 1.15));
    const len = guide.getTotalLength();
    const T1 = Array.from({ length: N }, (_, i) => {
      const p = guide.getPointAtLength((len * i) / (N - 1));
      return [p.x, p.y] as P;
    });
    const draw = (ms: number) => {
      const w = ms / 1000;
      const pl = phase("L", ms);
      const pr = phase("R", ms);
      const pt = phase("T", ms);
      $("L").setAttribute("d", curve(fold(tangle(7, w * 1.4), L1, pl, 0.5)));
      $("L").setAttribute("stroke-width", (2.4 + 7.9 * ease(pl)).toFixed(2));
      $("R").setAttribute("d", curve(fold(tangle(19, w * 1.2), R1, pr, 0.5)));
      $("R").setAttribute("stroke-width", (2.4 + 7.9 * ease(pr)).toFixed(2));
      $("T").setAttribute("d", curve(fold(tangle(31, w * 1.6), T1, pt, 0.6)));
      $("T").setAttribute("stroke-width", (2.2 + 2.2 * ease(pt)).toFixed(2));
      const pc = ease(phase("C", ms));
      const clip = $("clip");
      clip.setAttribute("x", String(-60 + 60 * pc));
      clip.setAttribute("width", String(240 - 120 * pc));
      clip.setAttribute("y", String(-60 + 80 * pc));
      clip.setAttribute("height", String(240 - 160 * pc));
      $("gap").setAttribute("opacity", pt >= 1 ? "1" : "0");
      const pk = phase("K", ms);
      $("K").setAttribute("r", (4.6 * (pk < 1 ? Math.sin((pk * Math.PI) / 2) * 1.15 - (pk > 0.8 ? (pk - 0.8) * 0.75 : 0) : 1)).toFixed(2));
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      draw(DURATION_MS);
      root.setAttribute("data-fold", "still");
      return;
    }
    let frame = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const ms = now - t0;
      draw(Math.min(ms, DURATION_MS));
      if (ms < DURATION_MS) frame = requestAnimationFrame(tick);
      else root.setAttribute("data-fold", "done");
    };
    root.setAttribute("data-fold", "playing");
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <svg ref={svg} className="fold" viewBox="14 14 92 92" role="img" aria-label="Ariadne logo: a tangle of lines folds into the letter A and a thread" data-fold="idle">
      <defs>
        <clipPath id={`${id}-clip`}>
          <rect data-part="clip" x="-60" y="-60" width="240" height="240" />
        </clipPath>
        <mask id={`${id}-gap`}>
          <rect x="-60" y="-60" width="240" height="240" fill="white" />
          <path data-part="gap" d={THREAD} stroke="black" strokeWidth={7.6} strokeLinecap="round" fill="none" opacity="0" />
        </mask>
      </defs>
      <g mask={`url(#${id}-gap)`}>
        <g clipPath={`url(#${id}-clip)`} className="logo-ink" fill="none" strokeLinecap="butt" strokeLinejoin="round">
          <path data-part="L" />
          <path data-part="R" />
        </g>
      </g>
      <path data-part="T" className="logo-thread" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle data-part="K" className="logo-thread-fill" cx="95.6" cy="55.2" r="0" />
      <path ref={thread} d={THREAD} visibility="hidden" />
    </svg>
  );
}
