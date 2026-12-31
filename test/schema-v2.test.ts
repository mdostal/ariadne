// Schema v2 contract (C1 plus State.depthCapped): type parity, JSON and SQLite round-trips, other
// versions rejected, the crawler's v2 defaults and configHash, the depth-cap flag, crawl safety and
// docs sync. Specs: .pHive/epics/ui-complexity-scoring/specs/schema-v2-contract.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildConfig, canonicalJson, configHash, type CrawlConfig } from '../src/config.ts';
import { Crawler, crawl, viewportClassFor } from '../src/crawler.ts';
import {
  SCHEMA_VERSION,
  type AuditEngineResult, type AuditViolation, type Box, type ContrastSample, type Control, type CrawlMode, type CrawlStats,
  type Graph, type Landmark, type RawControl, type RawPage, type RiskKind, type RobotsMeta, type Screenshot, type SnapshotMeta,
  type State, type StateAudits, type StepMarkers, type StyleSample, type Viewport, type ViewportClass,
} from '../src/model.ts';
import { readGraphJson, SQL_SCHEMA, writeGraphJson, writeGraphSqlite } from '../src/store.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { hashedConfigFields, rawControl, rawPage, sampleGraph } from './helpers.ts';

// ---------- AC1: C1 type parity, checked by `npm run typecheck` ----------
// Each C1_PARITY entry compiles only when src/model.ts matches contract C1.
// - The types C1 introduces are compared whole: same field names, same types, nothing missing and
//   nothing extra.
// - The six interfaces C1 extends (RawControl, RawPage, Control, State, SnapshotMeta, CrawlStats) get
//   two checks each: their C1 fields have exactly the pinned types, and their full key list is
//   exactly the one below. So a retyped C1 field, and any added, removed or renamed field, fails
//   typecheck. The types of their version 1 fields are not pinned here.

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Fields<T, K extends keyof T> = { [P in K]: T[P] };

/** Every key of each extended interface: the version 1 keys, then the ones C1 adds. */
const RAW_CONTROL_KEYS = [
  'key', 'role', 'name', 'nth', 'tag', 'type', 'href', 'target', 'download', 'testId', 'css', 'inForm', 'isSubmit', 'disabled',
  'expanded', 'selected', 'options', 'inDialog', 'ignored', 'box', 'visibility',
  'required', 'groupId', 'landmark', 'navLandmark',
  // PANT-3228: generic CTA labels report whether a flagged action looks primary.
  'primary',
] as const;
const RAW_PAGE_KEYS = [
  'url', 'title', 'headings', 'dialogs', 'selectedTabs', 'textLength', 'pageHeight', 'controls',
  'landmarks', 'stepMarkers', 'styles', 'contrastSamples',
  // PANT-1388 (merged from main): the collector reports both on every page.
  'wordCount', 'sectionCount',
] as const;
const CONTROL_KEYS = [
  'key', 'role', 'name', 'tag', 'selector', 'box', 'visibility', 'disabled', 'inDialog', 'href', 'risk', 'riskReason',
  'required', 'groupId', 'landmark', 'navLandmark',
] as const;
/** PANT-3228: `primary` is optional on Control (absent in snapshots taken before the collector reported it). */
const OPTIONAL_CONTROL_KEYS = ['primary'] as const;
const STATE_KEYS = [
  'id', 'url', 'route', 'title', 'headings', 'dialogs', 'selectedTabs', 'depth', 'entryUrl', 'parent', 'via', 'textLength',
  'pageHeight', 'controls', 'discoveredAt', 'explored', 'actionsCapped',
  'depthCapped', 'screenshot', 'landmarks', 'stepMarkers', 'styles', 'contrastSamples', 'audits',
] as const;
const SNAPSHOT_META_KEYS = [
  'id', 'schemaVersion', 'target', 'startUrl', 'appVersion', 'role', 'viewport', 'startedAt', 'finishedAt', 'status', 'stopReason',
  'ariadneVersion', 'budget', 'stats',
  'crawlSet', 'mode', 'theme', 'configHash', 'measureConfigHash', 'exemplar', 'robots',
] as const;
const CRAWL_STATS_KEYS = [
  'actionsPerformed', 'actionsFailed', 'replays', 'unreachableStates', 'blockedRequests', 'nearDuplicateMerges', 'budgetSkips', 'elapsedSec',
  'screenshotSec', 'auditSec', 'styleSec', 'checkpointSec',
] as const;
/** Optional keys, present only when there is something to say (absent from these samples): t-044, t-042 and t-056. */
// D16/D17 (signed-in crawls, pinned previews): pin, signIn, clerk, orgGuard and webSockets are written only when the config uses them.
const OPTIONAL_SNAPSHOT_META_KEYS = ['appVersionChanges', 'usedStorageState', 'pin', 'signIn', 'clerk', 'orgGuard', 'webSockets'] as const;
const OPTIONAL_CRAWL_STATS_KEYS = ['pageTimeouts', 'pageTimeoutLog', 'givenUpStates', 'pageReloads', 'pageReloadLog', 'hostPausedSec', 'actionsCovered', 'coveredActionLog', 'failedActionLog'] as const;
/**
 * Optional State keys (PANT-1388, merged from main): the crawler writes both on every new state; a
 * snapshot taken before the merge has neither (absent from these samples), and `ariadne digest` then
 * estimates words from textLength and leaves sections out. `screenshotNote` (dead-page triage) is
 * present only when there is something to say about a state's image. `authCheck` (D16) only in a crawl
 * with a live Clerk guard.
 */
const OPTIONAL_STATE_KEYS = ['wordCount', 'sectionCount', 'screenshotNote', 'authCheck'] as const;

