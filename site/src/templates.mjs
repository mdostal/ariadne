// Shared page chrome: the head (meta, Open Graph, Twitter), header, footer and the logo SVGs.
import { readFileSync } from 'node:fs';

/** The released version: the root package.json, so the site never names a stale one. */
const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

export const SITE = {
  name: 'Ariadne',
  version: VERSION,
  url: 'https://mdostal.github.io/ariadne/',
  repo: 'https://github.com/mdostal/ariadne',
  release: `https://github.com/mdostal/ariadne/releases/tag/v${VERSION}`,
  description:
    'Ariadne crawls a running web app per role and viewport, measures every screen and flow, charts the app as a graph, guides people and agents through it, and diffs each release. Open source, MIT.',
};
SITE.blob = (path) => `${SITE.repo}/blob/main/${path}`;
SITE.tree = (path) => `${SITE.repo}/tree/main/${path}`;

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const THREAD_D = 'M67.5 66.2C58.5 65.4 47.2 67.6 47.4 75.4C47.6 82.6 53.6 84.6 58.2 82.0C65.6 77.8 71.0 66.4 78.2 60.6C82.6 57.0 87.0 55.6 91.2 55.4';
const LEG_L = 'M20.6 111.6L66.03 6.26';
const LEG_R = 'M99.6 111.6L54.18 6.26';

/** The small mark (favicon geometry: a thicker thread that holds at 32 px). `p` keeps ids unique. */
export function markSvg(p, attrs = 'aria-hidden="true" focusable="false"') {
  return `<svg viewBox="16 16 88 88" ${attrs}><defs><clipPath id="${p}-c"><rect x="0" y="20" width="120" height="80"/></clipPath><mask id="${p}-g"><rect width="120" height="120" fill="#fff"/><path d="M44 74C58 73 72 63 88.5 56.2" stroke="#000" stroke-width="10.7" stroke-linecap="round" fill="none"/></mask></defs><g mask="url(#${p}-g)"><g clip-path="url(#${p}-c)" class="mk-ink" stroke-width="10.3" fill="none"><path d="${LEG_L}"/><path d="${LEG_R}"/></g></g><path class="mk-thread" d="M44 74C58 73 72 63 88.5 56.2" stroke-width="7.5" stroke-linecap="round" fill="none"/><circle class="mk-node" cx="95.6" cy="55.2" r="7.2"/></svg>`;
}

/** The large mark with the looped thread, drawn finished; src/fold.js animates it when data-fold is set. */
export function foldSvg(id, { animate = true } = {}) {
  const p = id;
  return `<svg id="${id}" ${animate ? 'data-fold ' : ''}viewBox="14 14 92 92" role="img" aria-label="Ariadne logo: a tangle of lines folds into the letter A and a thread"><defs><clipPath id="${p}-c"><rect data-p="cr" x="0" y="20" width="120" height="80"/></clipPath><mask id="${p}-g" maskUnits="userSpaceOnUse" x="-60" y="-60" width="240" height="240"><rect x="-60" y="-60" width="240" height="240" fill="#fff"/><path data-p="gp" d="${THREAD_D}" stroke="#000" stroke-width="7.6" stroke-linecap="round" fill="none"/></mask></defs><g mask="url(#${p}-g)"><g clip-path="url(#${p}-c)" class="mk-ink" fill="none" stroke-linecap="butt" stroke-linejoin="round"><path data-p="L" d="${LEG_L}" stroke-width="10.3"/><path data-p="R" d="${LEG_R}" stroke-width="10.3"/></g></g><path data-p="T" class="mk-thread" d="${THREAD_D}" fill="none" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/><circle data-p="K" class="mk-node" cx="95.6" cy="55.2" r="4.6"/><path data-p="fT" d="${THREAD_D}" fill="none" visibility="hidden"/></svg>`;
}

