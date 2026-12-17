// ui-flows: the read library's flow additions (flowQuantiles, isFlowId, flowTimingLabel) and the pure
// helpers of the Flows table and Flow detail (ui/lib/flows-view.ts, the flow presets in ui/lib/columns.ts).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-flows.feature (read library scenarios).
// ui-engine-ab: engine B's seconds in flowQuantiles, engine B's label, the A/B helpers and the engine B
// column, and the import walk that keeps engine B's module out of src/read and ui/.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-engine-ab.feature.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadApi, ENGINE_B_SECONDS_KEY, flowTimingLabel, isFlowId, NotFoundError } from '../src/read/index.ts';
import { flowQuantilesOf, quantilesCache } from '../src/read/scores.ts';
import { ENGINE_B_VERSION, timeCogulator } from '../src/measure/engines/cogulator.ts';
import { DEFAULT_PRESETS, timeKlm } from '../src/measure/engines/klm.ts';
import type { FlowPath, Operator, PathTiming } from '../src/measure/engines/types.ts';
import { importsOf, walkImports } from './import-walk.ts';
import { FLOW_ID_MAX, FLOW_ID_RE } from '../src/measure/config.ts';
import { timingLabel } from '../src/measure/engines/klm.ts';
import { REGISTRY } from '../src/measure/leaves/registry.ts';
import { resolvedMeasureConfig, type LeafValue, type ScoresFile } from '../src/measure/scores.ts';
import {
  actionWords, blockedText, declaredSegments, decodeFlowParam, ENGINE_B_CAVEAT, ENGINE_B_COLUMN, ENGINE_B_COLUMN_LABEL, engineDifference, engineTiming,
  flowColumnLabel, flowsErrorClass, flowUnit, kindTag, MINUS, operatorText, segmentRole, segmentView, stepOperators, subtotalOf, totalText,
} from '../ui/lib/flows-view.ts';
import {
  familiesOf, flowPresetsFor, MAX_GROUPS, memberGroupCount, parseCols, serializeCols, STATE_PRESET_REASON, withEngineBColumn,
} from '../ui/lib/columns.ts';
import { quintileBin } from '../ui/lib/scale.ts';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-read-flows-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const SET = 'f-signed-out-set-20261123T000000Z';
const ok = (value: number): LeafValue => ({ value, status: 'ok', coverage: 'complete', error: null });
const na: LeafValue = { value: null, status: 'n/a', coverage: 'complete', error: 'no state matches' };
const failed: LeafValue = { value: null, status: 'failed', coverage: 'complete', error: 'engine A fell over' };

/** A scores.json text whose flows have the given path leaves. */
function scores(snapshotId: string, viewportClass: ScoresFile['viewportClass'], flows: Record<string, Record<string, LeafValue>>, crawlSet: string | null = SET): string {
  return JSON.stringify({
    scoresVersion: 1, snapshotId, crawlSet, viewportClass, graphHash: 'x', measureConfigHash: 'x', measureConfig: {},
    measureVersion: 'measure@2', registryVersion: 5, measuredAt: '2026-11-23T00:00:00.000Z', states: {},
    flows: Object.fromEntries(Object.entries(flows).map(([id, leaves]) => [id, {
      id, name: id, kind: id.startsWith('auto:') ? 'auto' : 'config', status: 'resolved', path: null, fewestHops: null, leaves, timings: {},
    }])),
    app: { leaves: {}, completenessByFeature: {} },
  });
}

