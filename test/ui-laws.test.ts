// UI-law measures (PANT-3229; docs/measures.md "UI laws"): the pure parts. The PNG decoder, colour
// clusters, action fills, the digest's judgement (primary actions, colour share, progress on long
// flows), the markdown and SQLite outputs, and `measure.laws` validation. No browser: the images are
// encoded here. The contrast pass that takes the samples is tested in test/contrast.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { crc32, deflateSync } from 'node:zlib';
import { buildConfig, DEFAULTS, type DigestConfig } from '../src/config.ts';
import { countSkipped, type ContrastReport, type ContrastResult } from '../src/contrast.ts';
import { flowProgress, measure } from '../src/digest.ts';
import { measuresMarkdown, writeMeasuresSqlite } from '../src/digest-out.ts';
import type { Graph, State, StepMarkers } from '../src/model.ts';
import {
  actionFills, chromaOfHex, colourClusters, colourShareOf, decodePng, hexOf, primaryActionsOf, progressIndicatorOf, wcagRatio,
  type Rgba, type UiLawsSample,
} from '../src/ui-laws.ts';
import { sampleGraph } from './helpers.ts';

// ---------- a tiny PNG encoder (8-bit RGB or RGBA, every filter type) ----------

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Encodes `img` as a PNG; row y uses filter `filters[y % filters.length]`. */
function encodePng(img: Rgba, { alpha = false, filters = [0, 1, 2, 3, 4] }: { alpha?: boolean; filters?: number[] } = {}): Buffer {
  const bpp = alpha ? 4 : 3;
  const stride = img.width * bpp;
  const raw = (y: number): Uint8Array => {
    const row = new Uint8Array(stride);
    for (let x = 0; x < img.width; x++) for (let k = 0; k < bpp; k++) row[x * bpp + k] = img.data[(y * img.width + x) * 4 + k];
    return row;
  };
  const out: number[] = [];
  let prev: Uint8Array = new Uint8Array(stride);
  for (let y = 0; y < img.height; y++) {
    const cur = raw(y);
    const f = filters[y % filters.length];
    out.push(f);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c);
      out.push((cur[i] - pred) & 0xff);
    }
    prev = cur;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(out))), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** A canvas filled with `bg`; `rect` paints into it. */
function canvas(width: number, height: number, bg: string): Rgba & { rect: (x: number, y: number, w: number, h: number, hex: string) => void } {
  const data = new Uint8Array(width * height * 4);
  const rect = (x0: number, y0: number, w: number, h: number, hex: string) => {
    const [r, g, b] = rgb(hex);
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([r, g, b, 255], (y * width + x) * 4);
  };
  rect(0, 0, width, height, bg);
  return { width, height, data, rect };
}

const BLUE = '#1d4ed8', GREY = '#e5e7eb', ORANGE = '#f59e0b', WHITE = '#ffffff';

/**
 * 100x60: white top half with a filled blue button (10,10 30x12) and an outlined ghost button
 * (60,10 30x12), a grey band (rows 30-47, 30%), an orange band (rows 48-59, 20%).
 */
function screen(): Rgba {
  const c = canvas(100, 60, WHITE);
  c.rect(10, 10, 30, 12, BLUE);
  c.rect(60, 10, 30, 12, BLUE);
  c.rect(61, 11, 28, 10, WHITE);
  c.rect(0, 30, 100, 18, GREY);
  c.rect(0, 48, 100, 12, ORANGE);
  return { width: c.width, height: c.height, data: c.data };
}

const LAWS = structuredClone(DEFAULTS.measure.laws);

// ---------- pixels ----------

test('decodePng: RGB and RGBA, every filter type, round-trips the pixels; anything else is refused', () => {
  const img = screen();
  for (const alpha of [false, true]) {
    for (const filters of [[0], [1], [2], [3], [4], [0, 1, 2, 3, 4]]) {
      const back = decodePng(encodePng(img, { alpha, filters }));
      assert.equal(back.width, 100);
      assert.equal(back.height, 60);
      assert.deepEqual(Buffer.from(back.data), Buffer.from(img.data), `alpha ${alpha}, filters ${filters.join(',')}`);
    }
  }
  assert.throws(() => decodePng(Buffer.from('not a png')));
  const png = encodePng(img);
  const interlaced = Buffer.from(png);
  interlaced[8 + 8 + 12] = 1; // IHDR interlace byte (the CRC no longer matches either; any refusal will do)
  assert.throws(() => decodePng(interlaced));
});

