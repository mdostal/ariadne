// Feature inventory (C7 feature half): featureIdFor / routePrefixOf, the hand-written feature list of
// the fixture-app-v2 crawl, dialog and wizard inheritance, unassigned states, stable ids across two
// crawls, the coverage rule, writeFeatures and the no-lock `ariadne features` CLI.
// Specs: .pHive/epics/ui-complexity-scoring/specs/feature-inventory.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { acquireLock } from '../src/lock.ts';
import {
  deriveFeatures, featureIdFor, featuresFileFor, FEATURES_VERSION, routeBaseOf, routePrefixOf, writeFeatures,
  type FeaturesFile,
} from '../src/measure/features.ts';
import type { Control, Edge, Graph, State } from '../src/model.ts';
import { NotFoundError } from '../src/read/validate.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = (...parts: string[]): string => join(REPO, 'src', ...parts);

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-features-${prefix}-`));
  made.push(d);
  return d;
}

// ---------- stored graphs ----------

const hex = (n: number): string => n.toString(16).padStart(16, '0');

function control(name: string, over: Partial<Control> = {}): Control {
  const role = over.role ?? (over.href ? 'link' : 'button');
  return {
    key: `${role}|${name}|0`, role, name, tag: role === 'link' ? 'a' : 'button',
    selector: { role, name, nth: 0, testId: null, css: 'a' },
    box: { x: 0, y: 0, width: 10, height: 10 }, visibility: 'visible', disabled: false, inDialog: false,
    href: null, risk: null, riskReason: null, required: null, groupId: null, landmark: null, navLandmark: null,
    ...over,
  };
}
const navLink = (name: string, path: string, over: Partial<Control> = {}): Control =>
  control(name, { role: 'link', href: `https://app.test${path}`, landmark: 0, navLandmark: 0, ...over });

function st(n: number, route: string, over: Partial<State> = {}): State {
  return {
    ...sampleGraph().states[0], id: hex(n), url: `https://app.test${route}`, route, title: route, dialogs: [],
    depth: 1, parent: hex(0), via: null, controls: [], explored: true, actionsCapped: 0, depthCapped: false,
    landmarks: [{ role: 'navigation', name: 'Main', box: { x: 0, y: 0, width: 100, height: 20 } }],
    ...over,
  };
}

function g(states: State[], edges: Edge[] = [], startUrl = 'https://app.test/'): Graph {
  const base = sampleGraph();
  return { ...base, snapshot: { ...base.snapshot, id: 'snap-unit', startUrl }, states, edges };
}

const edge = (from: State, to: State | null, controlKey: string, activated = true): Edge => ({
  from: from.id, to: to?.id ?? null, action: { type: 'click', controlKey, value: null }, label: `click ${controlKey}`,
  activated, risk: null, targetUrl: null, note: null,
});

/** A small app at the root: nav Campaigns and Audience on the start state. */
function unitApp(): { graph: Graph; home: State; campaigns: State; audience: State } {
  const nav = [navLink('Campaigns', '/campaigns'), navLink('Audience (12)', '/audience')];
  const home = st(0, '/', { depth: 0, parent: null, controls: nav });
  const campaigns = st(1, '/campaigns', { controls: nav });
  const audience = st(2, '/audience', { controls: nav });
  return { graph: g([home, campaigns, audience]), home, campaigns, audience };
}

const ids = (f: FeaturesFile | ReturnType<typeof deriveFeatures>): string[] => f.features.map((x) => x.id);
const byId = (f: ReturnType<typeof deriveFeatures>, id: string) => {
  const found = f.features.find((x) => x.id === id);
  assert.ok(found, `feature ${id} exists (got ${ids(f).join(', ')})`);
  return found;
};

// ---------- the fixture crawls ----------

let fx: Fixture;
let runA: string;
let runB: string;
let graphA: Graph;
let graphB: Graph;

