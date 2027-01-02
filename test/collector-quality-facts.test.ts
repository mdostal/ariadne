import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler } from '../src/crawler.ts';
import { checkCommand } from '../src/quality/cli.ts';
import { parseFindingsFile } from '../src/quality/findings.ts';
import {
  AXE_RUN_OPTIONS,
  AXE_VERSION,
  AxeRunError,
  failedAxeAudits,
  parseQualityFactsFile,
  QUALITY_FACTS_FILE,
  QUALITY_SRC,
  QualityFactsStore,
  runInPageAxe,
  safeAxeError,
  sanitizeQualityControlKey,
  summarizeContrast,
  validateRawAxe,
  QualityFactsError,
} from '../src/crawl/quality-facts.ts';
import { probe as referenceProbe, type ProbeArgs } from './fixtures/geometry-probe-reference.ts';
import type { State } from '../src/model.ts';

const COLLECT_SRC = readFileSync(new URL('../src/browser/collect.js', import.meta.url), 'utf8');

let fx: Fixture;
let rootDir: string;

before(async () => {
  fx = await startFixture();
  const baseTmp = process.env.TMPDIR || tmpdir();
  mkdirSync(baseTmp, { recursive: true });
  rootDir = mkdtempSync(join(baseTmp, 'ariadne-qf-'));
});

after(async () => {
  await fx.close();
  rmSync(rootDir, { recursive: true, force: true });
});

function makeConfig(startUrl: string, outDir: string, overrides: Record<string, unknown> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    startUrl,
    outDir,
    viewports: { desktop: { width: 1280, height: 800 } },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 500, navigationTimeoutMs: 10000, maxLoadAvg: 0 },
    budget: { maxStates: 10, maxDepth: 2, maxActionsPerState: 15, timeLimitSec: 120 },
    screenshots: { enabled: true },
    ...overrides,
  });
}