test('colour helpers: hex, chroma, WCAG ratio', () => {
  assert.equal(hexOf(29, 78, 216), BLUE);
  assert.ok(chromaOfHex(GREY) < 0.02, 'grey has no chroma');
  assert.ok(chromaOfHex(ORANGE) > 0.1, 'orange is coloured');
  assert.equal(Math.round(wcagRatio('#000000', WHITE)), 21);
  assert.equal(wcagRatio(WHITE, WHITE), 1);
  assert.ok(wcagRatio(BLUE, WHITE) > 6.5);
});

test('colourClusters: largest first, shares add up, near-identical pixels merge', () => {
  const img = screen();
  const c = colourClusters(img);
  assert.deepEqual(c.slice(0, 4).map((x) => x.hex), [WHITE, GREY, ORANGE, BLUE]);
  assert.equal(c[1].share, 0.3);
  assert.equal(c[2].share, 0.2);
  assert.ok(Math.abs(c.reduce((n, x) => n + x.share, 0) - 1) < 0.01);
  // A slightly different white (anti-aliasing, a 1-step gradient) is the same colour.
  const near = canvas(10, 10, WHITE);
  near.rect(0, 0, 10, 4, '#fdfdfd');
  assert.equal(colourClusters(near).length, 1);
});

test('actionFills: a filled button has its fill and ratio; a ghost button is ratio 1; oversized boxes are skipped', () => {
  const img = screen();
  const fills = actionFills(img, [
    { name: 'Create', tag: 'button', x: 10, y: 10, width: 30, height: 12 },
    { name: 'Import', tag: 'button', x: 60, y: 10, width: 30, height: 12 },
    { name: 'Banner', tag: 'a', x: 0, y: 30, width: 100, height: 30 }, // 50% of the viewport: a card, not a button
  ]);
  assert.deepEqual(fills.map((f) => f.name), ['Create', 'Import']);
  const [create, ghost] = fills;
  assert.equal(create.fill, BLUE);
  assert.equal(create.surround, WHITE);
  assert.equal(create.fillShare, 1);
  assert.ok(create.ratio > 6.5);
  assert.equal(ghost.fill, WHITE);
  assert.equal(ghost.ratio, 1);
});

// ---------- the digest's judgement ----------

function sampleOf(img: Rgba, boxes: Parameters<typeof actionFills>[1]): UiLawsSample {
  return { viewport: { width: img.width, height: img.height }, colours: colourClusters(img), actions: actionFills(img, boxes), actionsSeen: boxes.length };
}

test('primaryActionsOf: counts fills at primaryMinRatio or more; standout compares the top one with the next', () => {
  const img = screen();
  const one = primaryActionsOf(sampleOf(img, [
    { name: 'Create', tag: 'button', x: 10, y: 10, width: 30, height: 12 },
    { name: 'Import', tag: 'button', x: 60, y: 10, width: 30, height: 12 },
  ]), LAWS);
  assert.equal(one.count, 1);
  assert.deepEqual(one.actions.map((a) => a.name), ['Create']);
  assert.equal(one.standout!.nextRatio, 1);
  assert.ok(one.standout!.ratio > 6.5);

  // A second filled button: two primaries, the standout's next ratio is the second one's.
  const c = canvas(100, 60, WHITE);
  c.rect(10, 10, 30, 12, BLUE);
  c.rect(60, 10, 30, 12, '#b91c1c');
  const two = primaryActionsOf(sampleOf(c, [
    { name: 'Buy', tag: 'button', x: 10, y: 10, width: 30, height: 12 },
    { name: 'Delete', tag: 'button', x: 60, y: 10, width: 30, height: 12 },
  ]), LAWS);
  assert.equal(two.count, 2);
  assert.equal(two.standout!.nextRatio, two.actions[1].ratio);
  // A stricter threshold than the red's ratio: only the blue counts.
  const strict = primaryActionsOf(sampleOf(c, [
    { name: 'Buy', tag: 'button', x: 10, y: 10, width: 30, height: 12 },
    { name: 'Delete', tag: 'button', x: 60, y: 10, width: 30, height: 12 },
  ]), { ...LAWS, primaryMinRatio: 6.6 });
  assert.deepEqual(strict.actions.map((a) => a.name), ['Buy']);
  // No actions in the viewport: zero, and nothing to stand out.
  assert.equal(primaryActionsOf(sampleOf(c, []), LAWS).count, 0);
  assert.equal(primaryActionsOf(sampleOf(c, []), LAWS).standout, null);
});

