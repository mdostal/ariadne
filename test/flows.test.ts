// flows-resolve: every flow resolves to one deterministic C5 FlowPath, or 'not-found'.
// Specs: .pHive/epics/ui-complexity-scoring/specs/flows-resolve.feature. Rules: docs/flows.md.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, ConfigError } from '../src/config.ts';
import { runCrawlSet } from '../src/crawl/crawl-set.ts';
import { validateMeasureConfig, type FlowDecl, type JoinedFlowDecl } from '../src/measure/config.ts';
import type { EnginePreset } from '../src/measure/engines/types.ts';
import {
  approxStepCost, autoFlows, cheapestPath, fewestHops, flowSearch, MAX_AUTO_FLOW_STEPS, MAX_JOINED_SEGMENTS, MAX_SEARCH_STATES, MAX_VIA_STOPS, resolveFlows,
  segmentGraphLookup,
  segmentReadIn, stepPreset, type ResolvedFlow, type SegmentRead,
} from '../src/measure/flows.ts';
import { isTraversable, structuralContext } from '../src/measure/graph.ts';
import { measureRun } from '../src/measure/index.ts';
import { measureLevels } from '../src/measure/leaves/levels.ts';
import type { ResolvedMeasureConfig } from '../src/measure/scores.ts';
import type { ActionRef, Control, Edge, Graph, RiskKind, State } from '../src/model.ts';
import { NotFoundError } from '../src/read/validate.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';
import { walkImports } from './import-walk.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_A = join(REPO, 'test', 'fixtures', 'configs', 'joined-segment-a.json');
const CONFIG_B = join(REPO, 'test', 'fixtures', 'configs', 'joined-segment-b.json');

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-flows-${prefix}-`));
  made.push(d);
  return d;
}

// ---------- presets and config ----------

// click = M + (fitts.a + 2 * fitts.b) + 2B = 1.2 + 0.4 + 0.2 = 1.8 s; a typed character is K = 0.2 s.
const KB: EnginePreset = {
  name: 'kb', touch: false, klm: { K: 0.2, B: 0.1, H: 0.4, M: 1.2, R: 0 }, fitts: { a: 0.1, b: 0.15 }, tap: { a: 0.2, b: 0.1 },
  scroll: { perViewportSec: 1 }, choice: { model: 'cockburn-2007' },
};
const TOUCH: EnginePreset = { ...KB, name: 'touch', touch: true };
type Cfg = Pick<ResolvedMeasureConfig, 'flows' | 'presets' | 'presetFor' | 'sourcePath'>;
const cfgOf = (flows: Cfg['flows'], presets: Cfg['presets'] = { kb: KB, touch: TOUCH }): Cfg => ({
  flows, presets, presetFor: { desktop: 'kb', tablet: 'touch', mobile: 'touch', custom: 'kb' }, sourcePath: null,
});
const flow = (over: Partial<FlowDecl> & Pick<FlowDecl, 'to'>): FlowDecl => ({ id: 'f', name: 'F', ...over });

// ---------- hand-built graphs ----------

interface StateSpec { id: string; title?: string; route?: string; headings?: string[]; controls?: Control[]; explored?: boolean; actionsCapped?: number }
type EdgeSpec = Partial<Edge> & { from: string; to: string | null };

function control(name: string, over: Partial<Control> = {}): Control {
  return {
    key: `button|${name}|0`, role: 'button', name, tag: 'button', selector: { role: 'button', name, nth: 0, testId: null, css: 'button' },
    box: { x: 0, y: 0, width: 80, height: 30 }, visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null, riskReason: null,
    required: null, groupId: null, landmark: null, navLandmark: null, ...over,
  };
}
const click = (controlKey: string | null = null): ActionRef => ({ type: 'click', controlKey, value: null });
const typed = (n: number): ActionRef => ({ type: 'type', controlKey: null, value: 'x'.repeat(n) });

/** A v2 graph: the first state is the start; every edge is a performed click unless the spec says otherwise. */
function graphOf(states: StateSpec[], edges: EdgeSpec[]): Graph {
  const g = sampleGraph();
  const tpl = g.states[0];
  g.states = states.map((s, i): State => ({
    ...tpl, id: s.id, route: s.route ?? `/${s.id}`, url: `https://x.test/${s.id}`, title: s.title ?? s.id, headings: s.headings ?? [], dialogs: [],
    controls: s.controls ?? [], parent: i === 0 ? null : states[0].id, depth: i === 0 ? 0 : 1, via: i === 0 ? null : click(),
    explored: s.explored ?? true, actionsCapped: s.actionsCapped ?? 0,
  }));
  g.edges = edges.map((e): Edge => ({ action: click(), label: `${e.from}>${e.to}`, activated: true, risk: null, targetUrl: null, note: null, ...e }));
  g.snapshot.stats.unreachableStates = 0;
  return g;
}
const blocked = (from: string, risk: RiskKind, note: string, controlKey: string | null = null): EdgeSpec =>
  ({ from, to: null, activated: false, risk, note, action: click(controlKey) });

const byId = (flows: ResolvedFlow[], id: string): ResolvedFlow => {
  const f = flows.find((x) => x.id === id);
  assert.ok(f, `flow ${id} is in the result`);
  return f;
};
/** The state ids a resolved path walks: the first step's `from`, then every step's `to`. */
const walk = (f: ResolvedFlow): (string | null)[] => (f.path!.steps.length === 0 ? [] : [f.path!.steps[0].from, ...f.path!.steps.map((s) => s.to)]);
/** A path's steps join up: each starts where the one before it ended. */
function assertJoined(f: ResolvedFlow): void {
  f.path!.steps.forEach((s, i) => { if (i > 0 && f.path!.seams.includes(i) === false) assert.equal(s.from, f.path!.steps[i - 1].to, `${f.id} step ${i} starts where step ${i - 1} ended`); });
}

// ---------- the approximate step cost ----------

test('approxStepCost: click, type, select and navigate from the preset constants only', () => {
  const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-9, `${a} is ${b}`);
  near(approxStepCost(click(), KB), 1.2 + (0.1 + 2 * 0.15) + 2 * 0.1);
  near(approxStepCost(typed(5), KB), 1.8 + 5 * 0.2);
  near(approxStepCost({ type: 'type', value: null }, KB), 1.8);
  near(approxStepCost({ type: 'select', value: 'a' }, KB), 1.2 + 2 * (0.4 + 0.2));
  near(approxStepCost({ type: 'navigate', value: 'https://x.test/' }, KB), 1.2);
  // Touch: Pbar = tap.a + 2 * tap.b, and no button press.
  near(approxStepCost(click(), TOUCH), 1.2 + (0.2 + 2 * 0.1));
  near(approxStepCost(typed(5), TOUCH), 1.6 + 5 * 0.2);
  near(approxStepCost({ type: 'select', value: 'a' }, TOUCH), 1.2 + 2 * 0.4);
  near(approxStepCost({ type: 'navigate', value: null }, TOUCH), 1.2);
  // No preset: every step costs 1.
  for (const a of [click(), typed(40), { type: 'select', value: 'a' } as const]) assert.equal(approxStepCost(a, null), 1);
});

