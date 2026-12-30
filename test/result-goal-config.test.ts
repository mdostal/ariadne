// flow-result-goal, the parts without a browser: `measure.flows[].goal.result` parsing and
// validation, the spec hash that ties a probe to its flow, results.json reading, and how the digest
// merges a probe into a flow (steps count the press, unmeasurable flows stay listed, old route-only
// flows unchanged). The browser half is test/result-goal.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, configHash, ConfigError, DEFAULTS, type DigestConfig, type FlowSpec } from '../src/config.ts';
import { measure, measureFlow } from '../src/digest.ts';
import { measuresMarkdown } from '../src/digest-out.ts';
import { SCHEMA_VERSION, type Control, type Edge, type Graph, type State } from '../src/model.ts';
import {
  isBlockedWrite, outcomeFor, readResults, RESULT_TIMEOUT_MS, RESULTS_FILE, RESULTS_VERSION, resultSpecHash,
  type ResultOutcome, type ResultsFile,
} from '../src/result-goal.ts';

const base = { target: 't', startUrl: 'https://app.test/' };
const withFlows = (flows: unknown[], thresholds?: unknown) => buildConfig({ ...base, measure: { flows, ...(thresholds ? { thresholds: { flow: thresholds } } : {}) } } as Parameters<typeof buildConfig>[0]);
const rejects = (flows: unknown[], re: RegExp) =>
  assert.throws(() => withFlows(flows), (e: unknown) => e instanceof ConfigError && re.test(e.message), `${JSON.stringify(flows)} should fail with ${re}`);

test('goal.result: every signal parses, alone or with a route goal', () => {
  const flows: FlowSpec[] = [
    { name: 'a', goal: { result: { selector: 'video.preview', timeoutMs: 5000 } }, finalAction: 'start preview' },
    { name: 'b', goal: { result: { text: 'listening|\\d+ dB' } }, finalAction: '^listen' },
    { name: 'c', goal: { result: { role: 'status' } }, finalAction: 'run echo test' },
    { name: 'd', goal: { result: { role: 'alert', name: 'check (passed|failed)' } }, finalAction: 'run full check' },
    { name: 'e', goal: { result: { liveRegion: true } }, finalAction: 'tone left' },
    { name: 'f', goal: { result: { attribute: { selector: 'video', name: 'readyState', value: '^[34]$' } } }, finalAction: 'start' },
    { name: 'g', goal: { result: { urlHash: '^#quickstart$' } }, finalAction: '^install$' },
    { name: 'h', goal: { route: '^/assistant', result: { liveRegion: true, text: 'done' } }, finalAction: 'run full check' },
    { name: 'i', goal: { route: '^/settings' } },
  ];
  const c = withFlows(flows);
  assert.deepEqual(c.measure.flows, flows);
  // Thresholds take the two result measures; the default flags a press slower than 3 s.
  assert.equal(c.measure.thresholds.flow.resultMs, 3000);
  assert.equal(withFlows(flows, { timeToResultMs: 8000 }).measure.thresholds.flow.timeToResultMs, 8000);
  assert.equal(RESULT_TIMEOUT_MS, 10_000);
});

test('goal.result: validation names the flow and the field', () => {
  const f = (result: unknown, over: Record<string, unknown> = {}) => [{ name: 'cam', goal: { result }, finalAction: 'start', ...over }];
  rejects(f({}), /"cam": goal\.result needs at least one signal/);
  rejects(f({ liveRegion: false }), /needs at least one signal/);
  rejects(f({ timeoutMs: 500 }), /needs at least one signal/);
  rejects(f('video'), /goal\.result must be an object/);
  rejects(f({ selector: 'video', when: 'now' }), /goal\.result\.when is not a setting/);
  rejects(f({ selector: '' }), /goal\.result\.selector must be a non-empty CSS selector/);
  rejects(f({ selector: 'text=Ready' }), /goal\.result\.selector/);
  rejects(f({ text: '(' }), /goal\.result\.text: invalid regex/);
  rejects(f({ urlHash: '[' }), /goal\.result\.urlHash: invalid regex/);
  rejects(f({ name: 'ok' }), /goal\.result\.name needs role/);
  rejects(f({ role: 'Status!' }), /goal\.result\.role must be an ARIA role name/);
  rejects(f({ role: 'status', name: '(' }), /goal\.result\.name: invalid regex/);
  rejects(f({ liveRegion: 'yes' }), /goal\.result\.liveRegion must be true or false/);
  rejects(f({ attribute: 'aria-pressed' }), /goal\.result\.attribute must be \{ selector, name, value \}/);
  rejects(f({ attribute: { selector: 'button', name: 'aria-pressed' } }), /goal\.result\.attribute\.value must be a non-empty regex/);
  rejects(f({ attribute: { selector: 'button', name: '1bad', value: 'true' } }), /goal\.result\.attribute\.name must be/);
  rejects(f({ attribute: { selector: 'button', name: 'aria-pressed', value: 'true', on: 1 } }), /goal\.result\.attribute\.on is not a setting/);
  for (const t of [0, 99, 120_001, 1.5, '5000']) rejects(f({ selector: 'video', timeoutMs: t }), /goal\.result\.timeoutMs must be an integer from 100 to 120000/);
  // A steps flow has no goal, so no result; a goal with a result still needs no steps.
  rejects([{ name: 's', steps: ['a'], goal: { result: { selector: 'x' } } }], /give exactly one of goal or steps/);
  assert.throws(() => withFlows([], { resultSeconds: 3 }), /measure\.thresholds\.flow\.resultSeconds: unknown measure/);
});