export const C1_PARITY: {
  schemaVersion: Same<typeof SCHEMA_VERSION, 2>;
  riskKind: Same<RiskKind, 'destructive' | 'outbound' | 'form-submit' | 'session' | 'download' | 'robots' | 'excluded'>;
  viewportClass: Same<ViewportClass, 'desktop' | 'tablet' | 'mobile' | 'custom'>;
  crawlMode: Same<CrawlMode, 'bounded' | 'full' | 'flows'>;
  screenshot: Same<Screenshot, { path: string; kind: 'full-page' | 'viewport'; format: 'webp' | 'png'; width: number; height: number; scrollX: number; scrollY: number }>;
  landmark: Same<Landmark, { role: 'banner' | 'navigation' | 'main' | 'complementary' | 'contentinfo' | 'search' | 'form' | 'region'; name: string | null; box: Box }>;
  stepMarkers: Same<StepMarkers, { ariaCurrentStep: boolean; text: string | null; current: number | null; total: number | null; progressbar?: boolean; stepList?: boolean }>;
  styleSample: Same<StyleSample, { sampled: number; fontSizes: Record<string, number>; fontFamilies: Record<string, number>; textColors: Record<string, number>; spacing: Record<string, number> }>;
  contrastSample: Same<ContrastSample, { fg: string; bg: string; fontSizePx: number; fontWeight: number; box: Box; controlKey: string | null }>;
  auditViolation: Same<AuditViolation, { rule: string; impact: 'minor' | 'moderate' | 'serious' | 'critical' | null; count: number; boxes: Box[] }>;
  auditEngineResult: Same<AuditEngineResult, { engine: 'axe' | 'ibm'; version: string; sec: number; violations: AuditViolation[]; rawPath: string | null; error: string | null }>;
  stateAudits: Same<StateAudits, {
    engines: { axe: AuditEngineResult | null; ibm: AuditEngineResult | null };
    contrast: { wcag2Failures: number; apcaFailures: number; failing: { sample: number; wcag2Ratio: number; apcaLc: number }[] } | null;
  }>;
  robotsMeta: Same<RobotsMeta, { fetched: boolean; status: number | null; optOut: boolean; optOutReason: string | null; crawlDelaySec: number | null; disallowedHits: number }>;
  rawControl: Same<Fields<RawControl, 'required' | 'groupId' | 'landmark' | 'navLandmark'>, { required: boolean | null; groupId: string | null; landmark: number | null; navLandmark: number | null }>;
  rawPage: Same<Fields<RawPage, 'landmarks' | 'stepMarkers' | 'styles' | 'contrastSamples'>, { landmarks: Landmark[] | null; stepMarkers: StepMarkers | null; styles: StyleSample | null; contrastSamples: ContrastSample[] | null }>;
  control: Same<Fields<Control, 'required' | 'groupId' | 'landmark' | 'navLandmark'>, { required: boolean | null; groupId: string | null; landmark: number | null; navLandmark: number | null }>;
  state: Same<Fields<State, 'screenshot' | 'landmarks' | 'stepMarkers' | 'styles' | 'contrastSamples' | 'audits' | 'depthCapped'>, {
    screenshot: Screenshot | null; landmarks: Landmark[] | null; stepMarkers: StepMarkers | null;
    styles: StyleSample | null; contrastSamples: ContrastSample[] | null; audits: StateAudits | null;
    depthCapped: boolean; // planner decision B: not nullable
  }>;
  snapshotMeta: Same<Fields<SnapshotMeta, 'viewport' | 'crawlSet' | 'mode' | 'theme' | 'configHash' | 'measureConfigHash' | 'exemplar' | 'robots'>, {
    viewport: Viewport & { class: ViewportClass }; crawlSet: string | null; mode: CrawlMode; theme: string;
    configHash: string; measureConfigHash: string | null; exemplar: 'good' | null; robots: RobotsMeta | null;
  }>;
  crawlStats: Same<Fields<CrawlStats, 'screenshotSec' | 'auditSec' | 'styleSec' | 'checkpointSec'>, { screenshotSec: number; auditSec: number | null; styleSec: number | null; checkpointSec: number }>;
  rawControlKeys: Same<keyof RawControl, (typeof RAW_CONTROL_KEYS)[number]>;
  rawPageKeys: Same<keyof RawPage, (typeof RAW_PAGE_KEYS)[number]>;
  controlKeys: Same<keyof Control, (typeof CONTROL_KEYS)[number] | (typeof OPTIONAL_CONTROL_KEYS)[number]>;
  stateKeys: Same<keyof State, (typeof STATE_KEYS)[number] | (typeof OPTIONAL_STATE_KEYS)[number]>;
  optionalState: Same<Fields<State, 'wordCount' | 'sectionCount'>, { wordCount?: number; sectionCount?: number }>;
  rawPageCounts: Same<Fields<RawPage, 'wordCount' | 'sectionCount'>, { wordCount: number; sectionCount: number }>;
  snapshotMetaKeys: Same<keyof SnapshotMeta, (typeof SNAPSHOT_META_KEYS)[number] | (typeof OPTIONAL_SNAPSHOT_META_KEYS)[number]>;
  crawlStatsKeys: Same<keyof CrawlStats, (typeof CRAWL_STATS_KEYS)[number] | (typeof OPTIONAL_CRAWL_STATS_KEYS)[number]>;
} = {
  schemaVersion: true, riskKind: true, viewportClass: true, crawlMode: true, screenshot: true, landmark: true,
  stepMarkers: true, styleSample: true, contrastSample: true, auditViolation: true, auditEngineResult: true,
  stateAudits: true, robotsMeta: true, rawControl: true, rawPage: true, control: true, state: true,
  snapshotMeta: true, crawlStats: true,
  rawControlKeys: true, rawPageKeys: true, controlKeys: true, stateKeys: true, snapshotMetaKeys: true, crawlStatsKeys: true,
  optionalState: true, rawPageCounts: true,
};

// ---------- samples ----------

/** A fresh temp directory under TMPDIR, removed when this file's tests are done. */
const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const box = (n: number): Box => ({ x: n, y: n + 1, width: n + 2, height: n + 3 });

function audits(n: number): StateAudits {
  return {
    engines: {
      axe: {
        engine: 'axe', version: '4.14.1', sec: n + 0.25,
        violations: [
          { rule: 'target-size', impact: 'serious', count: 2, boxes: [box(n), box(n + 10)] },
          { rule: 'region', impact: 'moderate', count: 3, boxes: [box(n + 20)] },
        ],
        rawPath: `audits/s${n}.axe.json`, error: null,
      },
      ibm: { engine: 'ibm', version: '4.0.35', sec: n + 0.5, violations: [{ rule: 'html_lang_exists', impact: null, count: 1, boxes: [] }], rawPath: `audits/s${n}.ibm.json`, error: 'timed out after 30s' },
    },
    contrast: { wcag2Failures: n + 1, apcaFailures: n + 2, failing: [{ sample: 0, wcag2Ratio: 2.5, apcaLc: -31.5 }] },
  };
}