test('colourShareOf: the top three, and accent = coloured clusters beyond the top two', () => {
  const share = colourShareOf(sampleOf(screen(), []), LAWS);
  assert.deepEqual(share.top.map((x) => x.hex), [WHITE, GREY, ORANGE]);
  assert.equal(share.secondary, 0.3);
  assert.deepEqual(share.accentColours, [ORANGE, BLUE]);
  assert.ok(share.accent > 0.25 && share.accent < 0.3, `${share.accent}`);
  // Greys beyond the top two are not accent.
  const greys = canvas(100, 10, WHITE);
  greys.rect(0, 0, 40, 10, '#111111');
  greys.rect(0, 0, 20, 10, '#888888');
  assert.equal(colourShareOf(sampleOf(greys, []), LAWS).accent, 0);
});

const markers = (over: Partial<StepMarkers>): StepMarkers => ({ ariaCurrentStep: false, text: null, current: null, total: null, progressbar: false, stepList: false, ...over });

test('progressIndicatorOf: progress bar, step list, "step N of M" text, none; old snapshots are unknown', () => {
  assert.equal(progressIndicatorOf({ stepMarkers: markers({ progressbar: true }) }), 'progressbar');
  assert.equal(progressIndicatorOf({ stepMarkers: markers({ stepList: true }) }), 'step-list');
  assert.equal(progressIndicatorOf({ stepMarkers: markers({ ariaCurrentStep: true }) }), 'step-list');
  assert.equal(progressIndicatorOf({ stepMarkers: markers({ text: 'Step 2 of 4', current: 2, total: 4 }) }), 'step-text');
  assert.equal(progressIndicatorOf({ stepMarkers: markers({}) }), null);
  // Before PANT-3229: no progressbar/stepList fields. Text still counts; nothing else is known.
  assert.equal(progressIndicatorOf({ stepMarkers: { ariaCurrentStep: false, text: null, current: null, total: null } }), undefined);
  assert.equal(progressIndicatorOf({ stepMarkers: { ariaCurrentStep: false, text: 'Step 1 of 3', current: 1, total: 3 } }), 'step-text');
  assert.equal(progressIndicatorOf({ stepMarkers: null }), undefined);
});

function flowGraph(m: Record<string, StepMarkers | null>): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  return { ...g, states: Object.entries(m).map(([id, stepMarkers]): State => ({ ...base, id, stepMarkers })), edges: [] };
}

test('flowProgress: required past progressMinSteps; flagged when a step shows no progress; unknown is not flagged', () => {
  const cfg: DigestConfig = structuredClone(DEFAULTS.measure);
  const g = flowGraph({ s0: markers({}), s1: markers({ progressbar: true }), s2: markers({ stepList: true }), s3: markers({}), s4: null });
  // Four steps > 3: every state after the start is checked; s3 has nothing.
  const p = flowProgress(g, ['s0', 's1', 's2', 's3'], 4, cfg);
  assert.deepEqual(p.checked, ['s1', 's2', 's3']);
  assert.deepEqual(p.indicators, { s1: 'progressbar', s2: 'step-list', s3: null });
  assert.deepEqual(p.missing, ['s3']);
  assert.equal(p.required, true);
  assert.equal(p.flagged, true);
  // Three steps: reported but not required, so not flagged.
  const short = flowProgress(g, ['s0', 's1', 's2', 's3'], 3, cfg);
  assert.equal(short.required, false);
  assert.equal(short.flagged, false);
  // A snapshot that did not record markers: unknown, not missing.
  const old = flowProgress(g, ['s0', 's1', 's4'], 5, cfg);
  assert.deepEqual(old.unknown, ['s4']);
  assert.deepEqual(old.missing, []);
  assert.equal(old.flagged, false);
  // A lower threshold makes the short flow required.
  cfg.laws.progressMinSteps = 2;
  assert.equal(flowProgress(g, ['s0', 's1', 's2', 's3'], 3, cfg).flagged, true);
  // One state, no steps: the start is checked.
  assert.deepEqual(flowProgress(g, ['s0'], 0, cfg).checked, ['s0']);
});