function readQualityFacts(runDir: string) {
  return parseQualityFactsFile(readFileSync(join(runDir, QUALITY_FACTS_FILE), 'utf8'));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

// ---------- Source guard (AC4) ----------

test('AC4 source guard: src/browser/quality.js never scrolls, focuses, clicks, sends keys, or makes network requests', () => {
  const src = readFileSync(new URL('../src/browser/quality.js', import.meta.url), 'utf8');
  const forbidden: [string, RegExp][] = [
    ['scrollTo', /\bscrollTo\s*\(/],
    ['scrollBy', /\bscrollBy\s*\(/],
    ['scrollIntoView', /\bscrollIntoView\s*\(/],
    ['scrollTop assignment', /\.scrollTop\s*=/],
    ['scrollLeft assignment', /\.scrollLeft\s*=/],
    ['toTop helper', /\btoTop\b/],
    ['focus()', /\.focus\s*\(/],
    ['click()', /\.click\s*\(/],
    ['KeyboardEvent', /\bKeyboardEvent\b/],
    ['MouseEvent', /\bMouseEvent\b/],
    ['dispatchEvent', /\bdispatchEvent\s*\(/],
    ['fetch()', /\bfetch\s*\(/],
    ['XMLHttpRequest', /\bXMLHttpRequest\b/],
    ['sendBeacon', /\bsendBeacon\b/],
    ['window.open', /\bwindow\.open\s*\(/],
    ['location.assign/replace', /\blocation\.(assign|replace)\s*\(/],
    ['history.pushState/replaceState', /\bhistory\.(pushState|replaceState)\s*\(/],
  ];
  for (const [label, re] of forbidden) {
    assert.equal(re.test(src), false, `src/browser/quality.js must not use ${label}`);
  }
});

// ---------- Contract Q2 version rule & store ----------

test('Contract Q2: parser refuses unknown schema/kind, tolerates future optional fields, and writes atomically (0600)', () => {
  const valid = {
    schema: 1,
    kind: 'ariadne-quality-facts',
    run: 'snap-1',
    crawler: '0.2.0',
    futureRootField: 'ok',
    states: {
      s1: {
        scroll: { x: 0, y: 0 },
        doc: { scrollWidth: 1280, clientWidth: 1280, scrollHeight: 900 },
        controls: {
          'button|Save|0': {
            visible: { x: 10, y: 20, width: 80, height: 32 },
            onTop: true,
            display: 'other',
            inTextBlock: false,
            label: null,
            position: 'static',
            fontSizePx: 14,
            tabindex: null,
            futureControlField: 123,
          },
        },
        clipped: [{ box: { x: 0, y: 0, width: 50, height: 20 }, axis: 'x', truncation: 'ellipsis', hasTitle: false, inScroller: false, futureClip: true }],
        firstH1: { x: 10, y: 10, width: 200, height: 32 },
        ms: { facts: 5.2, axe: 80.1 },
        futureStateField: true,
      },
    },
  };
  const parsed = parseQualityFactsFile(JSON.stringify(valid));
  assert.equal(parsed.schema, 1);
  assert.equal(parsed.kind, 'ariadne-quality-facts');
  assert.equal(parsed.states.s1.controls['button|Save|0'].fontSizePx, 14);

  assert.throws(() => parseQualityFactsFile(JSON.stringify({ ...valid, schema: 2 })), QualityFactsError);
  assert.throws(() => parseQualityFactsFile(JSON.stringify({ ...valid, schema: '1' })), QualityFactsError);
  assert.throws(() => parseQualityFactsFile(JSON.stringify({ ...valid, kind: 'wrong-kind' })), QualityFactsError);
  // ms.axe is null when axe was off or skipped (review m3); anything else non-numeric is refused.
  const axeOff = structuredClone(valid);
  (axeOff.states.s1.ms as { axe: number | null }).axe = null;
  assert.equal(parseQualityFactsFile(JSON.stringify(axeOff)).states.s1.ms.axe, null);
  (axeOff.states.s1.ms as { axe: unknown }).axe = 'x';
  assert.throws(() => parseQualityFactsFile(JSON.stringify(axeOff)), QualityFactsError);
  // tells (PANT-4994) is optional; when present every tell and easeVars are validated.
  assert.equal(parsed.states.s1.tells, undefined);
  const none = { count: 0, boxes: [] };
  const tells = {
    eyebrow: { count: 1, boxes: [{ x: 1, y: 2, width: 3, height: 4 }] }, gradientText: none, sideTab: none, transitionAll: none,
    easeIn: none, monoLabel: none, nestedCard: none, easeVars: { undefinedNames: ['--ease-out-quint'], sheetsUnread: 1 },
  };
  const withTells = structuredClone(valid) as typeof valid & { states: { s1: { tells?: unknown } } };
  withTells.states.s1.tells = tells;
  assert.deepEqual(parseQualityFactsFile(JSON.stringify(withTells)).states.s1.tells, tells);
  for (const bad of [{ ...tells, sideTab: { count: 1 } }, { ...tells, easeVars: { undefinedNames: ['color: red'], sheetsUnread: 0 } }, { ...tells, nestedCard: undefined }]) {
    withTells.states.s1.tells = bad;
    assert.throws(() => parseQualityFactsFile(JSON.stringify(withTells)), QualityFactsError);
  }

  const dir = mkdtempSync(join(rootDir, 'q2-store-'));
  const store = new QualityFactsStore();
  store.set('s1', parsed.states.s1);
  store.writeAtomic(dir, 'snap-1', '0.2.0');
  const file = join(dir, QUALITY_FACTS_FILE);
  assert.ok(existsSync(file));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const reloaded = QualityFactsStore.loadIfExists(dir, 'snap-1');
  assert.ok(reloaded !== null);
  assert.equal(reloaded!.size, 1);
  assert.deepEqual(reloaded!.get('s1'), parsed.states.s1);
});

// ---------- AC1, AC2, AC3, AC8: default on vs off + traffic identity + SQLite parity + cost ----------

test('AC1+AC2+AC3+AC8: default crawl fills Q2, v2 fields, SQLite parity, zero audits/, identical request log vs off, and measures cost', async (t) => {
  const dirOn = mkdtempSync(join(rootDir, 'crawl-on-'));
  const dirOff = mkdtempSync(join(rootDir, 'crawl-off-'));

  fx.hits.length = 0;
  const crawlOn = new Crawler({ config: makeConfig(fx.v2Url, dirOn, { quality: { facts: true, axe: true } }), viewport: 'desktop', log: () => {} });
  const { runDir: runOn, graph: graphOn } = await crawlOn.run();
  const hitsOn = fx.hits.map((h) => `${h.method} ${h.path}${h.search}`);

  fx.hits.length = 0;
  const crawlOff = new Crawler({ config: makeConfig(fx.v2Url, dirOff, { quality: { facts: false, axe: false } }), viewport: 'desktop', log: () => {} });
  const { runDir: runOff, graph: graphOff } = await crawlOff.run();
  const hitsOff = fx.hits.map((h) => `${h.method} ${h.path}${h.search}`);

  // AC3: identical request log (same method, URL path and order of requests)
  assert.deepEqual(hitsOn, hitsOff, 'request logs with quality on vs off must be identical');
  assert.ok(hitsOn.length > 0);
  assert.ok(hitsOn.every((h) => h.startsWith('GET ')), 'only GET requests reached fixture');

  // Off crawl leaves Q2 absent and v2 quality fields null
  assert.equal(existsSync(join(runOff, QUALITY_FACTS_FILE)), false, 'off crawl must not write quality-facts.json');
  assert.equal(graphOff.snapshot.stats.styleSec, null);
  assert.equal(graphOff.snapshot.stats.auditSec, null);
  for (const s of graphOff.states) {
    assert.equal(s.styles, null);
    assert.equal(s.contrastSamples, null);
    assert.equal(s.audits, null);
  }

  // AC1: quality-facts.json beside graph.json
  const qfPath = join(runOn, QUALITY_FACTS_FILE);
  assert.ok(existsSync(qfPath), 'quality-facts.json must exist beside graph.json');
  const qf = readQualityFacts(runOn);
  assert.equal(qf.schema, 1);
  assert.equal(qf.kind, 'ariadne-quality-facts');
  assert.equal(qf.run, graphOn.snapshot.id);
  assert.equal(qf.crawler, graphOn.snapshot.ariadneVersion);

  // AC2: no audits/ folder written
  assert.equal(existsSync(join(runOn, 'audits')), false, 'no audits/ folder may be written');
  assert.equal(typeof graphOn.snapshot.stats.styleSec, 'number');
  assert.equal(typeof graphOn.snapshot.stats.auditSec, 'number');
  assert.ok(graphOn.snapshot.stats.styleSec! >= 0);
  assert.ok(graphOn.snapshot.stats.auditSec! >= 0);

  // Check every state in graphOn & SQLite parity
  const db = new DatabaseSync(join(runOn, 'graph.sqlite'), { readOnly: true });
  try {
    const factsMs: number[] = [];
    const axeMs: number[] = [];
    const combinedMs: number[] = [];

    for (const s of graphOn.states) {
      const sf = qf.states[s.id];
      assert.ok(sf, `quality-facts.json must contain state ${s.id}`);
      assert.equal(typeof sf.scroll.x, 'number');
      assert.equal(typeof sf.scroll.y, 'number');
      assert.ok(sf.doc.clientWidth > 0 && sf.doc.scrollHeight > 0);
      assert.equal(typeof sf.ms.facts, 'number');
      assert.equal(typeof sf.ms.axe, 'number');
      factsMs.push(sf.ms.facts);
      axeMs.push(sf.ms.axe!);
      combinedMs.push(sf.ms.facts + sf.ms.axe!);

      // Every stored control has per-control facts
      for (const c of s.controls) {
        const cf = sf.controls[sanitizeQualityControlKey(c.key)];
        assert.ok(cf, `state ${s.id} control ${c.key} missing from quality-facts.json`);
        assert.ok(['inline', 'block', 'other'].includes(cf.display));
        assert.equal(typeof cf.inTextBlock, 'boolean');
        assert.ok(['static', 'fixed', 'sticky', 'other'].includes(cf.position));
        assert.equal(typeof cf.fontSizePx, 'number');
      }

      // AC2: State.styles, State.contrastSamples, State.audits
      assert.ok(s.styles !== null && s.styles.sampled > 0, `state ${s.id} styles`);
      assert.ok(Array.isArray(s.contrastSamples), `state ${s.id} contrastSamples`);
      assert.ok(s.audits !== null, `state ${s.id} audits`);
      assert.equal(s.audits!.engines.ibm, null, 'IBM must not run');
      const axe = s.audits!.engines.axe;
      assert.ok(axe !== null, `state ${s.id} axe`);
      assert.equal(axe!.engine, 'axe');
      assert.equal(axe!.version, AXE_VERSION, 'axe version is the bundled axe-core version');
      assert.equal(axe!.rawPath, null, 'rawPath must be null');
      assert.equal(axe!.error, null, `axe error on ${s.id}: ${axe!.error}`);
      assert.ok(s.audits!.contrast !== null, `state ${s.id} audits.contrast`);

      // SQLite parity
      const row = db.prepare(
        'SELECT styles_json, contrast_samples_json, audits_json FROM states WHERE snapshot_id = ? AND id = ?',
      ).get(graphOn.snapshot.id, s.id) as {
        styles_json: string | null;
        contrast_samples_json: string | null;
        audits_json: string | null;
      };
      assert.deepEqual(row.styles_json ? JSON.parse(row.styles_json) : null, s.styles);
      assert.deepEqual(row.contrast_samples_json ? JSON.parse(row.contrast_samples_json) : null, s.contrastSamples);
      assert.deepEqual(row.audits_json ? JSON.parse(row.audits_json) : null, s.audits);
    }

    // AC8: record cost metrics
    factsMs.sort((a, b) => a - b);
    axeMs.sort((a, b) => a - b);
    combinedMs.sort((a, b) => a - b);
    const bytesOn = statSync(join(runOn, 'graph.json')).size;
    const bytesOff = statSync(join(runOff, 'graph.json')).size;
    const bytesQf = statSync(qfPath).size;
    const n = graphOn.states.length;
    const addedBytesPerState = Math.round((bytesOn - bytesOff) / n);
    const qfBytesPerState = Math.round(bytesQf / n);
    const p95CombinedSec = percentile(combinedMs, 95) / 1000;
    t.diagnostic(
      `fixture /v2/ (${n} states): facts p50=${percentile(factsMs, 50).toFixed(1)}ms p95=${percentile(factsMs, 95).toFixed(1)}ms | ` +
      `axe p50=${percentile(axeMs, 50).toFixed(1)}ms p95=${percentile(axeMs, 95).toFixed(1)}ms | ` +
      `combined p50=${percentile(combinedMs, 50).toFixed(1)}ms p95=${percentile(combinedMs, 95).toFixed(1)}ms | ` +
      `graph.json on=${bytesOn}B off=${bytesOff}B (+${addedBytesPerState}B/state) | quality-facts.json=${bytesQf}B (${qfBytesPerState}B/state)`,
    );
    assert.ok(p95CombinedSec <= 1.0, `p95 facts+axe ${p95CombinedSec.toFixed(3)}s exceeded 1.0s stop limit`);
  } finally {
    db.close();
  }
});

// ---------- AC3 + AC4: zero requests & zero page mutation on scrolled + focused page ----------

test('AC3+AC4: facts and axe steps make zero requests and leave URL, scroll, inner scroll, activeElement, and screenshot byte-identical', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(`${fx.url}v2/quality/controls`, { waitUntil: 'networkidle' });

    // Create a non-zero page scroll, two scrolled inner containers (x and y), and a focused control
    await page.evaluate(() => {
      document.body.style.minHeight = '1600px';
      const v = document.createElement('div');
      v.id = 'qf-vscroller';
      v.style.cssText = 'height: 60px; width: 200px; overflow-y: auto;';
      v.innerHTML = '<div style="height: 300px">tall content</div>';
      document.querySelector('main')!.appendChild(v);
      window.scrollTo(0, 120);
      const scroller = document.querySelector('.qf-scroller') as HTMLElement;
      if (scroller) scroller.scrollLeft = 60;
      v.scrollTop = 40;
      const btn = document.getElementById('tab-btn') as HTMLElement;
      if (btn) btn.focus();
    });

    // Every element's scroll offsets (every scroll container on the page, not just .qf-scroller).
    const snapshotState = () =>
      page.evaluate(() => ({
        href: window.location.href,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        containers: Array.from(document.querySelectorAll('*')).map((el, i) => `${i}:${el.scrollLeft},${el.scrollTop}`),
        activeId: (document.activeElement as HTMLElement)?.id ?? '',
      }));

    const beforeState = await snapshotState();
    assert.equal(beforeState.scrollY, 120);
    const scrolled = beforeState.containers.filter((c) => !c.endsWith(':0,0'));
    assert.ok(scrolled.length >= 3, `html plus two inner containers are scrolled: ${scrolled.join(' ')}`);
    assert.equal(beforeState.activeId, 'tab-btn');

    const shotBefore = await page.screenshot({ fullPage: true, animations: 'disabled' });

    const requestsDuring: string[] = [];
    const onReq = (req: { url(): string }) => requestsDuring.push(req.url());
    page.on('request', onReq);
    try {
      const opts = { ignoreSelectors: [], quality: { facts: true, styles: true } };
      const qOut = (await page.evaluate(`(${COLLECT_SRC})(${JSON.stringify(opts)}, (${QUALITY_SRC})())`)) as {
        page: { styles: unknown };
        facts: { scroll: { x: number; y: number } };
      };
      assert.equal(qOut.facts.scroll.y, 120, 'facts recorded actual scrollY without resetting scroll');
      const axeOut = await runInPageAxe(page, COLLECT_SRC);
      assert.equal(axeOut.audits.engines.axe?.rawPath, null);
    } finally {
      page.off('request', onReq);
    }

    assert.deepEqual(requestsDuring, [], 'zero network requests may start during facts or axe steps');
    const afterState = await snapshotState();
    assert.deepEqual(afterState, beforeState, 'URL, window scroll, every scroll container, and activeElement must be unchanged');
    assert.equal(await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe), 'undefined', 'axe is never left on the page main world');

    const shotAfter = await page.screenshot({ fullPage: true, animations: 'disabled' });
    assert.equal(Buffer.compare(shotBefore, shotAfter), 0, 'screenshot bytes before and after must be identical');
  } finally {
    await browser.close();
  }
});

// ---------- AC6: overlap and target lessons ----------

test('AC6: per-control facts capture drawer, scroller clipping, modal cover, fixed FAB, inline link, labelled checkboxes, tabindex, and firstH1', async () => {
  const dir = mkdtempSync(join(rootDir, 'controls-'));
  const crawler = new Crawler({
    config: makeConfig(`${fx.url}v2/quality/controls`, dir, { budget: { maxStates: 1, maxDepth: 0, maxActionsPerState: 1, timeLimitSec: 60 } }),
    viewport: 'desktop',
    log: () => {},
  });
  const { runDir, graph } = await crawler.run();
  const qf = readQualityFacts(runDir);
  const st = graph.states[0];
  const sf = qf.states[st.id];
  assert.ok(sf);
  assert.ok(sf.firstH1 !== null && sf.firstH1.width > 0 && sf.firstH1.height > 0, 'firstH1 captured');

  const byName = (name: string) => {
    const c = st.controls.find((x) => x.name === name);
    assert.ok(c, `control "${name}" not found in state controls`);
    const fact = sf.controls[c.key];
    assert.ok(fact, `fact for "${name}" (${c.key}) missing`);
    return { control: c, fact };
  };

  // Off-canvas drawer hidden by transform
  const drawer = byName('Drawer Action');
  assert.ok(drawer.fact.visible === null || drawer.fact.onTop === false, `drawer control must not be visible/onTop: ${JSON.stringify(drawer.fact)}`);

  // Inner horizontal scroller: visible, partially clipped, and offscreen items
  const scrollVis = byName('Visible Tab');
  assert.ok(scrollVis.fact.visible !== null && scrollVis.fact.onTop === true, JSON.stringify(scrollVis.fact));
  const scrollPart = byName('Partial Tab');
  assert.ok(scrollPart.fact.visible !== null, JSON.stringify(scrollPart.fact));
  assert.ok(scrollPart.fact.visible!.width < scrollPart.control.box.width, `partial tab visible width (${scrollPart.fact.visible!.width}) must be clipped below raw width (${scrollPart.control.box.width})`);
  const scrollOff = byName('Offscreen Tab');
  assert.equal(scrollOff.fact.visible, null, `offscreen scroller item must have visible: null, got ${JSON.stringify(scrollOff.fact)}`);

  // Modal over content
  const underModal = byName('Under Modal');
  assert.equal(underModal.fact.onTop, false, `button under modal must have onTop: false, got ${JSON.stringify(underModal.fact)}`);
  const modalBtn = byName('Modal Action');
  assert.equal(modalBtn.fact.onTop, true, `modal button must have onTop: true, got ${JSON.stringify(modalBtn.fact)}`);

  // Fixed floating button
  const fab = byName('Help');
  assert.equal(fab.fact.position, 'fixed');

  // Inline link inside a sentence
  const inline = byName('policy details');
  assert.equal(inline.fact.display, 'inline');
  assert.equal(inline.fact.inTextBlock, true);

  // Native checkboxes with clickable labels (wrapping and for=)
  const wrapCb = byName('Remember me');
  assert.ok(wrapCb.fact.label !== null && wrapCb.fact.label.box.width > 0 && wrapCb.fact.label.box.height > 0, JSON.stringify(wrapCb.fact));
  const forCb = byName('Email alerts');
  assert.ok(forCb.fact.label !== null && forCb.fact.label.box.width > 0 && forCb.fact.label.box.height > 0, JSON.stringify(forCb.fact));

  // tabindex & fontSizePx
  const tabBtn = byName('Small Label');
  assert.equal(tabBtn.fact.tabindex, 0);
  assert.equal(tabBtn.fact.fontSizePx, 12);
});

// ---------- AC5: check-10 clipped-text lessons ----------

test('AC5: clipped-text facts capture overflow hidden/clip axes, ellipsis with/without title, line-clamp, carousel inScroller, and ignore sr-only', async () => {
  const dir = mkdtempSync(join(rootDir, 'clipped-'));
  const crawler = new Crawler({
    config: makeConfig(`${fx.url}v2/quality/clipped`, dir, { budget: { maxStates: 1, maxDepth: 0, maxActionsPerState: 1, timeLimitSec: 60 } }),
    viewport: 'desktop',
    log: () => {},
  });
  const { runDir, graph } = await crawler.run();
  const qf = readQualityFacts(runDir);
  const sf = qf.states[graph.states[0].id];
  assert.ok(sf);
  const clips = sf.clipped;

  assert.ok(clips.some((c) => c.axis === 'x' && c.truncation === 'none' && !c.hasTitle && !c.inScroller), `missing overflow-x hidden: ${JSON.stringify(clips)}`);
  assert.ok(clips.some((c) => c.axis === 'y' && c.truncation === 'none' && !c.hasTitle && !c.inScroller), `missing overflow-y clip: ${JSON.stringify(clips)}`);
  assert.ok(clips.some((c) => c.truncation === 'ellipsis' && c.hasTitle && !c.inScroller), `missing titled ellipsis: ${JSON.stringify(clips)}`);
  assert.ok(clips.some((c) => c.truncation === 'ellipsis' && !c.hasTitle && !c.inScroller), `missing untitled ellipsis: ${JSON.stringify(clips)}`);
  assert.ok(clips.some((c) => c.truncation === 'line-clamp' && !c.inScroller), `missing line-clamp: ${JSON.stringify(clips)}`);
  assert.ok(clips.some((c) => c.inScroller === true), `missing carousel inScroller: ${JSON.stringify(clips)}`);
  assert.equal(clips.some((c) => c.box.width <= 2 && c.box.height <= 2), false, `.sr-only element must not appear in clipped: ${JSON.stringify(clips)}`);
});

// ---------- PANT-4994: generated-page tells ----------

test('PANT-4994: tell facts count each tell on /v2/quality/tells and no near miss, and ariadne check turns them into findings', async () => {
  const dir = mkdtempSync(join(rootDir, 'tells-'));
  const crawler = new Crawler({
    config: makeConfig(`${fx.url}v2/quality/tells`, dir, { budget: { maxStates: 1, maxDepth: 0, maxActionsPerState: 1, timeLimitSec: 60 } }),
    viewport: 'desktop',
    log: () => {},
  });
  const { runDir, graph } = await crawler.run();
  const t = readQualityFacts(runDir).states[graph.states[0].id]?.tells;
  assert.ok(t, 'state facts carry tells');
  const counts = Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'easeVars').map(([k, v]) => [k, (v as { count: number }).count]));
  assert.deepEqual(counts, { eyebrow: 1, gradientText: 1, sideTab: 2, transitionAll: 2, easeIn: 1, monoLabel: 1, nestedCard: 1 });
  assert.deepEqual(t.easeVars, { undefinedNames: ['--ease-out-quint'], sheetsUnread: 0 });
  for (const v of Object.values(t)) if ('boxes' in v) assert.equal(v.boxes.length, v.count);
  // No page text in the tells: only numbers, boxes and the --ease-* name.
  const raw = JSON.stringify(t);
  for (const word of ['New release', 'Gradient', 'Status', 'card']) assert.equal(raw.includes(word), false, word);

  const [log, error] = [console.log, console.error];
  console.log = () => {};
  console.error = () => {};
  let code: number;
  try {
    code = checkCommand([runDir]);
  } finally {
    console.log = log;
    console.error = error;
  }
  assert.equal(code, 0);
  const findings = parseFindingsFile(readFileSync(join(runDir, 'findings.json'), 'utf8')).findings;
  const checks = new Set(findings.map((f) => f.check));
  for (const c of ['eyebrow', 'gradient-text', 'side-tab', 'transition-all', 'ease-in', 'undefined-ease-var', 'mono-label', 'nested-card']) {
    assert.ok(checks.has(c as never), `missing ${c}: ${[...checks].join(', ')}`);
  }
});

// ---------- AC7: moved probe() rules at scroll 0 ----------

test('AC7: quality.js probe() runs check 2 (targets), check 9 (overlaps), and check 10 (clipped) at scroll 0 without resetting scroll', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(`${fx.url}v2/quality/probe-parity`, { waitUntil: 'networkidle' });

    type ProbeOut = { problems: string[]; notes: string[]; broken: string | null };
    const runProbe = (args: Record<string, unknown>) =>
      page.evaluate(`(${QUALITY_SRC})().probe(${JSON.stringify(args)})`) as Promise<ProbeOut>;

    // Check 2: tiny button caught; inline link uses inlineMin and labelled checkbox uses label box (>=44px)
    const c2 = await runProbe({ check: 2, targetMin: 44, gapMin: 8, inlineMin: 16, equivalent: [] });
    assert.equal(c2.broken, null);
    assert.ok(c2.problems.some((p) => p.includes('button.pp-small')), JSON.stringify(c2));
    assert.equal(c2.problems.some((p) => p.includes('inline link')), false, 'inline link must use inlineMin');
    assert.equal(c2.problems.some((p) => p.includes('label.pp-label')), false, 'labelled checkbox must use 44px label box');
    assert.ok(c2.problems.some((p) => / input \d/.test(p) || p.includes('; input ') || p.includes(': input ')), `a bare 13px checkbox is under the minimum: ${JSON.stringify(c2)}`);
    assert.ok(c2.problems.some((p) => p.includes('button.pp-tab and button.pp-tab 2px apart')), `tabs 2px apart in a scroller: ${JSON.stringify(c2)}`);

    // Check 9: overlapping Alpha / Beta buttons caught
    const c9 = await runProbe({ check: 9 });
    assert.equal(c9.broken, null);
    assert.ok(
      c9.problems.some((p) => p.includes('#pp-ov-a') && p.includes('#pp-ov-b')),
      JSON.stringify(c9),
    );

    // Check 10: matches geometry-probe.ts (flags overflow-hidden, untitled ellipsis, and vertical clamp)
    const c10 = await runProbe({ check: 10, touch: false });
    assert.equal(c10.broken, null);
    assert.ok(c10.problems.some((p) => p.includes('#pp-clip')), JSON.stringify(c10));
    assert.ok(c10.problems.some((p) => p.includes('#pp-ellip')), JSON.stringify(c10));
    assert.ok(c10.problems.some((p) => p.includes('#pp-clamp')), JSON.stringify(c10));

    // Verify probe() does NOT reset scroll when page is already scrolled
    await page.evaluate(() => {
      document.body.style.minHeight = '1600px';
      window.scrollTo(0, 90);
    });
    await runProbe({ check: 2, targetMin: 44, gapMin: 8, inlineMin: 24, equivalent: [] });
    const scrollAfter = await page.evaluate(() => window.scrollY);
    assert.equal(scrollAfter, 90, 'probe() must never reset window.scrollY');
  } finally {
    await browser.close();
  }
});

// ---------- AC1: atomic checkpoint and --resume preservation ----------

test('AC1 --resume: quality-facts.json is checkpointed atomically and --resume preserves earlier states', async () => {
  const outDir = mkdtempSync(join(rootDir, 'resume-'));
  const cfg = makeConfig(fx.v2Url, outDir, {
    budget: { maxStates: 6, maxDepth: 2, maxActionsPerState: 15, timeLimitSec: 90 },
  });
  let added = 0;
  const c1 = new Crawler({
    config: cfg,
    viewport: 'desktop',
    log: (m) => {
      if (m.startsWith('  + state ')) {
        added += 1;
        if (added >= 2) c1.requestStop();
      }
    },
  });
  const first = await c1.run();
  const qf1 = readQualityFacts(first.runDir);
  const firstIds = Object.keys(qf1.states);
  assert.equal(firstIds.length, first.graph.states.length);
  assert.ok(firstIds.length >= 2);

  const resumed = await new Crawler({ config: cfg, viewport: 'desktop', resumeDir: first.runDir, log: () => {} }).run();
  const qf2 = readQualityFacts(resumed.runDir);
  assert.ok(resumed.graph.states.length > first.graph.states.length, 'resume discovered additional states');
  assert.equal(Object.keys(qf2.states).length, resumed.graph.states.length);

  for (const id of firstIds) {
    assert.deepEqual(qf2.states[id], qf1.states[id], `resumed quality-facts.json must preserve state ${id} verbatim`);
  }
});

// ---------- AC9 [SEC]: zero text, input value, cookie, storage, email, or query leakage ----------

test('AC9 [SEC]: quality-facts.json and the three State fields leak no page text, input value, cookie, storage, email, or query string', async () => {
  const dir = mkdtempSync(join(rootDir, 'sec-'));
  const crawler = new Crawler({
    config: makeConfig(`${fx.url}v2/quality/sec?token=query-secret-666`, dir, {
      budget: { maxStates: 1, maxDepth: 0, maxActionsPerState: 1, timeLimitSec: 60 },
    }),
    viewport: 'desktop',
    log: () => {},
  });
  const { runDir, graph } = await crawler.run();
  const st: State = graph.states[0];
  const qfRaw = readFileSync(join(runDir, QUALITY_FACTS_FILE), 'utf8');
  const qf = parseQualityFactsFile(qfRaw);

  // Confirm the page actually triggered clipped text, contrast failure, and incomplete gradient contrast
  assert.ok(qf.states[st.id].clipped.length >= 1, 'account menu ellipsis should produce a clipped entry');
  assert.ok(st.audits !== null && st.audits.contrast !== null && st.audits.contrast.wcag2Failures >= 1, 'low-contrast account email should trigger contrast failure');
  assert.ok(st.contrastSamples !== null && st.contrastSamples.some((c) => c.bg === ''), 'gradient text should produce an incomplete contrastSample with bg: ""');
  assert.equal(st.audits!.engines.axe?.rawPath, null);
  assert.equal(existsSync(join(runDir, 'audits')), false, 'no audits/ folder may be written');

  // The sign-in address as a control's accessible name, and a URL with a query as a link's name:
  // both are stored controls, so their facts exist, under redacted keys.
  const emailBtn = st.controls.find((c) => c.role === 'button' && c.name.includes('@'));
  const urlLink = st.controls.find((c) => c.role === 'link' && c.name.includes('?token='));
  assert.ok(emailBtn && urlLink, 'the e-mail button and the URL link are stored controls');
  for (const c of [emailBtn!, urlLink!]) {
    const k = sanitizeQualityControlKey(c.key);
    assert.notEqual(k, c.key, `key ${k} is redacted`);
    assert.match(k, /<redacted:[0-9a-f]{8}>/);
    assert.ok(qf.states[st.id].controls[k], `facts are found under the redacted key ${k}`);
  }
  assert.ok(
    st.contrastSamples!.some((c) => c.controlKey !== null && c.controlKey.includes('<redacted:')),
    `a low-contrast control with an e-mail or query in its name keeps a redacted controlKey: ${JSON.stringify(st.contrastSamples)}`,
  );
  // Every stored control's facts are found under sanitizeQualityControlKey(c.key).
  for (const c of st.controls) assert.ok(qf.states[st.id].controls[sanitizeQualityControlKey(c.key)], c.key);

  const surface = JSON.stringify({
    qf,
    styles: st.styles,
    contrastSamples: st.contrastSamples,
    audits: st.audits,
  });
  // The written file itself, byte for byte, too.
  assert.equal(qfRaw.includes('alice'), false, 'quality-facts.json bytes hold no part of the sign-in address');
  assert.equal(qfRaw.includes('query-secret-666'), false, 'quality-facts.json bytes hold no query text');

  const secrets = [
    'alice+clerk_test@example.com',
    'alice+clerk_test',
    'secret-input-val-42',
    'cookie-secret-999',
    'local-secret-888',
    'session-secret-777',
    'query-secret-666',
    'Account security fixture',
    'Gradient background status label',
  ];
  for (const secret of secrets) {
    assert.equal(surface.includes(secret), false, `secret "${secret}" leaked into quality facts or v2 audit fields`);
  }
});

// ---------- Review round 1: B1 + M3 (zero requests, no iframe waits) ----------

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function runFactsAndAxe(page: import('playwright').Page) {
  const opts = { ignoreSelectors: [], quality: { facts: true, styles: true } };
  await page.evaluate(`(${COLLECT_SRC})(${JSON.stringify(opts)}, (${QUALITY_SRC})())`);
  return runInPageAxe(page, COLLECT_SRC);
}

test('B1/AC3: axe runs with preload and iframes off, and a cross-origin stylesheet is never fetched by the facts or axe step', async () => {
  assert.equal(AXE_RUN_OPTIONS.preload, false);
  assert.equal(AXE_RUN_OPTIONS.iframes, false);
  const hitsB: string[] = [];
  const serverB = createServer((req, res) => {
    hitsB.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'text/css', 'access-control-allow-origin': '*' });
    res.end('body { color: #222; } .faint { color: #c8c8c8; } @media (orientation: portrait) { body { transform: rotate(90deg); } }');
  });
  const portB = await listen(serverB);
  const serverA = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="en"><head><title>xo</title><link rel="stylesheet" href="http://127.0.0.1:${portB}/x.css"></head>
      <body><main><h1>Cross-origin sheet</h1><p class="faint">Faint text</p><button type="button">Go</button></main></body></html>`);
  });
  const portA = await listen(serverA);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await page.goto(`http://127.0.0.1:${portA}/`, { waitUntil: 'networkidle' });
    assert.deepEqual(hitsB, ['GET /x.css'], 'the page itself loaded the sheet once');
    hitsB.length = 0;
    const requests: string[] = [];
    const onReq = (r: { url(): string }) => requests.push(r.url());
    page.on('request', onReq);
    let out;
    try {
      out = await runFactsAndAxe(page);
    } finally {
      page.off('request', onReq);
    }
    assert.deepEqual(hitsB, [], 'zero requests reached the cross-origin stylesheet server during facts + axe');
    assert.deepEqual(requests, [], 'zero page requests during facts + axe');
    assert.equal(out.audits.engines.axe?.error, null);
    assert.ok(out.audits.contrast!.wcag2Failures >= 1, 'the cross-origin sheet styles were still seen by axe (computed style, not a fetch)');
  } finally {
    await browser.close();
    await closeServer(serverA);
    await closeServer(serverB);
  }
});

test('M3/AC3: a page with same- and cross-origin iframes costs axe no frame waits and zero requests', async () => {
  const hitsB: string[] = [];
  const serverB = createServer((req, res) => {
    hitsB.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html lang="en"><title>b</title><body><p>Cross-origin frame</p></body></html>');
  });
  const portB = await listen(serverB);
  const hitsA: string[] = [];
  const serverA = createServer((req, res) => {
    hitsA.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    // The same-origin frame counts every message posted to it (axe's frame ping is a postMessage).
    if (req.url === '/inner') {
      return res.end('<!doctype html><html lang="en"><title>i</title><body><p>Same-origin frame</p>' +
        '<script>addEventListener("message", function () { parent.__frameMessages = (parent.__frameMessages || 0) + 1; });</script></body></html>');
    }
    res.end(`<!doctype html><html lang="en"><head><title>frames</title></head><body><main><h1>Frames</h1>
      <iframe title="same" src="/inner"></iframe><iframe title="cross" src="http://127.0.0.1:${portB}/frame"></iframe>
      <iframe title="cross2" src="http://127.0.0.1:${portB}/frame2"></iframe><button type="button">Go</button></main></body></html>`);
  });
  const portA = await listen(serverA);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await page.goto(`http://127.0.0.1:${portA}/`, { waitUntil: 'networkidle' });
    hitsA.length = 0;
    hitsB.length = 0;
    const requests: string[] = [];
    const onReq = (r: { url(): string }) => requests.push(r.url());
    page.on('request', onReq);
    let out;
    try {
      out = await runFactsAndAxe(page);
    } finally {
      page.off('request', onReq);
    }
    assert.deepEqual([...hitsA, ...hitsB, ...requests], [], 'zero requests during facts + axe');
    assert.equal(out.audits.engines.axe?.error, null);
    // With iframes on, axe posts a ping into every frame and waits for frames that never answer (no
    // axe inside). With iframes off no frame is messaged, so there is nothing to wait for.
    assert.equal(await page.evaluate('window.__frameMessages || 0'), 0, 'axe posted no message to any frame');
    assert.ok(out.axeMs < 3000, `axe on a three-frame page took ${out.axeMs.toFixed(0)} ms`);
  } finally {
    await browser.close();
    await closeServer(serverA);
    await closeServer(serverB);
  }
});