test('stepPreset: the preset of the viewport class, null when undeclared, ConfigError when it cannot price a step', () => {
  const cfg = cfgOf([]);
  assert.equal(stepPreset(cfg, 'desktop'), KB);
  assert.equal(stepPreset(cfg, 'mobile'), TOUCH);
  assert.equal(stepPreset({ presets: {}, presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' } }, 'desktop'), null);
  // A name that only exists on Object.prototype is not a preset.
  assert.equal(stepPreset({ presets: {}, presetFor: { desktop: 'constructor', tablet: 'none', mobile: 'none', custom: 'none' } }, 'desktop'), null);
  const broken = (p: unknown): Cfg => cfgOf([], { kb: p as EnginePreset, touch: TOUCH });
  assert.throws(() => stepPreset(broken({}), 'desktop'), (e: Error) => e instanceof ConfigError && /presets\.kb: touch/.test(e.message));
  assert.throws(() => stepPreset(broken({ ...KB, klm: { ...KB.klm, M: Number.NaN } }), 'desktop'), /presets\.kb: klm\.M/);
  assert.throws(() => stepPreset(broken({ ...KB, klm: { ...KB.klm, K: -1 } }), 'desktop'), /klm\.K/);
  // The pointing pair of the preset's mode: a >= 0 and b > 0, the rule engine A checks too (engines/klm.ts).
  assert.throws(() => stepPreset(broken({ ...KB, fitts: { a: -5, b: 1 } }), 'desktop'), /presets\.kb: fitts\.a must be a finite number >= 0/);
  assert.throws(() => stepPreset(broken({ ...KB, fitts: { a: -0.01, b: 5 } }), 'desktop'), /fitts\.a/);      // was accepted: a + 2b >= 0
  assert.throws(() => stepPreset(broken({ ...KB, fitts: { a: 0.1, b: 0 } }), 'desktop'), /presets\.kb: fitts\.b must be a finite number > 0/);
  assert.throws(() => stepPreset(broken({ ...KB, fitts: { a: 1, b: -0.1 } }), 'desktop'), /fitts\.b/);      // was accepted: a + 2b >= 0
  assert.throws(() => stepPreset(broken({ ...KB, touch: true, tap: { a: 0.2, b: 0 } }), 'desktop'), /tap\.b must be a finite number > 0/);
  assert.equal(stepPreset(broken({ ...KB, fitts: { a: 0, b: 0.1 } }), 'desktop')?.fitts.a, 0);               // a zero intercept is fine
  assert.ok(stepPreset(broken({ ...KB, tap: { a: -1, b: 0 } }), 'desktop'));                                 // the pair the mode does not use is not checked
  // Constants only engine A reads are checked here too (one validator, engines/preset.ts), so engine A never meets a preset flows accepted and it cannot use.
  const { H: _h, ...noH } = KB.klm;
  assert.throws(() => stepPreset(broken({ ...KB, klm: noH }), 'desktop'), (e: Error) => e instanceof ConfigError && e.message === 'presets.kb: klm.H must be a finite number >= 0');
  assert.throws(() => stepPreset(broken({ ...KB, klm: { ...KB.klm, R: Number.NaN } }), 'desktop'), /presets\.kb: klm\.R/);
  assert.throws(() => stepPreset(broken({ ...KB, scroll: {} }), 'desktop'), /presets\.kb: scroll\.perViewportSec must be a finite number >= 0/);
  assert.throws(() => resolveFlows(graphOf([{ id: 's' }], []), broken({ ...KB, klm: noH })), ConfigError);
  assert.throws(() => resolveFlows(graphOf([{ id: 's' }], []), broken({ ...KB, fitts: {} })), ConfigError);
});

// ---------- AC1: match precedence ----------

test('AC1: of two states matching `to`, the one with the lowest approximate cost wins', () => {
  // `far` is discovered first and is one hop away, but typing 20 characters costs more than two clicks.
  const g = graphOf(
    [{ id: 's' }, { id: 'far', title: 'Goal' }, { id: 'mid' }, { id: 'near', title: 'Goal' }],
    [{ from: 's', to: 'far', action: typed(20) }, { from: 's', to: 'mid' }, { from: 'mid', to: 'near' }],
  );
  const f = byId(resolveFlows(g, cfgOf([flow({ to: { title: 'Goal' } })])), 'f');
  assert.equal(f.status, 'resolved');
  assert.deepEqual(walk(f), ['s', 'mid', 'near']);
  assert.equal(f.fewestHops, 1, 'fewestHops is the unweighted count to the nearest matching state');
  assert.deepEqual(f.path!.seams, []);
  assert.ok(f.path!.steps.every((s) => s.segment === 0 && !s.blocked));
  assert.deepEqual(f.path!.viewport, g.snapshot.viewport);
  assert.equal(f.path!.flowId, 'f');
  // With no preset every step costs 1, so the one typed step wins.
  const unit = byId(resolveFlows(g, cfgOf([flow({ to: { title: 'Goal' } })], {})), 'f');
  assert.deepEqual(walk(unit), ['s', 'far']);
});

test('AC1: equal cost goes to fewer hops, then to the lower discovery order', () => {
  // Typing 9 characters costs 1.8 + 9 * 0.2 = 3.6 s, exactly two clicks.
  const hops = graphOf(
    [{ id: 's' }, { id: 'm' }, { id: 'two', title: 'Goal' }, { id: 'one', title: 'Goal' }],
    [{ from: 's', to: 'm' }, { from: 'm', to: 'two' }, { from: 's', to: 'one', action: typed(9) }],
  );
  assert.deepEqual(walk(byId(resolveFlows(hops, cfgOf([flow({ to: { title: 'Goal' } })])), 'f')), ['s', 'one']);
  // Same cost and hops: the state that comes first in graph.states, whatever the edge order.
  const order = graphOf(
    [{ id: 's' }, { id: 'first', title: 'Goal' }, { id: 'second', title: 'Goal' }],
    [{ from: 's', to: 'second' }, { from: 's', to: 'first' }],
  );
  assert.deepEqual(walk(byId(resolveFlows(order, cfgOf([flow({ to: { title: 'Goal' } })])), 'f')), ['s', 'first']);
});

test('AC1: several states match `from`: the path starts at the one nearest the goal; a start that is the goal has no step', () => {
  const g = graphOf(
    [{ id: 's' }, { id: 'a', headings: ['Dashboard'] }, { id: 'b', headings: ['Dashboard'] }, { id: 'x' }, { id: 'goal', title: 'Goal' }],
    [{ from: 's', to: 'a' }, { from: 's', to: 'b' }, { from: 'a', to: 'x' }, { from: 'x', to: 'goal' }, { from: 'b', to: 'goal' }],
  );
  const f = byId(resolveFlows(g, cfgOf([flow({ from: { heading: 'Dashboard' }, to: { title: 'Goal' } })])), 'f');
  assert.deepEqual(walk(f), ['b', 'goal']);
  assert.equal(f.fewestHops, 1);
  const here = byId(resolveFlows(g, cfgOf([flow({ to: { title: 's' } })])), 'f');
  assert.equal(here.status, 'resolved');
  assert.deepEqual(here.path!.steps, []);
  assert.equal(here.fewestHops, 0);
});

// ---------- AC2: the last step of a `to.control` flow ----------

test('AC2: `to.control` ends on the recorded edge, on a blocked press, or is not-found when never pressed', () => {
  const publish = control('Publish', { risk: 'form-submit', riskReason: 'submit control inside a form' });
  const next = control('Next');
  const idle = control('Idle');
  const gone = control('Gone');
  const risky = control('Risky', { risk: 'destructive', riskReason: 'name' });
  const g = graphOf(
    [{ id: 's', controls: [next, idle, gone] }, { id: 'last', controls: [publish, risky, control('Hidden one', { visibility: 'hidden', risk: 'destructive' })] }],
    [
      { from: 's', to: 'last', action: click(next.key) },
      blocked('last', 'form-submit', 'submit control inside a form', publish.key),
      { from: 's', to: null, action: click(gone.key), note: 'budget:max-states' },
    ],
  );
  const to = (name: string): FlowDecl => flow({ to: { control: { role: 'button', name } } });
  // A blocked edge: the control is matched, never pressed.
  const f = byId(resolveFlows(g, cfgOf([to('Publish')])), 'f');
  assert.equal(f.status, 'resolved');
  assert.deepEqual(f.path!.steps.map((s) => [s.from, s.to, s.blocked]), [['s', 'last', false], ['last', null, true]]);
  const last = f.path!.steps[1];
  assert.equal(last.control, g.states[1].controls[0]);
  assert.equal(last.control!.risk, 'form-submit');
  assert.deepEqual(last.action, click(publish.key));
  assert.equal(f.path!.steps[0].control, g.states[0].controls[0], 'a step carries the control its action presses');
  assert.equal(f.fewestHops, 2, 'the blocked press is counted, like path.steps');
  // A traversable edge: the last step is that edge.
  const pressed = byId(resolveFlows(g, cfgOf([to('Next')])), 'f');
  assert.deepEqual(pressed.path!.steps.map((s) => [s.from, s.to, s.blocked]), [['s', 'last', false]]);
  assert.equal(pressed.fewestHops, 1);
  // A risky control with no edge: still the blocked last step, as a click.
  const noEdge = byId(resolveFlows(g, cfgOf([to('Risky')])), 'f');
  assert.deepEqual(noEdge.path!.steps.at(-1), { from: 'last', to: null, action: { type: 'click', controlKey: risky.key, value: null }, control: g.states[1].controls[1], blocked: true, segment: 0 });
  // Not risky, no edge: nothing is made up.
  const never = byId(resolveFlows(g, cfgOf([to('Idle')])), 'f');
  assert.deepEqual([never.status, never.path, never.fewestHops], ['not-found', null, null]);
  assert.match(never.error!, /control never pressed/);
  assert.match(never.error!, /"name":"Idle"/);
  // Pressed, but the outcome is a budget exit outside the graph: not a step.
  const budget = byId(resolveFlows(g, cfgOf([to('Gone')])), 'f');
  assert.deepEqual([budget.status, budget.path, budget.fewestHops], ['not-found', null, null]);
  assert.match(budget.error!, /^control pressed, but its result is outside the graph \(budget:max-states\)/);
  assert.doesNotMatch(budget.error!, /never pressed/);
  // A hidden control is not part of the page, so `to` matches no state.
  assert.match(byId(resolveFlows(g, cfgOf([to('Hidden one')])), 'f').error!, /^to matches no state/);
});

// ---------- AC3: auto flows ----------

test('AC3: one resolved auto flow per non-start state; fewestHops is levels.minSteps', () => {
  const g = graphOf(
    [{ id: 's', title: 'Home' }, { id: 'a', title: 'Alpha' }, { id: 'b', title: '', route: '/b/:id' }, { id: 'c' }, { id: 'island' }],
    // s->b costs more as one typed step than s->a->b as two clicks, so the cheapest path has more hops than fewestHops.
    [{ from: 's', to: 'a' }, { from: 'a', to: 'b' }, { from: 's', to: 'b', action: typed(30) }, { from: 'b', to: 'c', activated: false, note: 'inferred-from-href' }],
  );
  const flows = resolveFlows(g, cfgOf([]));
  assert.deepEqual(flows.map((f) => f.id), ['auto:a', 'auto:b', 'auto:c', 'auto:island']);
  assert.deepEqual(flows.map((f) => f.name), ['Reach Alpha', 'Reach /b/:id', 'Reach c', 'Reach island']);
  assert.ok(flows.every((f) => f.kind === 'auto'));
  const levels = measureLevels(structuralContext(g, 3)).states;
  for (const f of flows.slice(0, 3)) {
    assert.equal(f.status, 'resolved');
    assert.equal(f.fewestHops, levels[f.id.slice(5)]['levels.minSteps']!.value);
    assert.ok(f.fewestHops! <= f.path!.steps.length);
    assert.equal(f.path!.steps[0].from, 's');
    assert.equal(f.path!.steps.at(-1)!.to, f.id.slice(5));
    assertJoined(f);
  }
  assert.deepEqual(walk(byId(flows, 'auto:b')), ['s', 'a', 'b']);
  assert.equal(byId(flows, 'auto:b').fewestHops, 1);
  assert.deepEqual(walk(byId(flows, 'auto:c')), ['s', 'a', 'b', 'c']);
  const island = byId(flows, 'auto:island');
  assert.deepEqual([island.status, island.path, island.fewestHops], ['not-found', null, null]);
  assert.match(island.error!, /no traversable path from the start state to state island/);
  assert.equal(levels.island['levels.minSteps']!.status, 'n/a');
  // autoFlows over the same search gives the same flows; a graph with no start state has none.
  assert.deepEqual(autoFlows(flowSearch(g, KB)), flows);
  const headless = graphOf([{ id: 's' }, { id: 'a' }], [{ from: 's', to: 'a' }]);
  headless.states[0].parent = 'a';
  assert.deepEqual(resolveFlows(headless, cfgOf([])), []);
  assert.match(byId(resolveFlows(headless, cfgOf([flow({ to: { title: 'a' } })])), 'f').error!, /no start state/);
});

// ---------- AC4: via ----------

test('AC4: via stops are visited in order, each leg by the same precedence', () => {
  const g = graphOf(
    [{ id: 's' }, { id: 'goal', title: 'Goal' }, { id: 'm1far', headings: ['One'] }, { id: 'm1', headings: ['One'] }, { id: 'm2', headings: ['Two'] }, { id: 'x' }],
    [
      { from: 's', to: 'goal' },                                  // the direct route skips both stops
      { from: 's', to: 'm2' },                                    // m2 before m1 does not count
      { from: 's', to: 'x' }, { from: 'x', to: 'm1far' },         // a matching stop two clicks away
      { from: 's', to: 'm1' },                                    // and one a single click away
      { from: 'm1', to: 'm2' }, { from: 'm1far', to: 'm2' }, { from: 'm2', to: 'goal' },
    ],
  );
  const f = byId(resolveFlows(g, cfgOf([flow({ to: { title: 'Goal' }, via: [{ heading: 'One' }, { heading: 'Two' }] })])), 'f');
  assert.equal(f.status, 'resolved');
  assert.deepEqual(walk(f), ['s', 'm1', 'm2', 'goal']);
  assert.equal(f.fewestHops, 3, 'fewestHops passes the stops in order too');
  assertJoined(f);
  // Without via the same flow takes the direct edge.
  assert.deepEqual(walk(byId(resolveFlows(g, cfgOf([flow({ to: { title: 'Goal' } })])), 'f')), ['s', 'goal']);
  // A stop that matches nothing, and a stop no path reaches.
  const none = byId(resolveFlows(g, cfgOf([flow({ to: { title: 'Goal' }, via: [{ heading: 'One' }, { heading: 'Nine' }] })])), 'f');
  assert.equal(none.status, 'not-found');
  assert.match(none.error!, /^via\[1\] matches no state: \{"heading":"Nine"\}/);
  const backwards = byId(resolveFlows(g, cfgOf([flow({ to: { title: 'x' }, via: [{ heading: 'Two' }] })])), 'f');
  assert.match(backwards.error!, /^no traversable path from the start state, past via\[0\], to a state matching to \{"title":"x"\}/);
  const cutOff = graphOf([{ id: 's' }, { id: 'stop', headings: ['One'] }, { id: 'goal', title: 'Goal' }], [{ from: 's', to: 'goal' }]);
  assert.match(byId(resolveFlows(cutOff, cfgOf([flow({ to: { title: 'Goal' }, via: [{ heading: 'One' }] })])), 'f').error!,
    /^no traversable path from the start state to a state matching via\[0\] \{"heading":"One"\}/);
  // The cap on via stops.
  const many = byId(resolveFlows(g, cfgOf([flow({ to: { title: 'Goal' }, via: Array.from({ length: MAX_VIA_STOPS + 1 }, () => ({ heading: 'One' })) })])), 'f');
  assert.match(many.error!, new RegExp(`via lists ${MAX_VIA_STOPS + 1} stops; at most ${MAX_VIA_STOPS}`));
});

test('AC4: a via stop is never chosen for being near when the goal cannot be reached from it', () => {
  // Review round 1: A and B both match the stop; A is one click away and a dead end, B is two clicks away and leads on.
  const g = graphOf(
    [{ id: 's' }, { id: 'A', headings: ['Stop'] }, { id: 'm' }, { id: 'B', headings: ['Stop'] }, { id: 'goal', title: 'Goal' }],
    [{ from: 's', to: 'A' }, { from: 's', to: 'm' }, { from: 'm', to: 'B' }, { from: 'B', to: 'goal' }],
  );
  const f = byId(resolveFlows(g, cfgOf([flow({ to: { title: 'Goal' }, via: [{ heading: 'Stop' }] })])), 'f');
  assert.equal(f.status, 'resolved', String(f.error));
  assert.deepEqual(walk(f), ['s', 'm', 'B', 'goal']);
  assert.equal(f.fewestHops, 3);
  // The same with two stops in a row: the first stop must lead to a second that leads to the goal.
  const two = graphOf(
    [{ id: 's' }, { id: 'a1', headings: ['One'] }, { id: 'a2', headings: ['One'] }, { id: 'b1', headings: ['Two'] }, { id: 'b2', headings: ['Two'] }, { id: 'goal', title: 'Goal' }],
    [{ from: 's', to: 'a1' }, { from: 'a1', to: 'b1' }, { from: 's', to: 'a2', action: typed(40) }, { from: 'a2', to: 'b2', action: typed(40) }, { from: 'b2', to: 'goal' }],
  );
  assert.deepEqual(walk(byId(resolveFlows(two, cfgOf([flow({ to: { title: 'Goal' }, via: [{ heading: 'One' }, { heading: 'Two' }] })])), 'f')), ['s', 'a2', 'b2', 'goal']);
});

test('AC4: the path through the stops has the lowest total cost, not the nearest first stop', () => {
  // The near stop costs 1 click and then 4 more; the far stop costs 2 clicks and then 1. A greedy leg would take `near`.
  const g = graphOf(
    [{ id: 's' }, { id: 'near', headings: ['Stop'] }, { id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'm' }, { id: 'far', headings: ['Stop'] }, { id: 'goal', title: 'Goal' }],
    [{ from: 's', to: 'near' }, { from: 'near', to: 'n1' }, { from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }, { from: 'n3', to: 'goal' },
      { from: 's', to: 'm' }, { from: 'm', to: 'far' }, { from: 'far', to: 'goal' }],
  );
  const f = byId(resolveFlows(g, cfgOf([flow({ to: { title: 'Goal' }, via: [{ heading: 'Stop' }] })])), 'f');
  assert.deepEqual(walk(f), ['s', 'm', 'far', 'goal']);
  assert.equal(f.fewestHops, 3);
  assert.equal(f.path!.steps.length, 3);
  const s = flowSearch(g, KB);
  assert.ok(Math.abs(cheapestPath(s, [0], [7], [[1, 6]])!.cost - 3 * 1.8) < 1e-9);
});

test('AC1: equal paths from two `from` states start at the one discovered first, whatever lies between', () => {
  // f1 goes through y (index 4) and f2 through x (index 3): the lower intermediate index must not decide.
  const states: StateSpec[] = [{ id: 's' }, { id: 'f1', headings: ['From'] }, { id: 'f2', headings: ['From'] }, { id: 'x' }, { id: 'y' }, { id: 'goal', title: 'Goal' }];
  const decl = cfgOf([flow({ from: { heading: 'From' }, to: { title: 'Goal' } })]);
  const edges: EdgeSpec[] = [{ from: 'f2', to: 'x' }, { from: 'x', to: 'goal' }, { from: 'f1', to: 'y' }, { from: 'y', to: 'goal' }];
  assert.deepEqual(walk(byId(resolveFlows(graphOf(states, edges), decl), 'f')), ['f1', 'y', 'goal']);
  assert.deepEqual(walk(byId(resolveFlows(graphOf(states, [...edges].reverse()), decl), 'f')), ['f1', 'y', 'goal']);
  // And with the intermediate states the other way round.
  const swapped = graphOf(states, [{ from: 'f2', to: 'y' }, { from: 'y', to: 'goal' }, { from: 'f1', to: 'x' }, { from: 'x', to: 'goal' }]);
  assert.deepEqual(walk(byId(resolveFlows(swapped, decl), 'f')), ['f1', 'x', 'goal']);
  assert.equal(cheapestPath(flowSearch(swapped, KB), [2, 1], [5])!.from, 'f1');
});

test('caps: auto-flow paths together hold at most MAX_AUTO_FLOW_STEPS steps', () => {
  // A chain of 700 states: the paths would hold 700 * 701 / 2 = 245,350 steps.
  const n = 700;
  // Names fold digits (normalizeName), so the chain's last state gets a title of its own.
  const states: StateSpec[] = [{ id: 's' }, ...Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, title: i + 1 === n ? 'End' : 'Link' })), { id: 'side' }];
  const edges: EdgeSpec[] = [...Array.from({ length: n }, (_, i) => ({ from: i === 0 ? 's' : `c${i}`, to: `c${i + 1}` })), { from: 's', to: 'side' }];
  const flows = resolveFlows(graphOf(states, edges), cfgOf([flow({ to: { title: 'End' } })]));
  assert.equal(flows.length, n + 2);
  const auto = flows.filter((f) => f.kind === 'auto');
  const built = auto.filter((f) => f.status === 'resolved');
  const total = built.reduce((sum, f) => sum + f.path!.steps.length, 0);
  assert.ok(total <= MAX_AUTO_FLOW_STEPS && total > MAX_AUTO_FLOW_STEPS - n, `${total} steps`);
  const capped = auto.filter((f) => f.status === 'not-found');
  assert.ok(capped.length > 0 && capped.length < n);
  for (const f of capped) {
    assert.deepEqual([f.path, f.fewestHops], [null, null]);
    assert.match(f.error!, new RegExp(`^auto-flow step cap: this path has \\d+ steps .* at most ${MAX_AUTO_FLOW_STEPS}`));
  }
  assert.equal(byId(flows, 'auto:side').status, 'resolved', 'a short path after the cap was reached is still built');
  assert.equal(byId(flows, 'f').path!.steps.length, n, 'a declared flow is not under the auto-flow cap');
});

