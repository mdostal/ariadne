import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler } from '../src/crawler.ts';
import {
  parseQualityFactsFile,
  QUALITY_FACTS_FILE,
  QUALITY_SRC,
  QualityFactsStore,
  runInPageAxe,
  QualityFactsError,
} from '../src/crawl/quality-facts.ts';
import type { Graph, State } from '../src/model.ts';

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
        const cf = sf.controls[c.key];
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
      assert.ok(axe!.version.length > 0, 'axe version');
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

    // Create a non-zero page scroll, inner container scroll, and focused control
    await page.evaluate(() => {
      document.body.style.minHeight = '1600px';
      window.scrollTo(0, 120);
      const scroller = document.querySelector('.qf-scroller') as HTMLElement;
      if (scroller) scroller.scrollLeft = 60;
      const btn = document.getElementById('tab-btn') as HTMLElement;
      if (btn) btn.focus();
    });

    const snapshotState = () =>
      page.evaluate(() => ({
        href: window.location.href,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        innerLeft: (document.querySelector('.qf-scroller') as HTMLElement)?.scrollLeft ?? -1,
        innerTop: (document.querySelector('.qf-scroller') as HTMLElement)?.scrollTop ?? -1,
        activeId: (document.activeElement as HTMLElement)?.id ?? '',
      }));

    const beforeState = await snapshotState();
    assert.equal(beforeState.scrollY, 120);
    assert.equal(beforeState.innerLeft, 60);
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
    assert.deepEqual(afterState, beforeState, 'URL, window scroll, inner scroll, and activeElement must be unchanged');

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
    assert.equal(c2.problems.some((p) => p.includes('label.pp-label') || p.includes('input')), false, 'labelled checkbox must use 44px label box');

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

  const surface = JSON.stringify({
    qf,
    styles: st.styles,
    contrastSamples: st.contrastSamples,
    audits: st.audits,
  });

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
