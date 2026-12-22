// PANT-3228: the generic CTA label measure of `ariadne digest`. A fixture screen is collected with
// the real collector in Chromium (as the crawler injects it), turned into controls with toControl,
// and measured. Every expected flag below was written by hand from the HTML in this file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium, type Browser, type Page } from 'playwright';
import { buildConfig, ConfigError, DEFAULTS, DEFAULT_GENERIC_CTA_LABELS, type DigestConfig } from '../src/config.ts';
import { toControl } from '../src/crawler.ts';
import { makeSafety } from '../src/safety.ts';
import { genericCtaLabels, measure, normalizeCtaLabel, GENERIC_CTA_SUGGESTION } from '../src/digest.ts';
import { measuresMarkdown, writeMeasuresSqlite } from '../src/digest-out.ts';
import { writeGraphSqlite } from '../src/store.ts';
import { SCHEMA_VERSION, type Control, type Graph, type RawPage, type State } from '../src/model.ts';

const COLLECT_SRC = readFileSync(new URL('../src/browser/collect.js', import.meta.url), 'utf8').trim();
const VIEW = { width: 1280, height: 800 };

// A marketing screen: generic and specific labels, primary and plain styling, and generic labels a
// person cannot see (display:none, aria-hidden, a skip link at -9999px, a visually-hidden 1px link,
// a slide parked right of the viewport). Below the fold still counts: a person scrolls to it.
const LANDING = `
<style>
  body { margin: 0; background: #fff; font: 16px sans-serif; }
  .fill { background: #1d4ed8; color: #fff; border: 0; padding: 12px 20px; }
  .ghost { background: transparent; border: 1px solid #ccc; padding: 12px 20px; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  .skip { position: absolute; left: -9999px; top: 0; }
  .parked { position: absolute; left: 1400px; top: 40px; }
  .tall { height: 1200px; }
</style>
<a class="skip" href="/signup">Sign up</a>
<header><nav><a href="/pricing">View pricing</a> <a href="/docs">Docs</a></nav></header>
<main>
  <h1>Plan your week</h1>
  <button class="fill" type="button">Get started!</button>
  <a class="btn btn-primary" href="/more">Learn more →</a>
  <a class="text-primary" href="/blog">Read more</a>
  <button class="ghost" type="button">Create your free account</button>
  <button class="ghost" type="button">Save</button>
  <button class="ghost" type="button">Next</button>
  <button class="ghost" type="button">Cancel</button>
  <button class="ghost" type="button">Close</button>
  <button class="ghost" type="button">Get started with a template</button>
  <a class="sr-only" href="/contact">Contact us</a>
  <button style="display:none">Submit</button>
  <div aria-hidden="true"><button>Join now</button></div>
  <a class="parked" href="/call">Book a call</a>
  <div class="tall"></div>
  <form><button class="fill">CONTINUE</button></form>
</main>`;

let browser: Browser;
let page: Page;
const made: string[] = [];