/** A runs root with crawl set SET: members d1 and d2 (desktop) and m1 (mobile). */
function root(files: Record<'d1' | 'd2' | 'm1', string>): { root: string; api: ReturnType<typeof createReadApi> } {
  const base = tmp('root');
  const r = join(base, 'runs');
  for (const [id, text] of Object.entries(files)) {
    mkdirSync(join(r, id), { recursive: true });
    writeFileSync(join(r, id, 'scores.json'), text);
  }
  mkdirSync(join(r, 'sets', SET), { recursive: true });
  const vp = (name: string, cls: string, width: number) => ({ name, class: cls, width, height: 900, isMobile: false, hasTouch: false, source: 'preset' });
  writeFileSync(join(r, 'sets', SET, 'set.json'), JSON.stringify({
    setVersion: 1, id: SET, target: 'f', role: 'signed-out', mode: 'bounded', configPath: 'c.json', configHash: 'x',
    createdAt: '2026-11-23T00:00:00Z', status: 'complete', breakpoints: null,
    viewports: [vp('desktop', 'desktop', 1440), vp('wide', 'desktop', 1920), vp('mobile', 'mobile', 390)],
    members: [
      { viewportName: 'desktop', snapshotId: 'd1', runDir: null, status: 'complete' },
      { viewportName: 'wide', snapshotId: 'd2', runDir: null, status: 'complete' },
      { viewportName: 'mobile', snapshotId: 'm1', runDir: null, status: 'complete' },
    ],
  }));
  return { root: r, api: createReadApi({ runsRoot: r, home: join(base, 'home'), curvesRepo: null }) };
}

const AUTO = `auto:${'a'.repeat(16)}`;
const FILES = {
  d1: scores('d1', 'desktop', { publish: { 'path.steps': ok(5), 'path.seconds': ok(12.5) }, nowhere: { 'path.steps': na, 'path.seconds': na } }),
  d2: scores('d2', 'desktop', { publish: { 'path.steps': ok(5), 'path.seconds': failed }, [AUTO]: { 'path.steps': ok(1), 'path.seconds': ok(2) } }),
  m1: scores('m1', 'mobile', { publish: { 'path.steps': ok(9), 'path.seconds': ok(30) } }),
};

test('flowQuantiles: within-set, per leaf, over every flow (auto included) of the members of one class; mid-rank, hand-checked', () => {
  const { api } = root(FILES);
  const q = api.flowQuantiles(SET, { viewportClass: 'desktop' });
  // path.steps over desktop: d1 publish 5, d2 publish 5, d2 auto 1. 1: 0.5/3 = 1/6. 5: (1 + 1)/3 = 2/3.
  assert.deepEqual(q['path.steps@flow'], { 'd1:publish': 2 / 3, 'd2:publish': 2 / 3, [`d2:${AUTO}`]: 1 / 6 });
  // n/a (not found) and failed values get no quantile and are not counted: n = 2 for path.seconds.
  assert.deepEqual(q['path.seconds@flow'], { 'd1:publish': 0.75, [`d2:${AUTO}`]: 0.25 });
  assert.deepEqual(Object.keys(q).sort(), ['path.seconds@flow', 'path.steps@flow']);
  assert.deepEqual([quintileBin(q['path.steps@flow']['d1:publish']), quintileBin(q['path.steps@flow'][`d2:${AUTO}`])], [4, 1]);
  const mobile = api.flowQuantiles(SET, { viewportClass: 'mobile' });
  assert.deepEqual(mobile, { 'path.steps@flow': { 'm1:publish': 0.5 }, 'path.seconds@flow': { 'm1:publish': 0.5 } });
  assert.deepEqual(api.flowQuantiles(SET, { viewportClass: 'tablet' }), {}, 'a class with no member has no quantiles');
  // State-leaf quantiles are unaffected by flows, and the two caches never share a key.
  assert.deepEqual(api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'page' }), {});
});

test('flowQuantilesOf is pure and ignores malformed flows', () => {
  const a = JSON.parse(FILES.d1) as ScoresFile;
  const damaged = { ...a, flows: { x: null, y: { leaves: null }, z: { leaves: { 'path.steps': { value: 'NaN', status: 'ok' } } } } } as unknown as ScoresFile;
  assert.deepEqual(flowQuantilesOf([{ snapshotId: 'a', scores: a }, { snapshotId: 'b', scores: damaged }])['path.steps@flow'], { 'a:publish': 0.5 });
});