test('goal.result is not part of configHash: adding one never makes a crawl set stale', () => {
  const plain = buildConfig({ ...base, measure: { flows: [{ name: 'x', goal: { route: '^/x' } }] } });
  const withResult = buildConfig({ ...base, measure: { flows: [{ name: 'x', goal: { route: '^/x', result: { selector: '#ok' } }, finalAction: 'go' }] } });
  assert.equal(configHash(plain), configHash(withResult));
});

test('resultSpecHash: key order does not matter; any change to the route, the result or the final action does', () => {
  const a: FlowSpec = { name: 'n', goal: { route: '^/c', result: { selector: 'video', timeoutMs: 400 } }, finalAction: 'start' };
  const b = JSON.parse('{"finalAction":"start","goal":{"result":{"timeoutMs":400,"selector":"video"},"route":"^/c"},"name":"n"}') as FlowSpec;
  assert.equal(resultSpecHash(a), resultSpecHash(b));
  assert.notEqual(resultSpecHash(a), resultSpecHash({ ...a, finalAction: 'begin' }));
  assert.notEqual(resultSpecHash(a), resultSpecHash({ ...a, goal: { route: '^/c', result: { selector: 'canvas', timeoutMs: 400 } } }));
  assert.notEqual(resultSpecHash(a), resultSpecHash({ ...a, goal: { route: '^/d', result: { selector: 'video', timeoutMs: 400 } } }));
  // The name is not hashed (it is matched by name), the description neither.
  assert.equal(resultSpecHash(a), resultSpecHash({ ...a, description: 'x' }));
});

test('isBlockedWrite: only writes safety refused count, not analytics hosts or beacons', () => {
  assert.equal(isBlockedWrite('write: POST app.test/api/ping'), true);
  assert.equal(isBlockedWrite('blockRequestPatterns: POST us.posthog.com/e'), false);
  assert.equal(isBlockedWrite('page guard: beacon app.test/collect'), false);
  assert.equal(isBlockedWrite('off the allowed origins: GET cdn.other.test/x.js'), false);
});

// ---------- the digest ----------

function ctl(name: string): Control {
  return {
    key: `button|${name}|0`, role: 'button', name, tag: 'button', selector: { role: 'button', name, nth: 0, testId: null, css: 'x' },
    box: { x: 0, y: 0, width: 10, height: 10 }, visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null,
    riskReason: null, required: false, groupId: null, landmark: null, navLandmark: null,
  };
}
function st(id: string, route: string, depth: number, controls: Control[]): State {
  return {
    id, url: `https://app.test${route}`, route, title: id, headings: [], dialogs: [], selectedTabs: [], depth,
    entryUrl: `https://app.test${route}`, parent: null, via: null, textLength: 600, pageHeight: 900, controls, discoveredAt: 'x',
    explored: true, actionsCapped: 0, wordCount: 100, sectionCount: 3, depthCapped: false, screenshot: null, landmarks: null,
    stepMarkers: null, styles: null, contrastSamples: null, audits: null,
  };
}
function edge(from: string, to: string, label: string): Edge {
  return { from, to, action: { type: 'click', controlKey: `button|${label}|0`, value: null }, label, activated: true, risk: null, targetUrl: null, note: null };
}
/** hub -> camera (a "Start preview" button that changes nothing structural, so no edge for it) and hub -> about. */
function graph(): Graph {
  return {
    snapshot: {
      id: 'snap-r', schemaVersion: SCHEMA_VERSION, target: 'app', startUrl: 'https://app.test/', appVersion: null,
      role: 'signed-out', viewport: { name: 'desktop', width: 1280, height: 800, class: 'desktop' }, crawlSet: null, mode: 'full',
      theme: 'default', configHash: 'c'.repeat(64), measureConfigHash: null, exemplar: null, robots: null, startedAt: 'x', finishedAt: 'x',
      status: 'complete', stopReason: null, ariadneVersion: '0.3.1', budget: { maxDepth: 3 },
      stats: { actionsPerformed: 0, actionsFailed: 0, replays: 0, unreachableStates: 0, blockedRequests: 0, nearDuplicateMerges: 0, budgetSkips: 0, elapsedSec: 0, screenshotSec: 0, auditSec: null, styleSec: null, checkpointSec: 0 },
    },
    states: [st('hub', '/', 0, [ctl('Camera'), ctl('About')]), st('cam', '/camera', 1, [ctl('Start preview')]), st('about', '/about', 1, [])],
    edges: [edge('hub', 'cam', 'click button "Camera"'), edge('hub', 'about', 'click button "About"')],
  };
}
function cfg(flows: FlowSpec[], flowThresholds: DigestConfig['thresholds']['flow'] = DEFAULTS.measure.thresholds.flow): DigestConfig {
  const c = structuredClone(DEFAULTS.measure);
  return { ...c, flows, thresholds: { ...c.thresholds, flow: flowThresholds } };
}
const CAMERA: FlowSpec = { name: 'camera', goal: { route: '^/camera', result: { selector: 'video' } }, finalAction: 'start preview' };
function outcome(f: FlowSpec, o: Partial<ResultOutcome>): ResultOutcome {
  return {
    name: f.name, specHash: resultSpecHash(f), status: 'reached', signal: 'selector', detail: null, reason: null, steps: 2, routeSteps: 1,
    pressed: 'click button "Start preview"', resultMs: 120, timeToResultMs: 1900, blockedRequests: [], ...o,
  };
}
const file = (flows: ResultOutcome[], snapshotId = 'snap-r'): ResultsFile => ({ resultsVersion: RESULTS_VERSION, snapshotId, probedAt: 'x', flows });

