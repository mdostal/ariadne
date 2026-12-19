// The case studies: an index of every published case in cases/cases.json, and one page per case.
// Every number is looked up by figure id in the case's numbers file, so a card cannot show a figure
// without a source.
import { esc, ICON } from '../templates.mjs';

const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : String(v));

/** Resolve a case's metric figure ids. Returns { metrics, missing }. */
export function resolveCase(c, figures) {
  const missing = [];
  const val = (id) => {
    const f = figures.get(id);
    if (!f) missing.push(id);
    return f;
  };
  const metrics = c.metrics.map((m) => {
    const before = val(m.before);
    const after = val(m.after);
    return { ...m, before: before?.value, after: after?.value, sources: [before?.source, after?.source].filter(Boolean) };
  });
  return { metrics, missing };
}

const link = (b, href) => (/^https?:/.test(href) ? href : b + href);

// A failure count that reached zero gets a drawn check (motion.js) next to its rolled number.
const isCleared = (m) => m.after === 0 && /fail|lost|dead|wider|small targets|overflow/i.test(m.label);

function tiles(c) {
  return `<div class="tiles">
${c.metrics
  .map(
    (m) =>
      `   <div class="tile"><p class="lab">${esc(m.label)}</p><div class="num">${fmt(m.before)}<span class="arrow" aria-label="to">→</span><span data-roll-from="${esc(fmt(m.before))}">${fmt(m.after)}</span>${isCleared(m) ? '<span class="tile-check" data-check></span>' : ''}</div><p class="note">${esc(m.note)}</p></div>`,
  )
  .join('\n')}
  </div>`;
}

/** The before/after pairs as a carousel: one pair in focus, the rest shrink back (motion.js). */
function pairs(b, c) {
  if (!c.images?.length) return '';
  const src = (im, side) => `${b}cases/${c.id}/img/${im.name}-${side}.webp`;
  const size = (im) => (im.kind === 'phone' ? 'width="390" height="844"' : 'width="1200" height="750"');
  // The first pair loads at once (it is on screen); the rest load as the strip nears them.
  const shot = (im, side, i) =>
    `<figure class="side side-${side}"><figcaption>${side === 'before' ? 'Before' : 'After'}</figcaption><a href="${src(im, side)}"><img src="${src(im, side)}" ${size(im)} alt="${esc(`${c.name}, ${im.caption.toLowerCase()}, ${side} the redesign`)}" ${i ? ' loading="lazy"' : ''} decoding="async"></a></figure>`;
  const n = c.images.length;
  const slides = c.images
    .map(
      (im, i) =>
        `<li class="pair pair-${im.kind}" aria-roledescription="slide" aria-label="${i + 1} of ${n}: ${esc(im.caption)}"><p class="pair-cap"><span class="pair-n">${i + 1}/${n}</span> ${esc(im.caption)}</p><div class="pair-shots">${shot(im, 'before', i)}${shot(im, 'after', i)}</div></li>`,
    )
    .join('');
  const controls =
    n > 1
      ? `<div class="pairs-nav"><button class="btn btn-line" type="button" data-pairs-prev aria-label="Previous screen">←</button><button class="btn btn-line" type="button" data-pairs-next aria-label="Next screen">→</button></div>`
      : '';
  return `<section class="pairs" aria-labelledby="pairs-${esc(c.id)}">
  <div class="pairs-head"><h2 id="pairs-${esc(c.id)}">Before and after</h2>${controls}</div>
  <p class="pairs-hint">${n > 1 ? 'Swipe, use the arrow buttons, or focus the strip and press ← and →. ' : ''}Select a screenshot to open it full size. All data is fictional.</p>
  <ol class="pairs-track" data-pairs aria-label="Before and after screenshots of ${esc(c.name)}">${slides}</ol>
 </section>`;
}