test('validateMeasureConfig refuses more than 16 via stops or 8 joined segments, naming the field', () => {
  const base = { measureConfigVersion: 1, target: 'fixture', presets: {}, presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' }, levelsK: 3 };
  const stops = (k: number): { heading: string }[] => Array.from({ length: k }, () => ({ heading: 'One' }));
  const segs = (k: number, viaStops = 0): unknown[] => Array.from({ length: k }, (_, i) => ({ role: 'r', config: `c${i}.json`, to: { title: 'T' }, via: stops(viaStops) }));
  const ok = { ...base, flows: [{ id: 'a', name: 'A', to: { title: 'T' }, via: stops(MAX_VIA_STOPS) }, { id: 'j', name: 'J', seam: 'role-switch', segments: segs(MAX_JOINED_SEGMENTS, MAX_VIA_STOPS) }] };
  assert.equal(validateMeasureConfig(ok).flows.length, 2);
  const refused = (flows: unknown[], re: RegExp): void => {
    assert.throws(() => validateMeasureConfig({ ...base, flows }), (e: Error) => e instanceof ConfigError && e.code === 'invalid-config' && re.test(e.message), String(re));
  };
  refused([ok.flows[0], { id: 'b', name: 'B', to: { title: 'T' }, via: stops(MAX_VIA_STOPS + 1) }], /^flows\[1\]\.via lists 17 stops \(at most 16\)/);
  refused([{ id: 'j', name: 'J', seam: 'role-switch', segments: segs(MAX_JOINED_SEGMENTS + 1) }], /^flows\[0\]\.segments lists 9 segments \(at most 8\)/);
  refused([{ id: 'j', name: 'J', seam: 'role-switch', segments: [...segs(1), ...segs(1, MAX_VIA_STOPS + 1)] }], /^flows\[0\]\.segments\[1\]\.via lists 17 stops/);
});

test('segmentReadIn lists readable crawl sets only: no symlinked set, bad set id or broken manifest', () => {
  const base = tmp('segread');
  const runs = join(base, 'runs');
  const setId = (day: number): string => `fixture-anon-set-2026110${day}T000000Z`;
  const manifest = (id: string): string => JSON.stringify({
    setVersion: 1, id, target: 'fixture', role: 'anon', mode: 'bounded', configPath: '/cfg/a.json', configHash: 'c'.repeat(64), createdAt: '2026-11-01T00:00:00.000Z',
    viewports: [{ name: 'desktop', width: 1280, height: 800, class: 'desktop', source: 'preset' }, { name: 'mobile', width: 390, height: 844, class: 'mobile', source: 'preset', isMobile: true, hasTouch: true }],
    members: [{ viewportName: 'desktop', snapshotId: 'fixture-anon-desktop-20261101T000000Z', runDir: null, status: 'complete' }, { viewportName: 'mobile', snapshotId: null, runDir: null, status: 'pending' }],
    status: 'unfinished', breakpoints: null,
  });
  const put = (dir: string, text: string): void => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'set.json'), text); };
  assert.deepEqual(segmentReadIn(runs).crawlSets(), [], 'no sets directory');
  put(join(runs, 'sets', setId(1)), manifest(setId(1)));                    // the one readable set
  put(join(base, 'elsewhere', setId(2)), manifest(setId(2)));
  symlinkSync(join(base, 'elsewhere', setId(2)), join(runs, 'sets', setId(2)));   // a symlinked set directory
  put(join(runs, 'sets', 'not-a-set'), manifest('not-a-set'));               // not a set id
  put(join(runs, 'sets', setId(3)), '{ "setVersion": 1,');                  // not JSON
  put(join(runs, 'sets', setId(4)), manifest(setId(1)));                    // another set's manifest
  put(join(runs, 'sets', setId(5)), JSON.stringify({ ...JSON.parse(manifest(setId(5))), members: [] }));   // members do not match viewports
  mkdirSync(join(runs, 'sets', setId(6)));
  symlinkSync(join(runs, 'sets', setId(1), 'set.json'), join(runs, 'sets', setId(6), 'set.json'));   // a symlinked set.json
  mkdirSync(join(runs, 'sets', setId(7)));                                   // no set.json
  const read = segmentReadIn(runs);
  assert.deepEqual(read.crawlSets(), [{
    id: setId(1), createdAt: '2026-11-01T00:00:00.000Z', configPath: '/cfg/a.json',
    members: [{ viewportName: 'desktop', viewportClass: 'desktop', snapshotId: 'fixture-anon-desktop-20261101T000000Z' }, { viewportName: 'mobile', viewportClass: 'mobile', snapshotId: null }],
  }]);
  // A member with no run directory has no graph, and the lookup passes over it.
  assert.throws(() => read.loadGraph('fixture-anon-desktop-20261101T000000Z'), NotFoundError);
  assert.equal(segmentGraphLookup(read, 'desktop')('/cfg/a.json'), null);
});

