#!/usr/bin/env node
// Builds the Ariadne website into site/dist/: the landing page, every docs/**/*.md as a page under
// /docs/, the self-redesign story under /story/, a 404 page and a sitemap. Static files in public/ are
// copied as they are. Usage: node build.mjs  (SITE_BASE overrides the base path, default /ariadne/).
// Dependencies: marked (Markdown) and highlight.js (code, at build time only). No client framework.

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import json from 'highlight.js/lib/languages/json';
import typescript from 'highlight.js/lib/languages/typescript';
import javascript from 'highlight.js/lib/languages/javascript';
import yaml from 'highlight.js/lib/languages/yaml';
import sql from 'highlight.js/lib/languages/sql';
import xml from 'highlight.js/lib/languages/xml';
import diff from 'highlight.js/lib/languages/diff';
import { SITE, esc, page, foldSvg } from './src/templates.mjs';
import { homeBody } from './src/pages/home.mjs';
import { DOC_INFO, FOLDER_INFO, GROUPS, docsIndexBody } from './src/pages/docs-index.mjs';
import { caseBody, casesBody, resolveCase } from './src/pages/cases.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const DOCS = join(REPO, 'docs');
const OUT = join(HERE, 'dist');
const BASE = (process.env.SITE_BASE ?? '/ariadne/').replace(/\/?$/, '/');

for (const [name, lang] of Object.entries({ bash, json, typescript, javascript, yaml, sql, xml, diff })) hljs.registerLanguage(name, lang);
hljs.registerAliases(['sh', 'shell', 'zsh', 'console'], { languageName: 'bash' });
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
hljs.registerAliases(['js', 'mjs', 'cjs'], { languageName: 'javascript' });
hljs.registerAliases(['jsonc', 'json5'], { languageName: 'json' });
hljs.registerAliases(['html', 'svg'], { languageName: 'xml' });
hljs.registerAliases(['yml'], { languageName: 'yaml' });

/** Highlighted, escaped HTML for a code block; plain escaped text for an unknown or missing language. */
export function highlight(code, lang) {
  const l = (lang || '').toLowerCase();
  if (l && hljs.getLanguage(l)) return hljs.highlight(code, { language: l, ignoreIllegals: true }).value;
  return esc(code);
}

const warnings = [];
const warn = (m) => warnings.push(m);

// ---------- assets ----------
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'assets'), { recursive: true });
cpSync(join(HERE, 'public'), OUT, { recursive: true });

// The tokens are a copy of the brand's tokens.css; say so when the two drift apart.
const tokens = readFileSync(join(HERE, 'src/tokens.css'), 'utf8');
const brandTokens = join(REPO, '.pHive/brand/tokens.css');
if (existsSync(brandTokens) && readFileSync(brandTokens, 'utf8') !== tokens) warn('src/tokens.css differs from .pHive/brand/tokens.css: copy it again');
const siteCss = `${tokens}\n${readFileSync(join(HERE, 'src/site.css'), 'utf8')}\n${readFileSync(join(HERE, 'src/motion-kit.css'), 'utf8')}`;
const homeCss = readFileSync(join(HERE, 'src/home.css'), 'utf8');
const storyCss = readFileSync(join(HERE, 'story/story.css'), 'utf8');
const siteJs = readFileSync(join(HERE, 'src/site.js'), 'utf8');
const foldJs = readFileSync(join(HERE, 'src/fold.js'), 'utf8');
const storyJs = readFileSync(join(HERE, 'story/story.js'), 'utf8');
const motionJs = readFileSync(join(HERE, 'src/motion.js'), 'utf8');
const motionKitJs = readFileSync(join(HERE, 'src/motion-kit.js'), 'utf8');
const assetVersion = createHash('sha256').update(siteCss + homeCss + storyCss + siteJs + foldJs + storyJs + motionJs + motionKitJs).digest('hex').slice(0, 10);
writeFileSync(join(OUT, 'assets/site.css'), siteCss);
writeFileSync(join(OUT, 'assets/home.css'), homeCss);
writeFileSync(join(OUT, 'assets/story.css'), storyCss);
writeFileSync(join(OUT, 'assets/site.js'), siteJs);
writeFileSync(join(OUT, 'assets/fold.js'), foldJs);
writeFileSync(join(OUT, 'assets/story.js'), storyJs);
// motion.js imports ./motion-kit.js; the version query keeps the pair in step after a release.
writeFileSync(join(OUT, 'assets/motion.js'), motionJs.replace("from './motion-kit.js'", `from './motion-kit.js?v=${assetVersion}'`));
writeFileSync(join(OUT, 'assets/motion-kit.js'), motionKitJs);

