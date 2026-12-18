// The case studies page: one card per published case in cases/cases.json. Every number is looked up
// by figure id in the case's numbers file, so a card cannot show a figure without a source.
import { esc } from '../templates.mjs';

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

export function casesBody(b, cases) {
  const link = (href) => (/^https?:/.test(href) ? href : b + href);
  const card = (c) => `<article class="case" id="${esc(c.id)}" aria-labelledby="case-${esc(c.id)}">
  <header>
   <p class="eyebrow">${esc(c.what)} · ${esc(c.date)}</p>
   <h2 id="case-${esc(c.id)}">${esc(c.name)}</h2>
  </header>
  <p class="lede">${esc(c.summary)}</p>
  <div class="tiles">
${c.metrics
  .map(
    (m) => `   <div class="tile"><p class="lab">${esc(m.label)}</p><div class="num">${fmt(m.before)}<span class="arrow">→</span><span data-roll-from="${esc(fmt(m.before))}">${fmt(m.after)}</span></div><p class="note">${esc(m.note)}</p></div>`,
  )
  .join('\n')}
  </div>
  <h3>What changed</h3>
  <ul class="changed">${c.changed.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  <p class="caveat"><span class="sim">Read with care</span> ${esc(c.caveat)}</p>
  <p class="case-links">${c.links.map((l, i) => `<a class="btn ${i ? 'btn-line' : 'btn-solid'}" href="${esc(link(l.href))}">${esc(l.label)}</a>`).join(' ')}</p>
 </article>`;

  return `<section class="hero cases-hero" aria-labelledby="cases-title">
 <div class="wrap">
  <p class="eyebrow">Case studies</p>
  <h1 id="cases-title">Apps Ariadne walked, and what changed</h1>
  <p class="lead">Each case is a real app: crawled, measured, redesigned and crawled again with the same budget. Every number on a card comes from the crawl files, and each card links to how it was measured.</p>
 </div>
</section>
<section class="band cases">
 <div class="wrap">
${cases.map(card).join('\n')}
 </div>
</section>`;
}