/** Every new v2 field holds a non-null value, and each value differs from its neighbours. */
function populatedGraph(): Graph {
  const g = sampleGraph();
  g.snapshot = {
    ...g.snapshot,
    viewport: { name: 'tablet', width: 768, height: 1024, isMobile: true, hasTouch: true, class: 'tablet' },
    usedStorageState: false,
    crawlSet: 'fixture-signed-out-20261120T000000Z',
    mode: 'flows',
    theme: 'default',
    configHash: 'ab12'.repeat(16),
    measureConfigHash: 'cd34'.repeat(16),
    exemplar: 'good',
    robots: { fetched: true, status: 200, optOut: true, optOutReason: 'Disallow: / for Ariadne-crawler', crawlDelaySec: 2, disallowedHits: 3 },
    stats: { ...g.snapshot.stats, screenshotSec: 1.5, auditSec: 2.5, styleSec: 0.75, checkpointSec: 0.125 },
  };
  g.states.forEach((st, i) => {
    st.depthCapped = i === 0; // one true, one false
    st.screenshot = { path: `screens/${st.id}.${i === 0 ? 'webp' : 'png'}`, kind: 'full-page', format: i === 0 ? 'webp' : 'png', width: 768, height: 900 + i, scrollX: i, scrollY: 40 + i };
    st.landmarks = [
      { role: 'navigation', name: 'Primary', box: box(i) },
      { role: 'main', name: null, box: box(i + 5) },
    ];
    st.stepMarkers = { ariaCurrentStep: true, text: `Step ${i + 1} of 3`, current: i + 1, total: 3 };
    st.styles = { sampled: 40 + i, fontSizes: { '16px': 30, '24px': 2 }, fontFamilies: { 'Inter, sans-serif': 32 }, textColors: { 'rgb(0, 0, 0)': 31 }, spacing: { '8px': 12, '16px': 4 } };
    st.contrastSamples = [{ fg: 'rgb(119, 119, 119)', bg: 'rgb(255, 255, 255)', fontSizePx: 14, fontWeight: 400 + i, box: box(i + 7), controlKey: st.controls[0].key }];
    st.audits = audits(i);
    st.controls.forEach((c, j) => {
      c.required = j % 2 === 0; // both true and false
      c.groupId = `list:${i}${j}`;
      c.landmark = 1 + j;
      c.navLandmark = 10 + j;
    });
  });
  g.edges.push(
    { from: 'a', to: null, action: { type: 'click', controlKey: 'Open', value: 'https://x.test/private' }, label: 'click Open', activated: false, risk: 'robots', targetUrl: 'https://x.test/private', note: 'robots.txt disallows /private' },
    { from: 'a', to: null, action: { type: 'click', controlKey: 'Open', value: 'https://x.test/admin' }, label: 'click Open', activated: false, risk: 'excluded', targetUrl: 'https://x.test/admin', note: 'excludeRoutes /admin' },
  );
  return g;
}

/** Every nullable new v2 field is null; depthCapped is false everywhere. */
function allNullGraph(): Graph {
  return sampleGraph();
}

const NULLABLE_STATE_FIELDS = ['screenshot', 'landmarks', 'stepMarkers', 'styles', 'contrastSamples', 'audits'] as const;
/**
 * The nullable State fields filled by the crawler by default. `screenshot` joined with
 * screenshot-capture; `landmarks` and `stepMarkers` with collector-structure-facts;
 * `styles`, `contrastSamples`, and `audits` with quality-facts-collector.
 */
const FILLED_STATE_FIELDS: readonly string[] = ['screenshot', 'landmarks', 'stepMarkers', 'styles', 'contrastSamples', 'audits'];
const UNFILLED_STATE_FIELDS = NULLABLE_STATE_FIELDS.filter((f) => !FILLED_STATE_FIELDS.includes(f));
const NEW_CONTROL_FIELDS = ['required', 'groupId', 'landmark', 'navLandmark'] as const;

// Type parity itself is enforced by typecheck (C1_PARITY above). At run time: the version constant,
// and the objects the suite round-trips carry exactly the model's keys, no more and no fewer.
test('AC1: SCHEMA_VERSION is 2 and the samples carry exactly the model keys', () => {
  assert.equal(SCHEMA_VERSION, 2);
  const lists = { RAW_CONTROL_KEYS, RAW_PAGE_KEYS, CONTROL_KEYS, STATE_KEYS, SNAPSHOT_META_KEYS, CRAWL_STATS_KEYS };
  for (const [name, keys] of Object.entries(lists)) {
    assert.ok(keys.length > 0, `${name} is not empty`);
    assert.equal(new Set<string>(keys).size, keys.length, `${name} has no duplicate`);
  }
  const sameKeys = (o: object, keys: readonly string[], what: string) => assert.deepEqual(Object.keys(o).sort(), [...keys].sort(), what);
  for (const [label, g] of [['populated', populatedGraph()], ['all-null', allNullGraph()]] as const) {
    sameKeys(g.snapshot, label === 'populated' ? [...SNAPSHOT_META_KEYS, 'usedStorageState'] : SNAPSHOT_META_KEYS, `${label} snapshot`);
    sameKeys(g.snapshot.stats, CRAWL_STATS_KEYS, `${label} stats`);
    for (const st of g.states) {
      sameKeys(st, STATE_KEYS, `${label} state ${st.id}`);
      for (const c of st.controls) sameKeys(c, CONTROL_KEYS, `${label} control ${c.key}`);
    }
  }
  sameKeys(rawControl(), RAW_CONTROL_KEYS, 'rawControl()');
  sameKeys(rawPage(), RAW_PAGE_KEYS, 'rawPage()');
});

test('the two samples are what they claim: all populated, all null', () => {
  const p = populatedGraph();
  const s = p.snapshot;
  for (const v of [s.viewport.class, s.crawlSet, s.mode, s.theme, s.configHash, s.measureConfigHash, s.exemplar, s.robots, ...Object.values(s.robots!), s.stats.screenshotSec, s.stats.auditSec, s.stats.styleSec, s.stats.checkpointSec]) {
    assert.ok(v !== null && v !== undefined);
  }
  for (const st of p.states) {
    for (const f of NULLABLE_STATE_FIELDS) assert.notEqual(st[f], null, `populated ${f}`);
    assert.notEqual(st.audits!.engines.axe, null);
    assert.notEqual(st.audits!.engines.ibm, null);
    assert.notEqual(st.audits!.contrast, null);
    for (const c of st.controls) for (const f of NEW_CONTROL_FIELDS) assert.notEqual(c[f], null, `populated ${f}`);
  }
  assert.deepEqual(p.states.map((st) => st.depthCapped), [true, false]);

  const n = allNullGraph();
  assert.deepEqual([n.snapshot.crawlSet, n.snapshot.measureConfigHash, n.snapshot.exemplar, n.snapshot.robots, n.snapshot.stats.auditSec, n.snapshot.stats.styleSec], [null, null, null, null, null, null]);
  for (const st of n.states) {
    for (const f of NULLABLE_STATE_FIELDS) assert.equal(st[f], null, `null ${f}`);
    assert.equal(st.depthCapped, false);
    for (const c of st.controls) for (const f of NEW_CONTROL_FIELDS) assert.equal(c[f], null, `null ${f}`);
  }
});