const pages = []; // sitemap entries
function emit(path, html) {
  const file = join(OUT, path, path.endsWith('.html') ? '' : 'index.html');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  if (!path.endsWith('.html')) pages.push(path);
}
const P = (o) => page({ base: BASE, assetVersion, ...o });

// ---------- markdown ----------
const plain = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
/** GitHub's heading slug, so that links written for GitHub (file.md#some-heading) keep working here. */
const ghSlug = (text) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');

// Every docs/**/*.md, keyed by its repo path (docs/x.md), with its site URL.
// docs/ariadne/ holds the saved measurements of these very pages: read in the repo, not published.
const SAVED_REPORTS = join(DOCS, 'ariadne');
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (p === SAVED_REPORTS) return [];
    return statSync(p).isDirectory() ? walk(p) : n.endsWith('.md') ? [p] : [];
  });
}
const docFiles = walk(DOCS).map((abs) => {
  const rel = relative(DOCS, abs).split('\\').join('/'); // e.g. research/01-x.md
  const folder = rel.includes('/') ? rel.split('/')[0] : null;
  const name = posix.basename(rel, '.md');
  const urlPath = name.toLowerCase() === 'readme' ? `docs/${folder ? `${folder}/` : ''}` : `docs/${rel.replace(/\.md$/, '')}/`;
  return { abs, rel, folder, name, urlPath, repoPath: `docs/${rel}` };
});
const byRepoPath = new Map(docFiles.map((d) => [d.repoPath, d]));
if (byRepoPath.has('docs/README.md')) warn('docs/README.md would replace the docs landing; it is skipped');

/** A link in docs/<rel> rewritten for the site: docs to docs pages, other repo files to GitHub. */
function rewriteHref(href, rel) {
  if (!href || href.startsWith('#') || href.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(href)) return href;
  const h = href.indexOf('#');
  const hash = h < 0 ? '' : href.slice(h);
  let path = (h < 0 ? href : href.slice(0, h)).replace(/\?.*$/, '');
  try {
    path = decodeURI(path);
  } catch {
    /* keep it as written */
  }
  if (path === '') return hash || '#';
  const repoPath = posix.normalize(posix.join('docs', posix.dirname(rel), path)).replace(/\/$/, '');
  if (repoPath.startsWith('..')) {
    warn(`docs/${rel}: link ${href} leaves the repository`);
    return href;
  }
  const doc = byRepoPath.get(repoPath) ?? byRepoPath.get(`${repoPath}/README.md`);
  if (doc && doc.repoPath !== 'docs/README.md') return BASE + doc.urlPath + hash;
  if (repoPath === 'docs') return `${BASE}docs/${hash}`;
  const abs = join(REPO, repoPath);
  if (!existsSync(abs)) warn(`docs/${rel}: link ${href} points at ${repoPath}, which does not exist`);
  const isDir = existsSync(abs) && statSync(abs).isDirectory();
  return (isDir ? SITE.tree(repoPath) : SITE.blob(repoPath)) + hash;
}