const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };
/** The collector-structure-facts crawl of the v2 hub: v1 routes excluded so the crawl stays on v2. */
async function v2Crawl(): Promise<{ graph: Graph; runDir: string }> {
  const config = buildConfig({
    target: 'fixture-v2',
    startUrl: fx.v2Url,
    budget: { maxStates: 60, maxDepth: 6, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: POLITENESS,
    screenshots: false,
    excludeRoutes: ['^/(tall|pricing|about)', '^/$'],
    outDir: tmp('crawl'),
  });
  return crawl({ config, viewport: 'desktop', log: () => {} });
}

before(async () => {
  fx = await startFixture();
  ({ graph: graphA, runDir: runA } = await v2Crawl());
  ({ graph: graphB, runDir: runB } = await v2Crawl());
});
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ---------- AC1: the id function and the prefix rule ----------

test('AC1: featureIdFor joins the route prefix and the normalized nav label', () => {
  assert.equal(featureIdFor('/pricing', 'Pricing & Plans 2026'), '/pricing|pricing & plans #');
  assert.equal(featureIdFor('/pricing', null), '/pricing|');
  assert.equal(featureIdFor('/inbox', 'Inbox (3)'), featureIdFor('/inbox', 'Inbox (41)'), 'counters fold');
});

test('AC1: routePrefixOf is relative to the start URL path (PLANNER DECISION 2026-11-21)', () => {
  assert.equal(routeBaseOf('http://127.0.0.1:1/v2/'), '/v2/');
  assert.equal(routeBaseOf('http://127.0.0.1:1/v2'), '/v2/');
  assert.equal(routeBaseOf('https://flayr.test/'), '/');
  assert.equal(routeBaseOf('https://flayr.test/?ref=x#top'), '/');
  // PLANNER DECISION 2026-11-22: a last segment that looks like a file gives its parent directory.
  assert.equal(routeBaseOf('https://app.test/app/index.html'), '/app/');
  assert.equal(routeBaseOf('https://app.test/app/index.html?x=1#/y'), '/app/');
  assert.equal(routeBaseOf('https://app.test/index.html'), '/');
  assert.equal(routeBaseOf('https://app.test/a/b/c?q=1#h'), '/a/b/c/');
  assert.equal(routeBaseOf('https://app.test/v2.1/'), '/v2.1/', 'a trailing / is a directory, not a file');
  assert.equal(routePrefixOf('/app/settings/x', routeBaseOf('https://app.test/app/index.html')), '/app/settings');
  for (const base of ['/v2/', '/v2']) {
    assert.equal(routePrefixOf('/v2/campaigns', base), '/v2/campaigns');
    assert.equal(routePrefixOf('/v2/campaigns/new/step-1', base), '/v2/campaigns');
    assert.equal(routePrefixOf('/v2/campaigns/:id', base), '/v2/campaigns');
    assert.equal(routePrefixOf('/v2/settings?tab=a#/x', base), '/v2/settings');
    assert.equal(routePrefixOf('/v2', base), '/v2', 'a route equal to the base gives the base');
    assert.equal(routePrefixOf('/v2?q=1', base), '/v2');
    assert.equal(routePrefixOf('/private/report', base), '/private', 'outside the base: / + first segment');
    assert.equal(routePrefixOf('/v2x/a', base), '/v2x', 'a segment boundary, not a string prefix');
    assert.equal(routePrefixOf('/', base), '/');
  }
  // A root start URL: the old '/' + first-segment rule, unchanged.
  assert.equal(routePrefixOf('/pricing/yearly', '/'), '/pricing');
  assert.equal(routePrefixOf('/pricing?plan=a', '/'), '/pricing');
  assert.equal(routePrefixOf('/', '/'), '/');
  assert.equal(routePrefixOf('/?tab=1', '/'), '/');
});

test('AC1: featureIdFor is the only id function, and FeatureId is declared once, in features.ts', () => {
  const all = readdirSync(src(), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  const declaring = (re: RegExp): string[] => all.filter((f) => re.test(readFileSync(src(f), 'utf8')));
  assert.deepEqual(declaring(/\btype FeatureId\s*=/), [join('measure', 'features.ts')]);
  assert.deepEqual(declaring(/\bfunction featureIdFor\b/), [join('measure', 'features.ts')]);
  assert.deepEqual(declaring(/\bfunction routePrefixOf\b/), [join('measure', 'features.ts')]);
  assert.match(readFileSync(src('measure', 'scores.ts'), 'utf8'), /import type \{ FeatureId \} from '\.\/features\.ts'/);
});

// ---------- AC2: the hand-written list ----------

/** Written from the fixture's nav "Main" (test/fixtures/README.md), relative to the /v2/ start URL. */
const HAND_FEATURES = [
  { id: '/v2/campaigns|campaigns', name: 'Campaigns', routePrefix: '/v2/campaigns', navLabel: 'Campaigns' },
  { id: '/v2/audience|audience', name: 'Audience', routePrefix: '/v2/audience', navLabel: 'Audience' },
  { id: '/v2/settings|settings', name: 'Settings', routePrefix: '/v2/settings', navLabel: 'Settings' },
  { id: '/v2/help|help', name: 'Help', routePrefix: '/v2/help', navLabel: 'Help' },
];

test('AC2: the fixture-app-v2 desktop crawl yields one feature per top-level nav entry', () => {
  assert.equal(graphA.snapshot.status, 'complete');
  const d = deriveFeatures(graphA, null);
  assert.deepEqual(d.features.map(({ id, name, routePrefix, navLabel }) => ({ id, name, routePrefix, navLabel })), HAND_FEATURES);
  for (const f of d.features) assert.deepEqual(f.flows, []);
  // The nested nav links (Spring sale, Campaign wizard, Segments, Profile, FAQ) are nav entries too,
  // and fold into their parent entry's prefix; the banner link "Fixture v2" is not in a nav landmark.
  const hub = graphA.states.find((s) => s.route === '/v2')!;
  const navNames = hub.controls.filter((c) => c.navLandmark !== null).map((c) => c.name);
  for (const n of ['Spring sale', 'Campaign wizard', 'Segments', 'Profile', 'FAQ']) assert.ok(navNames.includes(n), n);
  assert.ok(hub.controls.some((c) => c.name === 'Fixture v2' && c.navLandmark === null));
});

// ---------- AC3: dialogs and wizards ----------

test('AC3: the Create dialog and the 3 wizard steps belong to the campaigns feature, not to unassigned', () => {
  const d = deriveFeatures(graphA, null);
  const campaigns = byId(d, '/v2/campaigns|campaigns');
  const dialog = graphA.states.find((s) => s.dialogs.includes('Create campaign'));
  assert.ok(dialog, 'the crawl reached the Create campaign dialog');
  const steps = [1, 2, 3].map((n) => graphA.states.find((s) => s.route === `/v2/campaigns/new/step-${n}`));
  for (const s of [dialog, ...steps]) {
    assert.ok(s, 'the crawl reached every wizard step');
    assert.ok(campaigns.states.includes(s.id), `${s.route} ${s.dialogs} is in campaigns`);
    assert.ok(!d.unassigned.includes(s.id));
  }
  // Each is in the feature of the state it was reached from: the dialog from /v2/campaigns, step 2
  // from step 1, step 3 from step 2. Step 1 is reached from the hub (unassigned) through the
  // campaigns nav entry "Campaign wizard", a nav link whose route prefix is /v2/campaigns.
  const featureOf = (id: string): string | undefined => d.features.find((f) => f.states.includes(id))?.id;
  for (const s of [dialog, steps[1], steps[2]]) assert.equal(featureOf(s!.id), featureOf(s!.parent!), s!.route);
  const hub = graphA.states.find((s) => s.id === steps[0]!.parent)!;
  assert.equal(hub.route, '/v2');
  const via = hub.controls.find((c) => c.key === steps[0]!.via?.controlKey)!;
  assert.equal(via.name, 'Campaign wizard');
  assert.notEqual(via.navLandmark, null, 'reached through a nav entry');
  assert.equal(routePrefixOf(new URL(via.href!).pathname, routeBaseOf(graphA.snapshot.startUrl)), campaigns.routePrefix);
});

test('AC3: a dialog and a wizard whose routes match no prefix inherit the feature via State.parent', () => {
  const { graph, campaigns } = unitApp();
  const dialog = st(10, '/modal/create', { depth: 2, parent: campaigns.id, dialogs: ['Create campaign'] });
  const s1 = st(11, '/wizard/step-1', { depth: 2, parent: campaigns.id });
  const s2 = st(12, '/wizard/step-2', { depth: 3, parent: s1.id });
  const s3 = st(13, '/wizard/step-3', { depth: 4, parent: s2.id });
  const d = deriveFeatures({ ...graph, states: [...graph.states, dialog, s1, s2, s3] }, null);
  assert.deepEqual(byId(d, '/campaigns|campaigns').states, [campaigns.id, dialog.id, s1.id, s2.id, s3.id]);
  assert.ok(![dialog, s1, s2, s3].some((s) => d.unassigned.includes(s.id)));
});

// ---------- AC4: unassigned ----------

test('AC4: a state matching no prefix whose parent chain reaches no assigned state is unassigned', () => {
  const { graph, home } = unitApp();
  const orphan = st(20, '/orphan', { parent: home.id });
  const deeper = st(21, '/orphan/deeper', { depth: 2, parent: orphan.id });
  const lost = st(22, '/lost', { depth: 3, parent: 'ffffffffffffffff' }); // a parent not in the graph
  const loop = st(23, '/loop', { parent: hex(24) });
  const loop2 = st(24, '/loop2', { parent: hex(23) });                     // a parent cycle ends the walk
  const d = deriveFeatures({ ...graph, states: [...graph.states, orphan, deeper, lost, loop, loop2] }, null);
  assert.deepEqual(d.unassigned, [home.id, orphan.id, deeper.id, lost.id, loop.id, loop2.id]);
});

test('AC4: on the fixture, the hub and what is reached only from it outside any feature are unassigned; every state is placed once', () => {
  const d = deriveFeatures(graphA, null);
  const routeOf = new Map(graphA.states.map((s) => [s.id, s.route]));
  const unassignedRoutes = d.unassigned.map((id) => routeOf.get(id));
  for (const r of ['/v2', '/v2/dead-end', '/v2/legacy', '/v2/robots-links']) assert.ok(unassignedRoutes.includes(r), r);
  const placed = [...d.features.flatMap((f) => f.states), ...d.unassigned];
  assert.equal(placed.length, graphA.states.length, 'no state is placed twice');
  assert.deepEqual(new Set(placed), new Set(graphA.states.map((s) => s.id)));
  // Hand assignment by route for the feature states.
  const routesIn = (id: string): string[] => byId(d, id).states.map((s) => routeOf.get(s)!).sort();
  assert.deepEqual(routesIn('/v2/audience|audience'), ['/v2/audience', '/v2/audience/segments']);
  assert.deepEqual(routesIn('/v2/settings|settings'), ['/v2/settings']);
  assert.deepEqual(routesIn('/v2/help|help'), ['/v2/help']);
  assert.ok(routesIn('/v2/campaigns|campaigns').every((r) => r.startsWith('/v2/campaigns')));
});

test("assignment: a state's feature is the one whose routePrefix equals routePrefixOf(state.route, base) (PLANNER DECISION 2026-11-22)", () => {
  // Start URL /a/b/: in-base prefixes are /a/b/<segment>; a nav link outside it (/a/c) gives /a.
  const nav = [navLink('X', '/a/b/x'), navLink('Outer', '/a/c'), navLink('Xy', '/a/b/xy'), navLink('Start', '/a/b/')];
  const start = st(0, '/a/b', { depth: 0, parent: null, controls: nav });
  const x1 = st(1, '/a/b/x/1', { parent: null });
  const c2 = st(2, '/a/c/2', { parent: null });
  const by = st(3, '/a/b/y', { parent: null });
  const xy = st(4, '/a/b/xy?tab=1', { parent: null });
  const ax = st(5, '/ab', { parent: null });
  const startQuery = st(6, '/a/b?tab=2', { parent: null });
  const byChild = st(7, '/modal/x', { depth: 2, parent: by.id });
  const d = deriveFeatures(g([start, x1, c2, by, xy, ax, startQuery, byChild], [], 'https://app.test/a/b/'), null);
  assert.deepEqual(ids(d), ['/a/b/x|x', '/a|outer', '/a/b/xy|xy', '/a/b|start']);
  assert.deepEqual(byId(d, '/a/b/x|x').states, [x1.id]);
  assert.deepEqual(byId(d, '/a|outer').states, [c2.id], '/a (outside the base) no longer swallows /a/b/y, a page inside the base');
  assert.deepEqual(byId(d, '/a/b/xy|xy').states, [xy.id], '/a/b/xy is its own prefix, not /a/b/x');
  assert.deepEqual(byId(d, '/a/b|start').states, [start.id, startQuery.id], 'the base route (any query) is the base prefix');
  assert.deepEqual(d.unassigned, [by.id, ax.id, byChild.id], '/a/b/y and /ab have no feature of their own; a child of an unassigned state stays unassigned');
  // A root start URL: '/' holds only '/' (with any query).
  const rootNav = [navLink('Home', '/'), navLink('Docs', '/docs')];
  const home = st(0, '/', { depth: 0, parent: null, controls: rootNav });
  const homeQuery = st(1, '/?tab=2', { parent: null });
  const other = st(2, '/other', { parent: null });
  const docsDeep = st(3, '/docs/a/b', { parent: null });
  const dr = deriveFeatures(g([home, homeQuery, other, docsDeep]), null);
  assert.deepEqual(byId(dr, '/|home').states, [home.id, homeQuery.id]);
  assert.deepEqual(byId(dr, '/docs|docs').states, [docsDeep.id]);
  assert.deepEqual(dr.unassigned, [other.id]);
  // Under a /v2/ base: the hub feature holds /v2 directly; a page with no feature of its own inherits
  // from its parent (here the hub), and one whose parent chain reaches no feature is unassigned.
  const hubNav = [navLink('Hub', '/v2/'), navLink('C', '/v2/c')];
  const hub = st(0, '/v2', { depth: 0, parent: null, controls: hubNav });
  const dead = st(1, '/v2/dead-end', { parent: hub.id });
  const c1 = st(2, '/v2/c/1', { parent: null });
  const stray = st(3, '/v2/stray', { parent: null });
  const dv = deriveFeatures(g([hub, dead, c1, stray], [], 'https://app.test/v2/'), null);
  assert.deepEqual(ids(dv), ['/v2|hub', '/v2/c|c']);
  assert.deepEqual(byId(dv, '/v2|hub').states, [hub.id, dead.id]);
  assert.deepEqual(byId(dv, '/v2/c|c').states, [c1.id]);
  assert.deepEqual(dv.unassigned, [stray.id]);
});

test('nav entries: depth <= 1, non-hidden, not risky, same-origin links or buttons that navigate; first entry names the feature', () => {
  const home = st(0, '/', {
    depth: 0, parent: null,
    controls: [
      control('Logo', { role: 'link', href: 'https://app.test/brand', navLandmark: null }), // not in a nav
      navLink('Second nav', '/docs', { navLandmark: 2 }),                                   // a later nav landmark
      navLink('Docs', '/docs/intro', { navLandmark: 1 }),                                   // first by navLandmark index
      navLink('Hidden', '/hidden', { visibility: 'hidden' }),
      navLink('Log out', '/logout', { risk: 'session', riskReason: 'test' }),
      control('Elsewhere', { role: 'link', href: 'https://other.test/x', navLandmark: 0 }),  // cross-origin
      control('Reports', { navLandmark: 0 }),                                               // a button that navigates
      control('Menu', { navLandmark: 0 }),                                                  // a toggle: same route
      control('Broken', { navLandmark: 0 }),                                                // no activated edge
    ],
  });
  const reports = st(1, '/reports/all', {});
  const menuOpen = st(2, '/', { dialogs: ['Menu'] });
  const deep = st(3, '/deep', { depth: 2, controls: [navLink('Deep only', '/deep')] });   // depth 2: not an entry
  const graph = g([home, reports, menuOpen, deep], [
    edge(home, reports, 'button|Reports|0'),
    edge(home, menuOpen, 'button|Menu|0'),
    edge(home, null, 'button|Broken|0', false),
  ]);
  const d = deriveFeatures(graph, null);
  // Order: navLandmark 0 (Reports), then 1 (Docs, which beats 'Second nav' in landmark 2 for /docs).
  assert.deepEqual(d.features.map((f) => [f.id, f.name, f.navLabel]), [
    ['/reports|reports', 'Reports', 'Reports'],
    ['/docs|docs', 'Docs', 'Docs'],
  ]);
  assert.deepEqual(byId(d, '/reports|reports').states, [reports.id]);
  // An empty label: navLabel null, the name is the prefix.
  const unnamed = deriveFeatures(g([st(0, '/', { depth: 0, parent: null, controls: [navLink('  ', '/x')] })]), null);
  assert.deepEqual(unnamed.features.map((f) => [f.id, f.name, f.navLabel]), [['/x|', '/x', null]]);
});

test('Feature.flows comes from walkthroughs whose featureId is the feature id', () => {
  const { graph } = unitApp();
  const d = deriveFeatures(graph, [
    { flowId: 'create-campaign', featureId: '/campaigns|campaigns' },
    { flowId: 'auto:abc', featureId: '/campaigns|campaigns' },
    { flowId: 'create-campaign', featureId: '/campaigns|campaigns' },
    { flowId: 'tag-people', featureId: '/audience|audience (#)' },
    { flowId: 'lost', featureId: null },
  ]);
  assert.deepEqual(byId(d, '/campaigns|campaigns').flows, ['create-campaign', 'auto:abc']);
  assert.deepEqual(byId(d, '/audience|audience (#)').flows, ['tag-people']);
  assert.deepEqual(byId(d, '/audience|audience (#)').name, 'Audience (12)');
});

// ---------- AC5: stable across crawls ----------

test('AC5: two crawls of the unchanged fixture give identical feature ids and state sets', () => {
  const a = deriveFeatures(graphA, null);
  const b = deriveFeatures(graphB, null);
  assert.notEqual(graphA.snapshot.id, graphB.snapshot.id, 'two distinct snapshots');
  assert.deepEqual(new Set(ids(a)), new Set(ids(b)));
  for (const f of a.features) assert.deepEqual(new Set(f.states), new Set(byId(b, f.id).states), f.id);
  assert.deepEqual(new Set(a.unassigned), new Set(b.unassigned));
  // Deterministic: the same graph gives the same result, and no id holds a state id.
  assert.deepEqual(deriveFeatures(graphA, null), a);
  const stateIds = graphA.states.map((s) => s.id);
  for (const id of ids(a)) assert.ok(!stateIds.some((s) => id.includes(s)), id);
});

// ---------- AC6: the coverage rule ----------

test('AC6: coverage counts follow the one rule; depth-capped is partial; ratio = complete / states', () => {
  const nav = [navLink('Work', '/work')];
  const home = st(0, '/', { depth: 0, parent: null, controls: nav });
  const states = [
    st(1, '/work', { controls: nav, explored: false, actionsCapped: 3 }),   // unexplored, even with caps
    st(2, '/work/a', { actionsCapped: 2 }),                                 // partial
    st(3, '/work/b', { depthCapped: true }),                                // partial
    st(4, '/work/c', {}),                                                   // complete
  ];
  const d = deriveFeatures(g([home, ...states]), null);
  assert.deepEqual(byId(d, '/work|work').coverage, { complete: 1, partial: 2, unexplored: 1, ratio: 0.25 });
  // A feature with no states (its link's target was never reached) has ratio 0.
  const empty = deriveFeatures(g([st(0, '/', { depth: 0, parent: null, controls: [navLink('Never', '/never')] })]), null);
  assert.deepEqual(byId(empty, '/never|never'), {
    id: '/never|never', name: 'Never', routePrefix: '/never', navLabel: 'Never', states: [], flows: [],
    coverage: { complete: 0, partial: 0, unexplored: 0, ratio: 0 },
  });
  // On the fixture: per-feature counts equal a hand count by the rule.
  const hand = (s: State): string => (!s.explored ? 'unexplored' : s.actionsCapped > 0 || s.depthCapped ? 'partial' : 'complete');
  const stateById = new Map(graphA.states.map((s) => [s.id, s]));
  for (const f of deriveFeatures(graphA, null).features) {
    const c = { complete: 0, partial: 0, unexplored: 0 } as Record<string, number>;
    for (const id of f.states) c[hand(stateById.get(id)!)]++;
    assert.deepEqual(f.coverage, { ...c, ratio: f.states.length ? c.complete / f.states.length : 0 }, f.id);
  }
});

// ---------- writeFeatures ----------

const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

/** A copy of fixture run A with only graph.json. */
function runCopy(): string {
  const d = join(tmp('run'), 'run');
  mkdirSync(d);
  cpSync(join(runA, 'graph.json'), join(d, 'graph.json'));
  return d;
}

test('writeFeatures writes features.json atomically and privately, with graphHash = sha256(graph.json bytes)', () => {
  const run = runCopy();
  const now = new Date('2026-11-21T12:00:00Z');
  const f = writeFeatures(run, { now });
  const onDisk = JSON.parse(readFileSync(join(run, 'features.json'), 'utf8')) as FeaturesFile;
  assert.deepEqual(onDisk, f);
  assert.equal(f.featuresVersion, FEATURES_VERSION);
  assert.equal(f.featuresVersion, 1);
  assert.equal(f.snapshotId, graphA.snapshot.id);
  assert.equal(f.graphHash, sha256(readFileSync(join(run, 'graph.json'))));
  assert.equal(f.derivedAt, '2026-11-21T12:00:00.000Z');
  assert.deepEqual(Object.keys(f).sort(), ['derivedAt', 'features', 'featuresVersion', 'graphHash', 'snapshotId', 'unassigned']);
  assert.deepEqual({ features: f.features, unassigned: f.unassigned }, deriveFeatures(graphA, null));
  assert.equal(statSync(join(run, 'features.json')).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(run).filter((x) => x.includes('.tmp')), []);
  assert.deepEqual(featuresFileFor(graphA, readFileSync(join(run, 'graph.json')), null, now), f);
});

test('writeFeatures fills flows from walkthroughs.json when present, and refuses a run without graph.json', () => {
  const run = runCopy();
  writeFileSync(join(run, 'walkthroughs.json'), JSON.stringify({
    walkthroughsVersion: 1, snapshotId: graphA.snapshot.id,
    walkthroughs: [{ flowId: 'new-campaign', status: 'reached', reachedState: null, path: [], statesExplored: 3, fallbackUsed: false, featureId: '/v2/campaigns|campaigns' }],
  }));
  const f = writeFeatures(run);
  assert.deepEqual(f.features.find((x) => x.id === '/v2/campaigns|campaigns')!.flows, ['new-campaign']);
  assert.deepEqual(writeFeatures(run, { walkthroughs: null }).features.find((x) => x.id === '/v2/campaigns|campaigns')!.flows, []);
  writeFileSync(join(run, 'walkthroughs.json'), JSON.stringify({ walkthroughsVersion: 2, walkthroughs: [] }));
  assert.throws(() => writeFeatures(run), /walkthroughsVersion 1/);

  const empty = tmp('empty');
  assert.throws(() => writeFeatures(empty), (e) => e instanceof NotFoundError);
  writeFileSync(join(empty, 'checkpoint.json'), JSON.stringify({ graph: graphA }));
  assert.throws(() => writeFeatures(empty), (e) => e instanceof NotFoundError, 'a running crawl is not derived');
  assert.ok(!existsSync(join(empty, 'features.json')));
});

// ---------- AC7: the CLI, without the lock ----------

interface Cli { status: number | null; stdout: string; stderr: string }
function cli(args: string[], env: Record<string, string> = {}): Cli {
  const r = spawnSync(process.execPath, ['--import', 'tsx', src('cli.ts'), 'features', ...args], {
    cwd: REPO, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60_000,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const envelope = (r: Cli) => JSON.parse(r.stdout) as {
  ok: boolean; data?: { features: number; members?: { snapshotId: string; features: number | null; skipped: string | null }[] };
  error?: { code: string; message: string };
};

test('AC7: `ariadne features <run-dir> --json` succeeds while another process holds the crawl lock', () => {
  const run = runCopy();
  const lock = join(tmp('lock'), 'crawl.lock');
  const release = acquireLock(lock, 'test crawl');
  try {
    const r = cli([run, '--json'], { ARIADNE_LOCK: lock });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(envelope(r), { ok: true, data: { features: HAND_FEATURES.length } });
    const f = JSON.parse(readFileSync(join(run, 'features.json'), 'utf8')) as FeaturesFile;
    assert.equal(f.featuresVersion, 1);
    assert.equal(f.graphHash, sha256(readFileSync(join(run, 'graph.json'))));
    assert.deepEqual(ids(f), HAND_FEATURES.map((h) => h.id));
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).pid, process.pid, 'the lock is untouched');
  } finally {
    release();
  }
  // Nothing on the features path takes it.
  for (const f of [src('measure', 'features.ts'), src('cli', 'features.ts'), src('read', 'artifacts.ts')]) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /acquireLock|lock\.ts/, f);
  }
  // Text mode.
  const text = cli([run]);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /features\.json: 4 features, \d+ unassigned states/);
});