// ---------- Review round 1: M5 (isolated bundled axe, strict validation) ----------

test('M5: a fake window.axe on the page is never used or touched; the bundled axe runs in an isolated world and its output is validated', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await page.goto(`${fx.url}v2/quality/sec`, { waitUntil: 'networkidle' });
    await page.evaluate(`window.axe = {
      __fake: true,
      run: async function () {
        return { violations: [{ id: 'PII alice@example.com', impact: 'secret-token-xyz', nodes: [{}] }], testEngine: { version: 'FAKE' } };
      }
    };`);
    const out = await runInPageAxe(page, COLLECT_SRC);
    const json = JSON.stringify(out);
    for (const bad of ['PII', 'alice@example.com', 'secret-token-xyz', 'FAKE']) {
      assert.equal(json.includes(bad), false, `fake axe output "${bad}" must not reach State.audits`);
    }
    assert.equal(out.audits.engines.axe?.version, AXE_VERSION);
    assert.ok(out.audits.engines.axe!.violations.length > 0, 'the bundled axe found the real violations on the page');
    for (const v of out.audits.engines.axe!.violations) {
      assert.match(v.rule, /^[a-z0-9-]{1,64}$/);
      assert.ok(v.impact === null || ['minor', 'moderate', 'serious', 'critical'].includes(v.impact));
    }
    const after = await page.evaluate(`({ fake: window.axe.__fake === true, keys: Object.keys(window.axe).sort().join(','), configure: typeof window.axe.configure })`);
    assert.deepEqual(after, { fake: true, keys: '__fake,run', configure: 'undefined' }, "the page's own window.axe is untouched");

    // The isolated world shares the DOM: a control key found there is the collect.js key.
    const keys = (await page.evaluate(`(${COLLECT_SRC})({})`) as { controls: { key: string }[] }).controls.map((c) => sanitizeQualityControlKey(c.key));
    for (const c of out.contrastSamples) if (c.controlKey !== null) assert.ok(keys.includes(c.controlKey), `controlKey ${c.controlKey} is a collect.js key`);
  } finally {
    await browser.close();
  }
});