function renderMarkdown(src, rel) {
  const headings = [];
  const seen = new Map();
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const text = plain(inner);
        let id = ghSlug(text) || 'section';
        const n = seen.get(id) ?? 0;
        seen.set(id, n + 1);
        if (n) id = `${id}-${n}`;
        headings.push({ depth, id, text, html: inner });
        if (depth === 1) return `<h1 id="${id}">${inner}</h1>\n`;
        return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        if (/^mailto:/i.test(href)) return inner; // never publish an address as a link
        const t = title ? ` title="${esc(title)}"` : '';
        return `<a href="${esc(rewriteHref(href, rel))}"${t}>${inner}</a>`;
      },
      image({ href, title, text }) {
        const src = rewriteHref(href, rel).replace(`${SITE.repo}/blob/`, `${SITE.repo}/raw/`);
        return `<img src="${esc(src)}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ''} loading="lazy">`;
      },
      code({ text, lang }) {
        const l = (lang || '').split(/\s/)[0];
        const cls = l ? ` class="language-${esc(l)}"` : '';
        return `<pre tabindex="0"><code${cls}>${highlight(text, l)}</code></pre>\n`;
      },
      table(token) {
        // Default table markup, wrapped so it scrolls on its own instead of the page.
        const cell = (c, tag) => {
          const align = c.align ? ` style="text-align:${c.align}"` : '';
          return `<${tag}${align}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        };
        const head = `<tr>${token.header.map((c) => cell(c, 'th')).join('')}</tr>`;
        const body = token.rows.map((r) => `<tr>${r.map((c) => cell(c, 'td')).join('')}</tr>`).join('\n');
        return `<div class="tablewrap" tabindex="0" role="region" aria-label="Scrollable table"><table>\n<thead>${head}</thead>\n<tbody>${body}</tbody>\n</table></div>\n`;
      },
    },
  });
  // A doc with no H1 (some run summaries open with an H2): its first heading becomes the page title.
  const tokens = marked.lexer(src);
  if (!tokens.some((t) => t.type === 'heading' && t.depth === 1)) {
    const first = tokens.find((t) => t.type === 'heading');
    if (first) first.depth = 1;
  }
  const html = marked.parser(tokens);
  const firstPara = tokens.find((t) => t.type === 'paragraph');
  return { html, headings, firstPara: firstPara ? plain(marked.parseInline(firstPara.text)) : '' };
}
/** Inline markdown (for the hand-written blurbs). */
const mdInline = (s) => `<span>${new Marked().parseInline(s)}</span>`;

// ---------- docs ----------
const RUN_RE = /^(\d{4}-\d{2}-\d{2})-(.+)$/;
for (const d of docFiles) {
  const r = renderMarkdown(readFileSync(d.abs, 'utf8'), d.rel);
  d.render = r;
  const h1 = r.headings.find((h) => h.depth === 1);
  d.title = h1 ? h1.text : d.name;
  const top = !d.folder && DOC_INFO[d.name];
  if (top) d.label = top.label;
  else if (d.name.toLowerCase() === 'readme') d.label = 'Overview';
  else if (d.folder === 'runs' && RUN_RE.test(d.name)) {
    const [, date, rest] = d.name.match(RUN_RE);
    d.label = `${date} · ${rest.replace(/-/g, ' ')}`;
  } else d.label = d.title.replace(/\s*\([^)]*\)\s*$/, '').replace(/`/g, '');
  d.group = d.folder ? 'Notes and runs' : top ? top.group : 'More';
  if (!d.folder && !top) warn(`docs/${d.rel} has no entry in DOC_INFO (src/pages/docs-index.mjs); listed under "More"`);
  d.description = (r.firstPara || d.title).replace(/\s+/g, ' ').slice(0, 157).replace(/\s+\S*$/, '') + (r.firstPara.length > 157 ? '…' : '');
}
const topOrder = Object.keys(DOC_INFO);
const folderOrder = Object.keys(FOLDER_INFO);
const sortKey = (d) => {
  if (!d.folder) {
    const i = topOrder.indexOf(d.name);
    return `0-${GROUPS.indexOf(d.group)}-${String(i < 0 ? 99 : i).padStart(2, '0')}-${d.name}`;
  }
  const f = folderOrder.indexOf(d.folder);
  return `1-${String(f < 0 ? 9 : f)}-${d.folder}-${d.name.toLowerCase() === 'readme' ? '0' : '1'}-${d.name}`;
};
const ordered = docFiles.filter((d) => d.repoPath !== 'docs/README.md').sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

