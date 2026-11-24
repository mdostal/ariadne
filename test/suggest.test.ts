// flow-suggester: the pure rules, ids, merge, score and file of src/measure/suggest.ts (C6), the
// SEC MOD-9 checks, and the `suggest` config section. Fixture crawls (rules on their planted pages,
// viewports, resume, request-log parity, cadence): test/crawler.test.ts.
// Spec: .pHive/epics/ui-complexity-scoring/specs/flow-suggester.feature.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildConfig, canonicalJson, ConfigError, configHash, DEFAULTS } from '../src/config.ts';
import { validateOverlay } from '../src/crawl/overlay.ts';
import { featureIdFor, routePrefixOf } from '../src/measure/features.ts';
import { matchablePageFromRaw, matchablePageFromState, matches, type StateMatcher } from '../src/measure/matcher.ts';
import {
  betweennessEntries, betweennessInterval, canonical, creationVerbOf, lastStepOf, MAX_EVIDENCE, mergeSuggestion, parseSuggestionsFile, RULE_SCORES, scoreOf,
  SuggestionSet, suggestForState, suggestionId, suggestionsFile, SuggestionsFileError, type SuggestContext, type Suggestion, type SuggestRule,
} from '../src/measure/suggest.ts';
import type { Edge, Graph, Landmark, RawControl, RawPage, State } from '../src/model.ts';
import { rawControl, rawPage } from './helpers.ts';

const BASE = '/app/';
const ctx = (over: Partial<SuggestContext> = {}): SuggestContext => ({
  startRoute: '/app', prefixOf: (r) => routePrefixOf(r, BASE), featureOf: (r) => featureIdFor(routePrefixOf(r, BASE), null),
  snapshotId: 'snap-1', now: '2026-11-24T00:00:00.000Z', ...over,
});
const at = (route: string, id = 's1'): Pick<State, 'id' | 'route'> => ({ id, route });
const submit = (name: string, over: Partial<RawControl> = {}): RawControl => rawControl({ name, isSubmit: true, inForm: true, ...over });
const run = (route: string, raw: Partial<RawPage>, over: Partial<SuggestContext> = {}, id = 's1'): Suggestion[] =>
  suggestForState({ ...ctx(over), state: at(route, id), raw: rawPage(raw) });
const rulesOf = (s: Suggestion): SuggestRule[] => s.evidence.map((e) => e.rule);
const byName = (list: Suggestion[], name: string): Suggestion => {
  const s = list.find((x) => x.name === name);
  assert.ok(s, `a suggestion named ${name} in ${JSON.stringify(list.map((x) => x.name))}`);
  return s;
};
/** What a stored state built from `raw` looks like to matches(). */
const stateOf = (route: string, raw: RawPage) => matchablePageFromState({
  route, title: raw.title, headings: raw.headings, dialogs: raw.dialogs,
  controls: raw.controls.map((c) => ({ role: c.role, name: c.name, visibility: c.visibility })) as unknown as State['controls'],
});

// ---------- the four per-state rules (AC1, unit) ----------

test('verb: a creation verb as a whole word of the normalized name, on visible controls only', () => {
  for (const [name, verb] of [['Create report', 'create'], ['New campaign', 'new'], ['Add user', 'add'], ['Invite your team', 'invite'],
    ['Connect Slack', 'connect'], ['Build a page', 'build'], ['Set   up billing', 'set up'], ['Upload files', 'upload'], ['+ ADD', 'add']] as const) {
    assert.equal(creationVerbOf(name), verb, name);
  }
  for (const name of ['Address book', 'Newsletter', 'Renew', 'Created by', 'Setup', 'Uploads', 'Builder', '']) assert.equal(creationVerbOf(name), null, name);
  const list = run('/app/projects', { controls: [
    rawControl({ role: 'link', name: 'New project' }), rawControl({ name: 'Add member', visibility: 'hidden' }), rawControl({ name: 'Settings' }),
  ] });
  assert.deepEqual(list.map((s) => [s.name, s.to, rulesOf(s)]), [['New project', { control: { role: 'link', name: 'New project' } }, ['verb']]]);
  assert.deepEqual(list[0].from, { route: '/app' }, 'from is the start state');
  assert.match(list[0].evidence[0].detail, /verb "new"/);
});