// ---------- AC2: JSON round-trip ----------

test('AC2: a v2 graph round-trips through graph.json, fully populated and all null', () => {
  const d = tmp('schema-v2');
  for (const [name, g] of [['populated', populatedGraph()], ['all-null', allNullGraph()]] as const) {
    const p = join(d, `${name}.json`);
    writeGraphJson(g, p);
    assert.deepEqual(readGraphJson(p), g, name);
    // null fields are written as null, never dropped.
    const text = JSON.parse(readFileSync(p, 'utf8')) as Graph;
    for (const f of [...NULLABLE_STATE_FIELDS, 'depthCapped'] as const) assert.ok(f in text.states[0], `${name}: states[0].${f} present`);
    for (const f of NEW_CONTROL_FIELDS) assert.ok(f in text.states[0].controls[0], `${name}: controls[0].${f} present`);
    for (const f of ['crawlSet', 'mode', 'theme', 'configHash', 'measureConfigHash', 'exemplar', 'robots'] as const) assert.ok(f in text.snapshot, `${name}: snapshot.${f} present`);
  }
});

// ---------- AC3: SQLite round-trip ----------

interface ColumnInfo { name: string; type: string; notnull: number }
function columns(db: DatabaseSync, table: string): Map<string, ColumnInfo> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as ColumnInfo[];
  return new Map(rows.map((r) => [r.name, { name: r.name, type: r.type, notnull: r.notnull }]));
}

const parse = (v: unknown): unknown => (v === null ? null : JSON.parse(v as string));
const bool = (v: unknown): boolean | null => (v === null ? null : v === 1);

/** Reads every v2 column back by name and rebuilds the v2 part of the graph from it. */
function readV2(path: string) {
  const db = new DatabaseSync(path);
  try {
    const snap = db.prepare(
      'SELECT viewport_name, viewport_width, viewport_height, viewport_class, crawl_set, theme, mode, config_hash, measure_config_hash, exemplar, robots_json, stats_json, schema_version, used_storage_state FROM snapshots',
    ).get() as Record<string, unknown>;
    const states = db.prepare(
      'SELECT id, explored, actions_capped, depth_capped, screenshot_json, landmarks_json, step_markers_json, styles_json, contrast_samples_json, audits_json FROM states',
    ).all() as Record<string, unknown>[];
    const controls = db.prepare('SELECT state_id, key, required, group_id, landmark, nav_landmark FROM controls').all() as Record<string, unknown>[];
    const edges = db.prepare('SELECT seq, from_state, to_state, activated, risk, target_url, note FROM edges ORDER BY seq').all() as Record<string, unknown>[];
    return {
      rawSnapshot: { ...snap },
      rawStates: states.map((r) => ({ ...r })),
      rawControls: controls.map((r) => ({ ...r })),
      snapshot: {
        schemaVersion: snap.schema_version, usedStorageState: bool(snap.used_storage_state),
        viewport: { name: snap.viewport_name, width: snap.viewport_width, height: snap.viewport_height, class: snap.viewport_class },
        crawlSet: snap.crawl_set, theme: snap.theme, mode: snap.mode, configHash: snap.config_hash,
        measureConfigHash: snap.measure_config_hash, exemplar: snap.exemplar, robots: parse(snap.robots_json),
        stats: parse(snap.stats_json),
      },
      states: new Map(states.map((r) => [r.id as string, {
        explored: bool(r.explored), actionsCapped: r.actions_capped, depthCappedRaw: r.depth_capped,
        screenshot: parse(r.screenshot_json), landmarks: parse(r.landmarks_json), stepMarkers: parse(r.step_markers_json),
        styles: parse(r.styles_json), contrastSamples: parse(r.contrast_samples_json), audits: parse(r.audits_json),
      }])),
      controls: new Map(controls.map((r) => [`${r.state_id}/${r.key}`, {
        requiredRaw: r.required, required: bool(r.required), groupId: r.group_id, landmark: r.landmark, navLandmark: r.nav_landmark,
      }])),
      edges: edges.map((r) => ({ ...r })),
    };
  } finally {
    db.close();
  }
}

/** Asserts that graph.sqlite at `path` holds every v2 field of `g`. */
function assertSqliteMatches(path: string, g: Graph, label: string): ReturnType<typeof readV2> {
  const back = readV2(path);
  const s = g.snapshot;
  assert.deepEqual(back.snapshot, {
    schemaVersion: 2, usedStorageState: s.usedStorageState ?? null,
    viewport: { name: s.viewport.name, width: s.viewport.width, height: s.viewport.height, class: s.viewport.class },
    crawlSet: s.crawlSet, theme: s.theme, mode: s.mode, configHash: s.configHash,
    measureConfigHash: s.measureConfigHash, exemplar: s.exemplar, robots: s.robots, stats: s.stats,
  }, `${label}: snapshot`);
  assert.equal(back.states.size, g.states.length, `${label}: state rows`);
  for (const st of g.states) {
    const row = back.states.get(st.id)!;
    assert.deepEqual(row, {
      explored: st.explored, actionsCapped: st.actionsCapped, depthCappedRaw: st.depthCapped ? 1 : 0,
      screenshot: st.screenshot, landmarks: st.landmarks, stepMarkers: st.stepMarkers, styles: st.styles,
      contrastSamples: st.contrastSamples, audits: st.audits,
    }, `${label}: state ${st.id}`);
    for (const c of st.controls) {
      assert.deepEqual(back.controls.get(`${st.id}/${c.key}`), {
        requiredRaw: c.required === null ? null : c.required ? 1 : 0,
        required: c.required, groupId: c.groupId, landmark: c.landmark, navLandmark: c.navLandmark,
      }, `${label}: control ${st.id}/${c.key}`);
    }
  }
  assert.equal(back.controls.size, g.states.reduce((n, st) => n + st.controls.length, 0), `${label}: control rows`);
  assert.deepEqual(
    back.edges.map((e) => [e.from_state, e.to_state, e.activated, e.risk, e.target_url, e.note]),
    g.edges.map((e) => [e.from, e.to, e.activated ? 1 : 0, e.risk, e.targetUrl, e.note]),
    `${label}: edges`,
  );
  return back;
}