test('flowQuantiles is cached by content and leaves out members of another set or class, and corrupt ones', () => {
  const { root: r, api } = root(FILES);
  const first = api.flowQuantiles(SET, { viewportClass: 'desktop' });
  assert.ok(Object.isFrozen(first));
  assert.equal(api.flowQuantiles(SET, { viewportClass: 'desktop' }), first);
  assert.ok(quantilesCache.keys().some((k) => k.startsWith(`${SET}|desktop|flow|`)));
  writeFileSync(join(r, 'd2', 'scores.json'), scores('d2', 'desktop', { publish: { 'path.steps': ok(1) } }, 'other-signed-out-set-20261121T000000Z'));
  assert.deepEqual(api.flowQuantiles(SET, { viewportClass: 'desktop' })['path.steps@flow'], { 'd1:publish': 0.5 });
  writeFileSync(join(r, 'd2', 'scores.json'), '{ not json');
  assert.deepEqual(api.flowQuantiles(SET, { viewportClass: 'desktop' })['path.steps@flow'], { 'd1:publish': 0.5 });
});

test('[SEC MOD-4] flowQuantiles: a malformed or unknown set id, or an unknown class, is NotFoundError', () => {
  const { api } = root(FILES);
  const notFound = (e: unknown): boolean => e instanceof NotFoundError;
  for (const id of ['../x', '/etc/passwd', 'none-signed-out-set-20990101T000000Z', `${SET}/..`]) {
    assert.throws(() => api.flowQuantiles(id, { viewportClass: 'desktop' }), notFound, id);
  }
  assert.throws(() => api.flowQuantiles(SET, { viewportClass: 'wide' as 'desktop' }), notFound);
  assert.throws(() => api.flowQuantiles(SET, null as unknown as { viewportClass: 'desktop' }), notFound);
});

test('[SEC MOD-4] isFlowId accepts a declared slug and auto:<state id> only', () => {
  for (const ok of ['publish-campaign', 'sugg-4be1a09c', 'a', `auto:${'0123456789abcdef'}`, 'x'.repeat(FLOW_ID_MAX)]) assert.equal(isFlowId(ok), true, ok);
  for (const bad of [
    '', '../x', '..', 'a/b', 'auto:../x', 'auto:', `auto:${'A'.repeat(16)}`, `auto:${'a'.repeat(17)}`, 'x'.repeat(FLOW_ID_MAX + 1), 'Publish', 'a--b', '-a',
    'a b', '<img>', null, undefined, 3, {},
  ]) {
    assert.equal(isFlowId(bad), false, String(bad));
  }
  // Declared ids follow the config rule exactly (FLOW_ID_RE, FLOW_ID_MAX in src/measure/config.ts).
  for (const s of ['abc', 'a-b-c', 'a_b', 'A', 'sugg-0', '9-9']) assert.equal(isFlowId(s), FLOW_ID_RE.test(s), s);
});

test('flowTimingLabel: engine A\'s label with the preset in force for the scores\' class', () => {
  const t = { engine: 'A', version: 'klm@1' };
  const mc = { ...resolvedMeasureConfig('t'), presetFor: { desktop: 'mouse@1', tablet: 'touch@1', mobile: 'touch@1', custom: 'mouse@1' } };
  assert.equal(flowTimingLabel({ measureConfig: mc, viewportClass: 'desktop' }, t), 'relative/predicted (A klm@1, mouse@1)');
  assert.equal(flowTimingLabel({ measureConfig: mc, viewportClass: 'mobile' }, t), timingLabel(t, 'touch@1'));
  // No measure config file: presetFor 'none', so the class default.
  assert.equal(flowTimingLabel({ measureConfig: resolvedMeasureConfig('t'), viewportClass: 'tablet' }, t), 'relative/predicted (A klm@1, touch@1)');
  // A declared preset that fails validation still names itself.
  const broken = { ...mc, presets: { mine: { name: 'mine' } }, presetFor: { ...mc.presetFor, desktop: 'mine' } } as unknown as typeof mc;
  assert.equal(flowTimingLabel({ measureConfig: broken, viewportClass: 'desktop' }, t), 'relative/predicted (A klm@1, mine)');
});

