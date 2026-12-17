// Story screenshot-capture: one full-page shot per new state, masks, the height cap, the timers and
// the pause that now precedes each action. Specs: .pHive/epics/ui-complexity-scoring/specs/screenshot-capture.feature.
// Every crawl here runs against a local server; images are decoded in Chromium (<img> + canvas).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildConfig, ConfigError, type CrawlConfig, type CrawlConfigInput, DEFAULT_VIEWPORTS } from '../src/config.ts';
import { ALWAYS_MASK, captureState, DocumentReloadedError, framesChanged, imageSize, MASK_COLOR, unreachableRoots, type DomNode } from '../src/crawl/screenshot.ts';
import { notPlainCss } from '../src/css-selector.ts';
import { Crawler, crawl } from '../src/crawler.ts';
import { readGraphJson } from '../src/store.ts';
import type { Control, Graph, State } from '../src/model.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';

const VIEW = { width: DEFAULT_VIEWPORTS.desktop.width, height: DEFAULT_VIEWPORTS.desktop.height }; // the desktop viewport (preset, D9)
const WHITE = '#FFFFFF'; // the fixture sets no page background

let fx: Fixture;
let browser: Browser;
let decoder: Page;
const made: string[] = [];

before(async () => {
  fx = await startFixture();
  browser = await chromium.launch({ headless: true });
  decoder = await browser.newPage();
});
after(async () => {
  await browser.close();
  await fx.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-shot-'));
  made.push(d);
  return d;
}

function cfgFor(over: Partial<CrawlConfigInput> = {}, startPath = ''): CrawlConfig {
  const { budget, politeness, ...rest } = over;
  return buildConfig({
    target: 'fixture',
    startUrl: fx.url + startPath,
    budget: { maxStates: 30, maxDepth: 2, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2, ...budget },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1, ...politeness },
    outDir: tmp(),
    ...rest,
  });
}

interface Run {
  graph: Graph;
  runDir: string;
  /** The fixture's request log for this crawl only. */
  hits: Fixture['hits'];
  log: string[];
  /** Time the crawler counted as paused (excluded from the budget), in ms. */
  pausedMs: number;
}

async function run(config: CrawlConfig, now?: () => number): Promise<Run> {
  const log: string[] = [];
  fx.hits.length = 0;
  const c = new Crawler({ config, viewport: 'desktop', log: (m) => log.push(m), now });
  const { graph, runDir } = await c.run();
  return { graph, runDir, hits: fx.hits.slice(), log, pausedMs: (c as unknown as { pausedMs: number }).pausedMs };
}

/** Each crawl runs once, on first use, and is shared by the tests that read it. */
function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | undefined;
  return () => (p ??= fn());
}