test('AC3: the v2 columns exist, with depth_capped INTEGER NOT NULL', () => {
  const p = join(tmp('schema-v2'), 'g.sqlite');
  writeGraphSqlite(allNullGraph(), p);
  const db = new DatabaseSync(p);
  try {
    const want: Record<string, Record<string, { type: string; notnull: 0 | 1 }>> = {
      states: {
        screenshot_json: { type: 'TEXT', notnull: 0 }, landmarks_json: { type: 'TEXT', notnull: 0 }, step_markers_json: { type: 'TEXT', notnull: 0 },
        styles_json: { type: 'TEXT', notnull: 0 }, contrast_samples_json: { type: 'TEXT', notnull: 0 }, audits_json: { type: 'TEXT', notnull: 0 },
        depth_capped: { type: 'INTEGER', notnull: 1 },
      },
      controls: {
        required: { type: 'INTEGER', notnull: 0 }, group_id: { type: 'TEXT', notnull: 0 }, landmark: { type: 'INTEGER', notnull: 0 }, nav_landmark: { type: 'INTEGER', notnull: 0 },
      },
      snapshots: {
        viewport_class: { type: 'TEXT', notnull: 1 }, crawl_set: { type: 'TEXT', notnull: 0 }, theme: { type: 'TEXT', notnull: 1 }, mode: { type: 'TEXT', notnull: 1 },
        config_hash: { type: 'TEXT', notnull: 1 }, measure_config_hash: { type: 'TEXT', notnull: 0 }, exemplar: { type: 'TEXT', notnull: 0 }, robots_json: { type: 'TEXT', notnull: 0 },
        app_version_changes_json: { type: 'TEXT', notnull: 0 },
        used_storage_state: { type: 'INTEGER', notnull: 0 },
      },
    };
    for (const [table, cols] of Object.entries(want)) {
      const have = columns(db, table);
      for (const [name, spec] of Object.entries(cols)) {
        assert.ok(have.has(name), `${table}.${name} exists`);
        assert.deepEqual({ type: have.get(name)!.type, notnull: have.get(name)!.notnull }, spec, `${table}.${name}`);
      }
    }
    // depth_capped sits beside explored and actions_capped.
    const order = [...columns(db, 'states').keys()];
    assert.deepEqual(order.slice(order.indexOf('explored'), order.indexOf('explored') + 3), ['explored', 'actions_capped', 'depth_capped']);
  } finally {
    db.close();
  }
});

test('AC3: a fully populated v2 graph round-trips through graph.sqlite, column by column', () => {
  const p = join(tmp('schema-v2'), 'g.sqlite');
  const g = populatedGraph();
  writeGraphSqlite(g, p);
  const back = assertSqliteMatches(p, g, 'populated');
  // No new column is NULL, and depth_capped holds both values.
  for (const [k, v] of Object.entries(back.rawSnapshot)) assert.notEqual(v, null, `snapshots.${k}`);
  for (const row of back.rawStates) for (const [k, v] of Object.entries(row)) assert.notEqual(v, null, `states.${k}`);
  for (const row of back.rawControls) for (const [k, v] of Object.entries(row)) assert.notEqual(v, null, `controls.${k}`);
  assert.deepEqual([back.states.get('a')!.depthCappedRaw, back.states.get('b')!.depthCappedRaw], [1, 0]);
  assert.deepEqual(new Set(back.rawControls.map((r) => r.required)), new Set([0, 1]));
  // The new blocked-edge kinds are stored like every other blocked edge.
  assert.deepEqual(
    back.edges.filter((e) => e.risk === 'robots' || e.risk === 'excluded').map((e) => [e.risk, e.to_state, e.activated]),
    [['robots', null, 0], ['excluded', null, 0]],
  );
});

test('AC3: an all-null v2 graph stores NULL in every nullable new column and 0 in depth_capped', () => {
  const p = join(tmp('schema-v2'), 'g.sqlite');
  const g = allNullGraph();
  writeGraphSqlite(g, p);
  const back = assertSqliteMatches(p, g, 'all-null');
  for (const k of ['crawl_set', 'measure_config_hash', 'exemplar', 'robots_json', 'used_storage_state']) assert.equal(back.rawSnapshot[k], null, `snapshots.${k}`);
  assert.deepEqual(
    [back.rawSnapshot.viewport_class, back.rawSnapshot.theme, back.rawSnapshot.mode, back.rawSnapshot.config_hash],
    ['desktop', 'default', 'bounded', 'c'.repeat(64)],
  );
  for (const row of back.rawStates) {
    for (const k of ['screenshot_json', 'landmarks_json', 'step_markers_json', 'styles_json', 'contrast_samples_json', 'audits_json']) assert.equal(row[k], null, `states.${k}`);
    assert.equal(row.depth_capped, 0);
  }
  for (const row of back.rawControls) for (const k of ['required', 'group_id', 'landmark', 'nav_landmark']) assert.equal(row[k], null, `controls.${k}`);
});

// ---------- AC4: other versions rejected ----------

test('AC4: readGraphJson rejects schemaVersion 1 and 999, naming expected 2', () => {
  const d = tmp('schema-v2');
  const g = allNullGraph();
  for (const v of [1, 999]) {
    const p = join(d, `v${v}.json`);
    writeGraphJson({ ...g, snapshot: { ...g.snapshot, schemaVersion: v } }, p);
    assert.throws(() => readGraphJson(p), (e: unknown) => e instanceof Error && /schemaVersion/.test(e.message) && e.message.includes(`schemaVersion ${v}`) && /expected 2\b/.test(e.message), `version ${v}`);
  }
});

// ---------- configHash and the interim viewport class rule (unit) ----------

test('canonicalJson sorts keys recursively and keeps arrays in order', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }, 1], c: null } }), '{"a":{"c":null,"d":[3,{"y":2,"z":1},1]},"b":1}');
  assert.equal(canonicalJson({ a: 1, b: undefined }), '{"a":1}');
  assert.equal(canonicalJson({ x: { b: 2, a: 1 } }), canonicalJson({ x: { a: 1, b: 2 } }));
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
});