test('flows-view: kind tags, seconds rounding, units, action words and the blocked text', () => {
  assert.deepEqual([kindTag('config', 'a'), kindTag('config', 'sugg-1'), kindTag('joined', 'j'), kindTag('auto', `auto:${'a'.repeat(16)}`)],
    ['config', 'accepted suggestion', 'joined', 'auto']);
  assert.deepEqual([totalText(13.14), totalText(2), operatorText(1.1), operatorText(0.125)], ['13.1', '2.0', '1.10', '0.13']);
  assert.equal(flowUnit('path.seconds', 's-relative'), 'relative/predicted');
  assert.equal(flowUnit('path.typing', 'chars'), 'chars');
  const control = { role: 'textbox', name: 'Email', risk: null } as never;
  assert.equal(actionWords({ action: { type: 'type', controlKey: 'k', value: 'x'.repeat(22) }, control }), 'type textbox "Email" (22 keys)');
  assert.equal(actionWords({ action: { type: 'click', controlKey: 'k', value: null }, control: { role: 'button', name: 'Invite' } as never }), 'click button "Invite"');
  assert.equal(actionWords({ action: { type: 'navigate', controlKey: null, value: 'javascript:x' }, control: null }), 'go to');
  assert.equal(blockedText({ control: { risk: 'form-submit' } as never }), 'Blocked: never pressed (form-submit)');
  assert.equal(decodeFlowParam('auto%3Aabc'), 'auto:abc');
  assert.equal(decodeFlowParam('%E0%A4%A'), null);
  assert.equal(decodeFlowParam('..%2Fx'), '../x');
  assert.equal(isFlowId(decodeFlowParam('..%2Fx')), false);
  const flows = [{ id: 'j', segments: [{ role: 'admin' }, { role: 'member' }] }];
  assert.deepEqual([segmentRole(flows, 'j', 0), segmentRole(flows, 'j', 1), segmentRole(flows, 'j', 2), segmentRole(null, 'j', 0)], ['admin', 'member', null, null]);
});

test('flows-view: flowsError picks a designed class and never returns the raw message', () => {
  for (const [msg, cls] of [
    ['state f1 is not in the graph of segment 1', 'joined-segment'],
    ['graph has no start state', 'graph'],
    ['engine A returned no finite seconds', 'engine'],
    ['boom <img src=x>', 'unexpected'],
    [undefined, 'unexpected'],
  ] as const) {
    const c = flowsErrorClass(msg);
    assert.equal(c.cls, cls, String(msg));
    if (msg) assert.ok(!c.title.includes(msg) && !c.text.includes(msg));
  }
});

test('flow presets and groups: Flows applies on the Flows table, the state presets are disabled with their reason; members are groups', () => {
  const families = familiesOf(REGISTRY.leaves, 'flow');
  assert.deepEqual(families.map((f) => f.id), ['path']);
  assert.ok(families[0].leaves.some((l) => l.id === 'path.seconds'));
  const presets = flowPresetsFor(families);
  assert.equal(presets[0].id, 'flows');
  assert.deepEqual(presets[0].selection, { leaves: ['path.steps', 'path.clicks', 'path.typing', 'path.seconds'], families: true, complexity: true });
  for (const p of presets.slice(1)) assert.deepEqual([p.selection, p.reason], [null, STATE_PRESET_REASON]);
  // Identity + 5 members + Scores is exactly the limit of 7.
  assert.equal(memberGroupCount({ families: true, complexity: false }, 5), MAX_GROUPS);
  assert.equal(memberGroupCount({ families: false, complexity: false }, 3), 4);
});