test('form-submit: a submit inside a form, blocked or not; never a hidden one or a submit outside a form', () => {
  const list = run('/app/settings', { controls: [
    submit('Save settings'), submit('Hidden save', { visibility: 'hidden' }), rawControl({ name: 'Apply', isSubmit: true, inForm: false }), rawControl({ name: 'Cancel', inForm: true }),
  ] });
  assert.deepEqual(list.map((s) => [s.name, rulesOf(s)]), [['Save settings', ['form-submit']]]);
  assert.deepEqual(list[0].to, { control: { role: 'button', name: 'Save settings' } });
});

test('wizard: the last step ("Step n of n", or aria-current="step" with no next step) points at its first submit', () => {
  const steps = (current: number | null, total: number | null, aria = true, text: string | null = current ? `Step ${current} of ${total}` : null) => ({ ariaCurrentStep: aria, text, current, total });
  assert.equal(lastStepOf({ stepMarkers: steps(3, 3), controls: [] }), 'Step 3 of 3');
  assert.equal(lastStepOf({ stepMarkers: steps(2, 3), controls: [] }), null);
  assert.equal(lastStepOf({ stepMarkers: steps(1, 1), controls: [] }), null, 'one step is no wizard');
  assert.equal(lastStepOf({ stepMarkers: steps(null, null), controls: [] }), 'aria-current="step" with no next step');
  assert.equal(lastStepOf({ stepMarkers: steps(null, null), controls: [rawControl({ role: 'link', name: 'Next' })] }), null);
  assert.equal(lastStepOf({ stepMarkers: steps(null, null), controls: [rawControl({ name: 'Continue to payment' })] }), null);
  assert.equal(lastStepOf({ stepMarkers: steps(null, null, false), controls: [] }), null);
  assert.equal(lastStepOf({ stepMarkers: null, controls: [] }), null);

  const last = run('/app/wizard/step-3', { stepMarkers: steps(3, 3), controls: [rawControl({ role: 'link', name: 'Back' }), submit('Publish'), submit('Save draft')] });
  const w = last.filter((s) => rulesOf(s).includes('wizard'));
  assert.equal(w.length, 1, 'one wizard suggestion: the first submit');
  assert.equal(w[0].name, 'Publish');
  assert.match(w[0].evidence.find((e) => e.rule === 'wizard')!.detail, /^Step 3 of 3: first submit button "Publish"$/);
  assert.deepEqual(run('/app/wizard/step-3', { stepMarkers: steps(3, 3), controls: [rawControl({ role: 'link', name: 'Back' })] }), [], 'no submit: no wizard suggestion');
  assert.ok(!run('/app/wizard/step-2', { stepMarkers: steps(2, 3), controls: [submit('Publish')] }).some((s) => rulesOf(s).includes('wizard')));
});

test('create-dialog: an open dialog named "Create ..." or "New ..."', () => {
  const list = run('/app/campaigns', { dialogs: ['Create campaign', 'New * folder', 'Details', 'Renew plan'] });
  assert.deepEqual(list.map((s) => [s.name, s.to, rulesOf(s)]), [
    ['Create campaign', { dialog: 'Create campaign' }, ['create-dialog']],
    ['New folder', { dialog: 'New folder' }, ['create-dialog']],
  ]);
});

// ---------- merge, evidence cap, score (AC2) ----------

test('the wizard\'s last-step submit found by the wizard and form-submit rules is one suggestion with both evidence entries', () => {
  const list = run('/app/wizard/step-3', { stepMarkers: { ariaCurrentStep: true, text: 'Step 3 of 3', current: 3, total: 3 }, controls: [submit('Publish')] });
  assert.equal(list.length, 1);
  const [s] = list;
  assert.deepEqual(rulesOf(s), ['form-submit', 'wizard'], 'first-seen order');
  assert.equal(s.score, RULE_SCORES.wizard + RULE_SCORES['form-submit'] + 1);
  assert.equal(s.id, suggestionId({ control: { role: 'button', name: 'Publish' } }, '/app/wizard'));
});