test('M5: validateRawAxe refuses a foreign version and drops invalid rule ids, impacts, boxes and colours', () => {
  const box = { x: 1, y: 2, width: 3, height: 4 };
  assert.throws(() => validateRawAxe({ version: 'FAKE', violations: [], samples: [], wcag2Failures: 0 }), AxeRunError);
  assert.throws(() => validateRawAxe(null), AxeRunError);
  assert.throws(() => validateRawAxe({ version: AXE_VERSION, violations: 'x', samples: [] }), AxeRunError);
  const v = validateRawAxe({
    version: AXE_VERSION,
    wcag2Failures: 2,
    violations: [
      { rule: 'PII alice@example.com', impact: 'serious', count: 1, boxes: [box] },
      { rule: 'color-contrast', impact: 'secret-token-xyz', count: 2, boxes: [box, { x: 'a' }, { x: 0, y: 0, width: 0, height: 5 }] },
      { rule: 'x'.repeat(65), impact: 'minor', count: 1, boxes: [] },
    ],
    samples: [
      { fg: 'javascript:alert(1)', bg: '#ffffff', fontSizePx: 16, fontWeight: 400, box, controlKey: 'button|alice@example.com|0', failing: true, wcag2Ratio: 2.1 },
      { fg: '#777', bg: 'rgb(255, 255, 255)', fontSizePx: 16, fontWeight: 400, box: { x: 1 }, controlKey: null, failing: true, wcag2Ratio: 2 },
    ],
  });
  assert.deepEqual(v.violations, [{ rule: 'color-contrast', impact: null, count: 2, boxes: [box] }]);
  assert.equal(v.samples.length, 1);
  assert.equal(v.samples[0].fg, '');
  assert.equal(v.samples[0].bg, '#ffffff');
  assert.match(v.samples[0].controlKey!, /^button\|<redacted:[0-9a-f]{8}>\|0$/);
});