test('flows-view: segments are bounded by the declaration (or seams + 1) and the steps; a corrupt segment never allocates or throws', () => {
  const flows = [{ id: 'j', segments: [{ role: 'admin' }, { role: 'member' }] }, { id: 'c', to: {} }];
  assert.equal(declaredSegments(flows, 'j'), 2);
  assert.equal(declaredSegments(flows, 'c'), null);
  assert.equal(declaredSegments('x', 'j'), null);
  assert.deepEqual(segmentView([0, 0, 0, 1], [3], 2), { count: 2, segments: [0, 0, 0, 1] });
  // A corrupt segment (1e10, negative, fractional, NaN, a string) is clamped into [0, count).
  assert.deepEqual(segmentView([1e10], [], null), { count: 1, segments: [0] });
  assert.deepEqual(segmentView([0, 1e10, -3, 0.5, Number.NaN, '1'], [1], 2), { count: 2, segments: [0, 1, 0, 0, 0, 0] });
  // Seams that are not step indices do not count; a huge declaration is capped by the steps.
  assert.deepEqual(segmentView([0, 0], [1e10, -1, 'x', 1], null), { count: 2, segments: [0, 0] });
  assert.equal(segmentView([0], null, 1e9).count, 1);
  assert.deepEqual(segmentView([], undefined, null), { count: 1, segments: [] });
});

// ---------- ui-engine-ab ----------

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** A scores.json text whose flows carry the given timings (and status). */
function timedScores(
  snapshotId: string, flows: Record<string, { status?: 'resolved' | 'not-found'; timings: Record<string, unknown> }>, cls: ScoresFile['viewportClass'] = 'desktop',
): string {
  return JSON.stringify({
    ...JSON.parse(scores(snapshotId, cls, {})),
    flows: Object.fromEntries(Object.entries(flows).map(([id, f]) => [id, {
      id, name: id, kind: 'config', status: f.status ?? 'resolved', path: null, fewestHops: null, leaves: { 'path.steps': ok(3) }, timings: f.timings,
    }])),
  });
}
const tB = (seconds: unknown): Record<string, unknown> => ({ engine: 'B', version: 'cogulator@e1fd3ff', seconds, operators: [] });

test('ui-engine-ab: flowQuantiles ranks engine B\'s stored seconds under timings.B@flow; flows without a finite B get no rank', () => {
  assert.equal(ENGINE_B_SECONDS_KEY, 'timings.B@flow');
  const { api } = root({
    d1: timedScores('d1', { a: { timings: { B: tB(10) } }, b: { timings: { B: tB(20) } }, old: { timings: {} }, gone: { status: 'not-found', timings: { B: tB(5) } } }),
    d2: timedScores('d2', { a: { timings: { B: tB(20) } }, bad: { timings: { B: tB('NaN') } }, nul: { timings: { B: null } } }),
    m1: timedScores('m1', { a: { timings: { B: tB(1) } } }, 'mobile'),
  });
  const q = api.flowQuantiles(SET, { viewportClass: 'desktop' });
  // 10, 20, 20 over desktop: 10 -> 0.5/3 = 1/6; 20 -> (1 + 1)/3 = 2/3. Older, not-found, non-finite and null B: no rank.
  assert.deepEqual(q[ENGINE_B_SECONDS_KEY], { 'd1:a': 1 / 6, 'd1:b': 2 / 3, 'd2:a': 2 / 3 });
  assert.equal(q['path.steps@flow' as keyof typeof q] !== undefined, true, 'the path leaves are still ranked');
  assert.deepEqual(api.flowQuantiles(SET, { viewportClass: 'mobile' })[ENGINE_B_SECONDS_KEY], { 'm1:a': 0.5 });
  // A set measured before engine B has no B key at all.
  assert.equal(flowQuantilesOf([{ snapshotId: 'x', scores: JSON.parse(FILES.d1) as ScoresFile }])[ENGINE_B_SECONDS_KEY], undefined);
});