test('AC7: the CLI refuses a directory without graph.json, an unknown argument and bad usage', () => {
  const empty = tmp('cli-empty');
  const r = cli([empty, '--json']);
  assert.equal(r.status, 1);
  assert.equal(envelope(r).error!.code, 'not-found');
  const unknown = cli(['no-such-set-or-dir', '--json'], { ARIADNE_RUNS: tmp('cli-runs') });
  assert.equal(unknown.status, 1);
  assert.equal(envelope(unknown).error!.code, 'not-found');
  for (const args of [['--json'], [empty, empty, '--json'], [empty, '--bogus', '--json']]) {
    const bad = cli(args);
    assert.equal(bad.status, 2, args.join(' '));
    assert.equal(envelope(bad).error!.code, 'invalid-config');
  }
  assert.ok(!existsSync(join(empty, 'features.json')));
});

test('AC7: a crawl set id derives every finished member', () => {
  const runs = tmp('set-runs');
  for (const [id, from] of [['member-a', runA], ['member-b', runB]] as const) {
    mkdirSync(join(runs, id));
    cpSync(join(from, 'graph.json'), join(runs, id, 'graph.json'));
  }
  mkdirSync(join(runs, 'member-running'));
  writeFileSync(join(runs, 'member-running', 'checkpoint.json'), JSON.stringify({ graph: graphA }));
  mkdirSync(join(runs, 'sets', 'fixture-set-1'), { recursive: true });
  writeFileSync(join(runs, 'sets', 'fixture-set-1', 'set.json'), JSON.stringify({
    setVersion: 1, id: 'fixture-set-1',
    members: [
      { viewportName: 'desktop', snapshotId: 'member-a', runDir: '/etc', status: 'complete' },
      { viewportName: 'wide', snapshotId: 'member-b', runDir: null, status: 'complete' },
      { viewportName: 'phone', snapshotId: 'member-running', runDir: null, status: 'running' },
      { viewportName: 'tablet', snapshotId: null, runDir: null, status: 'pending' },
    ],
  }));
  const r = cli(['fixture-set-1', '--json'], { ARIADNE_RUNS: runs });
  assert.equal(r.status, 0, r.stderr);
  const env = envelope(r);
  assert.equal(env.data!.features, 2 * HAND_FEATURES.length);
  assert.deepEqual(env.data!.members!.map((m) => [m.snapshotId, m.features, m.skipped === null]), [
    ['member-a', 4, true], ['member-b', 4, true], ['member-running', null, false], ['', null, false],
  ]);
  for (const id of ['member-a', 'member-b']) assert.ok(existsSync(join(runs, id, 'features.json')), id);
  assert.ok(!existsSync(join(runs, 'member-running', 'features.json')));
});