export const ICON = {
  github:
    '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>',
  theme:
    '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="7.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10 2.75a7.25 7.25 0 0 1 0 14.5z" fill="currentColor"/></svg>',
  arrow:
    '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M4 10h11m-4-4 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/**
 * One full HTML page.
 * @param {object} o
 * @param {string} o.base     site base path, e.g. "/ariadne/"
 * @param {string} o.path     this page's path under the base, e.g. "docs/auth/" ("" for the home page)
 * @param {string} o.title    the <title> (the site name is appended unless o.bareTitle)
 * @param {string} o.description
 * @param {string} o.body     the page's <main> content
 * @param {string} [o.nav]    which top nav item is current: "docs" | "story"
 * @param {string} [o.head]   extra tags for <head>
 * @param {string} [o.scripts] extra tags before </body>
 * @param {boolean} [o.noindex]
 */
export function page(o) {
  const b = o.base;
  const title = o.bareTitle ? o.title : `${o.title} · Ariadne`;
  const canonical = SITE.url + o.path;
  const cur = (k) => (o.nav === k ? ' aria-current="page"' : '');
  const ogType = o.path === '' ? 'website' : 'article';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(o.description)}">
${o.noindex ? '<meta name="robots" content="noindex">\n' : `<link rel="canonical" href="${esc(canonical)}">\n`}<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#eaecec" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#14171a" media="(prefers-color-scheme: dark)">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="Ariadne">
<meta property="og:locale" content="en_US">
<meta property="og:title" content="${esc(o.ogTitle ?? title)}">
<meta property="og:description" content="${esc(o.description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${SITE.url}og.png">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="640">
<meta property="og:image:alt" content="The Ariadne logo, a letter A with a rose thread, and the line: map, measure, chart, guide and diff a web app's UI.">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(o.ogTitle ?? title)}">
<meta name="twitter:description" content="${esc(o.description)}">
<meta name="twitter:image" content="${SITE.url}og.png">
<meta name="twitter:image:alt" content="The Ariadne logo and the line: map, measure, chart, guide and diff a web app's UI.">
<link rel="icon" href="${b}favicon.svg" type="image/svg+xml">
<link rel="icon" href="${b}favicon.png" type="image/png" sizes="any">
<link rel="apple-touch-icon" href="${b}favicon.png">
<link rel="preload" href="${b}fonts/source-sans-3-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${b}fonts/jost-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${b}fonts/source-code-pro-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${b}assets/site.css?v=${o.assetVersion}">
${o.head ?? ''}<script>try{var t=localStorage.getItem('ariadne-theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>
<script type="module" blocking="render">import { titleMorph } from '${b}assets/motion-kit.js'; titleMorph({ links: '.doc-cards a, .case-card > a', title: '.cc-name, strong' });</script>
</head>
<body${o.bodyClass ? ` class="${o.bodyClass}"` : ''}>
<a class="skip" href="#main">Skip to content</a>
<header class="site-head">
 <div class="wrap">
  <a class="brand" href="${b}" aria-label="Ariadne home">${markSvg('hd')}<span class="word">Ariadne</span><span class="ver">v${SITE.version}</span></a>
  <nav class="site-nav" aria-label="Main">
   <a href="${b}docs/"${cur('docs')}>Docs</a>
   <a href="${b}story/"${cur('story')}>Story</a>
   <a href="${b}cases/"${cur('cases')}>Cases</a>
   <a href="${SITE.repo}">${ICON.github}<span class="gh-text">GitHub</span><span class="vh"> (Ariadne on GitHub)</span></a>
  </nav>
  <button class="theme-btn" type="button" data-theme-btn aria-label="Colour theme: auto. Change theme">${ICON.theme}<span class="lbl">Theme: auto</span></button>
 </div>
</header>
<main id="main" tabindex="-1">
${o.body}
</main>
<footer class="site-foot">
 <div class="wrap">
  <div class="cols">
   <div class="about">
    <a class="brand" href="${b}" aria-label="Ariadne home">${markSvg('ft')}<span class="word">Ariadne</span></a>
    <p>Map, measure, chart, guide and diff a web app's UI. Open source under the MIT licence.</p>
   </div>
   <div>
    <h2>Project</h2>
    <ul>
     <li><a href="${SITE.repo}">GitHub repository</a></li>
     <li><a href="${SITE.release}">Release ${SITE.version}</a></li>
     <li><a href="${SITE.repo}/issues">Issues</a></li>
     <li><a href="${SITE.blob('LICENSE')}">MIT licence</a></li>
     <li><a href="https://tools.mdostal.com/">More tools</a></li>
    </ul>
   </div>
   <div>
    <h2>Docs</h2>
    <ul>
     <li><a href="${b}docs/">Overview</a></li>
     <li><a href="${b}docs/measures/">Measures</a></li>
     <li><a href="${b}docs/chart/">Chart</a></li>
     <li><a href="${b}docs/diff/">Release diff</a></li>
    </ul>
   </div>
   <div>
    <h2>Read</h2>
    <ul>
     <li><a href="${b}story/">The self-redesign story</a></li>
     <li><a href="${b}cases/">Case studies</a></li>
     <li><a href="${b}docs/decisions/">Decisions</a></li>
     <li><a href="${b}docs/research/">Build-vs-buy research</a></li>
    </ul>
   </div>
  </div>
  <p class="fine">Case studies use fictional data only; simulated panel scores are marked as such. Fonts: Jost, Source Sans 3 and Source Code Pro, under the SIL Open Font License, served from this site. No trackers, no cookies.</p>
 </div>
</footer>
<script src="${b}assets/site.js?v=${o.assetVersion}" defer></script>
<script type="module" src="${b}assets/motion.js?v=${o.assetVersion}"></script>
${o.scripts ?? ''}</body>
</html>
`;
}