test('ui-engine-ab: flowTimingLabel labels engine B from the stored timing, with the same preset as A', () => {
  const mc = { ...resolvedMeasureConfig('t'), presetFor: { desktop: 'mouse@1', tablet: 'touch@1', mobile: 'touch@1', custom: 'mouse@1' } };
  assert.equal(flowTimingLabel({ measureConfig: mc, viewportClass: 'desktop' }, { engine: 'B', version: ENGINE_B_VERSION }), `relative/predicted (B ${ENGINE_B_VERSION}, mouse@1)`);
  assert.equal(flowTimingLabel({ measureConfig: mc, viewportClass: 'mobile' }, { engine: 'B', version: 'cogulator@1234567' }), 'relative/predicted (B cogulator@1234567, touch@1)');
});

test('ui-engine-ab: engine B\'s module is unreachable from src/read and imported nowhere under ui/app or ui/lib', () => {
  const reached = [...walkImports(join(REPO, 'src', 'read', 'index.ts')).keys()];
  for (const f of ['cogulator.ts', 'cogulator-operators.ts']) assert.ok(!reached.includes(join(REPO, 'src', 'measure', 'engines', f)), `${f} is not reachable from src/read`);
  assert.ok(reached.includes(join(REPO, 'src', 'measure', 'engines', 'klm.ts')), 'the walk does reach the engines directory (klm.ts, the label)');
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (['node_modules', '.next', 'test-results', 'playwright-report', 'e2e'].includes(n)) return [];
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|mjs|js)$/.test(n) ? [p] : [];
  });
  const offenders = [...files(join(REPO, 'ui', 'app')), ...files(join(REPO, 'ui', 'lib'))]
    .filter((f) => importsOf(f).specifiers.some((s) => /cogulator|leaves\/path-cost|measure\/index/.test(s)));
  assert.deepEqual(offenders, []);
});

/** A two-step path: a click, then a type of five characters (B: one Type for the value). */
function abPath(): FlowPath {
  const control = (name: string) => ({ box: { x: 20, y: 40, width: 120, height: 32 }, role: 'button', name, key: name }) as never;
  return {
    flowId: 'f', seams: [], viewport: { name: 'desktop', width: 1440, height: 900, class: 'desktop' },
    steps: [
      { from: 'a', to: 'b', action: { type: 'click', controlKey: 'go', value: null }, control: control('go'), blocked: false, segment: 0 },
      { from: 'b', to: 'b', action: { type: 'type', controlKey: 'name', value: 'hello' }, control: control('name'), blocked: false, segment: 0 },
    ],
  } as FlowPath;
}

test('ui-engine-ab: step alignment is by Operator.step only; each engine\'s subtotals sum to its total', () => {
  const ctx = { choiceSec: () => 0.42 };
  const a = timeKlm(abPath(), DEFAULT_PRESETS['mouse@1'], ctx);
  const b = timeCogulator(abPath(), DEFAULT_PRESETS['mouse@1'], ctx);
  for (const t of [a, b]) {
    const subs = [0, 1].map((i) => subtotalOf(stepOperators(t, i)) as number);
    assert.ok(Math.abs(subs[0] + subs[1] - t.seconds) < 1e-9, `${t.engine} subtotals sum to its total`);
  }
  // The engines differ in operator count within a step (A: one K per character; B: one Type).
  assert.equal(stepOperators(a, 1)?.filter((o) => o.op === 'K').length, 5);
  assert.equal(stepOperators(b, 1)?.filter((o) => o.op === 'K').length, 1);
  assert.match(String(stepOperators(b, 1)?.find((o) => o.op === 'K')?.note), /^Type; 5 characters$/);
  // A step B has no operator for: an empty list (the page draws a dash); no timing: null.
  assert.deepEqual(stepOperators(b, 7), []);
  assert.equal(subtotalOf([]), null);
  assert.equal(stepOperators(null, 0), null);
  // Non-finite operators are left out.
  const damaged = { operators: [{ op: 'M', seconds: Number.NaN, step: 0, note: null }, { op: 'P', seconds: 1, step: 0, note: null }] as Operator[] };
  assert.deepEqual(stepOperators(damaged, 0)?.map((o) => o.op), ['P']);
});