test('cheapestPath and fewestHops over a search context', () => {
  const g = graphOf([{ id: 's' }, { id: 'a' }, { id: 'b' }], [{ from: 's', to: 'a' }, { from: 'a', to: 'b' }, { from: 's', to: 'b', action: typed(30) }]);
  const s = flowSearch(g, KB);
  const p = cheapestPath(s, [0], [2])!;
  assert.deepEqual([p.from, p.to, p.steps.length], ['s', 'b', 2]);
  assert.ok(Math.abs(p.cost - 3.6) < 1e-9);
  assert.equal(cheapestPath(s, [2], [0]), null);
  assert.equal(fewestHops(s, [0], [2]), 1);
  assert.equal(fewestHops(s, [0], [2], [[1]]), 2);
  assert.equal(fewestHops(s, [2], [0]), null);
  assert.equal(fewestHops(s, [0], [0]), 0);
});

// ---------- AC6: not-found ----------

test('AC6: a `to` or `from` that matches no state is not-found and the error names the matcher', () => {
  const g = graphOf([{ id: 's' }, { id: 'a' }], [{ from: 's', to: 'a' }]);
  const f = byId(resolveFlows(g, cfgOf([flow({ id: 'nope', name: 'Nope', to: { route: '/checkout', heading: 'Pay*' } })])), 'nope');
  assert.deepEqual(f, { id: 'nope', name: 'Nope', kind: 'config', status: 'not-found', path: null, fewestHops: null, error: 'to matches no state: {"route":"/checkout","heading":"Pay*"}', coverage: 'complete' });
  assert.match(byId(resolveFlows(g, cfgOf([flow({ from: { title: 'zzz' }, to: { title: 'a' } })])), 'f').error!, /^from matches no state: \{"title":"zzz"\}/);
  // A state that matches but cannot be reached.
  const cut = graphOf([{ id: 's' }, { id: 'a' }], []);
  assert.match(byId(resolveFlows(cut, cfgOf([flow({ to: { title: 'a' } })])), 'f').error!, /^no traversable path from the start state to a state matching to \{"title":"a"\}/);
  // A regex that skipped validation is refused, never run.
  const bad = byId(resolveFlows(g, cfgOf([flow({ to: { title: { re: '(a)\\1' } } })])), 'f');
  assert.equal(bad.status, 'not-found');
});