test('[SEC] hostile snapshotIds in set.json are skipped, and nothing outside the runs root is read or written', () => {
  const base = tmp('set-hostile');
  const runs = join(base, 'runs');
  mkdirSync(join(runs, 'member-ok'), { recursive: true });
  cpSync(join(runA, 'graph.json'), join(runs, 'member-ok', 'graph.json'));
  // Valid snapshots outside the runs root, reachable only by escaping it. Their graph.json is
  // unreadable, so a read of either would fail the command (EACCES) instead of passing unnoticed.
  const outside = [join(base, 'outside', 'evil'), join(base, 'linked')];
  for (const d of outside) {
    mkdirSync(d, { recursive: true });
    cpSync(join(runA, 'graph.json'), join(d, 'graph.json'));
    chmodSync(join(d, 'graph.json'), 0o000);
  }
  symlinkSync(join(base, 'linked'), join(runs, 'member-link'));
  mkdirSync(join(runs, 'sets', 'hostile-set'), { recursive: true });
  writeFileSync(join(runs, 'sets', 'hostile-set', 'set.json'), JSON.stringify({
    setVersion: 1, id: 'hostile-set',
    members: [
      { viewportName: 'a', snapshotId: '../outside/evil', runDir: join(base, 'outside', 'evil'), status: 'complete' },
      { viewportName: 'b', snapshotId: '/abs', runDir: '/abs', status: 'complete' },
      { viewportName: 'c', snapshotId: null, runDir: null, status: 'pending' },
      { viewportName: 'd', snapshotId: 'member-link', runDir: null, status: 'complete' },
      { viewportName: 'e', snapshotId: 'member-ok', runDir: null, status: 'complete' },
    ],
  }));
  try {
    const r = cli(['hostile-set', '--json'], { ARIADNE_RUNS: runs });
    assert.equal(r.status, 0, r.stderr);
    const env = envelope(r);
    assert.equal(env.data!.features, HAND_FEATURES.length, 'only member-ok is derived');
    assert.deepEqual(env.data!.members!.map((m) => [m.snapshotId, m.features, m.skipped]), [
      ['../outside/evil', null, 'not a snapshot id'],
      ['/abs', null, 'not a snapshot id'],
      ['', null, 'no snapshot yet'],
      ['member-link', null, 'resolves outside the runs root'],
      ['member-ok', 4, null],
    ]);
    for (const d of outside) assert.deepEqual(readdirSync(d), ['graph.json'], `nothing written in ${d}`);
    assert.ok(!existsSync('/abs'));
    assert.ok(existsSync(join(runs, 'member-ok', 'features.json')));
    // A set id that is itself a path is not a set.
    for (const id of ['../runs/sets/hostile-set', join(runs, 'sets', 'hostile-set')]) {
      const bad = cli([id, '--json'], { ARIADNE_RUNS: runs });
      assert.equal(envelope(bad).error?.code, 'not-found', id);
    }
  } finally {
    for (const d of outside) chmodSync(join(d, 'graph.json'), 0o600);
  }
});