test('ui-engine-ab: engineTiming takes only a usable stored timing', () => {
  const good: PathTiming = { engine: 'B', version: 'v', seconds: 2, operators: [] };
  assert.equal(engineTiming({ timings: { B: good } }, 'B'), good);
  for (const timings of [{}, { B: null }, { B: { seconds: 'x', operators: [] } }, { B: { seconds: Number.POSITIVE_INFINITY, operators: [] } }, { B: { seconds: 1 } }, null, 'x']) {
    assert.equal(engineTiming({ timings }, 'B'), null, JSON.stringify(timings));
  }
  assert.equal(engineTiming({ timings: Object.create({ B: good }) }, 'B'), null, 'an inherited key is not a timing');
  assert.equal(engineTiming(null, 'B'), null);
});

test('ui-engine-ab: B − A to 0.1 with an explicit sign and B / A to 0.01, as text', () => {
  assert.deepEqual(engineDifference(18.4, 21.0), { diff: '+2.6', ratio: '1.14' });
  assert.deepEqual(engineDifference(19.94, 17.39), { diff: `${MINUS}2.6`, ratio: '0.87' });
  assert.deepEqual(engineDifference(16.11, 12.24), { diff: `${MINUS}3.9`, ratio: '0.76' });
  assert.deepEqual(engineDifference(2, 2.04), { diff: '0.0', ratio: '1.02' });
  assert.deepEqual(engineDifference(0, 1), { diff: '+1.0', ratio: null });
  assert.equal(engineDifference(null, 1), null);
  assert.equal(engineDifference(1, null), null);
  assert.equal(engineDifference(Number.NaN, 1), null);
  assert.equal(MINUS, '−');
  assert.match(ENGINE_B_CAVEAT, /check on engine A's constants, not a second model/);
  assert.match(ENGINE_B_CAVEAT, /no pointing geometry/);
  assert.match(ENGINE_B_CAVEAT, /choice time/);
});

test('ui-engine-ab: the B seconds column is an optional column of the Path group, in no preset\'s default', () => {
  const base = familiesOf(REGISTRY.leaves, 'flow');
  const families = withEngineBColumn(base);
  assert.equal(base[0].leaves.some((l) => l.id === ENGINE_B_COLUMN), false, 'the input is not changed');
  const b = families[0].leaves.at(-1);
  assert.deepEqual([b?.id, b?.family, b?.label, b?.unit], [ENGINE_B_COLUMN, 'path', ENGINE_B_COLUMN_LABEL, 'relative/predicted']);
  assert.match(String(b?.note), /not a leaf \(no score\)/);
  assert.deepEqual(flowPresetsFor(families)[0].selection, flowPresetsFor(base)[0].selection, 'the Flows preset default is unchanged');
  const sel = parseCols(`path.steps,${ENGINE_B_COLUMN},families`, families);
  assert.deepEqual(sel, { leaves: ['path.steps', ENGINE_B_COLUMN], families: true, complexity: false });
  assert.equal(parseCols(serializeCols(sel as never), families)?.leaves.includes(ENGINE_B_COLUMN), true);
  // Without the column in the families (the States table), the token is dropped.
  assert.deepEqual(parseCols(ENGINE_B_COLUMN, base)?.leaves, []);
  assert.equal(flowUnit(ENGINE_B_COLUMN, undefined), 'relative/predicted');
  assert.deepEqual([flowColumnLabel('path.seconds'), flowColumnLabel(ENGINE_B_COLUMN), flowColumnLabel('path.steps')], ['A seconds', 'B seconds', 'steps']);
  // Members are the groups: the B column never adds one.
  assert.equal(memberGroupCount({ families: true, complexity: true }, 3), 5);
});