test('AC6: on a partial crawl every flow says so, and a not-found error says the goal may still exist', () => {
  const g = graphOf([{ id: 's' }, { id: 'a', actionsCapped: 2 }, { id: 'b', explored: false }], [{ from: 's', to: 'a' }, { from: 'a', to: 'b' }]);
  g.snapshot.stats.unreachableStates = 1;
  const flows = resolveFlows(g, cfgOf([flow({ to: { title: 'missing' } })]));
  assert.ok(flows.every((f) => f.coverage === 'partial'));
  assert.match(flows[0].error!, /the crawl is partial: 2 of 3 states are not fully explored, so a fuller crawl may find it/);
  assert.match(flows[0].error!, /logged 1 unreachable state: reach\(\) may have failed/);
  assert.equal(byId(flows, 'auto:b').status, 'resolved', 'an unexplored state can be a goal');
  const none = graphOf([{ id: 's', explored: false }], []);
  assert.equal(resolveFlows(none, cfgOf([flow({ to: { title: 'q' } })]))[0].coverage, 'unexplored');
});

test('caps: a graph over the state cap resolves no flow and says why', () => {
  const g = graphOf([{ id: 's' }, { id: 'a' }], [{ from: 's', to: 'a' }]);
  g.states = Array.from({ length: MAX_SEARCH_STATES + 1 }, (_, i) => ({ ...g.states[i === 0 ? 0 : 1], id: `n${i}` }));
  const flows = resolveFlows(g, cfgOf([flow({ to: { title: 'a' } })]));
  assert.equal(flows.length, 1, 'no auto flow');
  assert.equal(flows[0].status, 'not-found');
  assert.match(flows[0].error!, new RegExp(`paths are searched in at most ${MAX_SEARCH_STATES} states`));
});

// ---------- AC7: traversable edges only ----------