/** Decodes an image in Chromium and returns its natural size and the colour at each point. */
async function decode(file: string, points: [number, number][] = []): Promise<{ width: number; height: number; pixels: string[] }> {
  // One arrow function with no named inner function: it is serialised into the page as written.
  return decoder.evaluate(async ({ b64, type, points }) => {
    const img = new Image();
    img.src = `data:image/${type};base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    const pixels: string[] = [];
    for (const [x, y] of points) {
      g.clearRect(0, 0, 1, 1);
      g.drawImage(img, x, y, 1, 1, 0, 0, 1, 1);
      const d = g.getImageData(0, 0, 1, 1).data;
      pixels.push('#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase());
    }
    return { width: img.naturalWidth, height: img.naturalHeight, pixels };
  }, { b64: readFileSync(file).toString('base64'), type: file.endsWith('.png') ? 'png' : 'webp', points });
}

const centre = (c: Control): [number, number] => [Math.round(c.box.x + c.box.width / 2), Math.round(c.box.y + c.box.height / 2)];
const mode = (p: string): number => statSync(p).mode & 0o777;
const shotFile = (r: { runDir: string }, st: State): string => join(r.runDir, st.screenshot!.path);
const byRoute = (g: Graph, route: string): State => {
  const st = g.states.find((s) => s.route === route && s.dialogs.length === 0);
  assert.ok(st, `state for ${route} in ${g.states.map((s) => s.route)}`);
  return st;
};
const control = (st: State, name: string): Control => {
  const c = st.controls.find((x) => x.name === name);
  assert.ok(c, `control "${name}" on ${st.route}`);
  return c;
};
const select = (st: State): Control => {
  const c = st.controls.find((x) => x.tag === 'select');
  assert.ok(c, `the Region select on ${st.route}`);
  return c;
};
/** Requests for pages the crawler asked for: everything but the iframe that /about loads by itself. */
const pageHits = (hits: Fixture['hits']): Fixture['hits'] => hits.filter((h) => h.path !== '/about-frame');

/** The default screenshots config on the whole fixture, under umask 022 (SEC MOD-5). */
const mainCrawl = once(async () => {
  const old = process.umask(0o022);
  try {
    // The crawler's own clock, recorded. Its first read is startMs (the top of run(), before the
    // browser launches) and its last is the final checkpoint's elapsedSec stamp, so clockSec is
    // exactly the span elapsedSec measures. wallSec, read around run(), also counts the
    // checkpoint.json, graph.json and graph.sqlite writes that follow that stamp.
    let first: number | undefined;
    let last = 0;
    const now = (): number => {
      last = Date.now();
      first ??= last;
      return last;
    };
    const t0 = Date.now();
    const r = await run(cfgFor(), now);
    return { ...r, wallSec: (Date.now() - t0) / 1000, clockSec: (last - first!) / 1000 };
  } finally {
    process.umask(old);
  }
});

/** Starts at /tall with a height cap below the page height and a pause longer than settle takes. */
const cappedCrawl = once(() => run(cfgFor({
  screenshots: { maxHeightPx: 18000 },
  budget: { maxStates: 2, maxDepth: 1, maxActionsPerState: 1 },
  politeness: { actionDelayMs: 1100 },
}, 'tall')));

// ---------- AC1: one shot per new state ----------

test('AC1: every state has one full-page image whose record matches the decoded file', async (t) => {
  const r = await mainCrawl();
  const g = r.graph;
  assert.equal(g.snapshot.status, 'complete');
  assert.deepEqual(buildConfig({ target: 't', startUrl: fx.url }).screenshots, { enabled: true, maskSelectors: [], maxHeightPx: 32000 });
  for (const route of ['/', '/pricing', '/about', '/about?from=menu', '/tall', '/tall?from=bottom']) byRoute(g, route);
  assert.ok(g.states.some((s) => s.dialogs.includes('Details')), 'the dialog state is in the crawl');
  assert.ok(g.states.length >= 10);

  for (const st of g.states) {
    const shot = st.screenshot;
    assert.ok(shot, `state ${st.id} (${st.route}) has a screenshot`);
    assert.deepEqual(Object.keys(shot).sort(), ['format', 'height', 'kind', 'path', 'scrollX', 'scrollY', 'width']);
    assert.equal(shot.kind, 'full-page');
    assert.equal(shot.path, `screens/${st.id}.${shot.format}`);
    const file = shotFile(r, st);
    assert.ok(existsSync(file), `${file} exists`);
    const bytes = readFileSync(file);
    if (shot.format === 'png') assert.equal(bytes.subarray(0, 8).toString('latin1'), '\x89PNG\r\n\x1a\n');
    else assert.equal(bytes.subarray(0, 4).toString('latin1') + bytes.subarray(8, 12).toString('latin1'), 'RIFFWEBP');
    const img = await decode(file);
    assert.deepEqual([shot.width, shot.height], [img.width, img.height], `${st.route}: record = natural size`);
    assert.equal(shot.width, VIEW.width);
  }
  // One file per state id and nothing else: a matched or near-duplicate state is never shot again.
  assert.ok(g.snapshot.stats.replays > 0, 'the crawl revisited states');
  assert.deepEqual(readdirSync(join(r.runDir, 'screens')).sort(), g.states.map((s) => `${s.id}.${s.screenshot!.format}`).sort());
  // The stores carry the same records.
  assert.deepEqual(readGraphJson(join(r.runDir, 'graph.json')).states.map((s) => s.screenshot), g.states.map((s) => s.screenshot));

  const perState = g.snapshot.stats.screenshotSec / g.states.length;
  t.diagnostic(`metric crawl.screenshot_sec_per_state = ${perState.toFixed(3)} s (${g.snapshot.stats.screenshotSec} s over ${g.states.length} shots; target 2.0)`);
  assert.ok(perState < 2.0, `screenshot seconds per state ${perState}`);
});

// ---------- AC2: PNG above the WebP limit ----------

test('AC2: /tall is stored as PNG at its full height; shorter pages are lossless WebP', async () => {
  const r = await mainCrawl();
  const tall = byRoute(r.graph, '/tall');
  assert.ok(tall.pageHeight > 16383, `pageHeight ${tall.pageHeight}`);
  assert.equal(tall.screenshot!.format, 'png');
  assert.equal(readFileSync(shotFile(r, tall)).subarray(0, 8).toString('latin1'), '\x89PNG\r\n\x1a\n');
  assert.equal(tall.screenshot!.height, tall.pageHeight);
  assert.equal((await decode(shotFile(r, tall))).height, tall.pageHeight);

  const home = r.graph.states.find((s) => s.depth === 0)!;
  assert.equal(home.screenshot!.format, 'webp');
  assert.equal(home.screenshot!.height, home.pageHeight);
  assert.ok(readFileSync(shotFile(r, home)).includes(Buffer.from('VP8L')), 'quality 100 is lossless');
  for (const st of r.graph.states) assert.equal(st.screenshot!.format, st.pageHeight > 16383 ? 'png' : 'webp', st.route);
});

// ---------- AC3: boxes align with the image ----------

test('AC3: sampled control boxes lie inside the image, and the scroll at capture is recorded', async () => {
  const r = await mainCrawl();
  for (const st of r.graph.states) {
    const shot = st.screenshot!;
    const sample = st.controls.filter((c) => c.visibility !== 'hidden').slice(-5); // the last ones are the lowest on the page
    assert.ok(sample.length > 0, `${st.route} has visible controls`);
    for (const c of sample) {
      const b = c.box;
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= shot.width && b.y + b.height <= shot.height,
        `${st.route} "${c.name}" box ${JSON.stringify(b)} inside ${shot.width}x${shot.height}`);
    }
    assert.ok(shot.scrollX === 0 && shot.scrollY >= 0 && shot.scrollY <= Math.max(0, st.pageHeight - VIEW.height), `${st.route} scroll ${shot.scrollX},${shot.scrollY}`);
  }
  // /tall?from=bottom#end loads scrolled to its end: the scroll is recorded, and the image still
  // starts at the top of the document, so boxes stay in page coordinates.
  const bottom = byRoute(r.graph, '/tall?from=bottom');
  assert.equal(bottom.screenshot!.scrollY, bottom.pageHeight - VIEW.height);
  assert.equal(bottom.screenshot!.height, bottom.pageHeight);
  const link = control(bottom, 'Bottom link');
  assert.equal(link.visibility, 'folded');
  assert.ok(link.box.y > 20000 && link.box.y + link.box.height <= bottom.screenshot!.height);
  for (const st of r.graph.states.filter((s) => s.id !== bottom.id)) assert.equal(st.screenshot!.scrollY, 0, st.route);
});

test('AC3: the high-contrast button on /about is where its box says', async () => {
  const r = await mainCrawl();
  const about = byRoute(r.graph, '/about');
  const btn = control(about, 'Contrast check');
  const [cx, cy] = centre(btn);
  const img = await decode(shotFile(r, about), [[cx, cy], [btn.box.x + 4, btn.box.y + 4], [btn.box.x + btn.box.width - 4, btn.box.y + btn.box.height - 4], [VIEW.width - 4, about.pageHeight - 4]]);
  const [mid, topLeft, bottomRight, background] = img.pixels;
  assert.equal(background, WHITE, 'the page background');
  assert.notEqual(mid, background, 'box centre differs from the page background');
  assert.notEqual(mid, MASK_COLOR);
  // Just inside two opposite corners of the box it is the button's own black.
  assert.deepEqual([topLeft, bottomRight], ['#000000', '#000000']);
});

// ---------- AC4 and SEC MOD-6: masks ----------

test('AC4 [SEC MOD-6]: password fields are masked: by type, by autocomplete on a text field, and inside an iframe', async () => {
  const r = await mainCrawl();
  assert.equal(MASK_COLOR, '#FF00FF');
  assert.deepEqual([...ALWAYS_MASK], [
    'input[type=password]', '[autocomplete~=current-password]', '[autocomplete~=new-password]', '[autocomplete~=one-time-code]', '[autocomplete^=cc-]',
  ]);
  assert.ok(Object.isFrozen(ALWAYS_MASK));

  // The iframe's field is not a control (the collector reads the top document only), so its place
  // comes from a second look at the same page at the same viewport.
  const look = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1 });
  let framePoint: [number, number];
  try {
    await look.goto(`${fx.url}about`, { waitUntil: 'load' });
    const frame = look.frames().find((f) => f.url().endsWith('/about-frame'));
    assert.ok(frame, 'the iframe loaded');
    const box = await frame.locator('input[type=password]').boundingBox();
    assert.ok(box);
    framePoint = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
  } finally {
    await look.close();
  }

  const about = byRoute(r.graph, '/about');
  const img = await decode(shotFile(r, about), [centre(control(about, 'Password')), centre(control(about, 'Show password')), framePoint, centre(select(about))]);
  assert.deepEqual(img.pixels.slice(0, 3), [MASK_COLOR, MASK_COLOR, MASK_COLOR], 'password, password shown as text, password in the iframe');
  assert.notEqual(img.pixels[3], MASK_COLOR, 'the select is not masked by default');
  // Every other state of the page (select changed, other query) masks its own fields where they are.
  const others = r.graph.states.filter((s) => s.route.startsWith('/about') && s.id !== about.id);
  assert.ok(others.length >= 2);
  for (const st of others) {
    const px = (await decode(shotFile(r, st), [centre(control(st, 'Password')), centre(control(st, 'Show password'))])).pixels;
    assert.deepEqual(px, [MASK_COLOR, MASK_COLOR], `${st.route} (${st.id})`);
  }
});

test('AC4: screenshots.maskSelectors and signature.ignoreSelectors are masked the same way', async () => {
  const r = await run(cfgFor({ screenshots: { maskSelectors: ['select'] }, signature: { ignoreSelectors: ['nav'] }, budget: { maxDepth: 0 } }, 'about'));
  assert.equal(r.graph.states.length, 1);
  const about = r.graph.states[0];
  const img = await decode(shotFile(r, about), [
    centre(select(about)), centre(control(about, 'Pricing')), centre(control(about, 'Password')), centre(control(about, 'Contrast check')),
  ]);
  assert.deepEqual(img.pixels.slice(0, 3), [MASK_COLOR, MASK_COLOR, MASK_COLOR], 'maskSelectors, ignoreSelectors, always-on');
  assert.notEqual(img.pixels[3], MASK_COLOR, 'the button is not masked');
});

test('[SEC MOD-6] a field the crawler typed into is masked until its document is replaced', async () => {
  // A local page where typing into "Email" reveals a link, so the typed-in page is a new state.
  const requests: { method: string; url: string }[] = [];
  const email = '<form action="/submitted" method="get"><label>Email <input name="email" oninput="document.getElementById(\'hint\').hidden=!this.value"></label></form>';
  const server = createServer((req, res) => {
    requests.push({ method: req.method ?? '', url: req.url ?? '' });
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.url === '/help'
      ? `<!doctype html><title>Help</title><h1>Help</h1>${email}`
      : `<!doctype html><title>Typed</title><h1>Typed</h1>${email}<p id="hint" hidden><a href="/more">Email hint</a></p><label>Notes <input name="notes"></label> <a href="/help">Help</a>`);
  });
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
  try {
    const config = buildConfig({
      target: 'typed', startUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, outDir: tmp(),
      typing: [{ match: '^email$', value: 'crawler@example.test' }],
      budget: { maxStates: 3, maxDepth: 1, timeLimitSec: 120, perRouteCap: 6, maxActionsPerState: 10, maxSelectOptions: 2 },
      politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    });
    const { graph, runDir } = await crawl({ config, viewport: 'desktop', log: () => {} });
    const root = graph.states.find((s) => s.depth === 0)!;
    const typed = graph.states.find((s) => s.via?.type === 'type');
    const help = graph.states.find((s) => s.route === '/help');
    assert.ok(typed && help, `states: ${graph.states.map((s) => `${s.route} via ${s.via?.type}`)}`);
    assert.ok(control(typed, 'Email hint'), 'typing revealed the hint');

    const at = async (st: State, name: string): Promise<string> => (await decode(join(runDir, st.screenshot!.path), [centre(control(st, name))])).pixels[0];
    assert.equal(await at(typed, 'Email'), MASK_COLOR, 'the filled field is masked');
    assert.notEqual(await at(typed, 'Notes'), MASK_COLOR, 'a field that was not filled is not');
    assert.notEqual(await at(root, 'Email'), MASK_COLOR, 'before typing the field is not masked');
    // /help is a new document with the same field at the same place: the old entry does not apply.
    assert.notEqual(await at(help, 'Email'), MASK_COLOR, 'a new document starts unmasked');

    // Typing never presses Enter: the form was never submitted, and only GET left the browser.
    assert.ok(requests.every((q) => q.method === 'GET' && !q.url.startsWith('/submitted')), JSON.stringify(requests));
    assert.ok(graph.edges.some((e) => e.action.type === 'type' && e.activated && e.to === typed.id));
  } finally {
    await new Promise<void>((res) => server.close(() => res()));
  }
});

// ---------- AC5: timers and the off switch ----------

test('AC5: screenshotSec and checkpointSec are recorded and count as crawl time', async (t) => {
  const r = await mainCrawl();
  const s = r.graph.snapshot.stats;
  assert.ok(s.screenshotSec > 0, `screenshotSec ${s.screenshotSec}`);
  assert.ok(s.checkpointSec > 0, `checkpointSec ${s.checkpointSec}`);
  // Filled since story quality-facts-collector (default quality.facts & quality.axe = true).
  assert.equal(typeof s.auditSec, 'number', `auditSec ${s.auditSec}`);
  assert.equal(typeof s.styleSec, 'number', `styleSec ${s.styleSec}`);
  assert.ok(s.auditSec! >= 0 && s.styleSec! >= 0, JSON.stringify(s));
  // Neither is a pause: nothing was taken off the crawl's clock, so elapsedSec is the whole run
  // (rounded to a second) and covers both timers.
  assert.ok(r.pausedMs < 50, `paused ${r.pausedMs} ms`);
  assert.ok(s.elapsedSec + 0.5 >= s.screenshotSec + s.checkpointSec, JSON.stringify(s));
  // elapsedSec is the crawler's clock span less pausedMs, rounded to a second: it may differ from
  // the span by the rounding (0.5 s) and the pause (under 50 ms), never by any timer's time.
  assert.ok(r.clockSec <= r.wallSec, `clock ${r.clockSec} s, wall ${r.wallSec} s`);
  assert.ok(Math.abs(r.clockSec - s.elapsedSec) <= 0.55, `clock ${r.clockSec} s, elapsed ${s.elapsedSec} s, paused ${r.pausedMs} ms`);
  t.diagnostic(`wall ${r.wallSec} s, crawler clock ${r.clockSec} s, elapsed ${s.elapsedSec} s (wall - clock = store writes after the last stamp)`);
  assert.deepEqual(readGraphJson(join(r.runDir, 'graph.json')).snapshot.stats, s);
});

test('AC5: with screenshots { enabled: false } there is no screens/ directory and every screenshot is null', async () => {
  const r = await run(cfgFor({ screenshots: { enabled: false }, budget: { maxStates: 2, maxDepth: 1, maxActionsPerState: 1 } }));
  assert.equal(r.graph.states.length, 2);
  assert.ok(r.graph.states.every((s) => s.screenshot === null));
  assert.equal(r.graph.snapshot.stats.screenshotSec, 0);
  assert.ok(r.graph.snapshot.stats.checkpointSec > 0);
  assert.deepEqual(readdirSync(r.runDir).sort(), ['checkpoint.json', 'features.json', 'graph.json', 'graph.sqlite', 'quality-facts.json', 'robots.json', 'suggestions.json']);
});

test('AC5: the timers and the images survive a resume', async () => {
  const config = cfgFor({ budget: { maxDepth: 0 } });
  // Stop before the first explore(): the start state exists, with its shot.
  // Requested once the start state exists: a stop also cuts the pauses before it (robots-txt-respect).
  const c1 = new Crawler({ config, viewport: 'desktop', log: (m) => { if (m.startsWith('  + state ')) c1.requestStop(); } });
  const r1 = await c1.run();
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  // What the resume starts from: the timers as the checkpoint on disk has them.
  const before = (JSON.parse(readFileSync(join(r1.runDir, 'checkpoint.json'), 'utf8')) as { graph: Graph }).graph.snapshot.stats;
  const shot = r1.graph.states[0].screenshot;
  assert.ok(shot && before.screenshotSec > 0 && before.checkpointSec > 0, JSON.stringify(before));
  assert.equal(before.screenshotSec, r1.graph.snapshot.stats.screenshotSec);
  const file = join(r1.runDir, shot.path);
  const written = statSync(file).mtimeMs;

  const r2 = await crawl({ config, viewport: 'desktop', resumeDir: r1.runDir, log: () => {} });
  assert.equal(r2.graph.snapshot.status, 'complete');
  assert.equal(r2.graph.states.length, 1);
  // No new state, so no new shot: the time is carried over, not reset, and the file is untouched.
  assert.equal(r2.graph.snapshot.stats.screenshotSec, before.screenshotSec);
  assert.ok(r2.graph.snapshot.stats.checkpointSec > before.checkpointSec);
  assert.deepEqual(r2.graph.states[0].screenshot, shot);
  assert.deepEqual(readdirSync(join(r2.runDir, 'screens')), [`${r2.graph.states[0].id}.webp`]);
  assert.equal(statSync(file).mtimeMs, written);
});

// ---------- AC7: the pause precedes each action ----------

test('AC7: consecutive page requests are at least actionDelayMs apart', async () => {
  const gaps = (hits: Fixture['hits']): number[] => pageHits(hits).slice(1).map((h, i) => h.at - pageHits(hits)[i].at);
  const main = await mainCrawl();
  assert.ok(pageHits(main.hits).length > 20);
  assert.ok(main.hits.every((h) => Number.isFinite(h.at)), 'every hit has a timestamp');
  assert.ok(Math.min(...gaps(main.hits)) >= 250, `smallest gap ${Math.min(...gaps(main.hits))} ms at actionDelayMs 250`);

  // With a pause longer than settle takes on the fixture (about 0.8 s), the gap can only come from
  // the pause itself. It also precedes the very first navigation.
  const slow = await cappedCrawl();
  const pages = pageHits(slow.hits);
  assert.ok(pages.length >= 4, `requests: ${pages.map((h) => h.path)}`);
  assert.ok(Math.min(...gaps(slow.hits)) >= 1100, `smallest gap ${Math.min(...gaps(slow.hits))} ms at actionDelayMs 1100`);
  const first = pages[0].at - Date.parse(slow.graph.snapshot.startedAt);
  assert.ok(first >= 1100, `first request ${first} ms after the snapshot started`);
  // A link click is an action too: the request it caused is as far from the one before it.
  assert.ok(slow.graph.edges.some((e) => e.activated && e.action.type === 'click'));
});

// ---------- AC8: crawl safety ----------

test('AC8: risky controls stay unpressed and only GET reaches the fixture', async () => {
  const r = await mainCrawl();
  const paths = r.hits.map((h) => h.path);
  assert.ok(paths.includes('/pricing') && paths.includes('/tall') && paths.includes('/about-frame'));
  for (const p of ['/deleted', '/signup-done', '/checkout', '/api/mutate']) assert.ok(!paths.includes(p), `${p} was requested`);
  assert.deepEqual(r.hits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the fixture');
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 1, 'the POST behind "Refresh data" was aborted');
  for (const n of ['Delete everything', 'Partner site', 'Get started', 'Checkout']) {
    const edges = r.graph.edges.filter((e) => e.label.includes(n));
    assert.ok(edges.length > 0, `an edge for "${n}"`);
    assert.ok(edges.every((e) => e.activated === false && e.risk && e.to === null), `"${n}" was mapped, never pressed`);
  }
  assert.ok(!r.graph.states.some((s) => ['/deleted', '/signup-done', '/checkout'].includes(s.route)));
  // Typing rules are off by default, so nothing was typed at all.
  assert.ok(!r.graph.edges.some((e) => e.action.type === 'type'));
});

// ---------- AC9: [SEC MOD-5] ----------

test('[SEC MOD-5] under umask 022, screens/ is 0700 and every image is 0600', async () => {
  const r = await mainCrawl();
  const dir = join(r.runDir, 'screens');
  assert.equal(mode(dir), 0o700);
  const files = readdirSync(dir);
  assert.equal(files.length, r.graph.states.length);
  for (const f of files) assert.equal(mode(join(dir, f)), 0o600, f);
  assert.ok(files.every((f) => /^[0-9a-f]{16}\.(webp|png)$/.test(f)), 'no temp file is left behind');
});

// ---------- AC11: [SEC MOD-6] masking fails closed ----------

test('[SEC MOD-6] an invalid maskSelectors entry leaves the state without a screenshot and without a file', async () => {
  const r = await run(cfgFor({ screenshots: { maskSelectors: ['[[['] }, budget: { maxStates: 2, maxDepth: 1, maxActionsPerState: 1 } }));
  assert.equal(r.graph.states.length, 2, 'the crawl went on');
  assert.ok(['complete', 'budget-exhausted'].includes(r.graph.snapshot.status), r.graph.snapshot.status);
  assert.ok(r.graph.states.every((s) => s.screenshot === null));
  assert.ok(!existsSync(join(r.runDir, 'screens')), 'no image, and no directory for one');
  assert.equal(r.log.filter((m) => /no screenshot for [0-9a-f]{16}: .*\[\[\[/.test(m)).length, 2, 'each failure is logged');
  assert.ok(r.graph.snapshot.stats.screenshotSec > 0, 'the failed attempts still took crawl time');
});

test('[SEC MOD-6] a mask selector that is not plain CSS cannot switch the always-on masks off: no image is written', async () => {
  // Each of these is a Playwright selector, not CSS. Joined into one locator, "nav >> a" used to
  // turn the whole mask list into "links inside ...", leaving the password fields in the image.
  for (const entry of ['nav >> a', 'text=Home', 'css=a >> b', '//input']) {
    // Config load refuses these (test/config.test.ts). The capture must hold on its own as well,
    // for a config object that never went through buildConfig.
    assert.throws(() => cfgFor({ screenshots: { maskSelectors: [entry] } }), ConfigError, entry);
    const config = cfgFor({ budget: { maxDepth: 0 } }, 'about');
    config.screenshots.maskSelectors = [entry];
    const r = await run(config);
    assert.equal(r.graph.states.length, 1, entry);
    assert.equal(r.graph.states[0].route, '/about');
    assert.ok(control(r.graph.states[0], 'Password') && control(r.graph.states[0], 'Show password'), 'the page with the password fields');
    // (a) No image at all, so none that shows the password fields; (b) the state says so, with the reason logged.
    assert.equal(r.graph.states[0].screenshot, null, `${entry}: screenshot is null`);
    assert.ok(!existsSync(join(r.runDir, 'screens')), `${entry}: no screens/ directory`);
    assert.deepEqual(readdirSync(r.runDir).sort(), ['checkpoint.json', 'features.json', 'graph.json', 'graph.sqlite', 'quality-facts.json', 'robots.json', 'suggestions.json'], entry);
    const reason = r.log.filter((m) => m.includes(`no screenshot for ${r.graph.states[0].id}`));
    assert.equal(reason.length, 1, `${entry}: one logged reason, got ${JSON.stringify(r.log.filter((m) => m.includes('screenshot')))}`);
    assert.ok(reason[0].includes(JSON.stringify(entry)) && /not plain CSS/.test(reason[0]), reason[0]);
    assert.equal(r.graph.snapshot.status, 'complete', `${entry}: the crawl went on`);
  }
});

test('[SEC MOD-6] notPlainCss refuses Playwright selector syntax and accepts CSS', () => {
  for (const bad of ['nav >> a', 'a>>b', 'text=Home', 'css=a >> b', 'css=a', 'xpath=//a', 'internal:role=button', '//input', '(//input)[1]', '..', '"Home"', "'Home'", '', '   ', ' text = Home', '[title=">> next"]']) {
    assert.equal(typeof notPlainCss(bad), 'string', `refused: ${JSON.stringify(bad)}`);
  }
  for (const good of [...ALWAYS_MASK, 'select', '.secret, #token', 'nav > a', 'input[name="q"]', '[data-x=y]', 'a[href^="https://"]', '#x\\>\\>y', 'html > body:nth-child(2) > form:nth-child(1)', 'o\\:p', ':is(a, b)']) {
    assert.equal(notPlainCss(good), null, `accepted: ${good}`);
  }
});

test('[SEC MOD-6] every selector is its own mask locator: the always-on set is built apart from configured selectors', async () => {
  const dir = join(tmp(), 'screens');
  const { page, calls } = fakePage({ screenshot: () => Promise.resolve(pngHeader(1280, 900)) });
  const typed = [{ doc: 1, selectors: ['#email'] }, { doc: 2, selectors: ['#from-an-older-document'] }];
  await captureState(page, { dir, stateId: 'ffffffffffffffff', pageHeight: 20000, maxHeightPx: 32000, masks: ['.a, .b', 'nav > a', 'input[type=password]'], typed });
  const built = [...new Set(calls.filter((c) => c.startsWith('locator ')).map((c) => c.slice('locator '.length)))];
  // Exactly one locator string per selector, each the selector itself: nothing is joined, so
  // nothing a config adds can change what an always-on selector matches.
  assert.deepEqual(built.sort(), [...ALWAYS_MASK, '.a, .b', 'nav > a', '#email'].map((x) => `css=${x}`).sort());
  for (const always of ALWAYS_MASK) assert.ok(built.includes(`css=${always}`), always);
  for (const sel of built) assert.ok(calls.indexOf(`read ${sel}`) >= 0 && calls.indexOf(`read ${sel}`) < calls.indexOf('screenshot'), `${sel} is resolved before the shot`);
});

test('[SEC MOD-6] framesChanged spots a frame that appeared, left or navigated during the capture', () => {
  const frame = (url: string) => ({ url: () => url });
  const [main, ad, late] = [frame('https://x.test/'), frame('https://ads.test/a'), frame('https://x.test/login-frame')];
  const before = [{ frame: main, url: 'https://x.test/' }, { frame: ad, url: 'https://ads.test/a' }];
  assert.equal(framesChanged(before, [main, ad]), false);
  assert.equal(framesChanged(before, [ad, main]), false, 'order does not matter');
  assert.equal(framesChanged(before, [main, ad, late]), true, 'a frame appeared');
  assert.equal(framesChanged(before, [main]), true, 'a frame left');
  assert.equal(framesChanged(before, [main, late]), true, 'a frame was replaced');
  ad.url = () => 'https://ads.test/b';
  assert.equal(framesChanged(before, [main, ad]), true, 'a frame navigated');
  assert.equal(framesChanged([], []), false);
});

test('[SEC MOD-6] a frame that appears during the capture discards the image', async () => {
  const dir = join(tmp(), 'screens');
  // The masks are built for the frames present before the shot; one that attaches later has none.
  const late = fakePage({
    screenshot: () => Promise.resolve(pngHeader(1280, 20000)),
    frames: (phase, main) => (phase === 'before' ? [main] : [main, { url: () => 'https://x.test/late-login' }]),
  });
  await assert.rejects(captureState(late.page, { dir, stateId: 'eeeeeeeeeeeeeeee', pageHeight: 20000, maxHeightPx: 32000, masks: [] }), /frame set changed/);
  assert.ok(late.calls.includes('screenshot'), 'the image was taken, then thrown away');
  assert.ok(!existsSync(dir), 'nothing was written');
});

const FIELD = [8, 100, 185, 21];
const good = (): Promise<Buffer> => Promise.resolve(pngHeader(1280, 20000));
const shotOf = (page: Page, dir: string, masks: string[] = []) => captureState(page, { dir, stateId: 'abababababababab', pageHeight: 20000, maxHeightPx: 32000, masks });

test('[SEC MOD-6] a frame reloaded at the same URL during the capture discards the image', async () => {
  const dir = join(tmp(), 'screens');
  // Same Frame object, same URL, new document: only the document's timeOrigin tells.
  const reloaded = fakePage({ screenshot: good, read: (phase) => ({ doc: phase === 'before' ? 1 : 2, scroll: [0, 0], rects: [] }) });
  // Triage t-056: the message is the usual one; the class says the page's own document was replaced.
  await assert.rejects(shotOf(reloaded.page, dir), (e: unknown) => e instanceof DocumentReloadedError && /^a masked element or its document changed during the capture$/.test(e.message));
  assert.ok(reloaded.calls.includes('screenshot') && !existsSync(dir), 'taken, then thrown away');
});

test('[SEC MOD-6] a masked element that appears, moves or goes during the capture discards the image', async () => {
  const pw = 'input[type=password]';
  const cases: Record<string, (phase: Phase) => number[][]> = {
    'a field was inserted': (phase) => (phase === 'before' ? [] : [FIELD]),
    'a field moved (layout shift)': (phase) => (phase === 'before' ? [FIELD] : [[8, 140, 185, 21]]),
    'a field was resized': (phase) => (phase === 'before' ? [FIELD] : [[8, 100, 300, 21]]),
    'a field was removed': (phase) => (phase === 'before' ? [FIELD] : []),
    'a second field appeared': (phase) => (phase === 'before' ? [FIELD] : [FIELD, [8, 200, 185, 21]]),
  };
  for (const [name, rects] of Object.entries(cases)) {
    const dir = join(tmp(), 'screens');
    const moved = fakePage({ screenshot: good, read: (phase, sel) => ({ doc: 1, scroll: [0, 0], rects: sel === pw ? rects(phase) : [] }) });
    // t-056: a mask that moved is no reload: the same message, but not a DocumentReloadedError.
    await assert.rejects(shotOf(moved.page, dir), (e: unknown) => !(e instanceof DocumentReloadedError) && /changed during the capture/.test((e as Error).message), name);
    assert.ok(!existsSync(dir), `${name}: nothing was written`);
  }
  // A scroll in between moves everything under the masks, too.
  const dir = join(tmp(), 'screens');
  const scrolled = fakePage({ screenshot: good, read: (phase) => ({ doc: 1, scroll: [0, phase === 'before' ? 0 : 300], rects: [] }) });
  await assert.rejects(shotOf(scrolled.page, dir), (e: unknown) => !(e instanceof DocumentReloadedError) && /changed during the capture/.test((e as Error).message));
  assert.ok(!existsSync(dir));
  // Nothing moved: the same stand-in stores the image, so the refusals above are the check's doing.
  const still = fakePage({ screenshot: good, read: (_phase, sel) => ({ doc: 1, scroll: [0, 40], rects: sel === pw ? [FIELD] : [] }) });
  assert.equal((await shotOf(still.page, dir)).path, 'screens/abababababababab.png');
  assert.deepEqual(readdirSync(dir), ['abababababababab.png']);
  // Every mask locator was read both before and after the shot.
  const at = still.calls.indexOf('screenshot');
  for (const sel of ALWAYS_MASK) {
    assert.ok(still.calls.indexOf(`read css=${sel}`) < at && still.calls.lastIndexOf(`read css=${sel}`) > at, sel);
  }
});

test('[SEC MOD-6] unreachableRoots finds closed shadow roots and everything nested in them', () => {
  const tree: DomNode = {
    nodeId: 1,
    children: [
      { nodeId: 2, shadowRoots: [{ nodeId: 3, shadowRootType: 'open', children: [{ nodeId: 4, shadowRoots: [{ nodeId: 5, shadowRootType: 'closed' }] }] }] },
      { nodeId: 6, shadowRoots: [{ nodeId: 7, shadowRootType: 'closed', children: [
        { nodeId: 8, shadowRoots: [{ nodeId: 9, shadowRootType: 'open' }] },
        // An iframe inside a closed root: its document has its own frame, so it is reachable...
        { nodeId: 10, contentDocument: { nodeId: 11, children: [{ nodeId: 12, shadowRoots: [{ nodeId: 13, shadowRootType: 'open' }, { nodeId: 14, shadowRootType: 'closed' }] }] } },
      ] }] },
      // The browser's own root inside an <input>, and a root of a kind not known today.
      { nodeId: 15, shadowRoots: [{ nodeId: 16, shadowRootType: 'user-agent', children: [{ nodeId: 17 }] }] },
      { nodeId: 18, shadowRoots: [{ nodeId: 19, shadowRootType: 'sealed' }] },
    ],
  };
  assert.deepEqual(unreachableRoots(tree).sort((a, b) => a - b), [5, 7, 9, 14, 19]);
  assert.deepEqual(unreachableRoots({ nodeId: 1 }), []);
});

test('[SEC MOD-6] a field that must be masked inside a closed shadow root stops the capture before the shot', async () => {
  const dir = join(tmp(), 'screens');
  const dom: DomNode = { nodeId: 1, children: [{ nodeId: 2, shadowRoots: [{ nodeId: 7, shadowRootType: 'closed' }] }] };
  const hidden = fakePage({ screenshot: good, dom, hits: (nodeId, sel) => (nodeId === 7 && sel === '[autocomplete~=one-time-code]' ? [9] : []) });
  await assert.rejects(shotOf(hidden.page, dir), /"\[autocomplete~=one-time-code\]" is inside a closed shadow root/);
  assert.ok(!hidden.calls.includes('screenshot') && !existsSync(dir));
  // A configured selector that matches there cannot be applied either.
  const configured = fakePage({ screenshot: good, dom, hits: (_id, sel) => (sel === '.token' ? [9] : []) });
  await assert.rejects(shotOf(configured.page, dir, ['.token']), /"\.token" is inside a closed shadow root/);
  // A closed root with nothing to mask in it is no obstacle.
  const benign = fakePage({ screenshot: good, dom });
  assert.equal((await shotOf(benign.page, dir, ['.token'])).format, 'png');
});

test('[SEC MOD-6] in Chromium: a password in a closed shadow root means no image; in an open root it is masked', async () => {
  // Served from here, not from the shared fixture. Each page puts its content in a shadow root.
  const shadow = (mode: string, html: string): string => `<!doctype html><title>Shadow</title><h1>Shadow</h1><a href="/benign">Other</a><div id="host"></div>
    <script>document.getElementById('host').attachShadow({ mode: '${mode}' }).innerHTML = '${html}';</script>`;
  const pages: Record<string, string> = {
    '/closed': shadow('closed', '<label>Secret <input type="password" value="hunter2"></label>'),
    '/open': shadow('open', '<label>Secret <input type="password" value="hunter2"></label>'),
    '/benign': shadow('closed', '<p class="note">Just text</p><input type="text" value="hello">'),
    '/nested': `<!doctype html><title>Nested</title><h1>Nested</h1><div id="host"></div>
      <script>const outer = document.getElementById('host').attachShadow({ mode: 'closed' }); outer.innerHTML = '<div id="inner"></div>';
      outer.getElementById('inner').attachShadow({ mode: 'open' }).innerHTML = '<input autocomplete="one-time-code" value="123456">';</script>`,
  };
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(pages[req.url ?? ''] ?? '<!doctype html><title>x</title><h1>x</h1>');
  });
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1 });
  try {
    const shoot = async (path: string, masks: string[] = []) => {
      await page.goto(base + path, { waitUntil: 'load' });
      const dir = join(tmp(), 'screens');
      return { dir, shot: captureState(page, { dir, stateId: 'cdcdcdcdcdcdcdcd', pageHeight: VIEW.height, maxHeightPx: 32000, masks }) };
    };
    // Closed root with a password: no selector reaches it, so there is no image at all.
    const closed = await shoot('/closed');
    await assert.rejects(closed.shot, /"input\[type=password\]" is inside a closed shadow root/);
    assert.ok(!existsSync(closed.dir));
    const nested = await shoot('/nested');
    await assert.rejects(nested.shot, /one-time-code\]" is inside a closed shadow root/);
    assert.ok(!existsSync(nested.dir));

    // Open root: the always-on mask reaches the field and covers it.
    const open = await shoot('/open');
    const openShot = await open.shot;
    const box = await page.evaluate(() => {
      const r = document.getElementById('host')!.shadowRoot!.querySelector('input')!.getBoundingClientRect();
      return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] as [number, number];
    });
    assert.deepEqual((await decode(join(open.dir, 'cdcdcdcdcdcdcdcd.webp'), [box])).pixels, [MASK_COLOR]);
    assert.deepEqual([openShot.format, openShot.width, openShot.height], ['webp', VIEW.width, VIEW.height]);

    // Closed root with nothing that must be masked: stored as usual. A configured selector that
    // matches inside it cannot be applied, so that config gets no image.
    const benign = await shoot('/benign');
    assert.equal((await benign.shot).format, 'webp');
    const configured = await shoot('/benign', ['.note']);
    await assert.rejects(configured.shot, /"\.note" is inside a closed shadow root/);
    assert.ok(!existsSync(configured.dir));
  } finally {
    await page.close();
  }

  // The same through a crawl: the state is kept, without a screenshot, and the reason is logged.
  try {
    const log: string[] = [];
    const config = buildConfig({
      target: 'shadow', startUrl: `${base}/closed`, outDir: tmp(),
      budget: { maxStates: 2, maxDepth: 1, timeLimitSec: 120, perRouteCap: 6, maxActionsPerState: 5, maxSelectOptions: 2 },
      politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    });
    const { graph, runDir } = await crawl({ config, viewport: 'desktop', log: (m) => log.push(m) });
    const [closedState, benignState] = [graph.states.find((s) => s.route === '/closed'), graph.states.find((s) => s.route === '/benign')];
    assert.ok(closedState && benignState, graph.states.map((s) => s.route).join());
    assert.equal(closedState.screenshot, null);
    assert.equal(log.filter((m) => m.includes(`no screenshot for ${closedState.id}`) && /closed shadow root/.test(m)).length, 1);
    assert.ok(benignState.screenshot, 'the next state has its image');
    assert.deepEqual(readdirSync(join(runDir, 'screens')), [`${benignState.id}.webp`]);
  } finally {
    await new Promise<void>((res) => server.close(() => res()));
  }
});

test('an invalid signature.ignoreSelectors entry stops the crawl at its start, before any request', async () => {
  // Plain-CSS syntax is checked at config load; whether the browser parses it, as soon as there is a browser.
  assert.throws(() => cfgFor({ signature: { ignoreSelectors: ['nav >> a'] } }), (e: unknown) => e instanceof ConfigError && /signature\.ignoreSelectors must be an array of plain CSS selectors: "nav >> a"/.test(e.message));
  const config = cfgFor({ signature: { ignoreSelectors: ['nav', '[[['] } });
  fx.hits.length = 0;
  await assert.rejects(
    crawl({ config, viewport: 'desktop', log: () => {} }),
    (e: unknown) => e instanceof ConfigError && /signature\.ignoreSelectors: "\[\[\[" is not CSS the browser can parse/.test(e.message),
  );
  assert.deepEqual(fx.hits, [], 'no request was sent');
  assert.deepEqual(readdirSync(config.outDir), [], 'no run directory was created');
});

test('a state that shows an excluded route in a frame is never screenshotted', async () => {
  // /about embeds /about-frame. The rule looks at every frame of the page, whatever its origin.
  const r = await run(cfgFor({ excludeRoutes: ['^/about-frame'], budget: { maxDepth: 0 } }, 'about'));
  assert.deepEqual(r.graph.states.map((s) => [s.route, s.screenshot]), [['/about', null]]);
  assert.ok(!existsSync(join(r.runDir, 'screens')), 'no image file');
  const reason = r.log.filter((m) => m.includes(`no screenshot for ${r.graph.states[0].id}`));
  assert.equal(reason.length, 1);
  assert.match(reason[0], /the frame http:\/\/127\.0\.0\.1:\d+\/about-frame matches excludeRoutes/);
  // A page without that frame keeps its shot under the same config.
  const other = await run(cfgFor({ excludeRoutes: ['^/about-frame'], budget: { maxDepth: 0 } }, 'pricing'));
  assert.ok(other.graph.states[0].screenshot);
});

test('a state on an excluded route is never screenshotted', async () => {
  const r = await run(cfgFor({ excludeRoutes: ['^/about'], budget: { maxDepth: 0 } }, 'about'));
  assert.deepEqual(r.graph.states.map((s) => [s.route, s.screenshot]), [['/about', null]]);
  assert.ok(!existsSync(join(r.runDir, 'screens')), 'no image file');
  assert.equal(r.log.filter((m) => /no screenshot for [0-9a-f]{16}: .*excludeRoutes/.test(m)).length, 1, 'the reason is logged');
  assert.equal(r.graph.snapshot.stats.screenshotSec, 0, 'nothing was captured');
  // The pattern is tested against the pathname, as for links: other routes keep their shot.
  const other = await run(cfgFor({ excludeRoutes: ['^/about'], budget: { maxDepth: 0 } }, 'pricing'));
  assert.ok(other.graph.states[0].screenshot, '/pricing is not excluded');
});

/** The first 33 bytes of a PNG: signature and IHDR. */
function pngHeader(width: number, height: number): Buffer {
  const png = Buffer.alloc(33);
  png.write('\x89PNG\r\n\x1a\n', 0, 'latin1');
  png.writeUInt32BE(13, 8);
  png.write('IHDR', 12, 'latin1');
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  return png;
}

/** What one mask locator reports about its frame and its matches (maskState in src/crawl/screenshot.ts). */
interface MaskRead { doc: number; scroll: number[]; rects: number[][] }
type Phase = 'before' | 'after';

/**
 * A stand-in page: enough of Playwright's surface for captureState, with the calls recorded. The
 * phase is 'before' until page.screenshot() has been called, and 'after' from then on.
 */
function fakePage(over: {
  read?: (phase: Phase, selector: string) => MaskRead | Promise<MaskRead>;
  screenshot?: () => Promise<Buffer>;
  frames?: (phase: Phase, main: object) => object[];
  /** The DOM that DevTools reports, and the node ids a selector matches under an unreachable root. */
  dom?: DomNode;
  hits?: (nodeId: number, selector: string) => number[];
}): { page: Page; calls: string[] } {
  const calls: string[] = [];
  const phase = (): Phase => (calls.includes('screenshot') ? 'after' : 'before');
  const locator = (sel: string) => {
    calls.push(`locator ${sel}`);
    return {
      evaluateAll: async () => {
        calls.push(`read ${sel}`);
        return over.read ? over.read(phase(), sel.replace(/^css=/, '')) : { doc: 1, scroll: [0, 0], rects: [] };
      },
    };
  };
  const main = { locator, url: () => 'https://x.test/' };
  const session = {
    send: async (method: string, params: { nodeId: number; selector: string }) => {
      calls.push(`cdp ${method}`);
      return method === 'DOM.getDocument' ? { root: over.dom ?? { nodeId: 1 } } : { nodeIds: over.hits?.(params.nodeId, params.selector) ?? [] };
    },
    detach: async () => {},
  };
  const page = {
    evaluate: async () => ({ scrollX: 0, scrollY: 0, doc: 1, invalid: [] }),
    mainFrame: () => main,
    frames: () => (over.frames ? over.frames(phase(), main).map((f) => ({ locator, ...f })) : [main]),
    context: () => ({ newCDPSession: async () => session }),
    screenshot: () => { calls.push('screenshot'); return over.screenshot ? over.screenshot() : Promise.resolve(Buffer.alloc(0)); },
    // The capture's guard listens for the renderer dying and the page closing (dead-page triage); this page does neither.
    on: () => {},
    off: () => {},
  } as unknown as Page;
  return { page, calls };
}

test('[SEC MOD-6] a mask locator that throws stops the capture before any image is taken', async () => {
  const dir = join(tmp(), 'screens');
  mkdirSync(dir);
  // An image left by an earlier attempt for the same state must not outlive a failed capture.
  writeFileSync(join(dir, 'aaaaaaaaaaaaaaaa.webp'), 'stale');
  writeFileSync(join(dir, 'aaaaaaaaaaaaaaaa.png'), 'stale');
  writeFileSync(join(dir, 'bbbbbbbbbbbbbbbb.webp'), 'other state');
  const { page, calls } = fakePage({ read: () => Promise.reject(new Error('locator exploded')) });
  await assert.rejects(captureState(page, { dir, stateId: 'aaaaaaaaaaaaaaaa', pageHeight: 900, maxHeightPx: 32000, masks: [] }), /locator exploded/);
  assert.ok(!calls.includes('screenshot'), 'page.screenshot() was never called');
  assert.ok(calls.length >= ALWAYS_MASK.length, 'every selector is resolved on its own first');
  assert.deepEqual(readdirSync(dir), ['bbbbbbbbbbbbbbbb.webp']);
});

test('[SEC MOD-6] an image that cannot be measured is not stored (WebP above its limit comes back empty)', async () => {
  const dir = join(tmp(), 'screens');
  const empty = fakePage({});
  await assert.rejects(captureState(empty.page, { dir, stateId: 'cccccccccccccccc', pageHeight: 900, maxHeightPx: 32000, masks: ['.x'] }), /not a PNG or WebP image/);
  assert.deepEqual(empty.calls.filter((c) => c === 'screenshot').length, 1);
  assert.ok(empty.calls.includes('read css=.x') && empty.calls.includes('read css=input[type=password]'));
  assert.ok(!existsSync(dir), 'nothing was written');
  // A state id that would leave the screens directory is refused before anything is captured.
  const good = fakePage({ screenshot: () => Promise.resolve(pngHeader(1280, 20000)) });
  await assert.rejects(captureState(good.page, { dir, stateId: '../escape', pageHeight: 20000, maxHeightPx: 32000, masks: [] }), /resolves outside/);
  assert.deepEqual(good.calls, []);
  assert.ok(!existsSync(dir) && !existsSync(join(dir, '..', 'escape.png')));
  // The same stand-in with a proper id writes the file, so the refusals above are not its doing.
  const shot = await captureState(good.page, { dir, stateId: 'dddddddddddddddd', pageHeight: 20000, maxHeightPx: 32000, masks: [] });
  assert.deepEqual(shot, { path: 'screens/dddddddddddddddd.png', kind: 'full-page', format: 'png', width: 1280, height: 20000, scrollX: 0, scrollY: 0 });
  assert.deepEqual([readdirSync(dir), mode(dir), mode(join(dir, 'dddddddddddddddd.png'))], [['dddddddddddddddd.png'], 0o700, 0o600]);
});

// ---------- AC12: [SEC MOD-6] capture height cap ----------

test('[SEC MOD-6] a page taller than screenshots.maxHeightPx is clipped, and the crawl continues', async () => {
  const r = await cappedCrawl();
  assert.equal(r.graph.states.length, 2);
  assert.ok(!r.graph.snapshot.stopReason?.startsWith('error'), String(r.graph.snapshot.stopReason));
  const tall = byRoute(r.graph, '/tall');
  assert.ok(tall.pageHeight > 18000);
  assert.deepEqual([tall.screenshot!.format, tall.screenshot!.height, tall.screenshot!.width], ['png', 18000, VIEW.width]);
  // Truncation shows as height < pageHeight; the image itself is 18000 px and intact to its last row.
  const img = await decode(shotFile(r, tall), [[VIEW.width - 4, 17999]]);
  assert.deepEqual([img.width, img.height], [VIEW.width, 18000]);
  assert.equal(img.pixels[0], WHITE);
  const next = r.graph.states.find((s) => s.id !== tall.id)!;
  assert.ok(next.screenshot && next.screenshot.height === next.pageHeight && next.screenshot.format === 'webp', 'the next state has its full shot');
  assert.equal(readdirSync(join(r.runDir, 'screens')).length, 2);
});

// ---------- image size parser ----------

test('imageSize reads PNG and WebP (VP8, VP8L, VP8X) headers and rejects everything else', () => {
  const W = 1280;
  const H = 20000;
  const png = pngHeader(W, H);
  assert.deepEqual(imageSize(png), { format: 'png', width: W, height: H });

  const riff = (chunk: string, body: Buffer): Buffer => {
    const b = Buffer.alloc(20 + Math.max(body.length, 10));
    b.write('RIFF', 0, 'latin1');
    b.writeUInt32LE(b.length - 8, 4);
    b.write('WEBP', 8, 'latin1');
    b.write(chunk, 12, 'latin1');
    b.writeUInt32LE(body.length, 16);
    body.copy(b, 20);
    return b;
  };
  // WebP tops out at 16383 px, so the WebP samples are 1280 x 16383.
  const vp8x = Buffer.alloc(10);
  vp8x.writeUIntLE(W - 1, 4, 3);
  vp8x.writeUIntLE(16383 - 1, 7, 3);
  assert.deepEqual(imageSize(riff('VP8X', vp8x)), { format: 'webp', width: W, height: 16383 });
  const vp8l = Buffer.alloc(10);
  vp8l[0] = 0x2f;
  vp8l.writeUInt32LE((((16383 - 1) << 14) | (W - 1)) >>> 0, 1);
  assert.deepEqual(imageSize(riff('VP8L', vp8l)), { format: 'webp', width: W, height: 16383 });
  const vp8 = Buffer.alloc(10);
  vp8.set([0x9d, 0x01, 0x2a], 3);
  vp8.writeUInt16LE(W, 6);
  vp8.writeUInt16LE(16383, 8);
  assert.deepEqual(imageSize(riff('VP8 ', vp8)), { format: 'webp', width: W, height: 16383 });

  for (const bad of [Buffer.alloc(0), Buffer.from('\xff\xd8\xff\xe0 JFIF and then some padding to pass 30', 'latin1'), png.subarray(0, 20), riff('ALPH', Buffer.alloc(10)), riff('VP8L', Buffer.alloc(10))]) {
    assert.throws(() => imageSize(bad), /not a PNG or WebP image/);
  }
  // A Uint8Array view with an offset is read from its own start.
  const padded = new Uint8Array(png.length + 5);
  padded.set(png, 5);
  assert.deepEqual(imageSize(padded.subarray(5)), { format: 'png', width: W, height: H });
});