// ---------- Review round 1: M1 (control-key redaction), m1 (APCA), m2 (safe errors) ----------

test('M1: sanitizeQualityControlKey redacts e-mail addresses and query strings deterministically and leaves plain keys alone', () => {
  assert.equal(sanitizeQualityControlKey('button|Save|0'), 'button|Save|0');
  assert.equal(sanitizeQualityControlKey('link|Read the policy details|2'), 'link|Read the policy details|2');
  const a = sanitizeQualityControlKey('button|alice+clerk_test@example.com|0');
  assert.match(a, /^button\|<redacted:[0-9a-f]{8}>\|0$/);
  assert.equal(sanitizeQualityControlKey('button|alice+clerk_test@example.com|0'), a, 'deterministic');
  assert.notEqual(sanitizeQualityControlKey('button|bob@example.com|0'), a, 'distinct addresses give distinct keys');
  const q = sanitizeQualityControlKey('link|https://example.com/reset?token=query-secret-666|0');
  assert.match(q, /^link\|https:\/\/example\.com\/reset<redacted:[0-9a-f]{8}>\|0$/);
  assert.equal(q.includes('query-secret-666'), false);
  const cut = sanitizeQualityControlKey('button|Signed in as alice+clerk_test@exam|0');
  assert.equal(cut.includes('alice'), false, 'an address cut before its dot (160-char name cap) is still redacted');
  assert.equal(sanitizeQualityControlKey('button|Why? Because|0'), 'button|Why? Because|0', 'a question mark in prose is not a query');
});