test('evidence is capped at 5, first-seen order; merging keeps firstSeenAt, name and featureId; the same rule on the same state counts once', () => {
  const set = new SuggestionSet();
  const first = run('/app/items/a', { controls: [rawControl({ name: 'Add item' })] }, {}, 'a')[0];
  assert.deepEqual(set.add([first]).added.map((s) => s.id), [first.id]);
  for (const [i, id] of ['b', 'c', 'd', 'e', 'f', 'g'].entries()) {
    const again = run('/app/items/b', { controls: [rawControl({ name: 'Add item' })] }, { now: `2026-11-24T00:00:0${i + 1}.000Z`, featureOf: () => 'other' }, id)[0];
    assert.equal(again.id, first.id, 'same to, same route prefix: same id');
    const r = set.add([again]);
    assert.deepEqual([r.added, r.changed], [[], i < MAX_EVIDENCE - 1]);
  }
  const s = set.get(first.id)!;
  assert.deepEqual(s.evidence.map((e) => e.stateId), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual([s.firstSeenAt, s.name, s.featureId], [first.firstSeenAt, 'Add item', first.featureId]);
  assert.equal(s.score, RULE_SCORES.verb + 4);
  // The same evidence again changes nothing.
  assert.deepEqual(mergeSuggestion(first, first), { suggestion: first, changed: false });
  assert.throws(() => mergeSuggestion(first, { ...first, id: '0'.repeat(16) }), /cannot merge/);
});

test('score: the distinct rules\' scores plus (evidence count - 1); wizard > create-dialog > form-submit = verb > betweenness-entry', () => {
  const ev = (...rules: SuggestRule[]) => rules.map((rule) => ({ rule }));
  assert.equal(scoreOf([]), 0);
  assert.equal(scoreOf(ev('wizard')), 5);
  assert.equal(scoreOf(ev('create-dialog')), 4);
  assert.equal(scoreOf(ev('form-submit')), 3);
  assert.equal(scoreOf(ev('verb')), 3);
  assert.equal(scoreOf(ev('betweenness-entry')), 2);
  assert.equal(scoreOf(ev('verb', 'verb', 'verb')), 3 + 2, 'a rule counts once; each further entry adds 1');
  assert.equal(scoreOf(ev('verb', 'form-submit', 'wizard')), 3 + 3 + 5 + 2);
});

// ---------- ids (AC4, R27) ----------

test('id = sha256(canonical(to) + "|" + routePrefix).slice(0, 16); canonical sorts keys and folds string patterns with normalizeName', () => {
  const to: StateMatcher = { heading: 'Plans', control: { name: 'Inbox (3)', role: 'button' } };
  const text = canonicalJson({ control: { name: 'inbox (#)', role: 'button' }, heading: 'plans' });
  assert.equal(canonical(to), text);
  assert.equal(suggestionId(to, '/app/mail'), createHash('sha256').update(`${text}|/app/mail`).digest('hex').slice(0, 16));
  assert.equal(suggestionId({ control: { role: 'button', name: 'Inbox (4)' }, heading: 'PLANS' }, '/app/mail'), suggestionId(to, '/app/mail'), 'counters and case fold');
  assert.notEqual(suggestionId(to, '/app/other'), suggestionId(to, '/app/mail'), 'the route prefix is part of the id');
  assert.equal(canonical({ title: { re: 'A+', flags: 'i' } }), canonicalJson({ title: { flags: 'i', re: 'A+' } }), 'a regex is kept verbatim');
});

test('AC4: two State inputs that differ only in the nav landmark\'s label and navLandmark index give identical ids', () => {
  const nav = (name: string): Landmark => ({ role: 'navigation', name, box: { x: 0, y: 0, width: 10, height: 10 } });
  const main: Landmark = { role: 'main', name: null, box: { x: 0, y: 20, width: 10, height: 10 } };
  const page = (landmarks: Landmark[], navIndex: number, label: string): RawPage => rawPage({
    landmarks,
    dialogs: ['Create project'],
    stepMarkers: { ariaCurrentStep: true, text: 'Step 2 of 2', current: 2, total: 2 },
    controls: [
      rawControl({ role: 'link', name: label, navLandmark: navIndex, landmark: navIndex }),
      rawControl({ name: 'New project', landmark: landmarks.indexOf(main) }),
      submit('Finish', { landmark: landmarks.indexOf(main) }),
    ],
  });
  const a = suggestForState({ ...ctx({ featureOf: (r) => featureIdFor(routePrefixOf(r, BASE), 'Projects') }), state: at('/app/projects/new'), raw: page([nav('Main'), main], 0, 'Projects') });
  const b = suggestForState({ ...ctx({ featureOf: (r) => featureIdFor(routePrefixOf(r, BASE), 'Work') }), state: at('/app/projects/new'), raw: page([main, nav('Primary menu')], 1, 'Work') });
  assert.equal(a.length, 3);
  assert.deepEqual(b.map((s) => s.id), a.map((s) => s.id));
  assert.notDeepEqual(b.map((s) => s.featureId), a.map((s) => s.featureId), 'the feature id differs; the ids do not');
  for (const s of a) assert.equal(s.id, suggestionId(s.to, s.routePrefix));
  assert.ok(a.every((s) => s.routePrefix === '/app/projects'));
});

// ---------- SEC MOD-9 ----------

test('[SEC MOD-9] a control named "Save * all": no "*" and no { re } in its matcher, and it still matches the evidence state', () => {
  const raw = rawPage({ url: 'https://app.test/app/help', controls: [submit('Save * all'), rawControl({ name: 'Add ** row *' })] });
  const list = suggestForState({ ...ctx(), state: at('/app/help'), raw });
  const save = byName(list, 'Save all');
  assert.deepEqual(save.to, { control: { role: 'button', name: 'Save all' } });
  const add = byName(list, 'Add row');
  for (const s of list) {
    assert.ok(!JSON.stringify(s.to).includes('*') && !JSON.stringify(s.from).includes('*'), JSON.stringify(s.to));
    assert.ok(!JSON.stringify([s.to, s.from]).includes('"re"'), 'never { re }');
    assert.ok(matches(s.to, stateOf('/app/help', raw)), `${s.name} matches the stored evidence state`);
    assert.ok(matches(s.to, matchablePageFromRaw(raw, { ignoreQueryParams: [] })), `${s.name} matches the live page`);
  }
  // The sanitised pattern is literal: it does not match a control the '*' would have stood for.
  assert.ok(!matches(save.to, stateOf('/app/help', rawPage({ controls: [submit('Save them all')] }))));
  assert.ok(!matches(add.to, stateOf('/app/help', rawPage({ controls: [rawControl({ name: 'Add one row now' })] }))));
});

test('[SEC MOD-9] every suggestion is a valid overlay FlowDecl (the tracked-config rules minus { re })', () => {
  const list = run('/app/wizard/done', {
    dialogs: ['New * thing'], stepMarkers: { ariaCurrentStep: true, text: 'Step 2 of 2', current: 2, total: 2 },
    controls: [submit('Save * all'), rawControl({ name: 'Create​ report\u0007' })],
  });
  assert.ok(list.length >= 3);
  const acceptedFlows = list.map((s) => ({ id: `sugg-${s.id.slice(0, 8)}`, name: s.name, from: s.from, to: s.to, fromSuggestion: s.id, priority: null, acceptedAt: '2026-11-24T00:00:00.000Z' }));
  const statuses = Object.fromEntries(list.map((s) => [s.id, { status: 'accepted', priority: null, at: '2026-11-24T00:00:00.000Z' }]));
  validateOverlay({ overlayVersion: 1, target: 'fixture', updatedAt: '2026-11-24T00:00:00.000Z', priorities: [], acceptedFlows, suggestionStatus: statuses }, 'fixture');
  assert.ok(list.every((s) => !/[\u0000-\u001f​]/.test(s.name)), 'names carry no control or format character');
});

test('[SEC MOD-9] no suggestion starts at a route holding "*"; an unnamed control or dialog gives none', () => {
  assert.deepEqual(run('/app/x', { controls: [submit('Save')] }, { startRoute: '/app/st*r' }), []);
  assert.deepEqual(run('/app/x', { controls: [submit('  *  ')], dialogs: ['*'] }), []);
});

// ---------- betweenness-entry ----------

/** A star: hub h with spokes r0..r(n-1) (each linking back), and a leaf under r0 in r0's prefix. */
function starGraph(spokes: string[]): Graph {
  const st = (id: string, route: string, depth: number): State => ({
    id, url: `https://app.test${route}`, route, title: id, headings: [], dialogs: [], selectedTabs: [], depth, entryUrl: null, parent: depth ? 'h' : null,
    via: null, textLength: 0, pageHeight: 100, controls: [], discoveredAt: 'x', explored: true, actionsCapped: 0, depthCapped: false, screenshot: null,
    landmarks: null, stepMarkers: null, styles: null, contrastSamples: null, audits: null,
  });
  const edge = (from: string, to: string, note: Edge['note'] = null): Edge => ({ from, to, action: { type: 'click', controlKey: `${from}>${to}`, value: null }, label: 'x', activated: true, risk: null, targetUrl: null, note });
  const states = [st('h', '/app', 0), ...spokes.map((r, i) => st(`r${i}`, `/app/${r}`, 1)), st('leaf', `/app/${spokes[0]}/leaf`, 2)];
  const edges = spokes.flatMap((_r, i) => [edge('h', `r${i}`), edge(`r${i}`, 'h', 'inferred-from-href')]);
  edges.push(edge('r0', 'leaf'), edge('leaf', 'r0'));
  // Not traversable: never an entry.
  edges.push({ ...edge('h', 'r1'), to: null, note: 'budget:max-states' });
  return { snapshot: {} as Graph['snapshot'], states, edges };
}

test('betweenness-entry: a hub at or above p90 with a traversable edge into an unexplored state of another route prefix; "*" routes skipped', () => {
  const g = starGraph(['north', 'south', 'east', 'west', 'harbor', 'st*r', 'docs', 'blog', 'news']);
  assert.equal(g.states.length, 11);
  const r = betweennessEntries(g, new Set(['r4', 'r5', 'leaf']), ctx());
  assert.equal(r.computed, true);
  assert.ok(r.p90! > 0);
  assert.deepEqual(r.suggestions.map((s) => [s.to, s.name, s.evidence[0].stateId, s.routePrefix, rulesOf(s)]), [
    [{ route: '/app/harbor' }, 'Explore /app/harbor', 'h', '/app', ['betweenness-entry']],
  ], 'the leaf is unexplored but in r0\'s own prefix');
  assert.equal(r.suggestions[0].score, RULE_SCORES['betweenness-entry']);
  assert.deepEqual(r.skipped.length, 1);
  assert.match(r.skipped[0], /h -> r5 skipped: its route holds '\*'/);
  // Explored targets give nothing; fewer than 10 states computes nothing.
  assert.deepEqual(betweennessEntries(g, new Set(), ctx()).suggestions, []);
  const small = starGraph(['a', 'b', 'c']);
  assert.deepEqual(betweennessEntries(small, new Set(['r1']), ctx()), { suggestions: [], computed: false, p90: null, skipped: [] });
});

test('C6 amendment: a route pattern is only lower-cased in canonical(); numbered routes keep distinct ids', () => {
  assert.equal(canonical({ route: '/Wizard/Step-1' }), canonicalJson({ route: '/wizard/step-1' }), 'no digit fold, lower-cased');
  for (const [a, b] of [['/wizard/step-1', '/wizard/step-2'], ['/reports/q1', '/reports/q2'], ['/v2/campaigns/new/step-1', '/v2/campaigns/new/step-3']]) {
    assert.notEqual(suggestionId({ route: a }, '/app'), suggestionId({ route: b }, '/app'), `${a} vs ${b}`);
  }
  assert.equal(suggestionId({ route: '/Reports/Q1' }, '/app'), suggestionId({ route: '/reports/q1' }, '/app'), 'case folds, as route matching does');
  const long = `/docs/${'a'.repeat(90)}`;
  assert.notEqual(suggestionId({ route: `${long}/one` }, '/docs'), suggestionId({ route: `${long}/two` }, '/docs'), 'no 80-character cut');
  // Names still fold their counters.
  assert.equal(suggestionId({ dialog: 'Step 1 of 3' }, '/app'), suggestionId({ dialog: 'Step 2 of 3' }, '/app'));
  // The betweenness-entry rule gives two suggestions for two numbered entries of one hub.
  const g = starGraph(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'step-1', 'step-2']);
  const r = betweennessEntries(g, new Set(['r7', 'r8']), ctx());
  assert.deepEqual(r.suggestions.map((x) => x.to), [{ route: '/app/step-1' }, { route: '/app/step-2' }]);
});