test('AC7: only traversable edges are used; an inferred-from-href edge is traversed like a performed one', () => {
  const g = graphOf(
    [{ id: 's' }, { id: 'a' }, { id: 'b' }, { id: 'goal', title: 'Goal' }, { id: 'tab', title: 'Tab' }],
    [
      // Direct routes to the goal that must never be used, the first three as the crawler records them (to null).
      blocked('s', 'robots', 'robots:href'), blocked('s', 'excluded', 'excluded: matches excludeRoutes /x/'), blocked('s', 'destructive', 'name matches'),
      { from: 's', to: null, note: 'budget:max-states' }, { from: 's', to: null, risk: 'outbound', note: 'left-app' },
      // The same notes on edges that name the goal: the note alone keeps them out.
      { from: 's', to: 'goal', note: 'budget:per-route' }, { from: 's', to: 'goal', note: 'left-app' },
      { from: 's', to: 'goal', activated: false, risk: 'robots', note: 'robots:href' }, { from: 's', to: 'goal', activated: false, risk: 'excluded', note: 'excluded: matches excludeRoutes /x/' },
      { from: 's', to: 'goal', activated: false, risk: 'destructive', note: 'name matches destructive pattern' },
      // The traversable route: inferred, performed, inferred.
      { from: 's', to: 'a', activated: false, note: 'inferred-from-href' }, { from: 'a', to: 'b' }, { from: 'b', to: 'goal', activated: false, note: 'inferred-from-href' },
      { from: 's', to: 'tab', note: 'new-tab' },
    ],
  );
  const flows = resolveFlows(g, cfgOf([flow({ to: { title: 'Goal' } })]));
  const f = byId(flows, 'f');
  assert.deepEqual(walk(f), ['s', 'a', 'b', 'goal']);
  assert.equal(f.fewestHops, 3);
  assert.deepEqual(walk(byId(flows, 'auto:tab')), ['s', 'tab'], 'a new-tab edge to a known state is traversable');
  const used = new Set(g.edges.filter(isTraversable).map((e) => `${e.from}>${e.to}`));
  for (const x of flows) {
    for (const step of x.path!.steps) {
      assert.ok(!step.blocked && step.to !== null && used.has(`${step.from}>${step.to}`), `${x.id}: ${step.from}>${step.to} is a traversable edge`);
    }
  }
  assert.equal(byId(flows, 'auto:goal').fewestHops, 3);
});

// ---------- AC8: determinism ----------

test('AC8: the same graph and config resolve to deepStrictEqual results, and neither is changed', () => {
  const publish = control('Publish', { risk: 'destructive', riskReason: 'name' });
  const g = graphOf(
    [{ id: 's' }, { id: 'a', headings: ['One'] }, { id: 'b', headings: ['One'] }, { id: 'c', title: 'Goal', controls: [publish] }, { id: 'd', title: 'Goal', controls: [publish] }],
    [{ from: 's', to: 'b' }, { from: 's', to: 'a' }, { from: 'a', to: 'd' }, { from: 'a', to: 'c' }, { from: 'b', to: 'c' }, { from: 'b', to: 'd' },
      { from: 'c', to: 's' }, blocked('c', 'destructive', 'name', publish.key), blocked('d', 'destructive', 'name', publish.key)],
  );
  const cfg = cfgOf([
    flow({ id: 'goal', to: { title: 'Goal' } }),
    flow({ id: 'via', to: { control: { name: 'Publish' } }, via: [{ heading: 'One' }] }),
    flow({ id: 'missing', to: { title: 'zzz' } }),
  ]);
  const before = structuredClone({ g, cfg });
  const first = resolveFlows(g, cfg);
  const second = resolveFlows(structuredClone(g), structuredClone(cfg));
  assert.deepStrictEqual(first, second);
  assert.deepStrictEqual(resolveFlows(g, cfg), first);
  assert.deepStrictEqual({ g, cfg }, before);
  assert.deepEqual(first.map((f) => f.id), ['goal', 'via', 'missing', 'auto:a', 'auto:b', 'auto:c', 'auto:d']);
  // Every tie went to discovery order: a before b, c before d.
  assert.deepEqual(walk(byId(first, 'goal')), ['s', 'a', 'c']);
  assert.deepEqual(walk(byId(first, 'via')), ['s', 'a', 'c', null]);
});

// ---------- AC5 / AC6: joined flows (hand-built) ----------

const joined = (segments: JoinedFlowDecl['segments']): JoinedFlowDecl => ({ id: 'j', name: 'Joined', segments, seam: 'role-switch' });

test('AC5: a joined flow concatenates its segments with segment indexes and seams', () => {
  const submit = control('Submit', { risk: 'form-submit', riskReason: 'submit' });
  const a = graphOf([{ id: 's' }, { id: 'form', controls: [submit] }], [{ from: 's', to: 'form' }, blocked('form', 'form-submit', 'submit', submit.key)]);
  const b = graphOf([{ id: 'w1' }, { id: 'w2' }, { id: 'w3', title: 'Review' }], [{ from: 'w1', to: 'w2' }, { from: 'w2', to: 'w3' }]);
  const c = graphOf([{ id: 'c1' }, { id: 'c2', title: 'Done' }], [{ from: 'c1', to: 'c2' }]);
  b.states[2].explored = false;
  const decl = joined([
    { role: 'anon', config: '/cfg/a.json', to: { control: { name: 'Submit' } } },
    { role: 'member', config: 'b.json', to: { title: 'Review' } },
    { role: 'admin', config: '/cfg/c.json', to: { title: 'Done' } },
  ]);
  const asked: string[] = [];
  const opts = {
    memberConfigPath: '/cfg/a.json', configDir: '/cfg',
    segmentGraph: (p: string): Graph | null => { asked.push(p); return p === '/cfg/b.json' ? b : p === '/cfg/c.json' ? c : null; },
  };
  const f = byId(resolveFlows(a, cfgOf([decl]), opts), 'j');
  assert.equal(f.status, 'resolved');
  assert.equal(f.kind, 'joined');
  assert.deepEqual(f.path!.steps.map((s) => [s.from, s.to, s.blocked, s.segment]), [
    ['s', 'form', false, 0], ['form', null, true, 0], ['w1', 'w2', false, 1], ['w2', 'w3', false, 1], ['c1', 'c2', false, 2],
  ]);
  assert.deepEqual(f.path!.seams, [2, 4]);
  assert.equal(f.fewestHops, 2 + 2 + 1);
  assert.equal(f.coverage, 'partial', 'the coverage of every segment graph together');
  assert.deepEqual(f.path!.viewport, a.snapshot.viewport);
  assert.deepEqual(asked, ['/cfg/b.json', '/cfg/c.json'], 'a relative segment config resolves against configDir; segment 0 is this graph');
  // The record belongs to the members crawled with segments[0].config.
  assert.equal(resolveFlows(b, cfgOf([decl]), { ...opts, memberConfigPath: '/cfg/b.json' }).find((x) => x.id === 'j'), undefined);
  assert.equal(resolveFlows(a, cfgOf([decl])).find((x) => x.id === 'j'), undefined, 'a snapshot outside any crawl set has no joined flow');
});