function sidebar(current) {
  const link = (d) => `<li><a href="${BASE}${d.urlPath}"${d === current ? ' aria-current="page"' : ''}>${esc(d.label)}</a></li>`;
  let out = `<h2>Start</h2><ul><li><a href="${BASE}docs/"${current === 'index' ? ' aria-current="page"' : ''}>Overview</a></li><li><a href="${BASE}#quickstart">Quickstart</a></li></ul>`;
  for (const g of GROUPS.filter((g) => g !== 'Start' && g !== 'Notes and runs')) {
    const items = ordered.filter((d) => !d.folder && d.group === g);
    if (items.length) out += `<h2>${esc(g)}</h2><ul>${items.map(link).join('')}</ul>`;
  }
  const folders = [...new Set(ordered.filter((d) => d.folder).map((d) => d.folder))];
  if (folders.length) {
    out += '<h2>Notes and runs</h2><ul>';
    for (const f of folders) {
      const items = ordered.filter((d) => d.folder === f);
      const open = current !== 'index' && current?.folder === f ? ' open' : '';
      out += `<li><details${open}><summary>${esc(FOLDER_INFO[f]?.label ?? f)}</summary><ul>${items.map(link).join('')}</ul></details></li>`;
    }
    out += '</ul>';
  }
  const here = current === 'index' ? 'Overview' : current.label;
  return `<details class="docs-side" open data-docs-side><summary>Docs menu <span class="here">· ${esc(here)}</span></summary><nav aria-label="Docs">${out}</nav></details>`;
}

function tocHtml(headings) {
  const hs = headings.filter((h) => h.depth === 2 || h.depth === 3);
  if (hs.length < 3) return '';
  const list = hs.length > 60 ? hs.filter((h) => h.depth === 2) : hs;
  let out = '<ul>';
  let open = false;
  for (const h of list) {
    const a = `<a href="#${h.id}">${esc(h.text)}</a>`;
    if (h.depth === 2) {
      if (open) out += '</ul></li>';
      out += `<li>${a}`;
      open = false;
      const next = list[list.indexOf(h) + 1];
      if (next && next.depth === 3) {
        out += '<ul>';
        open = true;
      } else out += '</li>';
    } else {
      if (!open) {
        out += '<li><ul>';
        open = true;
      }
      out += `<li>${a}</li>`;
    }
  }
  if (open) out += '</ul></li>';
  return `${out}</ul>`;
}

// The sidebar is open on wide screens and a closed menu on narrow ones (set before first paint).
const sideScript = `<script>(function(){function k(sel,q){var s=document.querySelector(sel);if(!s)return;var m=matchMedia(q);function f(){if(m.matches)s.removeAttribute('open');else s.setAttribute('open','')}f();m.addEventListener('change',f)}k('[data-docs-side]','(max-width: 860px)');k('[data-docs-toc]','(max-width: 1240px)')})()</script>\n`;

function docsPage({ path, title, description, current, content, toc, extraMeta = '' }) {
  // One table of contents: a sticky column on wide screens, a closed "On this page" box under the title
  // on narrow ones (grid areas in site.css; the script below opens or closes it before first paint).
  const tocBox = toc ? `<details class="docs-toc" open data-docs-toc><summary>On this page</summary><nav class="toc" aria-label="On this page">${toc}</nav></details>` : '';
  const m = content.match(/<h1[^>]*>[\s\S]*?<\/h1>\n?/);
  const head = m ? `<div class="docs-head"><div class="prose">${m[0]}</div></div>` : '';
  const rest = m ? content.replace(m[0], '') : content;
  const body = `<div class="docs${toc ? '' : ' no-toc'}">${sidebar(current)}${head}${tocBox}${sideScript}<div class="docs-main"><article class="prose">${rest}</article>${extraMeta}</div></div>`;
  return P({ path, title, description, body, nav: 'docs', bodyClass: 'is-docs' });
}