// ---------- betweenness cadence ----------

test('betweennessInterval: max(every, ceil(0.1 x states)): exactly every 25 on a small crawl, 10% of the graph on a large one', () => {
  assert.equal(betweennessInterval(25, 0), 25);
  assert.equal(betweennessInterval(25, 28), 25);
  assert.equal(betweennessInterval(25, 250), 25);
  assert.equal(betweennessInterval(25, 251), 26);
  assert.equal(betweennessInterval(25, 1000), 100);
  assert.equal(betweennessInterval(25, 20_000), 2000);
  assert.equal(betweennessInterval(1, 7), 1);
  assert.equal(betweennessInterval(100, 1500), 150);
  // Simulated: passes the crawler runs while recording 20,000 states (a pass resets the count), and
  // their cost relative to the final pass (cost ~ V^2 at a fixed edge density).
  let since = 0;
  const at: number[] = [];
  for (let v = 1; v <= 20_000; v++) {
    since++;
    if (since >= betweennessInterval(25, v)) {
      at.push(v);
      since = 0;
    }
  }
  assert.deepEqual(at.slice(0, 10), [25, 50, 75, 100, 125, 150, 175, 200, 225, 250], 'a small crawl keeps the 25-state cadence');
  assert.ok(at.length < 80, `${at.length} passes, not 800`);
  const relative = at.reduce((n, v) => n + (v / 20_000) ** 2, 0);
  assert.ok(relative < 7, `all passes cost ${relative.toFixed(2)} x the final one`);
});

