import fs from 'node:fs';
import { cr } from '/pantheon/scratch/ariadne/brand/contrast.mjs';
import { colors, colorGroups, typography as T, spacing, radius, strokes, shadows, motion, breakpoints, zIndex, focus } from './defs.mjs';
import { C, contrastRows, cvdRows, rampRows, simulate, CVD } from './check.mjs';

const OUT = '/pantheon/code/worktrees/ariadne/brand-self-redesign/.pHive/brand';
const rem = px => `${+(px / 16).toFixed(4)}rem`;
const hex8 = h => h; // already hex8
const rgba = h => { const n = i => parseInt(h.slice(i, i + 2), 16); return `rgba(${n(1)}, ${n(3)}, ${n(5)}, ${+(n(7) / 255).toFixed(2)})`; };
const shadowCss = layers => layers.length ? layers.map(([x, y, b, s, c]) => `${x}px ${y}px ${b}px ${s}px ${rgba(c)}`).join(', ') : 'none';
const stackCss = s => s.map(f => /[\s\d]/.test(f) && !f.startsWith('-') && f !== 'sans-serif' && f !== 'monospace' && f !== 'ui-monospace' ? `"${f}"` : f).join(', ');
const PX = n => `${n}px`;

// ---------------------------------------------------------------- tokens.json (W3C DTCG)
const rows = contrastRows();
const cvd = cvdRows(), ramps = rampRows();
const ext = (o) => ({ 'org.pantheon': o });

const colorMode = (mode) => Object.fromEntries(colors.map(([k, g, l, d, status, usage]) => [k, {
  $value: mode === 'light' ? l : d,
  $description: usage,
  $extensions: ext({ css: `--${k}`, group: g, status }),
}]));

const tokens = {
  $description: 'Ariadne design tokens (W3C Design Tokens Community Group format). Generated from .pHive/brand/brand-system.yaml and ui/app/globals.css by /design-system on 2026-12-15. Colour and shadow tokens come in a light and a dark set with identical keys; org.pantheon.css names the CSS custom property in tokens.css. Dimensions are px here and rem in tokens.css (16px root).',
  color: { $type: 'color', light: colorMode('light'), dark: colorMode('dark') },
  font: {
    family: Object.fromEntries(Object.entries(T.families).map(([k, f]) => [k, { $type: 'fontFamily', $value: f.stack, $description: `${f.name} (SIL OFL 1.1, Google Fonts; self-host for the CSP).`, $extensions: ext({ css: f.css, status: f.status }) }])),
    weight: Object.fromEntries(T.weights.map(([k, w]) => [k, { $type: 'fontWeight', $value: w, $extensions: ext({ css: `--font-weight-${k}` }) }])),
    size: Object.fromEntries(T.scale.map(([k, px, role]) => [k, { $type: 'dimension', $value: PX(px), $description: role, $extensions: ext({ css: `--text-${k}`, rem: rem(px) }) }])),
    'line-height': Object.fromEntries(T.lineHeights.map(([k, v]) => [k, { $type: 'number', $value: v, $extensions: ext({ css: `--leading-${k}` }) }])),
    'letter-spacing': Object.fromEntries(T.tracking.map(([k, v, u]) => [k, { $type: 'dimension', $value: v, $description: u, $extensions: ext({ css: `--tracking-${k}` }) }])),
  },
  typography: Object.fromEntries(T.styles.map(([k, fam, size, w, lh, tr, tt, u]) => [k, {
    $type: 'typography',
    $value: { fontFamily: `{font.family.${fam}}`, fontSize: `{font.size.${size}}`, fontWeight: w, lineHeight: `{font.line-height.${lh}}`, letterSpacing: `{font.letter-spacing.${tr}}` },
    $description: u,
    $extensions: ext({ textTransform: tt, ...(k === 'data' ? { fontVariantNumeric: 'tabular-nums' } : {}) }),
  }])),
  spacing: Object.fromEntries(spacing.map(([k, px]) => [k, { $type: 'dimension', $value: PX(px), $extensions: ext({ css: `--space-${k}`, rem: rem(px) }) }])),
  'border-radius': Object.fromEntries(radius.map(([k, px, u]) => [k, { $type: 'dimension', $value: PX(px), $description: u, $extensions: ext({ css: `--radius-${k}` }) }])),
  'border-width': Object.fromEntries(strokes.map(([k, px, u]) => [k, { $type: 'dimension', $value: PX(px), $description: u, $extensions: ext({ css: `--stroke-${k}` }) }])),
  shadow: Object.fromEntries(['light', 'dark'].map(mode => [mode, Object.fromEntries(shadows.map(([k, l, d, u]) => {
    const layers = (mode === 'light' ? l : d).map(([x, y, b, s, c]) => ({ color: hex8(c), offsetX: PX(x), offsetY: PX(y), blur: PX(b), spread: PX(s) }));
    return [k, { $type: 'shadow', $value: layers.length ? layers : [{ color: '#00000000', offsetX: '0px', offsetY: '0px', blur: '0px', spread: '0px' }], $description: u, $extensions: ext({ css: `--shadow-${k}` }) }];
  }))])),
  motion: {
    duration: Object.fromEntries(motion.durations.map(([k, ms, u]) => [k, { $type: 'duration', $value: `${ms}ms`, $description: u, $extensions: ext({ css: `--duration-${k}`, reducedMotion: '0ms' }) }])),
    easing: Object.fromEntries(motion.easings.map(([k, b, u]) => [k, { $type: 'cubicBezier', $value: b, $description: u, $extensions: ext({ css: `--ease-${k}` }) }])),
    fold: Object.fromEntries(motion.fold.map(([k, delay, dur, u]) => [k, { $type: 'transition', $value: { duration: `${dur}ms`, delay: `${delay}ms`, timingFunction: '{motion.easing.fold}' }, $description: `Logo fold phase: ${u}`, $extensions: ext({ css: [`--fold-${k}-delay`, `--fold-${k}-duration`], reducedMotion: 'skip: render the final frame' }) }])),
    'reduced-motion': { $type: 'duration', $value: '0ms', $description: 'Under prefers-reduced-motion: reduce every duration token resolves to 0ms, animations run once at ~0ms, and the logo fold renders its final frame (as ariadne-fold.html does). State changes stay visible through colour, outline and text, never through motion alone.', $extensions: ext({ css: '@media (prefers-reduced-motion: reduce)' }) },
  },
  breakpoint: Object.fromEntries(breakpoints.map(([k, px, u]) => [k, { $type: 'dimension', $value: PX(px), $description: u, $extensions: ext({ css: `--bp-${k}`, media: k === 'desktop' ? `(min-width: ${px}px)` : `(max-width: ${px}px)` }) }])),
  'z-index': Object.fromEntries(zIndex.map(([k, z, u]) => [k, { $type: 'number', $value: z, $description: u, $extensions: ext({ css: `--z-${k}` }) }])),
  'focus-ring': {
    light: { $type: 'border', $value: { color: '{color.light.focus-ring-color}', width: PX(focus.width), style: focus.style }, $description: 'Focus ring, light. Brass, 2px solid, 2px offset: the same on every Pantheon god. >= 3:1 on paper, paper-raised, verdigris-soft and madder-soft.', $extensions: ext({ css: '--focus-ring' }) },
    dark: { $type: 'border', $value: { color: '{color.dark.focus-ring-color}', width: PX(focus.width), style: focus.style }, $description: 'Focus ring, dark.', $extensions: ext({ css: '--focus-ring' }) },
    width: { $type: 'dimension', $value: PX(focus.width), $extensions: ext({ css: '--focus-ring-width' }) },
    offset: { $type: 'dimension', $value: PX(focus.offset), $extensions: ext({ css: '--focus-ring-offset' }) },
  },
  $extensions: {
    'org.pantheon': {
      dataViz: {
        relative: { steps: ['relative-q1', 'relative-q2', 'relative-q3', 'relative-q4', 'relative-q5'], ink: ['scale-ink-a', 'scale-ink-a', 'scale-ink-b', 'scale-ink-b', 'scale-ink-b'], shape: 'square chip (radius none)', hue: 'OKLCH 255' },
        score: { steps: ['score-1', 'score-2', 'score-3', 'score-4', 'score-5'], ink: ['scale-ink-a', 'scale-ink-a', 'scale-ink-b', 'scale-ink-b', 'scale-ink-b'], shape: 'round pill (radius full)', hue: 'OKLCH 50' },
        edges: { performed: 'graph-edge-performed, solid', inferred: 'graph-edge-inferred, dashed' },
        thread: 'madder / thread, drawn as a 2px round-capped line ending in a node dot over data, never as a fill in a data scale',
        cvd: { method: 'Machado et al. 2009 simulation (severity 1.0) in linear sRGB, distance in OKLab x100', adjacentStepsMin: Math.min(...ramps.filter(r => !r.a.startsWith('graph')).flatMap(r => CVD.map(t => r[t]))), threadVsData: cvd },
      },
      contrast: { method: 'WCAG 2.x relative luminance; text >= 4.5, ui >= 3. Script: /pantheon/scratch/ariadne/brand/contrast.mjs', pairs: rows },
    },
  },
};
const json = JSON.stringify(tokens, null, 2) + '\n';
fs.writeFileSync(`${OUT}/tokens.json`, json);