test('m1: summarizeContrast never counts a sample without a parseable colour as an APCA failure', () => {
  const box = { x: 0, y: 0, width: 10, height: 10 };
  const base = { fontSizePx: 16, fontWeight: 400, box, controlKey: null };
  const { contrastSamples, contrast } = summarizeContrast([
    { ...base, fg: '#aaaaaa', bg: '#ffffff', failing: true, wcag2Ratio: 2.32 },
    { ...base, fg: '#aaaaaa', bg: '', failing: true, wcag2Ratio: null },
    { ...base, fg: '#777777', bg: '', failing: false, wcag2Ratio: null },
    { ...base, fg: '#999999', bg: '#ffffff', failing: true, wcag2Ratio: null },
  ], 3);
  assert.equal(contrastSamples.length, 4);
  assert.equal(contrast.wcag2Failures, 3);
  assert.equal(contrast.apcaFailures, 2, 'only the two samples with both colours count');
  assert.deepEqual(contrast.failing.map((f) => f.sample), [0, 3]);
  assert.equal(contrast.failing[1].wcag2Ratio > 1, true, 'a missing axe ratio is computed from fg/bg');
  assert.ok(contrast.failing.every((f) => f.apcaLc !== 0));
});

test('m2/nit: axe errors map to fixed strings, never the error text', () => {
  assert.equal(safeAxeError(new AxeRunError('invalid axe output')), 'invalid axe output');
  assert.equal(safeAxeError({ why: 'stuck' }), 'timed out');
  assert.equal(safeAxeError({ why: 'crashed' }), 'page closed');
  assert.equal(safeAxeError(new Error('evaluate failed: token=secret alice@example.com')), 'axe failed');
  const a = failedAxeAudits('timed out', 12.5);
  assert.deepEqual(a.engines.axe, { engine: 'axe', version: AXE_VERSION, sec: 0.0125, violations: [], rawPath: null, error: 'timed out' });
  assert.equal(a.engines.ibm, null);
  assert.equal(a.contrast, null);
});

