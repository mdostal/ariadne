// The Ariadne fold (from .pHive/brand/logo/ariadne-fold.html): a tangle folds into the A's left leg,
// then the right leg, then the thread goes up and out to its node. Works on every svg[data-fold] on
// the page. With prefers-reduced-motion (or <html data-motion="reduce">) it draws the last frame at once and never animates.
(function () {
  const N = 40;
  const ext = (a, b, k) => [a, [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]];
  const line = (a, b) =>
    Array.from({ length: N }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / (N - 1), a[1] + ((b[1] - a[1]) * i) / (N - 1)]);
  const L1 = line(...ext([20.6, 111.6], [60.1, 20], 1.15));
  const R1 = line(...ext([99.6, 111.6], [60.1, 20], 1.15));
  const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
  function tangle(seed, ph) {
    const r = rng(seed);
    const a = [...Array(4)].map(() => [r() * 3 + 1, r() * 6.28, r() * 14 + 6]);
    const b = [...Array(4)].map(() => [r() * 3 + 1, r() * 6.28, r() * 14 + 6]);
    return Array.from({ length: N }, (_, i) => {
      const t = (i / (N - 1)) * 6.28;
      let x = 60;
      let y = 60;
      for (const [f, p, m] of a) x += m * Math.sin(f * t + p + ph);
      for (const [f, p, m] of b) y += m * Math.cos(f * t + p + ph * 0.7);
      return [x, y];
    });
  }
  function cr(P) {
    let d = `M${P[0][0].toFixed(2)} ${P[0][1].toFixed(2)}`;
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[i - 1] || P[i];
      const p1 = P[i];
      const p2 = P[i + 1];
      const p3 = P[i + 2] || p2;
      d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(2)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(2)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(2)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(2)} ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
    }
    return d;
  }
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const cl = (t) => Math.max(0, Math.min(1, t));
  const fold = (m, f, t, stag) =>
    m.map((p, i) => {
      const k = ease(cl((t - (stag * i) / (N - 1)) / (1 - stag)));
      return [p[0] + (f[i][0] - p[0]) * k, p[1] + (f[i][1] - p[1]) * k];
    });
  // timeline (ms), as tokens.css --fold-*: left leg 500-1400; right 900-1800; clip 1300-2000; thread 1400-2500; node 2450-2750
  const D = { L: [500, 900], R: [900, 900], T: [1400, 1100], K: [2450, 300], C: [1300, 700] };
  const ph = (k, ms) => cl((ms - D[k][0]) / D[k][1]);
  const reduced = () => {
    const forced = document.documentElement.dataset.motion;
    if (forced === 'reduce' || forced === 'full') return forced === 'reduce';
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  };

  function setup(svg) {
    const q = (p) => svg.querySelector(`[data-p="${p}"]`);
    const parts = { L: q('L'), R: q('R'), T: q('T'), K: q('K'), cr: q('cr'), gp: q('gp'), fT: q('fT') };
    const tl = parts.fT.getTotalLength();
    const T1 = Array.from({ length: N }, (_, i) => {
      const p = parts.fT.getPointAtLength((tl * i) / (N - 1));
      return [p.x, p.y];
    });
    parts.gp.setAttribute('d', parts.fT.getAttribute('d'));
    let t0 = 0;
    let raf = 0;
    function frame(now) {
      const ms = now - t0;
      const w = ms / 1000;
      const pl = ph('L', ms);
      const pr = ph('R', ms);
      const pt = ph('T', ms);
      parts.L.setAttribute('d', cr(fold(tangle(7, w * 1.4), L1, pl, 0.5)));
      parts.L.setAttribute('stroke-width', (2.4 + 7.9 * ease(pl)).toFixed(2));
      parts.R.setAttribute('d', cr(fold(tangle(19, w * 1.2), R1, pr, 0.5)));
      parts.R.setAttribute('stroke-width', (2.4 + 7.9 * ease(pr)).toFixed(2));
      parts.T.setAttribute('d', cr(fold(tangle(31, w * 1.6), T1, pt, 0.6)));
      parts.T.setAttribute('stroke-width', (2.2 + 2.2 * ease(pt)).toFixed(2));
      const pc = ease(ph('C', ms));
      parts.cr.setAttribute('x', -60 + 60 * pc);
      parts.cr.setAttribute('width', 240 - 120 * pc);
      parts.cr.setAttribute('y', -60 + 80 * pc);
      parts.cr.setAttribute('height', 240 - 160 * pc);
      parts.gp.setAttribute('opacity', pt >= 1 ? 1 : 0);
      const pk = ph('K', ms);
      parts.K.setAttribute('r', (4.6 * (pk < 1 ? Math.sin((pk * Math.PI) / 2) * 1.15 - (pk > 0.8 ? (pk - 0.8) * 0.75 : 0) : 1)).toFixed(2));
      if (ms < 2800) raf = requestAnimationFrame(frame);
    }
    const still = () => {
      cancelAnimationFrame(raf);
      t0 = performance.now() - 5000;
      frame(performance.now());
    };
    function play() {
      if (reduced()) return still();
      cancelAnimationFrame(raf);
      t0 = performance.now();
      raf = requestAnimationFrame(frame);
    }
    still();
    if (!reduced()) play();
    svg.addEventListener('click', play);
    const id = svg.getAttribute('id');
    if (id) document.querySelectorAll(`[data-replay="${id}"]`).forEach((b) => b.addEventListener('click', play));
  }
  document.querySelectorAll('svg[data-fold]').forEach(setup);
})();