// token counts per category
const count = (o) => { let n = 0; const walk = x => { if (x && typeof x === 'object') { if ('$value' in x) { n++; return; } for (const [k, v] of Object.entries(x)) if (!k.startsWith('$')) walk(v); } }; walk(o); return n; };
const counts = Object.fromEntries(Object.entries(tokens).filter(([k]) => !k.startsWith('$')).map(([k, v]) => [k, count(v)]));

// ---------------------------------------------------------------- tokens.css
const colorDecls = (mode, indent) => {
  let out = '';
  for (const [g, label] of colorGroups) {
    out += `${indent}/* ${label} */\n`;
    for (const [k, gg, l, d, status] of colors) if (gg === g) out += `${indent}--${k}: ${mode === 'light' ? l : d};${status === 'new' ? ' /* new */' : status === 'changed' ? ' /* changed value */' : ''}\n`;
  }
  out += `${indent}/* Elevation (shadow colours follow the theme) */\n`;
  for (const [k, l, d] of shadows) out += `${indent}--shadow-${k}: ${shadowCss(mode === 'light' ? l : d)};\n`;
  return out;
};
const ff = T.families;
let css = `/* Ariadne design tokens: CSS custom properties.
   Generated with .pHive/brand/tokens.json from .pHive/brand/brand-system.yaml (2026-12-15, /design-system).
   Drop-in for the token blocks at the top of ui/app/globals.css: every existing name keeps its role; values
   change only where the brand changed them (fonts, --btn-solid-bg). New roles are marked "new".
   Theme: light by default, dark under prefers-color-scheme: dark, and [data-theme="light" | "dark"] on any
   element (the root or a subtree) overrides the OS. Every text pair is WCAG AA in both themes (see tokens.json,
   $extensions.org.pantheon.contrast). Fonts: Jost, Source Sans 3, Source Code Pro (OFL); self-host them
   (next/font or /public) because the CSP blocks third-party styles. Sizes are rem on a 16px root. */

:root {
  /* Typography */
  --font-display: ${stackCss(ff.display.stack)};
  --font-body: ${stackCss(ff.body.stack)};
  --font-mono: ${stackCss(ff.mono.stack)};
${T.weights.map(([k, w]) => `  --font-weight-${k}: ${w};`).join('\n')}
${T.scale.map(([k, px]) => `  --text-${k}: ${rem(px)}; /* ${px}px */`).join('\n')}
${T.lineHeights.map(([k, v]) => `  --leading-${k}: ${v};`).join('\n')}
${T.tracking.map(([k, v]) => `  --tracking-${k}: ${v};`).join('\n')}

  /* Spacing (4px grid) */
${spacing.map(([k, px]) => `  --space-${k}: ${rem(px)}; /* ${px}px */`).join('\n')}

  /* Border radius (square is the Pantheon default) */
${radius.map(([k, px]) => `  --radius-${k}: ${px}px;`).join('\n')}

  /* Border / stroke widths */
${strokes.map(([k, px]) => `  --stroke-${k}: ${px}px;`).join('\n')}

  /* Focus ring: brass, the same on every Pantheon god */
  --focus-ring-width: ${focus.width}px;
  --focus-ring-offset: ${focus.offset}px;
  --focus-ring: var(--focus-ring-width) ${focus.style} var(--focus-ring-color);

  /* Motion */
${motion.durations.map(([k, ms]) => `  --duration-${k}: ${ms}ms;`).join('\n')}
${motion.easings.map(([k, b]) => `  --ease-${k}: cubic-bezier(${b.join(', ')});`).join('\n')}
  /* Logo fold timeline (logo/ariadne-fold.html), all on --ease-fold */
${motion.fold.map(([k, delay, dur]) => `  --fold-${k}-delay: ${delay}ms;\n  --fold-${k}-duration: ${dur}ms;`).join('\n')}

  /* Breakpoints. Custom properties cannot be read inside @media; use the literal widths there:
     @media (max-width: 390px) phone, (max-width: 720px) split pane, (max-width: 1024px), (min-width: 1440px) desktop. */
${breakpoints.map(([k, px]) => `  --bp-${k}: ${px}px;`).join('\n')}

  /* Z-index */
${zIndex.map(([k, z]) => `  --z-${k}: ${z};`).join('\n')}
}

/* ---------- light (default) ---------- */
:root,
[data-theme="light"] {
  color-scheme: light;
${colorDecls('light', '  ')}}

/* ---------- dark: follows the OS unless a light theme is forced ---------- */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
${colorDecls('dark', '    ')}  }
}

/* ---------- dark: forced ---------- */
[data-theme="dark"] {
  color-scheme: dark;
${colorDecls('dark', '  ')}}

/* ---------- reduced motion ---------- */
@media (prefers-reduced-motion: reduce) {
  :root {
${motion.durations.map(([k]) => `    --duration-${k}: 0ms;`).join('\n')}
${motion.fold.map(([k]) => `    --fold-${k}-delay: 0ms;\n    --fold-${k}-duration: 0ms;`).join('\n')}
  }
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
`;
fs.writeFileSync(`${OUT}/tokens.css`, css);