// ---------- the file (AC8) ----------

test('suggestions.json: a C6 SuggestionsFile round-trips; a status field, a wrong id, a { re } matcher or another snapshot is refused', () => {
  const list = run('/app/wizard/step-3', { stepMarkers: { ariaCurrentStep: true, text: 'Step 3 of 3', current: 3, total: 3 }, controls: [submit('Publish'), rawControl({ name: 'Add note' })], dialogs: ['New note'] });
  const file = suggestionsFile('snap-1', 'set-1', list);
  assert.deepEqual(Object.keys(file), ['suggestionsVersion', 'snapshotId', 'crawlSet', 'suggestions']);
  for (const s of file.suggestions) assert.deepEqual(Object.keys(s), ['id', 'routePrefix', 'name', 'from', 'to', 'evidence', 'featureId', 'score', 'firstSeenAt', 'snapshotId']);
  const text = JSON.stringify(file, null, 2);
  assert.deepEqual(parseSuggestionsFile(text, 'snap-1'), file);
  const bad = (f: (o: { suggestions: Record<string, unknown>[] } & Record<string, unknown>) => void, why: RegExp) => {
    const o = JSON.parse(text);
    f(o);
    assert.throws(() => parseSuggestionsFile(JSON.stringify(o), 'snap-1'), (e: unknown) => e instanceof SuggestionsFileError && why.test((e as Error).message), why.source);
  };
  bad((o) => { o.suggestions[0].status = 'accepted'; }, /status is not a C6 field/);
  bad((o) => { o.suggestions[0].id = '0123456789abcdef'; }, /id must be sha256/);
  bad((o) => { o.suggestions[0].to = { title: { re: 'x' } }; }, /\{ re \} patterns are allowed only/);
  bad((o) => { o.suggestions[0].evidence = []; }, /evidence must list 1 to 5/);
  bad((o) => { o.suggestions.push(o.suggestions[0]); }, /listed twice/);
  bad((o) => { o.suggestionsVersion = 2; }, /Unsupported suggestionsVersion/);
  bad((o) => { o.suggestions[0].score = 99; }, /score must be scoreOf\(evidence\)/);
  bad((o) => { o.suggestions[0].score = '9'; }, /score must be scoreOf\(evidence\)/);
  bad((o) => { o.suggestions[0].name = ' '; }, /name must be 1 to 200 characters/);
  bad((o) => { o.suggestions[0].name = 'x'.repeat(201); }, /name must be 1 to 200 characters/);
  bad((o) => { o.suggestions[0].name = 'a\u202eb'; }, /name must be 1 to 200 characters/);
  for (const t of ['2026-11-24', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00.000+01:00', '2026-02-30T00:00:00.000Z', 'Tue, 24 Nov 2026 00:00:00 GMT']) {
    bad((o) => { o.suggestions[0].firstSeenAt = t; }, /firstSeenAt must be an ISO 8601 UTC timestamp/);
  }
  bad((o) => { o.snapshotId = 'snap-2'; }, /not snap-1/);
  assert.throws(() => parseSuggestionsFile('{', 'snap-1'), SuggestionsFileError);
});

// ---------- config ----------

test('suggest config: defaults, validation, and configHash leaves it out at its defaults', () => {
  const base = { target: 't', startUrl: 'https://x.test/' };
  const cfg = buildConfig(base);
  assert.deepEqual(cfg.suggest, { enabled: true, betweennessEvery: 25 });
  assert.deepEqual(DEFAULTS.suggest, { enabled: true, betweennessEvery: 25 });
  for (const [over, why] of [
    [{ enabled: 'yes' }, /suggest\.enabled must be true or false/],
    [{ betweennessEvery: 0 }, /suggest\.betweennessEvery must be a whole number from 1/],
    [{ betweennessEvery: 2.5 }, /suggest\.betweennessEvery must be a whole number from 1/],
    [{ betweennessEvery: 2_000_000 }, /suggest\.betweennessEvery must be a whole number from 1/],
    [{ every: 3 }, /suggest\.every is not a setting/],
  ] as const) {
    assert.throws(() => buildConfig({ ...base, suggest: over as never }), (e: unknown) => e instanceof ConfigError && why.test(e.message), why.source);
  }
  // At its defaults (or missing, for a config that skipped validate()) suggest is not hashed; any other value is.
  const h = configHash(cfg);
  assert.equal(configHash(buildConfig({ ...base, suggest: { enabled: true, betweennessEvery: 25 } })), h);
  const { suggest: _s, ...without } = cfg;
  assert.equal(configHash(without as typeof cfg), h);
  assert.notEqual(configHash(buildConfig({ ...base, suggest: { enabled: false } })), h);
  assert.notEqual(configHash(buildConfig({ ...base, suggest: { betweennessEvery: 10 } })), h);
  assert.equal(
    configHash(buildConfig({ ...base, suggest: { betweennessEvery: 10 } })),
    configHash({ ...buildConfig(base), suggest: { enabled: true, betweennessEvery: 10 } }),
    'only the field that differs counts',
  );
});