test('configHash is sha256 of the canonical config minus outDir and role.storageState', () => {
  const base = { target: 'fixture', startUrl: 'http://127.0.0.1:1/' };
  const cfg = buildConfig({ ...base, outDir: '/srv/ariadne/scratch/tmp/a', role: { name: 'trial-user', storageState: '/srv/ariadne/x/state.json' } });
  const h = configHash(cfg);
  assert.match(h, /^[0-9a-f]{64}$/);
  // measureConfig is null here, and a null one is left out of the hash (statematcher-flow-config);
  // so are empty priorityRules and default frontier weights (priority-frontier), and the budget fields
  // added later at their defaults (replayChainLimit, hardMaxStates): hashedConfigFields (test/helpers.ts).
  assert.equal(h, createHash('sha256').update(canonicalJson(hashedConfigFields(cfg))).digest('hex'));
  assert.deepEqual(hashedConfigFields(cfg).role, { name: 'trial-user' });
  // The input is not changed.
  assert.equal(cfg.outDir, '/srv/ariadne/scratch/tmp/a');
  assert.equal(cfg.role.storageState, '/srv/ariadne/x/state.json');

  // Ignored: where the run reads and writes on this machine, and key order.
  assert.equal(configHash({ ...cfg, outDir: '/srv/ariadne/scratch/tmp/b' }), h);
  assert.equal(configHash({ ...cfg, role: { name: 'trial-user', storageState: null } }), h);
  assert.equal(configHash({ ...cfg, role: { name: 'trial-user' } }), h);
  const reordered = Object.fromEntries(Object.entries(cfg).reverse()) as unknown as CrawlConfig;
  assert.equal(configHash(reordered), h);

  // Everything else counts.
  assert.notEqual(configHash({ ...cfg, budget: { ...cfg.budget, maxStates: cfg.budget.maxStates + 1 } }), h);
  assert.notEqual(configHash({ ...cfg, role: { ...cfg.role, name: 'signed-out' } }), h);
  assert.notEqual(configHash({ ...cfg, startUrl: 'http://127.0.0.1:2/' }), h);
  assert.notEqual(configHash({ ...cfg, excludeRoutes: ['^/admin'] }), h);
  assert.notEqual(configHash({ ...cfg, safety: { ...cfg.safety, destructivePatterns: [...cfg.safety.destructivePatterns].reverse() } }), h);
});

test('the interim viewport class rule goes by viewport name', () => {
  assert.deepEqual(
    ['desktop', 'tablet', 'phone', 'mobile', 'kiosk', 'Desktop', ''].map(viewportClassFor),
    ['desktop', 'tablet', 'mobile', 'mobile', 'custom', 'custom', 'custom'],
  );
});

// ---------- the crawler writes v2 (fixture crawls) ----------

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => { await fx.close(); });

function cfgFor(outDir: string, budget: Record<string, number> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    startUrl: fx.url,
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2, ...budget },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir,
  });
}

const RISKY_PATHS = ['/deleted', '/signup-done', '/checkout'];

/** AC7: nothing risky was requested and nothing but GET reached the fixture. */
function assertRequestLogSafe(label: string): void {
  assert.ok(fx.hits.length > 0, `${label}: the crawl made requests`);
  const paths = fx.hits.map((h) => h.path);
  for (const p of RISKY_PATHS) assert.ok(!paths.includes(p), `${label}: ${p} was requested`);
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), [], `${label}: only GET requests reached the fixture`);
}

/** AC5: the v2 defaults every crawl writes until a later story fills the field. */
function assertV2Defaults(g: Graph, viewportClass: ViewportClass): void {
  const s = g.snapshot;
  assert.equal(s.schemaVersion, 2);
  assert.equal(s.mode, 'bounded');
  assert.equal(s.theme, 'default');
  assert.equal(s.crawlSet, null);
  assert.equal(s.measureConfigHash, null);
  assert.equal(s.exemplar, null);
  // Filled since story robots-txt-respect: the fixture's standard robots.txt, nothing aborted on v1.
  assert.deepEqual(s.robots, { fetched: true, status: 200, optOut: false, optOutReason: null, crawlDelaySec: null, disallowedHits: 0 });
  assert.equal(s.viewport.class, viewportClass);
  assert.match(s.configHash, /^[0-9a-f]{64}$/);
  assert.ok(g.states.length > 0);
  for (const st of g.states) {
    for (const f of UNFILLED_STATE_FIELDS) assert.equal(st[f], null, `state ${st.id} ${f}`);
    // Filled since story screenshot-capture (test/screenshot.test.ts covers the image itself).
    assert.equal(st.screenshot?.path, `screens/${st.id}.${st.screenshot?.format}`, `state ${st.id} screenshot`);
    assert.equal(typeof st.depthCapped, 'boolean', `state ${st.id} depthCapped`);
    assert.ok(st.controls.length > 0);
    // Filled since story collector-structure-facts (test/collector-facts.test.ts covers the values).
    assert.ok(Array.isArray(st.landmarks), `state ${st.id} landmarks`);
    assert.equal(typeof st.stepMarkers?.ariaCurrentStep, 'boolean', `state ${st.id} stepMarkers`);
    for (const c of st.controls) for (const f of NEW_CONTROL_FIELDS) assert.notEqual(c[f], undefined, `control ${st.id}/${c.key} ${f}`);
  }
  // v1's <nav> is a navigation landmark, so some control points at it.
  assert.ok(g.states.some((st) => st.controls.some((c) => c.navLandmark !== null)), 'some control has a navLandmark');
  // Filled since story quality-facts-collector (default quality.facts & quality.axe = true).
  assert.equal(typeof s.stats.styleSec, 'number', JSON.stringify(s.stats));
  assert.equal(typeof s.stats.auditSec, 'number', JSON.stringify(s.stats));
  assert.ok(s.stats.styleSec! >= 0 && s.stats.auditSec! >= 0, JSON.stringify(s.stats));
  // Filled since story screenshot-capture.
  assert.ok(s.stats.screenshotSec > 0 && s.stats.checkpointSec > 0, JSON.stringify(s.stats));
}

/** Runs a crawl and records which states explore() stopped at the depth cap, from the crawl log. */
async function crawlLogged(config: CrawlConfig, viewport: string) {
  const depthCappedByLog = new Set<string>();
  let exploring = '';
  const log = (m: string) => {
    const e = m.match(/^explore (\S+) /);
    if (e) exploring = e[1];
    else if (/^\s+depth cap \d+: not expanding$/.test(m)) depthCappedByLog.add(exploring);
  };
  fx.hits.length = 0;
  const { graph, runDir } = await crawl({ config, viewport, log });
  return { graph, runDir, depthCappedByLog };
}