test('digest, route-only flows: measured from the graph exactly as before, status route-only', () => {
  const g = graph();
  const route: FlowSpec = { name: 'about', goal: { route: '^/about' } };
  const before: FlowSpec = { name: 'camera (old style)', goal: { route: '^/camera' }, finalAction: 'start preview' };
  const m = measureFlow(g, route, cfg([route]));
  assert.equal(m.found, true);
  assert.equal(m.steps, 1);
  assert.equal(m.resultStatus, 'route-only');
  assert.equal(m.result, null);
  // Without a result goal, finalAction is the never-pressed last step. No edge for the press, but
  // the state lists the control, so the flow is found (PANT-4395) and nothing is probed.
  const old = measureFlow(g, before, cfg([before]), undefined, file([]));
  assert.equal(old.found, true);
  assert.equal(old.steps, 2);
  assert.deepEqual(old.path[1], { from: 'cam', to: null, label: 'click button "Start preview"', type: 'click', activated: false });
  assert.equal(old.resultStatus, 'route-only');
  // No result goal anywhere: the markdown has no result lines at all.
  const md = measuresMarkdown(measure(g, cfg([route, before])));
  assert.doesNotMatch(md, /Result goals/);
});

test('digest, result flows: steps count the press, times feed the thresholds, unmeasurable flows stay listed with why', () => {
  const g = graph();
  const fast = measureFlow(g, CAMERA, cfg([CAMERA]), undefined, file([outcome(CAMERA, {})]));
  assert.equal(fast.found, true);
  assert.equal(fast.reason, null);
  assert.equal(fast.steps, 2);
  assert.equal(fast.clicks, 2);
  assert.deepEqual(fast.path.map((p) => [p.label, p.activated]), [['click button "Camera"', true], ['click button "Start preview"', true]]);
  assert.equal(fast.resultStatus, 'reached');
  assert.deepEqual(
    { ...fast.result, blockedRequests: undefined },
    { status: 'reached', signal: 'selector', detail: null, reason: null, pressed: 'click button "Start preview"', resultMs: 120, timeToResultMs: 1900, timeoutMs: RESULT_TIMEOUT_MS, blockedRequests: undefined },
  );
  assert.equal(fast.long, false);

  // Slow result, and a long start-to-result: flagged long like a long route flow.
  const slow = measureFlow(g, CAMERA, cfg([CAMERA], { steps: 10, resultMs: 3000, timeToResultMs: 1500 }), undefined, file([outcome(CAMERA, { resultMs: 4200, timeToResultMs: 6000 })]));
  assert.equal(slow.found, true);
  assert.deepEqual(slow.longReasons, ['resultMs 4200 >= 3000', 'timeToResultMs 6000 >= 1500']);
  // More steps score worse the same way route flows do.
  const steps = measureFlow(g, CAMERA, cfg([CAMERA], { steps: 2 }), undefined, file([outcome(CAMERA, {})]));
  assert.deepEqual(steps.longReasons, ['steps 2 >= 2']);

  // A timeout: pressed, counted, not found, says why.
  const timeout = measureFlow(g, CAMERA, cfg([CAMERA]), undefined, file([outcome(CAMERA, { status: 'result-timeout', signal: null, resultMs: null, timeToResultMs: null, reason: 'no result signal within 10000 ms' })]));
  assert.equal(timeout.found, false);
  assert.equal(timeout.steps, 2);
  assert.equal(timeout.reason, 'result result-timeout: no result signal within 10000 ms');
  assert.equal(timeout.long, false);

  // Not pressed: blocked by safety or not there. The press is not a step.
  for (const status of ['blocked-by-safety', 'final-action-not-found'] as const) {
    const m = measureFlow(g, CAMERA, cfg([CAMERA]), undefined, file([outcome(CAMERA, { status, signal: null, steps: 1, resultMs: null, timeToResultMs: null, reason: 'why' })]));
    assert.equal(m.found, false, status);
    assert.equal(m.steps, 1, status);
    assert.equal(m.resultStatus, status);
  }

  // No probe: no results.json, or one for another version of the flow. Listed as not-probed.
  const none = measureFlow(g, CAMERA, cfg([CAMERA]));
  assert.equal(none.found, false);
  assert.equal(none.resultStatus, 'not-probed');
  assert.match(none.reason!, /^result not-probed: no results\.json in the run/);
  const stale = measureFlow(g, CAMERA, cfg([CAMERA]), undefined, file([{ ...outcome(CAMERA, {}), specHash: 'other' }]));
  assert.equal(stale.resultStatus, 'not-probed');
  assert.match(stale.reason!, /no probe of this version of the flow/);

  // The route part is not in the graph: not-reached, whatever results.json says.
  const lost: FlowSpec = { name: 'lost', goal: { route: '^/nowhere', result: { liveRegion: true } }, finalAction: 'go' };
  const l = measureFlow(g, lost, cfg([lost]), undefined, file([outcome(lost, {})]));
  assert.equal(l.found, false);
  assert.equal(l.resultStatus, 'not-reached');
  assert.equal(l.reason, 'goal not reachable');

  // The digest lists every result flow, and says which are not measurable.
  const report = measure(g, cfg([CAMERA, lost]), null, [], file([outcome(CAMERA, {})]));
  const md = measuresMarkdown(report);
  assert.match(md, /- Result goals: 2; reached: 1; not measurable: \*\*1\*\* \(lost: not-reached\)/);
  assert.match(md, /\| camera \| reached \| 2 \| 120 \| 1900 \| selector \| click button "Start preview" \|  \|/);
  assert.match(md, /\| lost \| \*\*not-reached\*\* \| 0 \|/);
});