// ---------------------------------------------------------------- tokens-preview.html
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
let svgN = 0;
const logo = (file, cls, label) => {
  const n = ++svgN;
  let s = fs.readFileSync(`${OUT}/logo/${file}`, 'utf8');
  s = s.replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/id="aclip"/g, `id="aclip-${n}"`).replace(/url\(#aclip\)/g, `url(#aclip-${n})`)
    .replace(/id="gap"/g, `id="gap-${n}"`).replace(/url\(#gap\)/g, `url(#gap-${n})`)
    .replace(/<svg /, `<svg class="logo ${cls}" role="img" aria-label="${label}" `)
    .replace(/ width="\d+" height="\d+"/, '');
  return s;
};
const duo = (inner, cls = '') => `<div class="duo ${cls}"><div class="pane" data-theme="light"><p class="pane-tag">Light</p>${inner}</div><div class="pane" data-theme="dark"><p class="pane-tag">Dark</p>${inner}</div></div>`;
const ICON = {
  ok: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5l2.5 2.5L10 3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  run: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6 3v3l2 1.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  warn: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5L11 10.5H1z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 5v2.5M6 8.6v.9" stroke="currentColor" stroke-width="1.4"/></svg>',
  crit: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.8"/></svg>',
  q: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2 2"/></svg>',
};
const hexOf = (k, m) => C[m][k];
const wb = h => `W ${cr(h, '#ffffff').toFixed(1)} · B ${cr(h, '#000000').toFixed(1)}`;

const colorCards = colorGroups.map(([g, label]) => `
  <h3>${esc(label)}</h3>
  <div class="color-grid">${colors.filter(c => c[1] === g).map(([k, , l, d, status, usage]) => `
    <article class="color-card">
      <div class="swatch"><span style="background:${l}"></span><span style="background:${d}"></span></div>
      <div class="color-info">
        <p class="cname"><code>--${k}</code> <span class="status status-${status}">${status}</span></p>
        <p class="hexes"><span>L <code>${l}</code></span><span>D <code>${d}</code></span></p>
        <p class="wb">L ${wb(l)}<br>D ${wb(d)}</p>
        <p class="usage">${esc(usage)}</p>
      </div>
    </article>`).join('')}
  </div>`).join('');

const contrastTable = `<table class="ctable"><caption>Every text and UI pair, both themes. Text needs 4.5:1, UI boundaries and focus 3:1. Hair is decorative and exempt.</caption>
<thead><tr><th scope="col">Kind</th><th scope="col">Foreground on background</th><th scope="col">Light</th><th scope="col">Dark</th><th scope="col">Note</th></tr></thead><tbody>
${rows.map(r => `<tr><td>${r.kind}</td><td><span class="pairchip" style="color:${hexOf(r.fg, 'light')};background:${hexOf(r.bg, 'light')}">Aa</span><span class="pairchip" style="color:${hexOf(r.fg, 'dark')};background:${hexOf(r.bg, 'dark')}">Aa</span> <code>${r.fg}</code> on <code>${r.bg}</code></td><td class="num">${r.light.toFixed(2)} ${r.light >= r.min ? 'AA' : 'FAIL'}</td><td class="num">${r.dark.toFixed(2)} ${r.dark >= r.min ? 'AA' : 'FAIL'}</td><td>${esc(r.note)}</td></tr>`).join('\n')}
</tbody></table>`;

const ctxMock = `
<div class="mock">
  <div class="m-topbar">
    <a class="m-brand" href="#ctx">${'%MARK%'}<span>Ariadne</span></a>
    <nav aria-label="Example tabs"><ul class="m-tabs"><li><a class="m-tab" href="#ctx">Sets</a></li><li><a class="m-tab" aria-current="page" href="#ctx">Graph</a></li><li><a class="m-tab" href="#ctx">Flows</a></li></ul></nav>
    <span class="m-loop">127.0.0.1</span>
  </div>
  <div class="m-page">
    <ol class="m-crumb"><li>Sets</li><li>acme-2026-12-01</li><li aria-current="page">Graph</li></ol>
    <p class="m-eyebrow">Crawl set · desktop</p>
    <h4 class="m-h1">Settings / Billing</h4>
    <div class="m-step"><b>Step 2 of 4.</b> Follow the thread: open <a class="m-link" href="#ctx">Billing history</a>, then the invoice.</div>
    <div class="m-panel">
      <table class="m-facts"><caption class="m-eyebrow">Controls above the fold</caption>
        <thead><tr><th scope="col">State</th><th scope="col" class="num">Controls</th><th scope="col">Relative</th><th scope="col">Score</th></tr></thead>
        <tbody>
          <tr><th scope="row"><a class="m-link" href="#ctx">/settings</a></th><td class="num">128</td><td><span class="chip rel-q5">Q5 128</span></td><td><span class="pill sc-5">0.91</span></td></tr>
          <tr class="sel"><th scope="row"><a class="m-link" href="#ctx">/settings/billing</a></th><td class="num">41</td><td><span class="chip rel-q3">Q3 41</span></td><td><span class="pill sc-3">0.52</span></td></tr>
          <tr><th scope="row"><a class="m-link" href="#ctx">/home</a></th><td class="num">12</td><td><span class="chip rel-q1">Q1 12</span></td><td><span class="pill sc-1">0.14</span></td></tr>
        </tbody></table>
    </div>
    <div class="m-badges">
      <span class="m-badge b-done">${ICON.ok}done</span><span class="m-badge b-running">${ICON.run}running</span><span class="m-badge b-warn">${ICON.warn}stale</span><span class="m-badge b-failed">${ICON.crit}failed</span><span class="m-badge b-queued">${ICON.q}queued</span>
    </div>
    <div class="m-actions">
      <a class="m-btn m-btn-solid" href="#ctx">Start crawl</a>
      <a class="m-btn" href="#ctx">Open in Portunus</a>
      <a class="m-btn m-focus" href="#ctx">Focused</a>
      <span class="m-btn" aria-disabled="true">Cancel</span>
    </div>
    <p class="m-notice">Read-only: Ariadne never presses a risky control.</p>
    <svg class="m-thread" viewBox="0 0 300 24" aria-label="Crawl progress, 70 percent"><line x1="4" y1="12" x2="296" y2="12" class="t-track"/><line x1="4" y1="12" x2="208" y2="12" class="t-line"/><circle cx="212" cy="12" r="4.5" class="t-node"/></svg>
  </div>
</div>`;

const typeSection = `
  <div class="fam-grid">
    ${Object.entries(T.families).map(([k, f]) => `<article class="fam"><p class="m-eyebrow">--font-${k}</p><p class="fam-name" style="font-family:var(--font-${k})">${f.name}</p><p class="fam-stack"><code>${esc(stackCss(f.stack))}</code></p>
      <div class="weights">${T.weights.map(([wn, w]) => `<span style="font-family:var(--font-${k});font-weight:${w}">Aa <small>${w}</small></span>`).join('')}</div></article>`).join('')}
  </div>
  <h3>Type scale</h3>
  <div class="scale">${T.scale.map(([k, px, role]) => `<div class="scale-row"><code class="scale-k">--text-${k}<br>${px}px · ${rem(px)}</code><p style="font-size:var(--text-${k});font-family:${px >= 22 ? 'var(--font-display);text-transform:uppercase;letter-spacing:var(--tracking-display);line-height:var(--leading-display)' : 'var(--font-body)'}">Follow the thread</p><span class="scale-role">${esc(role)}</span></div>`).join('')}</div>
  <h3>Composite styles (typography tokens)</h3>
  <div class="styles">${T.styles.map(([k, fam, size, w, lh, tr, tt, u]) => `<div class="style-row"><code class="scale-k">typography.${k}</code><p style="font-family:var(--font-${fam});font-size:var(--text-${size});font-weight:${w};line-height:var(--leading-${lh});letter-spacing:var(--tracking-${tr});text-transform:${tt};${k === 'data' ? 'font-variant-numeric:tabular-nums;' : ''}">${k === 'code' ? "getByRole('button', { name: 'Publish post' })" : k === 'data' ? '128 controls · 41 above the fold' : k === 'label' || k === 'tab' ? 'Controls above the fold' : 'The shortest way through'}</p><span class="scale-role">${esc(u)}</span></div>`).join('')}</div>`;

const easeSvg = b => `<svg viewBox="-4 -4 108 108" class="ease"><rect x="0" y="0" width="100" height="100" class="ease-box"/><path d="M0 100 C${b[0] * 100} ${100 - b[1] * 100} ${b[2] * 100} ${100 - b[3] * 100} 100 0" class="ease-curve"/></svg>`;
const foldTotal = 2800;
const motionSection = `
  <div class="dur-grid">${motion.durations.filter(d => d[1] > 0 && d[1] < 1000).map(([k, ms, u]) => `<div class="dur"><code>--duration-${k} · ${ms}ms</code><div class="dur-track"><span class="dur-dot" style="animation-duration:calc(var(--duration-${k}) * 4)"></span></div><span class="scale-role">${esc(u)}</span></div>`).join('')}
  <div class="dur"><code>--duration-sweep · 1600ms, linear</code><div class="dur-track"><span class="dur-sweep"></span></div><span class="scale-role">Indeterminate progress sweep.</span></div></div>
  <h3>Easings</h3>
  <div class="ease-grid">${motion.easings.map(([k, b, u]) => `<figure>${easeSvg(b)}<figcaption><code>--ease-${k}</code><br><code>cubic-bezier(${b.join(', ')})</code><br><span class="scale-role">${esc(u)}</span></figcaption></figure>`).join('')}</div>
  <h3>The logo fold: ${foldTotal}ms, ease-fold</h3>
  <div class="fold-wrap">
    <iframe class="fold-frame" src="logo/ariadne-fold.html" title="Ariadne logo fold animation (click to replay)"></iframe>
    <div class="timeline">${motion.fold.map(([k, delay, dur, u]) => `<div class="tl-row"><code>--fold-${k}-*</code><div class="tl-track"><span style="left:${delay / foldTotal * 100}%;width:${dur / foldTotal * 100}%"></span></div><span class="tl-ms">${delay}–${delay + dur}ms</span></div>`).join('')}
      <p class="scale-role">Reduced motion: every --duration-* and --fold-* token is 0ms, animations run once at 0.01ms, and the fold renders its final frame. The frame on the left follows that rule (it reads prefers-reduced-motion).</p></div>
  </div>`;

const bpMax = 1600;
const bpSection = `<div class="bp-ruler">${breakpoints.map(([k, px, u]) => `<div class="bp-mark" style="left:${px / bpMax * 100}%"><code>--bp-${k}<br>${px}px</code></div>`).join('')}<div class="bp-bar"></div></div>
  <ul class="bp-list">${breakpoints.map(([k, px, u]) => `<li><code>--bp-${k}: ${px}px</code> ${esc(u)}</li>`).join('')}<li><b>Not in the set:</b> graph.css and ScreenshotOverlay.css collapse their two-column layouts at <code>max-width: 1100px</code>. Move that to 1024px (--bp-tablet) or keep it as a documented one-off.</li></ul>`;

const zSection = `<div class="z-stack">${zIndex.map(([k, z, u], i) => `<div class="z-card" style="left:${i * 30}px;top:${i * 30}px;z-index:${z}"><code>--z-${k}: ${z}</code></div>`).join('')}</div>
  <ul class="bp-list">${zIndex.map(([k, z, u]) => `<li><code>--z-${k}</code> ${esc(u)}</li>`).join('')}</ul>`;

const graphMini = `<svg class="gmini" viewBox="0 0 320 120" role="img" aria-label="Graph sample: performed edges solid, inferred edges dashed, the thread route in Rose Madder">
  <line x1="40" y1="60" x2="140" y2="30" class="e-perf"/><line x1="40" y1="60" x2="140" y2="95" class="e-inf"/><line x1="140" y1="30" x2="260" y2="60" class="e-perf"/><line x1="140" y1="95" x2="260" y2="60" class="e-inf"/>
  <path d="M40 60 L140 30 L260 60" class="g-thread"/>
  <circle cx="40" cy="60" r="12" class="g-node"/><circle cx="140" cy="30" r="12" class="g-node"/><circle cx="140" cy="95" r="12" class="g-node"/><circle cx="260" cy="60" r="12" class="g-node"/><circle cx="260" cy="60" r="5" class="g-dot"/>
  <text x="40" y="88" class="g-lbl">/</text><text x="140" y="58" class="g-lbl">/settings</text><text x="140" y="118" class="g-lbl">/help</text><text x="260" y="88" class="g-lbl">/billing</text></svg>`;

const dataSection = `
  ${duo(`<p class="m-eyebrow">relative (square chip, blue)</p><p class="row">${[1, 2, 3, 4, 5].map(i => `<span class="chip rel-q${i}">Q${i}</span>`).join('')}</p>
  <p class="m-eyebrow">score (round pill, orange)</p><p class="row">${[1, 2, 3, 4, 5].map(i => `<span class="pill sc-${i}">${(i * 0.2 - 0.1).toFixed(2)}</span>`).join('')}</p>
  <p class="m-eyebrow">no value</p><p class="row"><span class="none">not measured</span></p>
  <p class="m-eyebrow">graph: performed (solid), inferred (dashed), the thread</p>${graphMini}`)}
  <h3>Colour-vision check</h3>
  <p class="scale-role">No new categorical or sequential palette is added: the relative and score ramps and the Okabe-Ito edge pair keep their G1 values. Below, the light-theme colours under each simulated deficiency (Machado 2009, full severity). Adjacent ramp steps stay ${Math.min(...ramps.filter(r => !r.a.startsWith('graph')).flatMap(r => CVD.map(t => r[t]))).toFixed(1)}+ apart (OKLab x100) in every simulation because each step is a lightness step. The thread is hue-close to some data colours under tritanopia (lowest: ${Math.min(...cvd.map(r => r.tritan)).toFixed(1)}) and protanopia (lowest: ${Math.min(...cvd.map(r => r.protan)).toFixed(1)}), so it never relies on hue: it is a 2px round-capped line with a node dot, never a fill, and edges carry solid / dashed.</p>
  <table class="cvd"><thead><tr><th scope="col">Vision</th><th scope="col">thread</th><th scope="col">edges</th><th scope="col">crit</th><th scope="col">relative q1–q5</th><th scope="col">score 1–5</th></tr></thead><tbody>
  ${CVD.map(t => `<tr><th scope="row">${t}</th><td>${sw(simulate(C.light.madder, t))}</td><td>${sw(simulate(C.light['graph-edge-performed'], t))}${sw(simulate(C.light['graph-edge-inferred'], t))}</td><td>${sw(simulate(C.light.crit, t))}</td><td>${[1, 2, 3, 4, 5].map(i => sw(simulate(C.light['relative-q' + i], t))).join('')}</td><td>${[1, 2, 3, 4, 5].map(i => sw(simulate(C.light['score-' + i], t))).join('')}</td></tr>`).join('')}
  </tbody></table>
  <table class="ctable"><caption>Thread vs data and status colours, OKLab distance x100 (higher is more distinct)</caption><thead><tr><th scope="col">Theme</th><th scope="col">Pair</th>${CVD.map(t => `<th scope="col" class="num">${t}</th>`).join('')}</tr></thead><tbody>
  ${cvd.map(r => `<tr><td>${r.mode}</td><td><code>madder</code> vs <code>${r.b}</code></td>${CVD.map(t => `<td class="num${r[t] < 8 ? ' low' : ''}">${r[t].toFixed(1)}</td>`).join('')}</tr>`).join('')}
  </tbody></table>`;
function sw(h) { return `<span class="sw" style="background:${h}" title="${h}"></span>`; }

const migration = `<table class="ctable"><caption>CSS variable map against ui/app/globals.css and the component-scoped tokens</caption><thead><tr><th scope="col">Variable</th><th scope="col">Status</th><th scope="col">Light</th><th scope="col">Dark</th></tr></thead><tbody>
${colors.map(([k, , l, d, s]) => `<tr><td><code>--${k}</code></td><td><span class="status status-${s}">${s}</span></td><td><code>${l}</code></td><td><code>${d}</code></td></tr>`).join('')}
${Object.values(T.families).map(f => `<tr><td><code>${f.css}</code></td><td><span class="status status-changed">changed</span></td><td colspan="2"><code>${esc(stackCss(f.stack))}</code></td></tr>`).join('')}
</tbody></table>`;

const previewCss = `
body { margin: 0; padding: 32px; background: var(--paper); color: var(--ink); font-family: var(--font-body); font-size: var(--text-base); line-height: var(--leading-body); }
.wrap { max-width: 1440px; margin: 0 auto; }
header.top { display: flex; align-items: center; gap: var(--space-8); flex-wrap: wrap; padding-bottom: var(--space-6); border-bottom: var(--stroke-hair) solid var(--hair); margin-bottom: var(--space-6); }
header.top .logo { height: 72px; width: auto; }
header.top h1 { font-family: var(--font-display); text-transform: uppercase; letter-spacing: var(--tracking-display); font-weight: 500; font-size: var(--text-xl); margin: 0; }
header.top p { margin: 4px 0 0; color: var(--ink-soft); max-width: 60ch; }
nav.toc { font-family: var(--font-mono); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: var(--tracking-tab); display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); margin-bottom: var(--space-6); }
nav.toc a { color: var(--link); }
section { background: var(--paper-raised); border: var(--stroke-hair) solid var(--hair); padding: var(--space-8); margin-bottom: var(--space-6); }
section > h2 { margin: 0 0 var(--space-6); font-family: var(--font-mono); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: var(--tracking-label); color: var(--steel-text); font-weight: 500; padding-bottom: var(--space-2); border-bottom: var(--stroke-hair) solid var(--brass); }
h3 { font-family: var(--font-display); text-transform: uppercase; letter-spacing: var(--tracking-display); font-weight: 500; font-size: var(--text-lg); margin: var(--space-8) 0 var(--space-3); }
code { font-family: var(--font-mono); font-size: 0.8125rem; }
a:focus-visible, iframe:focus-visible, summary:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-ring-offset); }
.duo { display: grid; grid-template-columns: 1fr 1fr; gap: 0; border: var(--stroke-hair) solid var(--hair); }
.pane { background: var(--paper); color: var(--ink); padding: var(--space-6); min-width: 0; }
.pane-tag { margin: 0 0 var(--space-3); font-family: var(--font-mono); font-size: var(--text-xs); letter-spacing: var(--tracking-label); text-transform: uppercase; color: var(--steel-text); }
@media (max-width: 1024px) { .duo { grid-template-columns: 1fr; } body { padding: 16px; } section { padding: var(--space-4); } }
/* logo */
.logo .is { stroke: var(--ink); } .logo .if { fill: var(--ink); } .logo .ms { stroke: var(--madder); } .logo .mf { fill: var(--madder); }
.logo-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-8); }
.logo-row figure { margin: 0; display: flex; flex-direction: column; gap: var(--space-2); align-items: flex-start; }
.logo-row figcaption { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--steel-text); }
.l-mark { width: 96px; height: 96px; } .l-lock { height: 64px; width: auto; } .l-stack { height: 120px; width: auto; } .l-fav16 { width: 16px; height: 16px; } .l-fav32 { width: 32px; height: 32px; } .l-fav64 { width: 64px; height: 64px; }
/* colours */
.color-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--space-4); }
.color-card { border: var(--stroke-hair) solid var(--hair); background: var(--paper-raised); }
.swatch { display: grid; grid-template-columns: 1fr 1fr; height: 96px; border-bottom: var(--stroke-hair) solid var(--hair); }
.color-info { padding: var(--space-3); font-size: var(--text-sm); }
.color-info p { margin: 0 0 var(--space-1); }
.cname { display: flex; justify-content: space-between; gap: var(--space-2); align-items: baseline; }
.hexes { display: flex; gap: var(--space-3); color: var(--ink-soft); }
.wb { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--steel-text); }
.usage { color: var(--ink-soft); }
.status { font-family: var(--font-mono); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: var(--tracking-tab); padding: 0 var(--space-1); border: var(--stroke-hair) solid var(--steel); color: var(--steel-text); }
.status-new { border-color: var(--madder); color: var(--madder-text); background: var(--madder-soft); }
.status-changed { border-color: var(--brass); color: var(--brass-text); }
/* tables */
.ctable, .cvd { width: 100%; border-collapse: collapse; font-size: var(--text-sm); margin-top: var(--space-4); }
.ctable caption, .cvd caption { text-align: left; color: var(--ink-soft); padding-bottom: var(--space-2); }
.ctable th, .cvd th { text-align: left; font-family: var(--font-mono); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: var(--tracking-tab); color: var(--steel-text); font-weight: 400; border-bottom: var(--stroke-hair) solid var(--steel); padding: var(--space-1) var(--space-2); }
.ctable td, .cvd td, .cvd tbody th { border-bottom: var(--stroke-hair) solid var(--hair); padding: var(--space-1) var(--space-2); }
.num { text-align: right; font-variant-numeric: tabular-nums; font-family: var(--font-mono); }
td.low { color: var(--warn-text); font-weight: 600; }
.pairchip { display: inline-block; padding: 0 6px; margin-right: 2px; font-weight: 600; border: var(--stroke-hair) solid var(--hair); }
.sw { display: inline-block; width: 22px; height: 22px; margin-right: 2px; border: var(--stroke-hair) solid var(--hair); vertical-align: middle; }
/* type */
.fam-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: var(--space-4); }
.fam { border: var(--stroke-hair) solid var(--hair); padding: var(--space-4); background: var(--paper); }
.fam-name { font-size: var(--text-2xl); margin: var(--space-1) 0; }
.fam-stack { color: var(--steel-text); margin: 0 0 var(--space-3); }
.weights { display: flex; gap: var(--space-4); flex-wrap: wrap; font-size: var(--text-2xl); }
.weights small { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--steel-text); font-weight: 400; }
.scale-row, .style-row { display: grid; grid-template-columns: 170px 1fr 260px; gap: var(--space-4); align-items: baseline; border-bottom: var(--stroke-hair) solid var(--hair); padding: var(--space-2) 0; }
.scale-row p, .style-row p { margin: 0; overflow-wrap: anywhere; }
.scale-k { color: var(--steel-text); font-size: var(--text-xs); }
.scale-role { color: var(--ink-soft); font-size: var(--text-sm); }
@media (max-width: 720px) { .scale-row, .style-row { grid-template-columns: 1fr; } }
/* spacing, radius, stroke */
.space-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-6); }
.space-row div { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); font-family: var(--font-mono); font-size: var(--text-xs); color: var(--steel-text); }
.space-box { background: var(--madder); }
.rad-row { display: flex; flex-wrap: wrap; gap: var(--space-6); }
.rad-box { width: 112px; height: 72px; border: var(--stroke-thread) solid var(--ink); background: var(--madder-soft); display: flex; align-items: center; justify-content: center; font-family: var(--font-mono); font-size: var(--text-xs); text-align: center; }
.stroke-row { display: grid; gap: var(--space-3); max-width: 520px; }
.stroke-row div { display: grid; grid-template-columns: 220px 1fr; align-items: center; gap: var(--space-3); }
/* elevation */
.elev { display: flex; flex-wrap: wrap; gap: var(--space-6); }
.elev div { background: var(--paper-raised); border: var(--stroke-hair) solid var(--hair); padding: var(--space-4); width: 160px; font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-soft); }
/* focus */
.focus-row { display: flex; flex-wrap: wrap; gap: var(--space-4); }
.focus-row > div { padding: var(--space-4); border: var(--stroke-hair) solid var(--hair); }
.focus-row .f-target { display: inline-flex; padding: 0.2rem 0.8rem; border: var(--stroke-hair) solid var(--brass); color: var(--brass-text); font-family: var(--font-mono); font-size: var(--text-xs); letter-spacing: var(--tracking-tab); text-transform: uppercase; outline: var(--focus-ring); outline-offset: var(--focus-ring-offset); background: var(--paper-raised); }
/* motion */
.dur-grid { display: grid; gap: var(--space-3); }
.dur { display: grid; grid-template-columns: 260px 1fr 320px; gap: var(--space-4); align-items: center; }
.dur-track { position: relative; height: 12px; border-bottom: var(--stroke-hair) solid var(--hair); }
.dur-dot { position: absolute; left: 0; top: 0; width: 12px; height: 12px; border-radius: var(--radius-full); background: var(--madder); animation: slide var(--duration-base) var(--ease-standard) infinite alternate; }
@keyframes slide { from { left: 0; } to { left: calc(100% - 12px); } }
.dur-sweep { position: absolute; top: 3px; height: 6px; width: 30%; background: var(--ink); animation: sweep var(--duration-sweep) var(--ease-linear) infinite; }
@keyframes sweep { from { left: 0; } to { left: 70%; } }
@media (max-width: 1024px) { .dur { grid-template-columns: 1fr; } }
.ease-grid { display: flex; flex-wrap: wrap; gap: var(--space-6); }
.ease-grid figure { margin: 0; width: 180px; font-size: var(--text-xs); }
.ease { width: 120px; height: 120px; overflow: visible; }
.ease-box { fill: none; stroke: var(--hair); stroke-width: 1; }
.ease-curve { fill: none; stroke: var(--madder); stroke-width: 3; stroke-linecap: round; }
.fold-wrap { display: grid; grid-template-columns: 360px 1fr; gap: var(--space-6); align-items: start; }
.fold-frame { width: 360px; height: 380px; border: var(--stroke-hair) solid var(--hair); background: var(--paper); }
@media (max-width: 1024px) { .fold-wrap { grid-template-columns: 1fr; } }
.timeline { display: grid; gap: var(--space-2); }
.tl-row { display: grid; grid-template-columns: 170px 1fr 110px; gap: var(--space-3); align-items: center; font-size: var(--text-xs); }
.tl-track { position: relative; height: 14px; background: var(--paper); border: var(--stroke-hair) solid var(--hair); }
.tl-track span { position: absolute; top: 2px; bottom: 2px; background: var(--madder); }
.tl-ms { font-family: var(--font-mono); color: var(--steel-text); }
/* breakpoints, z */
.bp-ruler { position: relative; height: 90px; margin: var(--space-4) 0; }
.bp-bar { position: absolute; left: 0; right: 0; bottom: 0; height: 8px; background: linear-gradient(90deg, var(--madder-soft), var(--verdigris-soft)); border: var(--stroke-hair) solid var(--hair); }
.bp-mark { position: absolute; bottom: 0; height: 90px; border-left: var(--stroke-thread) solid var(--madder); padding-left: var(--space-1); font-size: var(--text-xs); }
.bp-list { font-size: var(--text-sm); color: var(--ink-soft); padding-left: var(--space-4); }
.z-stack { position: relative; height: 330px; }
.z-card { position: absolute; width: 200px; height: 64px; padding: 6px var(--space-3); background: var(--paper-raised); border: var(--stroke-hair) solid var(--hair); box-shadow: var(--shadow-popover); font-size: var(--text-xs); }
/* data viz */
.row { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0 0 var(--space-3); }
.chip, .pill { display: inline-flex; padding: 0.05rem 0.4rem; font-family: var(--font-mono); font-size: 0.8rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
.pill { border-radius: var(--radius-full); padding: 0.05rem 0.5rem; }
.rel-q1 { background: var(--relative-q1); color: var(--scale-ink-a); } .rel-q2 { background: var(--relative-q2); color: var(--scale-ink-a); } .rel-q3 { background: var(--relative-q3); color: var(--scale-ink-b); } .rel-q4 { background: var(--relative-q4); color: var(--scale-ink-b); } .rel-q5 { background: var(--relative-q5); color: var(--scale-ink-b); }
.sc-1 { background: var(--score-1); color: var(--scale-ink-a); } .sc-2 { background: var(--score-2); color: var(--scale-ink-a); } .sc-3 { background: var(--score-3); color: var(--scale-ink-b); } .sc-4 { background: var(--score-4); color: var(--scale-ink-b); } .sc-5 { background: var(--score-5); color: var(--scale-ink-b); }
.none { display: inline-flex; padding: 0 0.4rem; border: 1px dotted var(--steel); color: var(--ink-soft); font-family: var(--font-mono); font-size: var(--text-xs); }
.gmini { width: 100%; max-width: 420px; height: auto; background: var(--paper-raised); border: var(--stroke-hair) solid var(--hair); }
.e-perf { stroke: var(--graph-edge-performed); stroke-width: 1.5; } .e-inf { stroke: var(--graph-edge-inferred); stroke-width: 1.5; stroke-dasharray: 5 4; }
.g-thread { fill: none; stroke: var(--thread); stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
.g-node { fill: var(--graph-node-fill); stroke: var(--ink); stroke-width: 2; } .g-dot { fill: var(--thread); }
.g-lbl { font: 10px var(--font-body); fill: var(--ink); text-anchor: middle; }
/* mock */
.mock { border: var(--stroke-hair) solid var(--hair); background: var(--paper); font-size: var(--text-base); }
.m-topbar { display: flex; align-items: center; gap: var(--space-4); flex-wrap: wrap; padding: 0.6rem 1rem; background: var(--paper-raised); border-bottom: var(--stroke-hair) solid var(--hair); }
.m-brand { display: inline-flex; align-items: center; gap: var(--space-2); color: var(--ink); text-decoration: none; font-family: var(--font-display); text-transform: uppercase; font-weight: 600; letter-spacing: var(--tracking-display); }
.m-brand .logo { width: 28px; height: 28px; }
.m-tabs { display: flex; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
.m-tab { display: inline-flex; align-items: center; min-height: 1.75rem; padding: 0.2rem 0.7rem; border: var(--stroke-hair) solid var(--hair); font-family: var(--font-mono); font-size: var(--text-xs); letter-spacing: var(--tracking-tab); text-transform: uppercase; color: var(--ink-soft); text-decoration: none; background: var(--paper); }
.m-tab[aria-current="page"] { color: var(--madder-text); border-color: var(--hair); border-bottom: var(--stroke-accent) solid var(--tab-active); font-weight: 600; }
.m-loop { margin-left: auto; font-family: var(--font-mono); font-size: var(--text-xs); color: var(--steel-text); border: var(--stroke-hair) solid var(--hair); padding: 0.1rem 0.5rem; }
.m-page { padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.m-crumb { display: flex; gap: var(--space-2); list-style: none; margin: 0; padding: 0; font-family: var(--font-mono); font-size: var(--text-xs); color: var(--steel-text); }
.m-crumb li + li::before { content: "›"; margin-right: var(--space-2); }
.m-crumb [aria-current] { color: var(--ink-soft); }
.m-eyebrow { margin: 0; font-family: var(--font-mono); font-size: var(--text-xs); letter-spacing: var(--tracking-label); text-transform: uppercase; color: var(--steel-text); text-align: left; }
.m-h1 { margin: 0; font-family: var(--font-display); font-size: var(--text-xl); text-transform: uppercase; letter-spacing: var(--tracking-display); font-weight: 500; }
.m-step { background: var(--madder-soft); border-left: var(--stroke-accent) solid var(--madder); padding: var(--space-2) var(--space-3); }
.m-step b { color: var(--madder-text); }
.m-link { color: var(--link); }
.m-panel { background: var(--paper-raised); border: var(--stroke-hair) solid var(--hair); padding: var(--space-3) var(--space-4); overflow-x: auto; }
.m-facts { width: 100%; border-collapse: collapse; }
.m-facts thead th { text-align: left; font-family: var(--font-mono); font-size: var(--text-xs); font-weight: 400; letter-spacing: var(--tracking-tab); text-transform: uppercase; color: var(--steel-text); border-bottom: var(--stroke-hair) solid var(--steel); padding: 0.4rem 0.6rem; }
.m-facts tbody th, .m-facts td { text-align: left; font-weight: 400; font-size: var(--text-sm); padding: 0.45rem 0.6rem; border-bottom: var(--stroke-hair) solid var(--hair); }
.m-facts .num { text-align: right; }
.m-facts tr.sel { background: var(--selection-bg); box-shadow: inset 3px 0 0 var(--verdigris); }
.m-badges, .m-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.m-badge { display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.1rem 0.6rem; border-radius: var(--radius-full); font-family: var(--font-mono); font-size: 0.8rem; }
.b-done { background: var(--ok-bg); color: var(--ok-text); } .b-running { background: var(--request-bg); color: var(--request-text); } .b-warn { background: var(--warn-bg); color: var(--warn-text); } .b-failed { background: var(--crit-bg); color: var(--crit-text); } .b-queued { background: var(--neutral-state-bg); color: var(--neutral-text); }
.m-btn { display: inline-flex; align-items: center; min-height: 1.75rem; padding: 0.2rem 0.8rem; border: var(--stroke-hair) solid var(--brass); border-radius: var(--radius-small); background: var(--paper-raised); color: var(--brass-text); font-family: var(--font-mono); font-size: var(--text-xs); letter-spacing: var(--tracking-tab); text-transform: uppercase; text-decoration: none; transition: background-color var(--duration-fast) var(--ease-standard); }
.m-btn-solid { background: var(--btn-solid-bg); border-color: var(--btn-solid-bg); color: var(--btn-solid-ink); font-weight: 600; }
.m-btn.m-focus { outline: var(--focus-ring); outline-offset: var(--focus-ring-offset); }
.m-btn[aria-disabled="true"] { border-style: dashed; border-color: var(--steel); color: var(--steel-text); }
.m-notice { margin: 0; padding: var(--space-2) var(--space-3); border-left: var(--stroke-accent) solid var(--brass); background: var(--paper-raised); }
.m-thread { width: 100%; max-width: 360px; height: 24px; }
.t-track { stroke: var(--hair); stroke-width: 2; } .t-line { stroke: var(--thread); stroke-width: var(--stroke-thread); stroke-linecap: round; } .t-node { fill: var(--thread); }
details { margin-top: var(--space-4); }
summary { cursor: pointer; font-family: var(--font-mono); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: var(--tracking-tab); color: var(--link); }
details pre { max-height: 540px; overflow: auto; background: var(--paper); border: var(--stroke-hair) solid var(--hair); padding: var(--space-4); font-size: var(--text-xs); }
`;

const sections = [
  ['logo', 'Logo', duo(`<div class="logo-row">
    <figure>%LOCK%<figcaption>ariadne-lockup.svg</figcaption></figure>
    <figure>%STACK%<figcaption>ariadne-lockup-stacked.svg</figcaption></figure>
    <figure>%MARKBIG%<figcaption>ariadne-mark.svg</figcaption></figure>
    <figure><span style="display:flex;gap:12px;align-items:flex-end">%F16%%F32%%F64%</span><figcaption>favicon.svg 16 / 32 / 64</figcaption></figure></div>`)],
  ['ctx', 'Tokens in use', duo(ctxMock)],
  ['color', `Color (${counts.color} tokens: ${colors.length} roles x light and dark)`, `<p class="scale-role">Each swatch: light value left, dark value right. Contrast against pure white (W) and black (B) per theme. Status: keep = same name and value as globals.css today; changed = same name, new value; new = new role.</p>${colorCards}`],
  ['contrast', 'Contrast (WCAG AA)', contrastTable],
  ['type', 'Typography', typeSection],
  ['space', 'Spacing (--space-*)', `<div class="space-row">${spacing.map(([k, px]) => `<div><span class="space-box" style="width:${px}px;height:${px}px"></span>--space-${k}<br>${px}px</div>`).join('')}</div>`],
  ['radius', 'Border radius and stroke', `<div class="rad-row">${radius.map(([k, px, u]) => `<div><div class="rad-box" style="border-radius:var(--radius-${k})">--radius-${k}<br>${px}px</div><p class="scale-role" style="max-width:120px">${esc(u)}</p></div>`).join('')}</div>
    <h3>Stroke widths</h3><div class="stroke-row">${strokes.map(([k, px, u]) => `<div><code>--stroke-${k}: ${px}px</code><span style="display:block;border-top:${px}px solid ${k.startsWith('thread') || k === 'accent' ? 'var(--madder)' : 'var(--hair)'}"></span></div>`).join('')}</div>`],
  ['elev', 'Elevation (--shadow-*)', duo(`<div class="elev">${shadows.map(([k, , , u]) => `<div style="box-shadow:var(--shadow-${k})">--shadow-${k}<br><br>${esc(u)}</div>`).join('')}</div>`)],
  ['focus', 'Focus ring', duo(`<div class="focus-row">${['paper', 'paper-raised', 'verdigris-soft', 'madder-soft'].map(bg => `<div style="background:var(--${bg})"><span class="f-target">Focused</span><p class="m-eyebrow" style="margin-top:8px">on --${bg}</p></div>`).join('')}</div><p class="scale-role">outline: var(--focus-ring) = 2px solid brass; outline-offset: 2px.</p>`)],
  ['motion', 'Motion', motionSection],
  ['bp', 'Breakpoints (--bp-*)', bpSection],
  ['z', 'Z-index (--z-*)', zSection],
  ['data', 'Data-viz palettes', dataSection],
  ['map', 'Migration map', migration],
];

let html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ariadne design tokens</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600;700&family=Source+Sans+3:wght@400;500;600;700&family=Source+Code+Pro:wght@400;500;600&display=swap" rel="stylesheet">
<style>
/* ===== tokens.css, verbatim ===== */
${css}
/* ===== preview chrome ===== */
${previewCss}
</style>
</head>
<body>
<div class="wrap">
<header class="top">
  %LOCKTOP%
  <div><h1>Design tokens</h1><p>W3C design tokens for Ariadne, generated from the brand system. Every panel below is drawn with the tokens in <code>tokens.css</code>, light and dark side by side. The page chrome follows your OS theme. Counts: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}.</p></div>
</header>
<nav class="toc" aria-label="Sections">${sections.map(([id, t]) => `<a href="#${id}">${esc(t.replace(/ \(.*$/, ''))}</a>`).join('')}<a href="#raw">tokens.json</a></nav>
${sections.map(([id, t, body]) => `<section id="${id}" aria-labelledby="h-${id}"><h2 id="h-${id}">${esc(t)}</h2>${body}</section>`).join('\n')}
<section id="raw" aria-labelledby="h-raw"><h2 id="h-raw">Raw tokens.json</h2>
<details><summary>Show tokens.json (${(json.length / 1024).toFixed(0)} KB)</summary><pre><code>${esc(json)}</code></pre></details></section>
</div>
</body>
</html>
`;
// fill logo placeholders with unique-id SVGs (each occurrence gets its own ids)
const fill = (tok, fn) => { while (html.includes(tok)) html = html.replace(tok, fn()); };
fill('%LOCKTOP%', () => logo('ariadne-lockup.svg', 'l-lock', 'Ariadne'));
fill('%LOCK%', () => logo('ariadne-lockup.svg', 'l-lock', 'Ariadne lockup'));
fill('%STACK%', () => logo('ariadne-lockup-stacked.svg', 'l-stack', 'Ariadne stacked lockup'));
fill('%MARKBIG%', () => logo('ariadne-mark.svg', 'l-mark', 'Ariadne mark'));
fill('%F16%', () => logo('favicon.svg', 'l-fav16', 'Favicon 16px'));
fill('%F32%', () => logo('favicon.svg', 'l-fav32', 'Favicon 32px'));
fill('%F64%', () => logo('favicon.svg', 'l-fav64', 'Favicon 64px'));
fill('%MARK%', () => logo('favicon.svg', '', 'Ariadne'));
fs.writeFileSync(`${OUT}/tokens-preview.html`, html);

console.log('counts', counts, 'total', Object.values(counts).reduce((a, b) => a + b, 0));
console.log('new css vars:', colors.filter(c => c[4] === 'new').map(c => '--' + c[0]).join(' '));
console.log('changed:', colors.filter(c => c[4] === 'changed').map(c => '--' + c[0]).join(' '));
console.log('sizes', json.length, css.length, html.length);