// ---------- measure, markdown, SQLite ----------

function report(samples: Record<string, Record<string, UiLawsSample | null | undefined>>): ContrastReport {
  const ok = (uiLaws: UiLawsSample | null | undefined): ContrastResult => ({
    status: 'ok', skip: null, match: 'exact', failures: 0, needsReview: 0, nodes: [], error: null, checkedAt: 'x',
    ...(uiLaws === undefined ? {} : { uiLaws }),
  });
  return {
    contrastVersion: 2, snapshotId: 'snap-1', themes: ['light', 'dark'], rules: ['color-contrast'], startedAt: 'x', finishedAt: 'x',
    skipped: countSkipped({}), blockedRequests: 0,
    states: Object.fromEntries(Object.entries(samples).map(([id, t]) => [id, Object.fromEntries(Object.entries(t).map(([k, v]) => [k, ok(v)]))])),
  };
}

test('measure: per theme primary actions and colour share; flags over the targets; reports without samples are null, never flagged', () => {
  const busy = canvas(100, 60, WHITE);
  busy.rect(10, 10, 30, 12, BLUE);
  busy.rect(60, 10, 30, 12, '#b91c1c');
  busy.rect(0, 30, 100, 18, GREY);
  busy.rect(0, 48, 100, 12, ORANGE);
  const boxes = [
    { name: 'Buy', tag: 'button', x: 10, y: 10, width: 30, height: 12 },
    { name: 'Delete', tag: 'button', x: 60, y: 10, width: 30, height: 12 },
  ];
  const calm = sampleOf(screen(), [boxes[0]]);
  const g = sampleGraph();
  const cfg: DigestConfig = structuredClone(DEFAULTS.measure);
  // a: busy in light, calm in dark. b: an old report (no uiLaws field) in light, a failed sample in dark.
  const c = report({ a: { light: sampleOf(busy, boxes), dark: calm }, b: { light: undefined, dark: null } });
  const r = measure(g, cfg, c);
  const [a, b] = r.screens;
  assert.equal(a.uiLaws.primaryActions.light!.count, 2);
  assert.equal(a.uiLaws.primaryActions.dark!.count, 1);
  assert.deepEqual(a.uiLaws.flags, ['primary-actions light 2 > 1', 'accent light 32% > 15%', 'accent dark 27% > 15%']);
  assert.deepEqual(b.uiLaws, { primaryActions: { light: null, dark: null }, colourShare: { light: null, dark: null }, flags: [] });
  // No contrast report at all: empty, no flags.
  assert.deepEqual(measure(g, cfg).screens[0].uiLaws, { primaryActions: {}, colourShare: {}, flags: [] });
  // Looser targets clear the flags.
  const loose: DigestConfig = { ...cfg, laws: { ...cfg.laws, primaryActionsTarget: 2, accentMaxShare: 0.35 } };
  assert.deepEqual(measure(g, loose, c).screens[0].uiLaws.flags, []);
  // The JSON report carries them (measures.json is this object).
  const json = JSON.parse(JSON.stringify(r)) as typeof r;
  assert.equal(json.screens[0].uiLaws.colourShare.light!.top.length, 3);
  assert.equal(json.config.laws.progressMinSteps, 3);

  const md = measuresMarkdown(r, 10, c);
  assert.match(md, /- UI laws: screens flagged \*\*1\*\*; long flows without progress shown: \*\*0\*\*/);
  assert.match(md, /### UI laws/);
  assert.match(md, /\| `\/` \| Home \| light \| 2: Buy, Delete \| [\d.]+ vs [\d.]+ \| #ffffff \d+%, #e5e7eb 30%, #f59e0b 20% \| 32% \| \*\*primary-actions light 2 > 1; accent light 32% > 15%\*\* \|/);
  // A contrast report with no samples says so.
  assert.match(measuresMarkdown(measure(g, cfg, report({ a: { light: null } })), 10), /No UI-law samples in the contrast report/);

  const d = mkdtempSync(join(tmpdir(), 'ariadne-ui-laws-'));
  try {
    const db = join(d, 'm.sqlite');
    writeMeasuresSqlite(r, db, c);
    const q = new DatabaseSync(db);
    const row = q.prepare('SELECT ui_laws_json, ui_law_flags_json FROM screen_measures WHERE state_id = ?').get('a') as { ui_laws_json: string; ui_law_flags_json: string };
    assert.equal(JSON.parse(row.ui_laws_json).primaryActions.light.count, 2);
    assert.deepEqual(JSON.parse(row.ui_law_flags_json), a.uiLaws.flags);
    q.close();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('flows: progress in measures.json, the markdown Progress column and flow_measures', () => {
  // a -> b -> c -> d -> e: four steps; only c shows progress.
  const g = flowGraph({ a: markers({}), b: markers({ text: 'Step 1 of 4', current: 1, total: 4 }), c: markers({}), d: markers({ progressbar: true }), e: markers({ stepList: true }) });
  g.states = g.states.map((s, i) => ({ ...s, route: `/${s.id}`, url: `https://x.test/${s.id}`, depth: i }));
  const ids = g.states.map((s) => s.id);
  g.edges = ids.slice(1).map((to, i) => ({ from: ids[i], to, action: { type: 'click', controlKey: `Next ${to}`, value: null }, label: `click Next ${to}`, activated: true, risk: null, targetUrl: null, note: null }));
  const cfg: DigestConfig = { ...structuredClone(DEFAULTS.measure), flows: [{ name: 'wizard', goal: { route: '^/e$' } }, { name: 'short', goal: { route: '^/c$' } }, { name: 'gone', goal: { route: '^/nope$' } }] };
  const r = measure(g, cfg);
  const [wizard, short, gone] = r.flows;
  assert.equal(wizard.steps, 4);
  assert.equal(wizard.progress!.flagged, true);
  assert.deepEqual(wizard.progress!.missing, ['c']);
  assert.equal(short.progress!.required, false);
  assert.equal(gone.progress, null);
  const md = measuresMarkdown(r, 10);
  assert.match(md, /long flows without progress shown: \*\*1\*\*/);
  assert.match(md, /\| wizard \| yes \| 4 \|.*\| \*\*missing\*\* on 1\/4 \|/);
  assert.match(md, /\| short \| yes \| 2 \|.*\| not needed \(<= 3 steps\) \|/);
  const d = mkdtempSync(join(tmpdir(), 'ariadne-ui-laws-'));
  try {
    const db = join(d, 'm.sqlite');
    writeMeasuresSqlite(r, db);
    const q = new DatabaseSync(db);
    const row = q.prepare('SELECT progress_json, progress_flagged FROM flow_measures WHERE name = ?').get('wizard') as { progress_json: string; progress_flagged: number };
    assert.equal(row.progress_flagged, 1);
    assert.deepEqual(JSON.parse(row.progress_json).indicators, { b: 'step-text', c: null, d: 'progressbar', e: 'step-list' });
    assert.equal((q.prepare('SELECT progress_json FROM flow_measures WHERE name = ?').get('gone') as { progress_json: string | null }).progress_json, null);
    q.close();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('config: measure.laws and contrast.uiLaws have defaults and are validated', () => {
  const base = { target: 'fixture', startUrl: 'https://app.test/' };
  const c = buildConfig(base);
  assert.deepEqual(c.measure.laws, { primaryActionsTarget: 1, primaryMinRatio: 3, accentMinChroma: 0.06, accentMaxShare: 0.15, progressMinSteps: 3 });
  assert.equal(c.contrast.uiLaws, true);
  assert.equal(buildConfig({ ...base, measure: { laws: { progressMinSteps: 5 } } } as Parameters<typeof buildConfig>[0]).measure.laws.progressMinSteps, 5);
  const bad = (laws: Record<string, unknown>, re: RegExp) =>
    assert.throws(() => buildConfig({ ...base, measure: { laws } } as Parameters<typeof buildConfig>[0]), re);
  bad({ primaryActionsTarget: -1 }, /primaryActionsTarget/);
  bad({ primaryMinRatio: 30 }, /primaryMinRatio/);
  bad({ accentMinChroma: 1 }, /accentMinChroma/);
  bad({ accentMaxShare: 0 }, /accentMaxShare/);
  bad({ progressMinSteps: 0 }, /progressMinSteps/);
  bad({ colours: 3 }, /measure\.laws\.colours: unknown setting/);
  assert.throws(() => buildConfig({ ...base, contrast: { uiLaws: 'yes' } } as unknown as Parameters<typeof buildConfig>[0]), /contrast\.uiLaws/);
});