/** One case's own page. */
export function caseBody(b, c, { prev, next } = {}) {
  const sources = c.numbers.startsWith('cases/') ? `<a class="btn btn-line" href="${b}${esc(c.numbers)}">Numbers and sources (JSON)</a>` : '';
  const links = c.links.map((l, i) => `<a class="btn ${i ? 'btn-line' : 'btn-solid'}" href="${esc(link(b, l.href))}">${esc(l.label)}</a>`).join(' ');
  const pager = `<nav class="pager case-pager" aria-label="Previous and next case">${prev ? `<a class="prev" href="${b}cases/${esc(prev.id)}/"><small>Previous case</small>${esc(prev.name)}</a>` : ''}${next ? `<a class="next" href="${b}cases/${esc(next.id)}/"><small>Next case</small>${esc(next.name)}</a>` : ''}</nav>`;
  return `<div class="wrap case-page">
 <nav class="crumbs" aria-label="Breadcrumb"><a href="${b}cases/">Case studies</a><span aria-hidden="true"> / </span><span aria-current="page">${esc(c.name)}</span></nav>
 <article class="case" aria-labelledby="case-title">
  <header>
   <p class="eyebrow">${esc(c.what)} · ${esc(c.date)}</p>
   <h1 id="case-title">${esc(c.name)}</h1>
  </header>
  <p class="lede">${esc(c.summary)}</p>
  ${tiles(c)}
  ${pairs(b, c)}
  <h2 class="case-h">What changed</h2>
  <ul class="changed">${c.changed.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  <p class="caveat"><span class="sim">Read with care</span> ${esc(c.caveat)}</p>
  <p class="case-links">${links} ${sources}</p>
 </article>
 ${pager}
</div>`;
}

/** The index: one card per case, with its first after-screenshot and its first figure. */
export function casesBody(b, cases) {
  const thumb = (c) => {
    const im = c.images?.find((i) => i.kind === 'desktop');
    // Small (640 x 400) and loaded at once, so a full-page capture never shows an empty card.
    if (im) return `<img src="${b}cases/${esc(c.id)}/img/thumb.webp" width="640" height="400" alt="" decoding="async">`;
    if (c.thumb) return `<img src="${b}${esc(c.thumb)}" width="640" height="400" alt="" decoding="async">`;
    return '';
  };
  const card = (c) => {
    const m = c.metrics[0];
    return `<li class="case-card" data-reveal>
   <a href="${b}cases/${esc(c.id)}/" aria-describedby="cc-${esc(c.id)}-fig">
    <span class="cc-shot">${thumb(c)}</span>
    <span class="cc-body">
     <span class="cc-what">${esc(c.what)}</span>
     <strong class="cc-name">${esc(c.name)}</strong>
     <span class="cc-fig" id="cc-${esc(c.id)}-fig"><span class="cc-lab">${esc(m.label)}</span> <span class="cc-num">${fmt(m.before)} → ${fmt(m.after)}</span></span>
     <span class="cc-go">Read the case ${ICON.arrow}</span>
    </span>
   </a>
  </li>`;
  };

  return `<section class="hero cases-hero" aria-labelledby="cases-title">
 <div class="wrap">
  <p class="eyebrow">Case studies</p>
  <h1 id="cases-title">Apps Ariadne walked, and what changed</h1>
  <p class="lead">Each case is a real app: crawled, measured, redesigned and crawled again with the same budget, on desktop and phone. Every number on a case comes from the crawl files, and each case links to its numbers and their sources. Screenshots use fictional data only.</p>
  <p class="cases-count"><strong>${cases.length}</strong> cases · <a href="#how-to-read">How to read them</a></p>
 </div>
</section>
<section class="band cases" aria-label="All case studies">
 <div class="wrap">
  <ul class="case-grid">
${cases.map(card).join('\n')}
  </ul>
  <div class="how" id="how-to-read">
   <h2>How to read them</h2>
   <ul>
    <li><strong>Complexity</strong> is Ariadne's 0 to 100 score per screen: controls, words, sections, fields, depth and dialogs. Lower is calmer.</li>
    <li><strong>Contrast failures</strong> are text and controls below WCAG 2 or APCA thresholds, counted in the light and the dark theme.</li>
    <li><strong>Panel scores</strong> come from 30 invented personas role-played by a model, 1 to 10. They are <span class="sim">simulated</span>: directional, not user research.</li>
    <li>Not every number went down. Each case says plainly what did not improve.</li>
   </ul>
  </div>
 </div>
</section>`;
}