test('AC6: a joined segment with no crawl set, or that does not resolve, is not-found and names the segment config', () => {
  const a = graphOf([{ id: 's' }, { id: 'x', title: 'X' }], [{ from: 's', to: 'x' }]);
  const b = graphOf([{ id: 'w1' }], []);
  const decl = joined([{ role: 'anon', config: '/cfg/a.json', to: { title: 'X' } }, { role: 'member', config: '/cfg/b.json', to: { title: 'Review' } }]);
  const base = { memberConfigPath: '/cfg/a.json', configDir: '/cfg' };
  const missing = byId(resolveFlows(a, cfgOf([decl]), { ...base, segmentGraph: () => null }), 'j');
  assert.deepEqual([missing.status, missing.path, missing.fewestHops, missing.kind], ['not-found', null, null, 'joined']);
  assert.equal(missing.error, 'segment 1 (role member, config /cfg/b.json): no crawl set with a crawled desktop member was crawled with this config');
  assert.equal(byId(resolveFlows(a, cfgOf([decl]), base), 'j').error, missing.error, 'no lookup at all is the same as no crawl set');
  const unmatched = byId(resolveFlows(a, cfgOf([decl]), { ...base, segmentGraph: () => b }), 'j');
  assert.equal(unmatched.error, 'segment 1 (role member, config /cfg/b.json): to matches no state: {"title":"Review"}');
  // A segment graph of another viewport class is not this member's segment.
  const tablet = structuredClone(b);
  tablet.snapshot.viewport = { name: 'tablet', width: 768, height: 1024, class: 'tablet' };
  assert.match(byId(resolveFlows(a, cfgOf([decl]), { ...base, segmentGraph: () => tablet }), 'j').error!, /no crawl set with a crawled desktop member/);
  const unreadable = byId(resolveFlows(a, cfgOf([decl]), { ...base, segmentGraph: () => { throw new Error('graph.json is corrupt'); } }), 'j');
  assert.match(unreadable.error!, /segment 1 .*cannot be read: graph\.json is corrupt/);
  const first = byId(resolveFlows(a, cfgOf([joined([{ role: 'anon', config: '/cfg/a.json', to: { title: 'Q' } }, decl.segments[1]])]), { ...base, segmentGraph: () => b }), 'j');
  assert.match(first.error!, /^segment 0 \(role anon, config \/cfg\/a\.json\): to matches no state/);
});

test('segmentGraphLookup: the most recent set crawled with the config, at the viewport class', () => {
  const graphFor = (id: string, set: string | null, cls: 'desktop' | 'tablet' = 'desktop'): Graph => {
    const g = graphOf([{ id }], []);
    g.snapshot.crawlSet = set;
    g.snapshot.viewport = { ...g.snapshot.viewport, name: cls, class: cls };
    return g;
  };
  const graphs: Record<string, Graph> = {
    'old-d': graphFor('old-d', 'set-old'), 'new-d': graphFor('new-d', 'set-new'), 'new-d2': graphFor('new-d2', 'set-new'), 'new-t': graphFor('new-t', 'set-new', 'tablet'),
    'other-d': graphFor('other-d', 'set-other'), stray: graphFor('stray', 'set-elsewhere'),
  };
  const loaded: string[] = [];
  const read: SegmentRead = {
    crawlSets: () => [
      { id: 'set-old', createdAt: '2026-11-01T00:00:00Z', configPath: '/cfg/b.json', members: [{ viewportName: 'desktop', viewportClass: 'desktop', snapshotId: 'old-d' }] },
      { id: 'set-other', createdAt: '2026-11-09T00:00:00Z', configPath: '/cfg/other.json', members: [{ viewportName: 'desktop', viewportClass: 'desktop', snapshotId: 'other-d' }] },
      { id: 'set-new', createdAt: '2026-11-05T00:00:00Z', configPath: '/cfg/sub/../b.json', members: [
        { viewportName: 'tablet', viewportClass: 'tablet', snapshotId: 'new-t' }, { viewportName: 'desktop', viewportClass: 'desktop', snapshotId: 'new-d' },
        { viewportName: 'wide', viewportClass: 'desktop', snapshotId: 'new-d2' },
      ] },
      { id: 'set-pending', createdAt: '2026-11-08T00:00:00Z', configPath: '/cfg/b.json', members: [{ viewportName: 'desktop', viewportClass: 'desktop', snapshotId: null }] },
      { id: 'set-gone', createdAt: '2026-11-07T00:00:00Z', configPath: '/cfg/b.json', members: [{ viewportName: 'desktop', viewportClass: 'desktop', snapshotId: 'gone' }] },
      { id: 'set-stray', createdAt: '2026-11-06T00:00:00Z', configPath: '/cfg/b.json', members: [{ viewportName: 'desktop', viewportClass: 'desktop', snapshotId: 'stray' }] },
      { id: 'set-rel', createdAt: '2026-11-10T00:00:00Z', configPath: 'b.json', members: [{ viewportName: 'desktop', viewportClass: 'desktop', snapshotId: 'other-d' }] },
    ],
    loadGraph: (id) => {
      loaded.push(id);
      if (!graphs[id]) throw new NotFoundError(`No snapshot ${id}`);
      return graphs[id];
    },
  };
  const lookup = segmentGraphLookup(read, 'desktop');
  // Pending, missing and another set's graph are passed over; then the newest set with the config.
  assert.equal(lookup('/cfg/b.json'), graphs['new-d']);
  assert.deepEqual(loaded, ['gone', 'stray', 'new-d']);
  assert.equal(lookup('/cfg/b.json'), graphs['new-d']);
  assert.equal(loaded.length, 3, 'an answer is kept per path');
  assert.equal(lookup('/cfg/none.json'), null);
  assert.equal(segmentGraphLookup(read, 'desktop', 'wide')('/cfg/b.json'), graphs['new-d2'], 'the member with the same viewport name is preferred');
  assert.equal(segmentGraphLookup(read, 'tablet')('/cfg/b.json'), graphs['new-t']);
  assert.equal(segmentGraphLookup(read, 'mobile')('/cfg/b.json'), null);
});

// ---------- purity ----------