test('m2: an axe step past its bound keeps the state, with audits.engines.axe.error "timed out"', async () => {
  const dir = mkdtempSync(join(rootDir, 'axe-timeout-'));
  const logs: string[] = [];
  const crawler = new Crawler({
    config: makeConfig(`${fx.url}v2/quality/sec`, dir, { budget: { maxStates: 1, maxDepth: 0, maxActionsPerState: 1, timeLimitSec: 60 } }),
    viewport: 'desktop',
    axeStepTimeoutMs: 1,
    log: (m) => logs.push(m),
  });
  const { runDir, graph } = await crawler.run();
  assert.equal(graph.states.length, 1, 'the state is recorded');
  const st = graph.states[0];
  assert.equal(st.audits?.engines.axe?.error, 'timed out');
  assert.deepEqual(st.audits?.engines.axe?.violations, []);
  assert.equal(st.audits?.contrast, null);
  assert.equal(st.contrastSamples, null);
  assert.ok(st.styles !== null, 'styles from the facts pass are kept');
  assert.equal(graph.snapshot.stats.pageTimeouts ?? 0, 0, 'no page timeout or recovery for a slow axe');
  assert.ok(logs.some((m) => m.includes('in-page axe timed out')));
  assert.ok(readQualityFacts(runDir).states[st.id], 'quality facts are kept');
});