before(async () => {
  browser = await chromium.launch({ headless: true, args: ['--disable-gpu'] });
  page = await browser.newPage({ viewport: VIEW });
});
after(async () => {
  await browser.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-cta-'));
  made.push(d);
  return d;
}

async function collectHtml(html: string): Promise<RawPage> {
  await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
  return (await page.evaluate(`(${COLLECT_SRC})({})`)) as RawPage;
}

function controlsOf(raw: RawPage): Control[] {
  const cfg = buildConfig({ target: 'app', startUrl: 'https://app.test/', outDir: tmp() });
  const safety = makeSafety(cfg.safety, cfg.startUrl);
  return raw.controls.map((c) => toControl(c, safety));
}

function state(id: string, route: string, controls: Control[], over: Partial<State> = {}): State {
  return {
    id, url: `https://app.test${route}`, route, title: id, headings: [], dialogs: [], selectedTabs: [], depth: 0,
    entryUrl: `https://app.test${route}`, parent: null, via: null, textLength: 600, pageHeight: 2000,
    controls, discoveredAt: 'x', explored: true, actionsCapped: 0, wordCount: 100, sectionCount: 3,
    depthCapped: false, screenshot: null, landmarks: null, stepMarkers: null, styles: null, contrastSamples: null, audits: null,
    ...over,
  };
}

function graphOf(states: State[]): Graph {
  return {
    snapshot: {
      id: 'snap-cta', schemaVersion: SCHEMA_VERSION, target: 'app', startUrl: 'https://app.test/', appVersion: null,
      role: 'signed-out', viewport: { name: 'desktop', width: VIEW.width, height: VIEW.height, class: 'desktop' },
      crawlSet: null, mode: 'bounded', theme: 'default', configHash: 'c'.repeat(64), measureConfigHash: null, exemplar: null, robots: null,
      startedAt: 'x', finishedAt: 'x', status: 'complete', stopReason: null, ariadneVersion: 'x', budget: {} as Graph['snapshot']['budget'],
      stats: {} as Graph['snapshot']['stats'],
    },
    states,
    edges: [],
  } as Graph;
}

function digestCfg(over: Partial<DigestConfig['genericCtas']> = {}): DigestConfig {
  return { ...DEFAULTS.measure, genericCtas: { ...DEFAULTS.measure.genericCtas, ...over } };
}

test('a fixture screen: generic labels are flagged, specific labels and in-app verbs are not', async () => {
  const controls = controlsOf(await collectHtml(LANDING));
  const r = measure(graphOf([state('landing', '/', controls)]), digestCfg());
  const s = r.screens[0];
  assert.deepEqual(
    s.genericCtaFlags.map((f) => [f.label, f.role, f.primary]),
    [
      ['View pricing', 'link', false],
      ['Get started!', 'button', true], // filled background
      ['Learn more →', 'link', true], // btn-primary class
      ['Read more', 'link', false], // text-primary colours a link, it is not a primary action
      ['CONTINUE', 'button', true],
    ],
  );
  assert.equal(s.genericCtas, 5);
  for (const f of s.genericCtaFlags) {
    assert.equal(f.suggestion, GENERIC_CTA_SUGGESTION);
    assert.match(f.suggestion, /name the outcome, for example 'Create your free account'/i);
    assert.ok(f.selector.length > 0 && f.key.startsWith(`${f.role}|`), `selector and key for ${f.label}`);
  }
  // Specific labels and in-app verbs stay unflagged.
  const flagged = new Set(s.genericCtaFlags.map((f) => f.label));
  for (const ok of ['Create your free account', 'Save', 'Next', 'Cancel', 'Close', 'Get started with a template', 'Docs']) {
    assert.ok(controls.some((c) => c.name === ok), `fixture has ${ok}`);
    assert.ok(!flagged.has(ok), `${ok} is not flagged`);
  }
  assert.deepEqual(r.genericCtas, {
    total: 5, primary: 3, screens: 1,
    byLabel: { continue: 1, 'get started': 1, 'learn more': 1, 'read more': 1, 'view pricing': 1 },
  });
});

test('hidden and offscreen generic labels are ignored', async () => {
  const raw = await collectHtml(LANDING);
  const controls = controlsOf(raw);
  const s = measure(graphOf([state('landing', '/', controls)]), digestCfg()).screens[0];
  const flagged = new Set(s.genericCtaFlags.map((f) => normalizeCtaLabel(f.label)));
  // display:none and aria-hidden: the collector reports them hidden (or not at all).
  for (const name of ['Submit', 'Join now']) {
    assert.ok(!controls.some((c) => c.name === name && c.visibility !== 'hidden'), `${name} is not visible`);
    assert.ok(!flagged.has(normalizeCtaLabel(name)), `${name} not flagged`);
  }
  // A skip link at -9999px, a visually-hidden 1px link and a link parked right of the viewport: the
  // collector maps them as visible controls; the measure leaves them out by their boxes.
  for (const name of ['Sign up', 'Contact us', 'Book a call']) {
    const c = controls.find((x) => x.name === name);
    assert.ok(c && c.visibility !== 'hidden', `${name} is mapped as a non-hidden control`);
    assert.ok(!flagged.has(normalizeCtaLabel(name)), `${name} not flagged`);
  }
});

test('primary styling: filled and primary-classed actions, not plain or text-coloured ones', async () => {
  const raw = await collectHtml(`
    <div style="background:#1d4ed8"><button style="background:#1e40af;color:#fff;border:0">Same as its band</button></div>
    <button style="background:linear-gradient(#f00,#00f);color:#fff">Gradient</button>
    <button>Default button</button>
    <a href="/x" data-variant="primary">Variant</a>
    <a href="/y" class="border-primary">Bordered</a>
    <input type="text" class="primary" aria-label="Field">`);
  const by = new Map(raw.controls.map((c) => [c.name, c.primary]));
  assert.equal(by.get('Same as its band'), false, 'a fill close to the background behind it is not a standout');
  assert.equal(by.get('Gradient'), true);
  assert.equal(by.get('Default button'), false, "the browser's default button face is not a fill");
  assert.equal(by.get('Variant'), true);
  assert.equal(by.get('Bordered'), false);
  assert.equal(by.get('Field'), false, 'only buttons and links are judged');
});

test('normalizeCtaLabel ignores case, spacing and trailing punctuation only', () => {
  assert.equal(normalizeCtaLabel('  Get   Started!!  '), 'get started');
  assert.equal(normalizeCtaLabel('Learn more →'), 'learn more');
  assert.equal(normalizeCtaLabel('Continue…'), 'continue');
  assert.equal(normalizeCtaLabel('Sign up.'), 'sign up');
  assert.equal(normalizeCtaLabel('¿Sign up'), '¿sign up', 'leading punctuation is kept: the whole label must match');
  assert.equal(normalizeCtaLabel('Sign up for updates'), 'sign up for updates');
});

test('the generic list is configurable: replace labels, add and drop', async () => {
  const controls = controlsOf(await collectHtml(LANDING));
  const g = graphOf([state('landing', '/', controls)]);
  const flagged = (cfg: DigestConfig) => measure(g, cfg).screens[0].genericCtaFlags.map((f) => normalizeCtaLabel(f.label)).sort();
  assert.deepEqual(flagged(digestCfg({ drop: ['continue', 'READ MORE.'], add: ['Save', 'docs'] })),
    ['docs', 'get started', 'learn more', 'save', 'view pricing']);
  assert.deepEqual(flagged(digestCfg({ labels: ['Cancel'] })), ['cancel']);
  assert.deepEqual(flagged(digestCfg({ labels: [] })), []);
  assert.equal(genericCtaLabels(digestCfg()).size, DEFAULT_GENERIC_CTA_LABELS.length);
});

test('a config file sets measure.genericCtas; bad values are config errors', () => {
  const base = { target: 'app', startUrl: 'https://app.test/', outDir: tmp() };
  const cfg = buildConfig({ ...base, measure: { genericCtas: { add: ['Try it free'], drop: ['Continue'] } } });
  assert.deepEqual(cfg.measure.genericCtas.labels, DEFAULT_GENERIC_CTA_LABELS, 'labels keep their default');
  assert.deepEqual(cfg.measure.genericCtas.add, ['Try it free']);
  assert.ok(genericCtaLabels(cfg.measure).has('try it free'));
  assert.ok(!genericCtaLabels(cfg.measure).has('continue'));
  assert.throws(() => buildConfig({ ...base, measure: { genericCtas: { add: 'Try it' } } as never }), (e) => e instanceof ConfigError && /genericCtas\.add/.test(e.message));
  assert.throws(() => buildConfig({ ...base, measure: { genericCtas: { labels: [''] } } }), /genericCtas\.labels/);
  assert.throws(() => buildConfig({ ...base, measure: { genericCtas: { extra: [] } } as never }), /genericCtas\.extra: unknown key/);
});

test('older snapshots: no primary fact gives primary null, never a guess', () => {
  const c: Control = {
    key: 'button|Sign up|0', role: 'button', name: 'Sign up', tag: 'button',
    selector: { role: 'button', name: 'Sign up', nth: 0, testId: null, css: 'main > button' }, box: { x: 10, y: 10, width: 80, height: 30 },
    visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null, riskReason: null,
    required: null, groupId: null, landmark: null, navLandmark: null,
  };
  const r = measure(graphOf([state('old', '/', [c])]), digestCfg());
  assert.equal(r.screens[0].genericCtaFlags[0].primary, null);
  assert.equal(r.genericCtas.primary, 0);
});

test('outputs: markdown has the per-screen count, run total and flag table; sqlite has the columns', async () => {
  const controls = controlsOf(await collectHtml(LANDING));
  const g = graphOf([state('landing', '/', controls), state('plain', '/plain', [])]);
  const r = measure(g, digestCfg());
  const md = measuresMarkdown(r);
  assert.match(md, /- Generic CTA labels: \*\*5\*\* on 1 screen\(s\); look primary: 3 \(continue 1, get started 1, /);
  assert.match(md, /\| Links out \| Generic CTAs \|/);
  assert.match(md, /### Generic CTA labels/);
  assert.match(md, /\| `\/` \| landing \| Get started! \| button \| \*\*yes\*\* \|/);
  const db = join(tmp(), 'graph.sqlite');
  writeGraphSqlite(g, db);
  writeMeasuresSqlite(r, db);
  const sql = new DatabaseSync(db);
  try {
    const rows = sql.prepare('SELECT state_id, generic_ctas, generic_ctas_json FROM screen_measures ORDER BY state_id').all() as { state_id: string; generic_ctas: number; generic_ctas_json: string }[];
    assert.deepEqual(rows.map((x) => [x.state_id, x.generic_ctas]), [['landing', 5], ['plain', 0]]);
    assert.equal(JSON.parse(rows[0].generic_ctas_json).length, 5);
  } finally {
    sql.close();
  }
});

test('the docs/measures.md genericCtas example is a config the code accepts', () => {
  const md = readFileSync(new URL('../docs/measures.md', import.meta.url), 'utf8');
  const section = md.slice(md.indexOf('### Generic CTA labels'), md.indexOf('### Dead ends'));
  const block = /```json\n([\s\S]*?)\n```/.exec(section);
  assert.ok(block, 'the section has a json example');
  const cfg = buildConfig({ target: 'app', startUrl: 'https://app.test/', outDir: tmp(), ...JSON.parse(block[1]) });
  const labels = genericCtaLabels(cfg.measure);
  assert.ok(labels.has('try it free') && !labels.has('continue'));
  for (const l of DEFAULT_GENERIC_CTA_LABELS) assert.match(section, new RegExp(l), `the doc lists ${l}`);
});