test('AC5 AC6 AC7: a bounded maxDepth 1 crawl writes v2 defaults, flags exactly the depth-capped states, and stays safe', async () => {
  const config = cfgFor(tmp('schema-v2-crawl'), { maxDepth: 1 });
  const { graph, runDir, depthCappedByLog } = await crawlLogged(config, 'desktop');

  // AC5: v2 defaults, in memory and in both stores.
  assertV2Defaults(graph, 'desktop');
  assert.equal(graph.snapshot.usedStorageState, false);
  assert.equal(graph.snapshot.configHash, configHash(config));
  assert.deepEqual(readGraphJson(join(runDir, 'graph.json')), JSON.parse(JSON.stringify(graph)));
  const back = assertSqliteMatches(join(runDir, 'graph.sqlite'), graph, 'crawl');

  // AC6: depthCapped is true exactly on the states explore() stopped at the cap.
  const capped = graph.states.filter((st) => st.depthCapped);
  assert.ok(capped.length > 0, 'the crawl reached the depth cap');
  assert.deepEqual(new Set(capped.map((st) => st.id)), depthCappedByLog);
  for (const st of capped) {
    assert.ok(st.depth >= 1, `capped state ${st.id} is at the cap`);
    assert.equal(st.explored, true);
    assert.equal(st.actionsCapped, 0);
    assert.ok(!graph.edges.some((e) => e.from === st.id && e.activated), `capped state ${st.id} was not expanded`);
  }
  const root = graph.states.find((st) => st.depth === 0)!;
  assert.equal(root.depthCapped, false);
  assert.ok(graph.edges.some((e) => e.from === root.id && e.activated), 'the root was expanded');
  assert.ok(graph.states.every((st) => st.depth <= 1));
  // Every state at the cap was reached here, so "at the cap" and "depth-capped" are the same set.
  assert.equal(graph.snapshot.stats.unreachableStates, 0);
  assert.deepEqual(new Set(graph.states.filter((st) => st.depth >= 1).map((st) => st.id)), depthCappedByLog);
  // The one coverage rule: a depth-capped state is partial, never complete.
  const coverage = (st: State) => (!st.explored ? 'unexplored' : st.actionsCapped > 0 || st.depthCapped ? 'partial' : 'complete');
  assert.ok(capped.every((st) => coverage(st) === 'partial'));
  assert.equal(coverage(root), 'complete');
  // graph.sqlite holds the same flags as 1/0.
  for (const st of graph.states) assert.equal(back.states.get(st.id)!.depthCappedRaw, st.depthCapped ? 1 : 0, `depth_capped of ${st.id}`);
  assert.deepEqual(new Set([...back.states.values()].map((r) => r.depthCappedRaw)), new Set([0, 1]));

  // AC7: crawl safety is unchanged.
  assertRequestLogSafe('maxDepth 1 crawl');
  const blocked = graph.edges.filter((e) => !e.activated && e.risk);
  const labels = blocked.map((e) => e.label).join('\n');
  for (const n of ['Delete everything', 'Partner site', 'Get started', 'Checkout']) assert.match(labels, new RegExp(n));
  assert.ok(blocked.every((e) => e.to === null));
  assert.ok(graph.snapshot.stats.blockedRequests >= 1, 'the POST behind "Refresh data" was aborted');
  assert.ok(!graph.states.some((st) => RISKY_PATHS.includes(st.route)));
});

test('AC5: configHash is equal across two runs of one config and changes with budget.maxStates', async () => {
  // maxDepth 0 keeps each run to one state: the hash does not depend on how far the crawl goes.
  const a = await crawlLogged(cfgFor(tmp('schema-v2-crawl'), { maxDepth: 0 }), 'desktop');
  assertRequestLogSafe('run a');
  const b = await crawlLogged(cfgFor(tmp('schema-v2-crawl'), { maxDepth: 0 }), 'desktop');
  assertRequestLogSafe('run b');
  const c = await crawlLogged(cfgFor(tmp('schema-v2-crawl'), { maxDepth: 0, maxStates: 29 }), 'desktop');
  assertRequestLogSafe('run c');
  assert.notEqual(a.runDir, b.runDir);
  assert.match(a.graph.snapshot.configHash, /^[0-9a-f]{64}$/);
  assert.equal(b.graph.snapshot.configHash, a.graph.snapshot.configHash);
  assert.notEqual(c.graph.snapshot.configHash, a.graph.snapshot.configHash);
  for (const r of [a, b, c]) {
    assertV2Defaults(r.graph, 'desktop');
    // With maxDepth 0 the start state itself is depth-capped.
    assert.deepEqual(r.graph.states.map((st) => [st.depth, st.depthCapped, st.explored, st.actionsCapped]), [[0, true, true, 0]]);
    assert.equal(r.graph.snapshot.stats.actionsPerformed, 0);
  }
});

test('public crawl provenance records configured storage even when the role is named signed-out', async () => {
  const config = cfgFor(tmp('schema-v2-storage'), { maxDepth: 0 });
  const stateFile = join(config.outDir, 'synthetic-storage.json');
  writeFileSync(stateFile, JSON.stringify({ cookies: [], origins: [] }));
  config.role.storageState = stateFile;
  const { graph, runDir } = await crawlLogged(config, 'desktop');
  assert.equal(graph.snapshot.role, 'signed-out');
  assert.equal(readGraphJson(join(runDir, 'graph.json')).snapshot.usedStorageState, true);
  assert.equal(readV2(join(runDir, 'graph.sqlite')).snapshot.usedStorageState, true);
});

test('a capped resume that never launches a browser does not record that stored credentials were loaded', async () => {
  const config = cfgFor(tmp('schema-v2-capped'), { maxDepth: 0 });
  const first = await crawlLogged(config, 'desktop');
  assert.equal(first.graph.snapshot.usedStorageState, false);
  // The checkpoint is already past the size ceiling of the resume, which names a storage file that does not exist.
  const stringLimitChars = Math.ceil(statSync(join(first.runDir, 'checkpoint.json')).size * 1.1);
  config.role.storageState = join(config.outDir, 'no-such-storage.json');
  fx.hits.length = 0;
  const again = await new Crawler({ config, viewport: 'desktop', resumeDir: first.runDir, stringLimitChars, log: () => {} }).run();
  assert.match(again.graph.snapshot.stopReason ?? '', /^size-ceiling: /);
  assert.deepEqual(fx.hits, [], 'no browser, no request');
  assert.equal(readGraphJson(join(first.runDir, 'graph.json')).snapshot.usedStorageState, false);
  assert.equal(readV2(join(first.runDir, 'graph.sqlite')).snapshot.usedStorageState, false);
});

