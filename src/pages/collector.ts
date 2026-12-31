// The script `ariadne pages` puts into every page before its own scripts run. It watches what moves:
// CSS animations, transitions and element.animate() through document.getAnimations() on every frame,
// so an opening animation that ends before the page settles is still seen; script-driven motion through
// style writes and the frames in which a canvas on the page is drawn; and layout shifts.
//
// It is kept as text because it runs in the page, and it must never throw into the page.
export const COLLECTOR_SCRIPT = `(() => {
  if (window.top !== window || window.__ariadnePages) return;
  const raf = window.requestAnimationFrame.bind(window);
  const seen = new Map();
  const s = window.__ariadnePages = { phase: 'load', shift: 0, paints: 0, styleWrites: 0, seen };
  const MOVES = /^(transform|translate|scale|rotate|offset|top|left|right|bottom|inset|width|height|min|max|margin|padding|flex|grid|gap|font-size|letter-spacing|stroke-dash|background-position|clip|d$|x$|y$|cx|cy|r$)/;
  const kebab = (p) => p.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  const label = (el) => {
    if (!el || !el.tagName) return '?';
    if (el.id) return '#' + el.id;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : [];
    return el.tagName.toLowerCase() + cls.map((c) => '.' + c).join('');
  };
  const propsOf = (a) => {
    if (a.transitionProperty) return [a.transitionProperty];
    try {
      const out = new Set();
      for (const k of a.effect.getKeyframes()) for (const p in k) if (!['offset', 'computedOffset', 'easing', 'composite'].includes(p)) out.add(kebab(p === 'cssOffset' ? 'offset' : p));
      return [...out];
    } catch (_) { return []; }
  };
  const known = new WeakSet();
  const look = () => {
    let list = [];
    try { list = document.getAnimations(); } catch (_) {}
    for (const a of list) {
      if (known.has(a)) continue;
      known.add(a);
      try {
        const t = a.effect.getComputedTiming();
        const props = propsOf(a);
        const kind = a.animationName ? 'animation' : a.transitionProperty ? 'transition' : 'script';
        const name = a.animationName || a.transitionProperty || a.id || 'element.animate';
        const endless = t.iterations === Infinity;
        const duration = typeof t.duration === 'number' ? Math.round(t.duration) : 0;
        const key = [s.phase, kind, name, duration, endless].join('|');
        const old = seen.get(key);
        const end = endless ? null : Math.round(t.endTime);
        if (old) { old.count++; if (end > old.end) old.end = end; continue; }
        seen.set(key, { phase: s.phase, kind, name, duration, delay: Math.round(t.delay), end, endless, moves: props.some((p) => MOVES.test(p)), props: props.slice(0, 8), on: label(a.effect.target) + (a.effect.pseudoElement || ''), count: 1 });
      } catch (_) {}
    }
  };
  const tick = () => { look(); raf(tick); };
  raf(tick);
  // A canvas counts as moving only in the frames that draw on it: many libraries keep asking for frames while nothing changes.
  let drawn = false;
  const paint = () => { if (!drawn) { drawn = true; s.paints++; raf(() => { drawn = false; }); } };
  for (const [ctx, names] of [
    ['CanvasRenderingContext2D', ['clearRect', 'fillRect', 'strokeRect', 'fill', 'stroke', 'fillText', 'strokeText', 'drawImage', 'putImageData']],
    ['WebGLRenderingContext', ['clear', 'drawArrays', 'drawElements']],
    ['WebGL2RenderingContext', ['clear', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']],
  ]) {
    const proto = window[ctx] && window[ctx].prototype;
    if (proto) for (const n of names) { const old = proto[n]; if (typeof old === 'function') proto[n] = function (...a) { if (this.canvas && this.canvas.isConnected) paint(); return old.apply(this, a); }; }
  }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) s.shift += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch (_) {}
  const watch = () => { try { new MutationObserver((l) => { s.styleWrites += l.length; }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['style', 'transform', 'd', 'cx', 'cy', 'x', 'y', 'points'] }); } catch (_) {} };
  if (document.documentElement) watch(); else document.addEventListener('DOMContentLoaded', watch);
})();`;

/** What the page's CSS declares: the longest transition, whether it moves something, and smooth scrolling. */
export const DECLARED_SCRIPT = `(() => {
  const MOVES = /^(transform|translate|scale|rotate|top|left|right|bottom|inset|width|height|max-height|max-width|margin|padding|grid|flex)/;
  const ms = (v) => v.split(',').map((x) => { const n = parseFloat(x); return /ms\\s*$/.test(x) ? n : n * 1000; });
  const label = (el, pseudo) => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).map((c) => '.' + c).join('') : '')) + (pseudo || '');
  let longest = null, moving = null;
  for (const el of document.querySelectorAll('*')) for (const pseudo of [null, '::before', '::after']) {
    const c = getComputedStyle(el, pseudo);
    if (pseudo && (c.content === 'none' || c.content === 'normal')) continue;
    const d = ms(c.transitionDuration), props = c.transitionProperty.split(',').map((p) => p.trim());
    props.forEach((p, i) => {
      const v = d[i % d.length];
      if (!(v > 0) || p === 'none') return;
      const row = { ms: Math.round(v), property: p, on: label(el, pseudo) };
      if (!longest || v > longest.ms) longest = row;
      if (MOVES.test(p) && (!moving || v > moving.ms)) moving = row;
    });
  }
  return { longest, moving, smoothScroll: getComputedStyle(document.documentElement).scrollBehavior === 'smooth', background: getComputedStyle(document.body).backgroundColor + ' / ' + getComputedStyle(document.documentElement).backgroundColor };
})()`;