test('src/measure/flows.ts and engines/types.ts never reach playwright, node:sqlite, the store or the crawler', () => {
  for (const entry of ['flows.ts', join('engines', 'types.ts')]) {
    const seen = walkImports(join(REPO, 'src', 'measure', entry));
    for (const [file, imports] of seen) {
      assert.ok(!/src\/(store|crawler|cli)\.ts$|src\/crawl\/(crawl-set|probe-browser|screenshot|breakpoints|unrouted)\.ts$|src\/browser\//.test(file), `${entry} reaches ${file}`);
      for (const spec of imports.specifiers) assert.ok(!/^(node:sqlite|playwright|graphology)/.test(spec), `${file} imports ${spec}`);
      assert.deepEqual(imports.opaque, [], `${file} loads a module it does not name`);
    }
  }
  const text = readFileSync(join(REPO, 'src', 'measure', 'flows.ts'), 'utf8') + readFileSync(join(REPO, 'src', 'measure', 'engines', 'types.ts'), 'utf8');
  assert.ok(!/import\.meta|__dirname|new RegExp/.test(text), 'no import.meta, __dirname or RegExp built at run time');
});

// ---------- fixture crawls: the wizard, the settings form and the joined flow ----------

const RISKY_PATHS = ['/v2/api/publish', '/v2/settings/save', '/v2/campaigns/create', '/v2/api/mutate'];
let fx: Fixture;
let root: string;
let graphA: Graph;
let graphB: Graph;
let hits: string[];
const savedEnv = { ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS };

/** Crawls one fixture config as a crawl set at desktop, with the fixture's own origin in place of the file's placeholder. */
async function crawlSet(configPath: string): Promise<Graph> {
  const raw = JSON.parse(readFileSync(configPath, 'utf8')) as { startUrl: string };
  const startUrl = new URL(new URL(raw.startUrl).pathname, fx.url).href;
  const config = buildConfig({ ...raw, startUrl, outDir: root } as Parameters<typeof buildConfig>[0]);
  const manifest = await runCrawlSet({
    config, viewports: ['desktop'], mode: 'bounded', flowsFirst: false, resumeSetId: null, member: null,
    sessionLimitSec: null, totals: { states: null, timeSec: null }, log: () => {}, configPath,
  });
  assert.equal(manifest.status, 'complete');
  assert.equal(manifest.configPath, configPath);
  return segmentReadIn(root).loadGraph(manifest.members[0].snapshotId!);
}

before(async () => {
  fx = await startFixture();
  root = join(tmp('runs'), 'runs');
  process.env.ARIADNE_LOCK = join(tmp('lock'), 'crawl.lock'); // never the machine lock
  delete process.env.ARIADNE_RUNS; // the runs root is the config's outDir
  graphA = await crawlSet(CONFIG_A);
  graphB = await crawlSet(CONFIG_B);
  hits = fx.hits.map((h) => `${h.method} ${h.path}`);
});
after(async () => {
  await fx?.close();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const PUBLISH: FlowDecl = { id: 'publish-campaign', name: 'Publish a campaign', to: { control: { role: 'button', name: 'Publish' } } };
const SAVE: FlowDecl = { id: 'save-settings', name: 'Save settings', to: { control: { role: 'button', name: 'Save settings' } } };

test('fixture crawls stayed safe: only GETs, and no risky target was requested', () => {
  assert.ok(hits.length > 0);
  assert.ok(hits.every((h) => h.startsWith('GET ')), `only GET requests: ${hits.filter((h) => !h.startsWith('GET ')).join(', ')}`);
  for (const p of RISKY_PATHS) assert.ok(!hits.some((h) => h.endsWith(` ${p}`)), `${p} was never requested`);
  assert.equal(graphA.snapshot.role, 'anon');
  assert.equal(graphB.snapshot.role, 'member');
});

test("AC2 (fixture): `to.control` Publish on the wizard's last step ends with a blocked press", () => {
  const f = byId(resolveFlows(graphB, cfgOf([PUBLISH])), 'publish-campaign');
  assert.equal(f.status, 'resolved');
  assert.equal(f.kind, 'config');
  const routes = new Map(graphB.states.map((s) => [s.id, s.route]));
  assert.deepEqual(f.path!.steps.map((s) => routes.get(s.from)), ['/v2/campaigns/new/step-1', '/v2/campaigns/new/step-2', '/v2/campaigns/new/step-3']);
  const last = f.path!.steps.at(-1)!;
  assert.equal(last.to, null);
  assert.equal(last.blocked, true);
  assert.equal(last.control!.name, 'Publish');
  assert.equal(last.control!.role, 'button');
  // The fixture's Publish is a type="button" control whose name matches a destructive pattern, so the
  // crawler records risk 'destructive' (test/crawler.test.ts asserts the same); 'form-submit' is the
  // settings form below.
  const step3 = graphB.states.find((s) => s.id === last.from)!;
  const recorded = step3.controls.find((c) => c.name === 'Publish')!;
  assert.equal(last.control, recorded);
  assert.equal(last.control!.risk, 'destructive');
  assert.ok(graphB.edges.some((e) => e.from === step3.id && e.to === null && !e.activated && e.action === last.action), 'the last step is the recorded blocked edge');
  for (const step of f.path!.steps.slice(0, -1)) {
    assert.ok(!step.blocked && step.to !== null);
    assert.equal(step.control!.name, 'Next');
  }
  assertJoined(f);
  assert.equal(f.fewestHops, 3);
  assert.equal(f.path!.steps.length, 3);
  assert.equal(f.coverage, 'complete');
});

test("AC2 (fixture): a form submit is a blocked last step whose control.risk is 'form-submit'", () => {
  const f = byId(resolveFlows(graphA, cfgOf([SAVE])), 'save-settings');
  assert.equal(f.status, 'resolved');
  const last = f.path!.steps.at(-1)!;
  assert.deepEqual([last.to, last.blocked, last.control!.name, last.control!.risk], [null, true, 'Save settings', 'form-submit']);
  assert.equal(graphA.states.find((s) => s.id === last.from)!.route, '/v2/settings');
  assert.equal(f.path!.steps[0].from, graphA.states[0].id);
});

test('AC3 (fixture): N-1 resolved auto flows, each fewestHops equal to the measured levels.minSteps', () => {
  for (const g of [graphA, graphB]) {
    const scores = measureRun(join(root, g.snapshot.id)).scores;
    const flows = resolveFlows(g, cfgOf([]));
    assert.ok(g.states.length >= 2);
    assert.equal(flows.length, g.states.length - 1);
    assert.deepEqual(flows.map((f) => f.id), g.states.slice(1).map((s) => `auto:${s.id}`));
    for (const f of flows) {
      assert.equal(f.status, 'resolved', `${f.id}: ${f.error}`);
      const min = scores.states[f.id.slice(5)].leaves['levels.minSteps'].whole!;
      assert.equal(min.status, 'ok');
      assert.equal(f.fewestHops, min.value);
      assert.equal(f.path!.steps[0].from, g.states[0].id);
      assert.equal(f.path!.steps.at(-1)!.to, f.id.slice(5));
      assertJoined(f);
    }
  }
});

test('AC5 (fixture): a joined flow over two crawl sets concatenates both segments at one seam', () => {
  const decl: JoinedFlowDecl = {
    id: 'sign-up-and-publish', name: 'Save settings, then publish as a member', seam: 'role-switch',
    segments: [
      { role: 'anon', config: CONFIG_A, to: SAVE.to },
      { role: 'member', config: CONFIG_B, to: PUBLISH.to },
    ],
  };
  const cfg = cfgOf([decl, SAVE]);
  const lookup = segmentGraphLookup(segmentReadIn(root), 'desktop', graphA.snapshot.viewport.name);
  const opts = { memberConfigPath: CONFIG_A, segmentGraph: lookup };
  const flows = resolveFlows(graphA, cfg, opts);
  const f = byId(flows, 'sign-up-and-publish');
  assert.equal(f.status, 'resolved', String(f.error));
  assert.equal(f.kind, 'joined');
  const seg0 = byId(flows, 'save-settings').path!.steps;
  const seg1 = byId(resolveFlows(graphB, cfgOf([PUBLISH])), 'publish-campaign').path!.steps;
  assert.deepEqual(f.path!.steps, [...seg0.map((s) => ({ ...s, segment: 0 })), ...seg1.map((s) => ({ ...s, segment: 1 }))]);
  assert.deepEqual(f.path!.seams, [seg0.length]);
  assert.equal(f.path!.steps[f.path!.seams[0]].segment, 1);
  assert.equal(f.path!.steps[f.path!.seams[0] - 1].segment, 0);
  assert.ok(f.path!.steps.every((s) => s.segment === 0 || s.segment === 1));
  assert.equal(f.path!.steps[seg0.length - 1].blocked, true, 'segment 0 ends on its blocked submit');
  assert.equal(f.path!.steps.at(-1)!.blocked, true);
  assert.equal(f.fewestHops, seg0.length + seg1.length);
  assert.deepEqual(f.path!.viewport, graphA.snapshot.viewport);
  assert.deepStrictEqual(resolveFlows(graphA, cfg, opts), flows, 'determinism over stored graphs');
  // On the member crawled with segment 1's config the joined record is absent.
  assert.equal(resolveFlows(graphB, cfg, { memberConfigPath: CONFIG_B, segmentGraph: lookup }).find((x) => x.kind === 'joined'), undefined);
  // A segment whose config no crawl set was crawled with.
  const gone = join(REPO, 'test', 'fixtures', 'configs', 'joined-segment-missing.json');
  const missing = byId(resolveFlows(graphA, cfgOf([{ ...decl, segments: [decl.segments[0], { ...decl.segments[1], config: gone }] }]), opts), 'sign-up-and-publish');
  assert.deepEqual([missing.status, missing.path, missing.fewestHops], ['not-found', null, null]);
  assert.ok(missing.error!.includes(gone), missing.error!);
  // A relative segment config resolves against the measure config file's directory.
  const relative = { ...cfgOf([{ ...decl, segments: [{ ...decl.segments[0], config: 'joined-segment-a.json' }, { ...decl.segments[1], config: './joined-segment-b.json' }] }]), sourcePath: join(dirname(CONFIG_A), 'fixture.measure.json') };
  assert.equal(byId(resolveFlows(graphA, relative, opts), 'sign-up-and-publish').status, 'resolved');
});