test('AC5: a phone crawl is classed mobile and writes the same v2 defaults', async () => {
  const { graph, runDir } = await crawlLogged(cfgFor(tmp('schema-v2-crawl'), { maxDepth: 0 }), 'phone');
  assertV2Defaults(graph, 'mobile');
  // `phone` is an alias for the mobile preset since viewport-presets-crawl-sets (D9): the snapshot is named for the preset.
  assert.equal(graph.snapshot.viewport.name, 'mobile');
  assert.equal(readGraphJson(join(runDir, 'graph.json')).snapshot.viewport.class, 'mobile');
  assertSqliteMatches(join(runDir, 'graph.sqlite'), graph, 'phone crawl');
  assertRequestLogSafe('phone crawl');
});

test('AC6: a state created by addState() starts with depthCapped false; only explore() sets it', async () => {
  // Stop before the first explore(): the start state exists but was never explored, although with
  // maxDepth 0 explore() would cap it at once.
  fx.hits.length = 0;
  const c = new Crawler({
    config: cfgFor(tmp('schema-v2-crawl'), { maxDepth: 0 }), viewport: 'desktop',
    // Requested once the start state exists: a stop also cuts the pauses before it (robots-txt-respect).
    log: (m) => { if (m.startsWith('  + state ')) c.requestStop(); },
  });
  const { graph, runDir } = await c.run();
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.deepEqual(graph.states.map((st) => [st.depth, st.explored, st.depthCapped]), [[0, false, false]]);
  for (const f of UNFILLED_STATE_FIELDS) assert.equal(graph.states[0][f], null);
  const cp = JSON.parse(readFileSync(join(runDir, 'checkpoint.json'), 'utf8')) as { graph: Graph };
  assert.equal(cp.graph.states[0].depthCapped, false);
  assert.equal(cp.graph.snapshot.schemaVersion, 2);
  assertRequestLogSafe('stopped crawl');
});

// ---------- AC8 AC9: docs/graph-schema.md ----------

const DOC = readFileSync(new URL('../docs/graph-schema.md', import.meta.url), 'utf8');
const flat = (s: string): string => s.replace(/\s+/g, ' ');

test('AC9: docs/graph-schema.md is the schemaVersion 2 document', () => {
  assert.match(DOC.split('\n')[0], /^# .*schemaVersion 2\b/);
  assert.match(DOC, /"schemaVersion": 2/);
  const doc = flat(DOC);
  // The one coverage rule, next to State.depthCapped.
  assert.ok(doc.includes('unexplored = !explored'));
  assert.ok(doc.includes('partial = explored && (actionsCapped > 0 || depthCapped)'));
  assert.ok(doc.includes('complete = explored && actionsCapped == 0 && !depthCapped'));
  const depthCappedRow = DOC.split('\n').find((l) => l.startsWith('| `depthCapped`'));
  assert.ok(depthCappedRow, 'State.depthCapped has a row');
  assert.match(depthCappedRow, /bounded/);
  assert.match(depthCappedRow, /maxDepth/);
  assert.match(depthCappedRow, /never set in `?full`? or `?flows`? mode/i);
  assert.match(depthCappedRow, /schema-v2-contract/);
  // The pinned fold rule and the legacy flag.
  assert.ok(doc.includes("visibility !== 'hidden' && box.y < viewport.height && box.x < viewport.width"));
  assert.match(doc, /legacy flag/);
  assert.match(doc, /no leaf reads it/i);
  // robots / excluded are blocked-edge kinds, never fetched and never traversed.
  assert.match(doc, /`robots`[^|]*\|[^|]*never fetched and never traversed/i);
  assert.match(doc, /`excluded`[^|]*\|[^|]*never fetched and never traversed/i);
  // [SEC E2] typed secrets and screenshots.
  assert.match(doc, /secret[^|]*`value: null`/i);
  assert.match(doc, /no `masked` or `truncated` field/i);
});

test('AC8: docs/graph-schema.md maps axe and IBM output to AuditEngineResult', () => {
  const doc = flat(DOC);
  assert.match(doc, /axe-core 4\.14\.1/);
  assert.match(doc, /accessibility-checker-engine 4\.0\.35/);
  // One mapping row (field | axe | IBM) per AuditEngineResult and AuditViolation field.
  const section = DOC.slice(DOC.indexOf('\n### Audit engine mapping'));
  assert.ok(section.length > 100, 'the mapping section exists');
  const rows = section.split('\n').filter((l) => l.startsWith('| `'));
  for (const f of ['engine', 'version', 'sec', 'violations', 'rule', 'impact', 'count', 'boxes', 'rawPath', 'error']) {
    assert.ok(rows.some((l) => l.startsWith(`| \`${f}\` |`) && l.split('|').length >= 5), `mapping row for ${f}`);
  }
  for (const s of ['incomplete', 'POTENTIAL', 'bounds', 'ruleId']) assert.ok(section.includes(s), `mapping mentions ${s}`);
});

test('AC9 (schema sync): every model field and every SQL column is named in docs/graph-schema.md', () => {
  const model = readFileSync(new URL('../src/model.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  const fields = new Set([...model.matchAll(/\b([A-Za-z_]\w*)\??:\s/g)].map((m) => m[1]));
  for (const f of ['depthCapped', 'rawPath', 'navLandmark', 'measureConfigHash', 'checkpointSec', 'apcaLc', 'disallowedHits', 'scrollY']) assert.ok(fields.has(f), `parser found ${f}`);
  const missing = [...fields].filter((f) => !new RegExp(`\\b${f}\\b`).test(DOC));
  assert.deepEqual(missing, [], 'model fields missing from the docs');

  const cols = new Set<string>();
  for (const m of SQL_SCHEMA.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)) {
    for (const line of m[2].split('\n')) {
      const c = line.match(/^\s+([a-z_]+) (TEXT|INTEGER)/);
      if (c) cols.add(c[1]);
    }
  }
  for (const c of ['depth_capped', 'audits_json', 'nav_landmark', 'robots_json', 'viewport_class']) assert.ok(cols.has(c), `parser found ${c}`);
  const sqlSection = DOC.slice(DOC.indexOf('\n## SQLite'));
  assert.ok(sqlSection.length > 100);
  assert.deepEqual([...cols].filter((c) => !new RegExp(`\\b${c}\\b`).test(sqlSection)), [], 'SQL columns missing from the SQLite section');
  for (const kind of ['destructive', 'outbound', 'form-submit', 'session', 'download', 'robots', 'excluded']) assert.ok(DOC.includes(`\`${kind}\``), `RiskKind ${kind} documented`);
});
