// The docs landing (/docs/): a short index of what each doc covers and a getting-started path.
import { SITE } from '../templates.mjs';

/** Short sidebar labels and one-line summaries for the top-level docs, in reading order. */
export const DOC_INFO = {
  reference: { label: 'CLI and config reference', group: 'Start', blurb: 'Every command, crawl mode, config key and safety rule in one place; the project README until 0.3.0.' },
  'contributing-tests': { label: 'Running the tests', group: 'Background', blurb: 'Run the test suite on any machine: `scripts/env.sh`, `ARIADNE_HOST_ROOT` and CI.' },
  measures: { label: 'Measures', group: 'Measure', blurb: '`ariadne digest`: every per-screen and per-flow measure, the 0-100 complexity score and why the weights are what they are.' },
  measure: { label: 'Measure stage', group: 'Measure', blurb: 'The raw leaves per state, flow resolution and timing, `scores.json` and crawl-set scores.' },
  flows: { label: 'Flows', group: 'Measure', blurb: 'Declaring the tasks people do as start, stops and goal; how each flow becomes one path and how long it takes.' },
  quality: { label: 'Quality checks', group: 'Measure', blurb: '`ariadne check`: what code can decide about UI quality from a stored crawl, and what it hands to a judge.' },
  pages: { label: 'Page reports', group: 'Measure', blurb: '`ariadne pages`: contrast and motion on every page of a repo, measured in a real browser and saved as one report.' },
  'graph-schema': { label: 'Graph schema', group: 'Map', blurb: 'The snapshot format: `graph.json`, SQLite, checkpoints, states, actions and controls.' },
  auth: { label: 'Signed-in crawls', group: 'Map', blurb: 'Test users, sign-in and the guards that keep a signed-in crawl from touching real accounts.' },
  'pinned-crawls': { label: 'Pinned crawls', group: 'Map', blurb: 'Crawl one immutable preview deployment instead of a moving development site.' },
  chart: { label: 'Chart', group: 'Chart, guide and diff', blurb: '`ariadne chart`: the whole app as a static, publishable graph site.' },
  guide: { label: 'Guide', group: 'Chart, guide and diff', blurb: '`ariadne guide`: shortest routes to a goal, on-page highlighting and the MCP server for agents.' },
  diff: { label: 'Release diff', group: 'Chart, guide and diff', blurb: '`ariadne diff`: what got simpler or heavier, and which flows got longer, release to release.' },
  parity: { label: 'Feature parity', group: 'Redesign', blurb: '`ariadne parity`: is every feature still there after a redesign? Found where it was, found elsewhere, or signed off.' },
  forecast: { label: 'Forecast', group: 'Redesign', blurb: '`ariadne forecast`: the scores a planned change should lead to, then the measured run next to them.' },
  decisions: { label: 'Decisions', group: 'Background', blurb: 'Every design decision, D0 onwards, with the evidence and the alternatives that lost.' },
};

/** Sidebar group order. Docs not listed in DOC_INFO land in "More"; sub-folders in "Notes and runs". */
export const GROUPS = ['Start', 'Map', 'Measure', 'Chart, guide and diff', 'Redesign', 'Background', 'More', 'Notes and runs'];

export const FOLDER_INFO = {
  'ui-quality': { label: 'UI quality passes', blurb: 'The plan that judged Ariadne-crawled UIs: base measurements, calibration, proof, performance budgets and owner decisions.' },
  research: { label: 'Build-vs-buy research', blurb: 'The prior-art survey behind decision D0: crawlers, AI QA products, auditors, analytics path tools and walkthrough libraries.' },
  runs: { label: 'Run summaries', blurb: 'One summary per real crawl: what was reached, how long it took and what it cost.' },
};

export function docsIndexBody(b, md) {
  const card = (slug) => {
    const i = DOC_INFO[slug];
    return `<li><a href="${b}docs/${slug}/"><strong>${i.label}</strong>${md(i.blurb)}</a></li>`;
  };
  const group = (g) =>
    Object.keys(DOC_INFO)
      .filter((k) => DOC_INFO[k].group === g)
      .map(card)
      .join('');
  const folder = (f) => `<li><a href="${b}docs/${f}/"><strong>${FOLDER_INFO[f].label}</strong>${md(FOLDER_INFO[f].blurb)}</a></li>`;
  return `<h1>Ariadne docs</h1>
<p class="lead">Ariadne maps a web app's UI by crawling it, measures every screen and flow, charts the whole app as a graph, guides people and agents along routes in it, and diffs releases. These pages are the reference for each stage, plus the decisions and run notes behind them.</p>

<h2 id="getting-started">Getting started</h2>
<ol class="path">
 <li><strong>Install.</strong> Clone <a href="${SITE.repo}">the repository</a>, run <code>npm install</code> and <code>npx playwright install chromium</code>. You need Node 24 or newer. The <a href="${b}#quickstart">quickstart</a> has every command.</li>
 <li><strong>Crawl.</strong> Copy a config from <a href="${SITE.tree('configs')}"><code>configs/</code></a>, point <code>startUrl</code> at your app and run <code>crawl</code>. The <a href="${b}docs/graph-schema/">graph schema</a> says what a run writes. For a signed-in role, read <a href="${b}docs/auth/">Signed-in crawls</a> first.</li>
 <li><strong>Measure.</strong> Run <code>digest</code> for the per-screen measures and the 0-100 score (<a href="${b}docs/measures/">Measures</a>). Declare the tasks that matter as <a href="${b}docs/flows/">flows</a> to get steps, clicks and predicted time per task.</li>
 <li><strong>Read it.</strong> Build the <a href="${b}docs/chart/">chart</a> to see the whole app, or open the review UI with <code>ariadne ui</code>.</li>
 <li><strong>Use it.</strong> Serve <a href="${b}docs/guide/">guide</a> routes to a help dock or an agent, and run the <a href="${b}docs/diff/">release diff</a> after every deploy.</li>
 <li><strong>Redesign safely.</strong> <a href="${b}docs/forecast/">Forecast</a> the scores a planned change should reach, then check the new branch with <a href="${b}docs/parity/">feature parity</a>.</li>
</ol>

<h2 id="map">Map</h2>
<ul class="doc-cards">${group('Map')}</ul>
<h2 id="measure">Measure</h2>
<ul class="doc-cards">${group('Measure')}</ul>
<h2 id="chart-guide-diff">Chart, guide and diff</h2>
<ul class="doc-cards">${group('Chart, guide and diff')}</ul>
<h2 id="redesign">Redesign</h2>
<ul class="doc-cards">${group('Redesign')}</ul>
<h2 id="background">Background</h2>
<ul class="doc-cards">${group('Background')}</ul>
<h2 id="notes-and-runs">Notes and runs</h2>
<p>Working records kept as the project was built. They name real runs, dates and costs; read them for evidence, not instructions.</p>
<ul class="doc-cards">${folder('research')}${folder('ui-quality')}${folder('runs')}</ul>
<p>Want the story of Ariadne measuring and rebuilding its own UI? Read <a href="${b}story/">the self-redesign story</a>.</p>`;
}