test('readResults: only a results.json of this snapshot and version; outcomeFor matches name and spec', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-results-'));
  try {
    assert.equal(readResults(dir, 'snap-r'), null);
    writeFileSync(join(dir, RESULTS_FILE), JSON.stringify(file([outcome(CAMERA, {})])));
    const r = readResults(dir, 'snap-r');
    assert.ok(r);
    assert.equal(outcomeFor(r, CAMERA)?.status, 'reached');
    assert.equal(outcomeFor(r, { ...CAMERA, name: 'other' }), null);
    assert.equal(readResults(dir, 'snap-other'), null);
    writeFileSync(join(dir, RESULTS_FILE), JSON.stringify({ ...file([]), resultsVersion: 99 }));
    assert.equal(readResults(dir, 'snap-r'), null);
    writeFileSync(join(dir, RESULTS_FILE), '{not json');
    assert.equal(readResults(dir, 'snap-r'), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('docs/measures.md: the "Result goals" example is a config the code accepts', () => {
  const md = readFileSync('docs/measures.md', 'utf8');
  const at = md.indexOf('### Result goals');
  assert.ok(at > 0);
  const block = /```json\n([\s\S]*?)\n```/.exec(md.slice(at));
  assert.ok(block, 'the section has a json example');
  const c = buildConfig({ ...base, ...JSON.parse(block[1]!) });
  assert.equal(c.measure.flows.filter((f) => f.goal?.result).length, 4);
  assert.equal(c.measure.thresholds.flow.resultMs, 2000);
});

test('fakeMediaDevices: off by default and out of configHash then; true changes the hash; must be a boolean', () => {
  const off = buildConfig(base);
  assert.equal(off.fakeMediaDevices, false);
  assert.equal(configHash(buildConfig({ ...base, fakeMediaDevices: false })), configHash(off));
  assert.notEqual(configHash(buildConfig({ ...base, fakeMediaDevices: true })), configHash(off));
  assert.throws(() => buildConfig({ ...base, fakeMediaDevices: 'yes' } as never), /fakeMediaDevices must be true or false/);
});