emit(
  'docs/',
  docsPage({
    path: 'docs/',
    title: 'Docs',
    description: 'The Ariadne docs: crawling, measures, flows, the chart, the guide, the release diff, the graph schema and every design decision.',
    current: 'index',
    content: docsIndexBody(BASE, mdInline),
    toc: '',
  }),
);
ordered.forEach((d, i) => {
  const prev = ordered[i - 1];
  const next = ordered[i + 1];
  const pager = `<nav class="pager" aria-label="Previous and next doc">${prev ? `<a class="prev" href="${BASE}${prev.urlPath}"><small>Previous</small>${esc(prev.label)}</a>` : ''}${next ? `<a class="next" href="${BASE}${next.urlPath}"><small>Next</small>${esc(next.label)}</a>` : ''}</nav>`;
  const meta = `<div class="doc-meta"><a href="${SITE.blob(d.repoPath)}">View this page's source on GitHub</a><a href="${SITE.repo}/issues">Report a problem</a></div>${pager}`;
  emit(
    d.urlPath,
    docsPage({ path: d.urlPath, title: d.title.replace(/`/g, ''), description: d.description, current: d, content: d.render.html, toc: tocHtml(d.render.headings), extraMeta: meta }),
  );
});

// ---------- home ----------
emit(
  '',
  P({
    path: '',
    title: 'Ariadne: map, measure, chart, guide and diff a web app\'s UI',
    bareTitle: true,
    ogTitle: 'Ariadne: walk the whole app before your users do',
    description: SITE.description,
    head: `<link rel="stylesheet" href="${BASE}assets/home.css?v=${assetVersion}">\n`,
    body: homeBody(BASE, highlight, { caseCount: JSON.parse(readFileSync(join(HERE, 'cases/cases.json'), 'utf8')).cases.filter((c) => c.status === 'published').length }),
    scripts: `<script src="${BASE}assets/fold.js?v=${assetVersion}" defer></script>\n`,
  }),
);

// ---------- story ----------
const storyContent = readFileSync(join(HERE, 'story/content.html'), 'utf8').replace('{{FOLD}}', foldSvg('story-fold'));
const storySources = readFileSync(join(HERE, 'story/sources.html'), 'utf8');
cpSync(join(HERE, 'story/img'), join(OUT, 'story/img'), { recursive: true });
cpSync(join(HERE, 'story/numbers.json'), join(OUT, 'story/numbers.json'));
for (const m of storyContent.matchAll(/(?:src|href)="(img\/[^"]+)"/g)) {
  if (!existsSync(join(HERE, 'story', m[1]))) warn(`story: ${m[1]} is missing`);
}
const storyNav = [
  ['method', 'Method'],
  ['brand', 'Brand'],
  ['pass-1', 'Pass 1'],
  ['pass-2', 'Pass 2'],
  ['pass-3', 'Pass 3'],
  ['results', 'Results'],
  ['caveats', 'Caveats'],
]
  .map(([id, t]) => `<a href="#${id}">${t}</a>`)
  .join('');
emit(
  'story/',
  P({
    path: 'story/',
    title: 'Ariadne judged its own UI, then rebuilt it',
    description: 'A record of Ariadne, a UI-complexity tool, measuring its own interface, choosing a redesign with a simulated panel, rebuilding it and measuring again, pass by pass.',
    nav: 'story',
    head: `<link rel="stylesheet" href="${BASE}assets/story.css?v=${assetVersion}">\n`,
    body: `<div class="story"><nav class="story-nav" aria-label="Story sections"><div class="wrap">${storyNav}</div></nav>\n${storyContent}\n<section class="story-sources">${storySources}</section></div>\n<div class="tip" id="tip" role="tooltip"></div>`,
    scripts: `<script src="${BASE}assets/fold.js?v=${assetVersion}" defer></script>\n<script src="${BASE}assets/story.js?v=${assetVersion}" defer></script>\n`,
  }),
);

// ---------- case studies ----------
// A card shows only figures it can look up, with a source, in its case's numbers file; anything else
// stops the build rather than publish a number nobody can check.
const casesData = JSON.parse(readFileSync(join(HERE, 'cases/cases.json'), 'utf8'));
const cases = casesData.cases
  .filter((c) => c.status === 'published')
  .map((c) => {
    const nums = JSON.parse(readFileSync(join(HERE, c.numbers), 'utf8'));
    const { metrics, missing } = resolveCase(c, new Map(nums.figures.map((f) => [f.id, f])));
    if (missing.length) throw new Error(`cases: ${c.id} names figures ${missing.join(', ')}, which ${c.numbers} does not have`);
    const unsourced = metrics.filter((m) => m.sources.length < 2).map((m) => m.label);
    if (unsourced.length) throw new Error(`cases: ${c.id} has figures without a source: ${unsourced.join(', ')}`);
    return { ...c, metrics };
  });
emit(
  'cases/',
  P({
    path: 'cases/',
    title: 'Case studies',
    description: `${cases.length} apps Ariadne crawled, measured, redesigned and crawled again, with the numbers from each crawl and how they were measured.`,
    nav: 'cases',
    head: `<link rel="stylesheet" href="${BASE}assets/home.css?v=${assetVersion}">\n`,
    body: casesBody(BASE, cases),
  }),
);
// One page per case. A case folder (cases/<id>/: numbers, the crawl metrics and panel scores they cite,
// and the before/after screenshots) is published as it is, so every source on the page can be opened.
cases.forEach((c, i) => {
  const dir = join(HERE, 'cases', c.id);
  if (existsSync(dir)) cpSync(dir, join(OUT, 'cases', c.id), { recursive: true });
  for (const im of c.images ?? []) {
    for (const side of ['before', 'after']) {
      if (!existsSync(join(dir, 'img', `${im.name}-${side}.webp`))) throw new Error(`cases: ${c.id} lists image ${im.name}-${side}.webp, which cases/${c.id}/img/ does not have`);
    }
  }
  const first = c.metrics[0];
  const desc = `${c.what}. ${first.label}: ${first.before} to ${first.after}. ${c.summary}`;
  emit(
    `cases/${c.id}/`,
    P({
      path: `cases/${c.id}/`,
      title: `${c.name}: case study`,
      description: desc.length > 200 ? `${desc.slice(0, 200).replace(/\s+\S*$/, '')}…` : desc,
      nav: 'cases',
      head: `<link rel="stylesheet" href="${BASE}assets/home.css?v=${assetVersion}">\n`,
      body: caseBody(BASE, c, { prev: cases[i - 1], next: cases[i + 1] }),
    }),
  );
});

// ---------- 404 ----------
emit(
  '404.html',
  P({
    path: '404.html',
    title: 'Page not found',
    description: 'This page is not on the Ariadne site.',
    noindex: true,
    body: `<div class="wrap lost">${foldSvg('lost-mark', { animate: false })}<p class="code">404 · not found</p><h1>No thread leads here</h1><p>This page is not on the site. It may have moved when the docs were reorganised.</p><div class="cta" style="display:flex;flex-wrap:wrap;gap:12px;margin-top:24px"><a class="btn btn-solid" href="${BASE}">Go to the home page</a><a class="btn btn-line" href="${BASE}docs/">Browse the docs</a></div></div>`,
  }),
);

// ---------- sitemap, robots ----------
writeFileSync(
  join(OUT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `  <url><loc>${SITE.url}${p}</loc></url>`).join('\n')}\n</urlset>\n`,
);
writeFileSync(join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE.url}sitemap.xml\n`);
writeFileSync(join(OUT, '.nojekyll'), '');

// ---------- report ----------
function size(dir) {
  return readdirSync(dir).reduce((n, f) => {
    const p = join(dir, f);
    return n + (statSync(p).isDirectory() ? size(p) : statSync(p).size);
  }, 0);
}
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} MB`;
console.log(`built ${pages.length} pages into ${relative(process.cwd(), OUT) || '.'} (base ${BASE}): ${mb(size(OUT))}, story images ${mb(size(join(OUT, 'story/img')))}`);
for (const w of warnings) console.warn(`warning: ${w}`);