// ---------- Review round 1: m3 + m4 (facts-only and axe-only) ----------

test('m3+m4: quality.facts true, quality.axe false writes quality-facts.json (ms.axe null) and leaves styles, contrastSamples, audits null', async () => {
  const dir = mkdtempSync(join(rootDir, 'facts-only-'));
  const crawler = new Crawler({
    config: makeConfig(`${fx.url}v2/quality/controls`, dir, {
      budget: { maxStates: 1, maxDepth: 0, maxActionsPerState: 1, timeLimitSec: 60 },
      quality: { facts: true, axe: false },
    }),
    viewport: 'desktop',
    log: () => {},
  });
  const { runDir, graph } = await crawler.run();
  const st = graph.states[0];
  const sf = readQualityFacts(runDir).states[st.id];
  assert.ok(sf, 'quality-facts.json has the state');
  assert.equal(sf.ms.axe, null, 'ms.axe is null when axe is off');
  assert.ok(Object.keys(sf.controls).length > 0);
  assert.equal(st.styles, null);
  assert.equal(st.contrastSamples, null);
  assert.equal(st.audits, null);
  assert.equal(graph.snapshot.stats.auditSec, null);
  assert.equal(typeof graph.snapshot.stats.styleSec, 'number');
});

test('m4: quality.facts false, quality.axe true writes no quality-facts.json and fills styles, contrastSamples, audits', async () => {
  const dir = mkdtempSync(join(rootDir, 'axe-only-'));
  const crawler = new Crawler({
    config: makeConfig(`${fx.url}v2/quality/sec`, dir, {
      budget: { maxStates: 1, maxDepth: 0, maxActionsPerState: 1, timeLimitSec: 60 },
      quality: { facts: false, axe: true },
    }),
    viewport: 'desktop',
    log: () => {},
  });
  const { runDir, graph } = await crawler.run();
  const st = graph.states[0];
  assert.equal(existsSync(join(runDir, QUALITY_FACTS_FILE)), false, 'no quality-facts.json');
  assert.ok(st.styles !== null && st.styles.sampled > 0);
  assert.ok(Array.isArray(st.contrastSamples) && st.contrastSamples.length > 0);
  assert.equal(st.audits?.engines.axe?.error, null);
  assert.equal(typeof graph.snapshot.stats.auditSec, 'number');
});

// ---------- Review round 1: M4 (probe parity with the vendored geometry-probe.ts) ----------

test('M4: quality.js probe() equals the vendored geometry-probe.ts probe() on checks 2, 9 and 10 at scroll 0', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    // tsx keeps function names with an `__name` helper; the serialised reference needs it in the page.
    await context.addInitScript('globalThis.__name = globalThis.__name || function (f) { return f; };');
    const page = await context.newPage();
    type ProbeOut = { problems: string[]; notes: string[]; broken: string | null };
    const argsList: ProbeArgs[] = [
      { check: 2, touch: false, targetMin: 44, gapMin: 8, inlineMin: 16, equivalent: [] },
      { check: 2, touch: true, targetMin: 48, gapMin: 12, inlineMin: 24, equivalent: [] },
      { check: 9, touch: false, overlapExempt: '[data-overlap-exempt]' },
      { check: 9, touch: false, overlapExempt: '.qf-fab' },
      { check: 10, touch: false },
      { check: 10, touch: true },
    ];
    let compared = 0;
    let withProblems = 0;
    for (const path of ['v2/quality/probe-parity', 'v2/quality/controls', 'v2/quality/clipped']) {
      await page.goto(`${fx.url}${path}`, { waitUntil: 'networkidle' });
      assert.deepEqual(await page.evaluate(() => [window.scrollX, window.scrollY]), [0, 0]);
      for (const args of argsList) {
        const ours = (await page.evaluate(`(${QUALITY_SRC})().probe(${JSON.stringify(args)})`)) as ProbeOut;
        const ref = (await page.evaluate(referenceProbe, args)) as ProbeOut;
        assert.deepEqual(ours.problems, ref.problems, `${path} check ${args.check} ${JSON.stringify(args)}: problems`);
        assert.deepEqual(ours.notes, ref.notes, `${path} check ${args.check} ${JSON.stringify(args)}: notes`);
        assert.equal(ours.broken, ref.broken);
        compared++;
        if (ref.problems.length > 0) withProblems++;
        if (path === 'v2/quality/probe-parity' && args.check === 10 && !args.touch) {
          assert.ok(ref.problems.some((p) => p.includes('div#pp-clamp2') && p.includes('cuts off "and then a long tail')), JSON.stringify(ref));
          assert.ok(ref.problems.some((p) => p.includes('div#pp-ellip.pp-ellip "')), 'untitled ellipsis is flagged');
          assert.equal(ref.problems.some((p) => p.includes('div#pp-ellip-t')), false, 'titled ellipsis is readable');
        }
        if (path === 'v2/quality/probe-parity' && args.check === 2 && !args.touch) {
          assert.ok(ref.problems.some((p) => p.includes('button.pp-tab and button.pp-tab 2px apart (x2)')), JSON.stringify(ref));
        }
        if (path === 'v2/quality/probe-parity' && args.check === 9) {
          assert.ok(ref.problems.some((p) => p.includes('#pp-ov-a') && p.includes('#pp-ov-b')), JSON.stringify(ref));
        }
      }
    }
    assert.equal(compared, 18);
    assert.ok(withProblems >= 6, `parity is checked on pages that do have problems (${withProblems})`);
  } finally {
    await browser.close();
  }
});

test('Round-2 polish: sanitizeQualityControlKey pseudonymises URL fragments and %40 emails while preserving standalone # labels', () => {
  const fragKey = sanitizeQualityControlKey('link|https://app.example.com/cb#access_token=SECRET123|0');
  assert.equal(fragKey.includes('SECRET123'), false);
  assert.match(fragKey, /^link\|https:\/\/app\.example\.com\/cb<redacted:[0-9a-f]{8}>\|0$/);

  const encEmail = sanitizeQualityControlKey('button|alice%40example.com|0');
  assert.equal(encEmail.includes('alice'), false);
  assert.match(encEmail, /^button\|<redacted:[0-9a-f]{8}>\|0$/);

  assert.equal(sanitizeQualityControlKey('button|Community #1|0'), 'button|Community #1|0');
  assert.equal(sanitizeQualityControlKey('button|#42|0'), 'button|#42|0');
});
