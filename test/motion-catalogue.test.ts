// Story motion-catalogue-pin (D24, motion grading, beta): the pinned public dostal-tools motion catalogue
// (configs/motion-catalogue.json, tag motion-catalogue-v1), its vendored copy in test/fixtures/motion-catalogue/,
// the strict reader src/motion/catalogue.ts, and the check that budget.json and every option's budget label agree
// with Ariadne's own UI motion guard (motionBudget). Its label test is the story metric
// motion.catalogue.label_mismatches (target 0). Spec: .pHive/epics/motion-grading/specs/motion-catalogue-pin.feature.
//
// motionBudget and its limits stay in test/ui-motion-guard.test.ts (dostal-tools reads them there by their text),
// so this file imports that test file. Importing it registers its six guard tests in this process as well: they run
// here a second time (about 6 s, most of it the planted copies of ui/), and their names appear in this file's report.
// The ui/ copies they make are removed by that file's own after() hook.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MOTION_CATALOGUE_KIND, MotionCatalogueError, parseMotionBudget, parseMotionCatalogue, readMotionCatalogue,
  UnsupportedMotionBudgetError, UnsupportedMotionCatalogueError, type MotionOption,
} from '../src/motion/catalogue.ts';
import { homePath } from '../src/paths.ts';
import { MOTION_FILE, MOTION_PREFERENCES, type MotionPreference } from './ui-guard-exceptions.ts';
import { BUDGET_PROPS, BUDGET_RULES, MAX_MS, MAX_TRAVEL_PX, motionBudget } from './ui-motion-guard.test.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = join(REPO, 'test', 'fixtures', 'motion-catalogue');
const CATALOGUE_FILE = join(FIXTURES, 'catalogue.json');
const BUDGET_FILE = join(FIXTURES, 'budget.json');
const PIN_FILE = join(REPO, 'configs', 'motion-catalogue.json');
const SCRIPT = join(REPO, 'scripts', 'motion-catalogue.sh');
const COMMIT = 'f394dc9760dd8b1c6d5a2bbcb40905fbf4a4b76d';
/** The fixtures' sha256, as copied from the pinned commit (test/fixtures/motion-catalogue/README.md). */
const SHA256 = {
  catalogue: 'bb0b8d214cfa48397ee632d2690d376cbd83433cbf520bbe54e247e5bfa63258',
  budget: 'ee33ee5d46b5a006e34b4da12e59e32cd119e7ad57c66705d10818fc0ef8c09d',
};

const catalogueText = readFileSync(CATALOGUE_FILE, 'utf8');
const budgetText = readFileSync(BUDGET_FILE, 'utf8');
const raw = () => JSON.parse(catalogueText) as Record<string, any>;
const catalogue = parseMotionCatalogue(catalogueText, CATALOGUE_FILE);
const budget = parseMotionBudget(budgetText, BUDGET_FILE);
const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'motion-catalogue-'));
  dirs.push(d);
  return d;
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A valid motion file (it keeps the budget) to plant one rule into. */
const VALID = '.x { transition: transform 120ms ease-out; }\n@media (prefers-reduced-motion: reduce) { .x { transition: none; } }\n';

/** The options whose guard finds a rule their label does not name, with those rules. */
function labelMismatches(options: readonly MotionOption[]): { id: string; missing: string[] }[] {
  const out: { id: string; missing: string[] }[] = [];
  for (const o of options) {
    const found = [...new Set(motionBudget(o.use.css, []).map((f) => f.rule))];
    const missing = found.filter((r) => !o.budget.trips.includes(r));
    if (missing.length > 0) out.push({ id: o.id, missing });
  }
  return out;
}
/** The label check: fails naming each option id and the rule ids missing from its budget.trips. */
function assertLabels(options: readonly MotionOption[]): number {
  const bad = labelMismatches(options);
  assert.equal(bad.length, 0, `budget labels that miss a rule the guard finds (report upstream, never edit the fixture):\n${bad.map((b) => `${b.id}: ${b.missing.join(', ')}`).join('\n')}`);
  return bad.length;
}

// ---------- the reader ----------

test('motion-catalogue-pin: the vendored catalogue is accepted, with 15 core kinds of at least 10 options, and unknown fields dropped', () => {
  assert.equal(catalogue.kind, MOTION_CATALOGUE_KIND);
  assert.equal(catalogue.kind, 'dostal-motion-catalogue');
  assert.equal(catalogue.schema, 1);
  assert.equal(catalogue.options.length, 179);
  const core = catalogue.kinds.filter((k) => k.core);
  assert.equal(core.length, 15);
  for (const k of core) {
    const n = catalogue.options.filter((o) => o.kind === k.id).length;
    assert.ok(n >= 10, `core kind ${k.id} has ${n} options`);
  }
  // Unknown fields, at the top, in an option, its spec and its history, are not in what the reader returns.
  const r = raw();
  r.extra = 1;
  r.options[0].extra = 'x';
  r.options[0].spec.extra = 2;
  r.options[0].history[0].extra = true;
  r.kinds[0].extra = null;
  const parsed = parseMotionCatalogue(JSON.stringify(r), 'catalogue.json');
  assert.deepEqual(Object.keys(parsed), ['schema', 'kind', 'version', 'budget', 'kinds', 'options']);
  assert.ok(!('extra' in parsed.options[0]) && !('extra' in parsed.options[0].spec) && !('extra' in parsed.options[0].history[0]) && !('extra' in parsed.kinds[0]));
  assert.deepEqual(parsed.options[0], catalogue.options[0]);
});

test('motion-catalogue-pin: another catalogue kind or schema is refused with the Unsupported error, naming the file first', () => {
  const file = 'deps/x/catalogue.json';
  for (const [field, value] of [['schema', 2], ['kind', 'dostal-motion-options'], ['schema', '1']] as const) {
    const r = raw();
    r[field] = value;
    assert.throws(() => parseMotionCatalogue(JSON.stringify(r), file), (e: Error) => e instanceof UnsupportedMotionCatalogueError && e.message.startsWith(`${file}: `), `${field} ${value}`);
  }
  // The embedded budget and budget.json are held to their own kind and schema.
  const r = raw();
  r.budget.schema = 2;
  assert.throws(() => parseMotionCatalogue(JSON.stringify(r), file), (e: Error) => e instanceof UnsupportedMotionCatalogueError && e.message.startsWith(`${file}: `));
  const b = JSON.parse(budgetText);
  b.kind = 'dostal-motion-catalogue';
  assert.throws(() => parseMotionBudget(JSON.stringify(b), 'budget.json'), (e: Error) => e instanceof UnsupportedMotionBudgetError && e.message.startsWith('budget.json: '));
});

test('motion-catalogue-pin: a malformed catalogue is refused with an error that starts with the file name', () => {
  const file = 'catalogue.json';
  const cases: [string, (r: Record<string, any>) => unknown][] = [
    ['no options array', (r) => delete r.options],
    ['options not an array', (r) => (r.options = {})],
    ['an option without id', (r) => delete r.options[3].id],
    ['an option without kind', (r) => delete r.options[3].kind],
    ['an option of an unknown kind', (r) => (r.options[3].kind = 'sliders')],
    ['an option without budget.trips', (r) => delete r.options[3].budget.trips],
    ['a trip that is not a budget.json rule id', (r) => (r.options[3].budget.trips = ['max-speed'])],
    ['fits that disagrees with trips', (r) => (r.options[3].budget = { fits: true, trips: ['max-duration'] })],
    ['two options with the same id', (r) => (r.options[4].id = r.options[3].id)],
    ['a hover option without hoverTwin', (r) => delete r.options.find((o: any) => o.trigger.includes('hover')).hoverTwin],
    ['use.css that is not a string', (r) => (r.options[3].use.css = null)],
    ['spec.scale with min over max', (r) => (r.options[3].spec.scale = [1.05, 0.95])],
    ['picked without pickedBy', (r) => (r.options[3].history = [{ site: 's', date: '2026-12-28', offeredAs: 'x', picked: true }])],
    ['pickedBy without picked', (r) => (r.options[3].history = [{ site: 's', date: '2026-12-28', offeredAs: 'x', picked: false, pickedBy: 'owner' }])],
    ['panelMean over 10', (r) => (r.options[3].history = [{ site: 's', date: '2026-12-28', offeredAs: 'x', panelMean: 10.5, picked: false }])],
    ['panelMean under 0', (r) => (r.options[3].history = [{ site: 's', date: '2026-12-28', offeredAs: 'x', panelMean: -1, picked: false }])],
  ];
  for (const [name, spoil] of cases) {
    const r = raw();
    spoil(r);
    assert.throws(() => parseMotionCatalogue(JSON.stringify(r), file), (e: Error) => e instanceof MotionCatalogueError && !(e instanceof UnsupportedMotionCatalogueError) && e.message.startsWith(`${file}: `), name);
  }
  // A wrong trip names the option and quotes the value.
  {
    const r = raw();
    const id = r.options[3].id;
    r.options[3].budget = { fits: false, trips: ['made-up-rule'] };
    assert.throws(() => parseMotionCatalogue(JSON.stringify(r), file), (e: Error) => e instanceof MotionCatalogueError && e.message.startsWith(`${file}: ${id}: budget.trips "made-up-rule" is not a budget.json rule id`));
  }
  // The edges the history rules allow: panelMean 0 and 10, a pick by a role, no pick with no pickedBy (absent or null).
  {
    const r = raw();
    r.options[3].history = [
      { site: 's', date: '2026-12-28', offeredAs: 'x', panelMean: 0, picked: false },
      { site: 's', date: '2026-12-28', offeredAs: 'x', panelMean: 10, picked: true, pickedBy: 'owner' },
      { site: 's', date: '2026-12-28', offeredAs: 'x', picked: false, pickedBy: null },
    ];
    assert.deepEqual(parseMotionCatalogue(JSON.stringify(r), file).options[3].history.map((h) => [h.panelMean, h.picked, h.pickedBy]), [[0, false, null], [10, true, 'owner'], [null, false, null]]);
  }
  for (const text of ['{', '[]', 'null']) {
    assert.throws(() => parseMotionCatalogue(text, file), (e: Error) => e instanceof MotionCatalogueError && e.message.startsWith(`${file}: `), text);
  }
});

test('motion-catalogue-pin: real code fields are accepted unchanged: long multi-line use.css and use.js, and an empty use.css', () => {
  const r = raw();
  const longest = catalogue.options.reduce((a, o) => (o.use.css.length + (o.use.js ?? '').length > a.use.css.length + (a.use.js ?? '').length ? o : a));
  assert.ok(longest.use.css.length > 1000 && longest.use.css.includes('\n') && (longest.use.js ?? '').length > 1000 && longest.use.js!.includes('\n'), longest.id);
  const rawLongest = r.options.find((o: any) => o.id === longest.id);
  assert.equal(longest.use.css, rawLongest.use.css);
  assert.equal(longest.use.js, rawLongest.use.js);
  const empty = catalogue.options.find((o) => o.id === 'kit-delete-collapse');
  assert.ok(empty);
  assert.equal(empty.use.css, '');
  // Every option's code comes back exactly as published.
  for (const [i, o] of catalogue.options.entries()) assert.deepEqual(o.use, r.options[i].use, o.id);
});

test('motion-catalogue-pin: an absent catalogue file means "not fetched" (null, not an error)', () => {
  assert.equal(readMotionCatalogue(join(tmp(), 'deps', 'motion-catalogue', COMMIT, 'catalogue.json')), null);
  assert.deepEqual(readMotionCatalogue(CATALOGUE_FILE), catalogue);
  const bad = join(tmp(), 'catalogue.json');
  writeFileSync(bad, '{"schema": 2}');
  assert.throws(() => readMotionCatalogue(bad), (e: Error) => e instanceof UnsupportedMotionCatalogueError && e.message.startsWith(`${bad}: `));
  // Any other read error (here EISDIR) is not "not fetched": it is thrown, naming the path.
  const folder = tmp();
  assert.throws(() => readMotionCatalogue(folder), (e: Error & { cause?: { code?: string } }) => e instanceof MotionCatalogueError && e.message.startsWith(`${folder}: `) && e.cause?.code === 'EISDIR');
});

test('motion-catalogue-pin: the embedded budget equals budget.json', () => {
  assert.deepEqual(raw().budget, JSON.parse(budgetText));
  assert.deepEqual(catalogue.budget, budget);
});

// ---------- the budget and the guard ----------

test('motion-catalogue-pin: budget.json limits equal the guard\'s limits, and its rule ids are the ones motionBudget emits', () => {
  const limit = (id: string) => budget.rules.find((r) => r.id === id)!.limit;
  assert.equal(MAX_MS, 320);
  assert.equal(limit('max-duration').maxMs, MAX_MS);
  assert.equal(MAX_TRAVEL_PX, 4);
  assert.equal(limit('max-travel').maxPx, MAX_TRAVEL_PX);
  assert.equal(limit('max-travel').unit, 'px');
  assert.deepEqual(limit('properties').allowed, [...BUDGET_PROPS].filter((p) => p !== 'none'));
  assert.deepEqual(limit('hover-media'), { media: '(hover: hover)' });
  assert.deepEqual(limit('reduced-motion'), { media: '(prefers-reduced-motion: reduce)', set: 'transition: none' });
  // Every limit as a whole: a field the guard does not check (or a limit on a rule that has none) fails here.
  // scale-range's numbers are checked by behaviour in the next test.
  assert.deepEqual(Object.fromEntries(budget.rules.map((r) => [r.id, r.limit])), {
    'max-duration': { maxMs: MAX_MS },
    'max-travel': { maxPx: MAX_TRAVEL_PX, unit: 'px' },
    'scale-range': { min: 0.95, max: 1.05, lineDraw: [0, 1] },
    properties: { allowed: [...BUDGET_PROPS].filter((p) => p !== 'none') },
    'no-keyframes': {},
    'no-view-transitions': {},
    'no-rotate-skew-3d': {},
    'hover-media': { media: '(hover: hover)' },
    'reduced-motion': { media: '(prefers-reduced-motion: reduce)', set: 'transition: none' },
  });
  // The ids, both ways (and in the same order): what motionBudget may emit is typed as BUDGET_RULES.
  const ids = budget.rules.map((r) => r.id);
  assert.equal(ids.length, 9);
  assert.deepEqual([...BUDGET_RULES], ids);
  // And it does emit each one: one planted break per rule.
  const plants: Record<string, string> = {
    'max-duration': `${VALID}.y { transition: opacity 600ms; }\n`,
    'max-travel': `${VALID}@media (hover: hover) { .y:hover { transform: translateY(-12px); } }\n`,
    'scale-range': `${VALID}@media (hover: hover) { .y:hover { transform: scale(1.2); } }\n`,
    properties: `${VALID}.y { transition: width 100ms; }\n`,
    'no-keyframes': `${VALID}@keyframes bob { to { opacity: 0.5; } }\n`,
    'no-view-transitions': `${VALID}.y { view-transition-name: hero; }\n`,
    'no-rotate-skew-3d': `${VALID}@media (hover: hover) { .y:hover { transform: rotate(2deg); } }\n`,
    'hover-media': `${VALID}.y:hover { transform: translateY(-2px); }\n`,
    'reduced-motion': '.x { transition: transform 120ms ease-out; }\n',
  };
  assert.deepEqual(motionBudget(VALID, []), []);
  assert.deepEqual(Object.keys(plants).sort(), [...ids].sort());
  for (const [id, css] of Object.entries(plants)) assert.deepEqual(motionBudget(css, []).map((f) => f.rule), [id], id);
});

test('motion-catalogue-pin: the scale range is checked by behaviour', () => {
  assert.deepEqual(budget.rules.find((r) => r.id === 'scale-range')!.limit, { min: 0.95, max: 1.05, lineDraw: [0, 1] });
  const hover = (t: string) => `@media (hover: hover) { .y:hover { transform: ${t}; } }\n`;
  const examples: [string, string, boolean][] = [
    ['scale(0.94)', hover('scale(0.94)'), true],
    ['scale(1.06)', hover('scale(1.06)'), true],
    ['scaleX(0.5)', '.y { transform: scaleX(0.5); }\n', true],
    ['scale(0.95)', hover('scale(0.95)'), false],
    ['scale(1.05)', hover('scale(1.05)'), false],
    ['scaleX(0) to scaleX(1)', '.y { transform: scaleX(0); }\n.y.on { transform: scaleX(1); }\n', false],
  ];
  for (const [value, css, reported] of examples) {
    const rules = motionBudget(VALID + css, []).map((f) => f.rule);
    assert.equal(rules.includes('scale-range'), reported, `${value}: ${rules.join(', ') || 'nothing'}`);
  }
});

test('motion-catalogue-pin: every rule the guard finds in an option\'s CSS is in its budget.trips (motion.catalogue.label_mismatches)', (t) => {
  const mismatches = assertLabels(catalogue.options);
  t.diagnostic(`motion.catalogue.label_mismatches: ${mismatches} of ${catalogue.options.length} options`);
});

test('motion-catalogue-pin: a label may name more rules than the guard finds (rules from the option\'s spec)', () => {
  const specOnly = catalogue.options.filter((o) => {
    const found = new Set<string>(motionBudget(o.use.css, []).map((f) => f.rule));
    return o.budget.trips.some((r) => !found.has(r));
  });
  assert.ok(specOnly.length > 0, 'some option names a rule from its spec only');
  assertLabels(specOnly);
});

test('motion-catalogue-pin: a wrong label is reported with the option id and the missing rule ids, never fixed', () => {
  const o = catalogue.options.find((x) => motionBudget(x.use.css, []).length > 0);
  assert.ok(o, 'an option whose CSS trips a rule');
  const found = [...new Set(motionBudget(o.use.css, []).map((f) => f.rule))];
  const wrong: MotionOption = { ...o, budget: { fits: true, trips: [] } };
  assert.throws(() => assertLabels([wrong]), (e: Error) => e instanceof assert.AssertionError && e.message.includes(`${o.id}: ${found.join(', ')}`));
  // The vendored files are the pinned bytes: nothing here edits them.
  assert.equal(sha256(CATALOGUE_FILE), SHA256.catalogue);
  assert.equal(sha256(BUDGET_FILE), SHA256.budget);
});

test('motion-catalogue-pin: the review UI\'s own guard result keeps the { rule, message } shape, and its preferences excuse every finding', () => {
  // Not the findings' text: motion.css may change. The exact messages before and after the refactor (8, byte-identical)
  // are in the story's guard-before.json and guard-after.json logs. Here: each finding is a budget.json rule id with
  // the message shape that rule writes, at a line of the file, and the owner's picks (MOTION_PREFERENCES) excuse them all.
  const css = readFileSync(join(REPO, 'ui', MOTION_FILE.file), 'utf8');
  const fileLines = css.split('\n').length;
  const shape: Record<string, RegExp> = {
    'max-duration': new RegExp(`^\\d+: \\S+ is over ${MAX_MS} ms$`),
    'max-travel': new RegExp(`^\\d+: .+ travels (over ${MAX_TRAVEL_PX} px|in a unit other than px)$`),
    'scale-range': /^\d+: .+ (is outside 0\.95-1\.05|\(a line draws from .+\))$/,
    properties: /^\d+: transition of ".+" \(only .+\)$/,
    'no-rotate-skew-3d': /^\d+: .+ \(no rotation, skew or 3D\)$/,
    'hover-media': /^\d+: a hover that moves \(.+\) outside @media \(hover: hover\)$/,
    'no-keyframes': /^0: animations and keyframes are not in the budget/,
    'no-view-transitions': /^0: view transitions and smooth scrolling are not in the budget$/,
    'reduced-motion': /^0: no @media \(prefers-reduced-motion: reduce\) block/,
  };
  assert.deepEqual(Object.keys(shape).sort(), [...BUDGET_RULES].sort(), 'a message shape for every rule id');
  for (const f of motionBudget(css, [])) {
    assert.ok((BUDGET_RULES as readonly string[]).includes(f.rule), f.rule);
    assert.match(f.message, shape[f.rule], f.rule);
    const line = Number(/^(\d+): /.exec(f.message)?.[1]);
    assert.ok(line >= 0 && line <= fileLines, f.message);
  }
  assert.deepEqual(motionBudget(css, MOTION_PREFERENCES), []);
});

test('motion-catalogue-pin: a preference never excuses a whole-file finding', () => {
  const pref = (allows: RegExp): MotionPreference => ({ id: 't', selector: /.*/, allows, pickedBy: 'owner', decided: '2026-12-30', panel: 'test', reason: 'test' });
  const cases: [string, string, RegExp][] = [
    ['no-keyframes', `${VALID}@keyframes bob { to { opacity: 0.5; } }\n`, /animations and keyframes/],
    ['no-view-transitions', `${VALID}.y { view-transition-name: hero; }\n`, /view transitions/],
    ['reduced-motion', '.x { transition: transform 120ms ease-out; }\n', /prefers-reduced-motion/],
  ];
  for (const [rule, css, allows] of cases) {
    assert.ok(motionBudget(css, [pref(allows)]).some((f) => f.rule === rule && allows.test(f.message)), rule);
  }
});

test('motion-catalogue-pin: preferences match the message text, not the rule id', () => {
  const css = `${VALID}.y { transition: opacity 600ms; }\n`;
  const byId: MotionPreference = { id: 't', selector: /^\.y$/, allows: /max-duration/, pickedBy: 'owner', decided: '2026-12-30', panel: 'test', reason: 'test' };
  assert.deepEqual(motionBudget(css, [byId]).map((f) => f.rule), ['max-duration']);
  // The same preference written against the message text excuses it.
  assert.deepEqual(motionBudget(css, [{ ...byId, allows: /600ms is over 320 ms/ }]), []);
});

// ---------- the pin and the script ----------

test('motion-catalogue-pin: the pin names one commit of the public repo, and neither pin nor script names the private repo', () => {
  const pin = JSON.parse(readFileSync(PIN_FILE, 'utf8'));
  assert.deepEqual(pin, {
    repo: 'https://github.com/mdostal/dostal-tools',
    tag: 'motion-catalogue-v1',
    commit: COMMIT,
    catalogue: 'motion-kit/catalogue/dist/catalogue.json',
    budget: 'motion-kit/budget.json',
  });
  assert.match(pin.commit, /^[0-9a-f]{40}$/);
  for (const f of [PIN_FILE, SCRIPT]) assert.doesNotMatch(readFileSync(f, 'utf8'), /dostal-tools-internal/i, f);
});

/** The script as a spawned process, with ARIADNE_HOME set; `script` may be a copy beside another pin. */
const runScript = (home: string, args: string[] = [], script = SCRIPT, env: Record<string, string> = {}) => spawnSync('bash', [script, ...args], { env: { ...process.env, ARIADNE_HOME: home, ...env }, encoding: 'utf8' });
/** The script in a copy of the repo whose pin is `p`. */
function besidePin(p: Record<string, unknown>): string {
  const repo = tmp();
  mkdirSync(join(repo, 'scripts'));
  mkdirSync(join(repo, 'configs'));
  copyFileSync(SCRIPT, join(repo, 'scripts', 'motion-catalogue.sh'));
  writeFileSync(join(repo, 'configs', 'motion-catalogue.json'), JSON.stringify(p));
  return join(repo, 'scripts', 'motion-catalogue.sh');
}

test('motion-catalogue-pin: --print echoes <ARIADNE_HOME>/deps/motion-catalogue/<commit>; a fetched folder holds the pinned files at the pinned HEAD', (t) => {
  const home = tmp();
  const r = runScript(home, ['--print']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${join(home, 'deps', 'motion-catalogue', COMMIT)}\n`);
  assert.ok(!existsSync(join(home, 'deps')), '--print creates nothing');
  // Fetching needs the network, so npm test does not run it (scripts/env.sh scripts/motion-catalogue.sh does).
  // When this host has fetched the pin, its folder is checked here without the network.
  const dir = homePath('deps', 'motion-catalogue', COMMIT);
  if (!existsSync(dir)) {
    t.diagnostic(`no fetched copy at ${dir}: run scripts/env.sh scripts/motion-catalogue.sh to check the fetched folder`);
    return;
  }
  const head = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  assert.equal(head.stdout.trim(), COMMIT);
  for (const f of ['motion-kit/catalogue/dist/catalogue.json', 'motion-kit/budget.json', 'LICENSE']) assert.ok(existsSync(join(dir, f)), f);
});

test('motion-catalogue-pin: the script refuses a pin that is not 40 hex characters, and a folder whose HEAD is another commit', () => {
  // A bad pin: the same script beside a pin with a short commit. It stops before any network or file access.
  const repo = tmp();
  mkdirSync(join(repo, 'scripts'));
  mkdirSync(join(repo, 'configs'));
  copyFileSync(SCRIPT, join(repo, 'scripts', 'motion-catalogue.sh'));
  const pin = JSON.parse(readFileSync(PIN_FILE, 'utf8'));
  for (const commit of ['f394dc9', COMMIT.toUpperCase(), '']) {
    writeFileSync(join(repo, 'configs', 'motion-catalogue.json'), JSON.stringify({ ...pin, commit }));
    const home = tmp();
    const r = runScript(home, [], join(repo, 'scripts', 'motion-catalogue.sh'));
    assert.equal(r.status, 2, commit);
    assert.match(r.stderr, /commit must be a full 40-hex commit SHA/);
    assert.ok(!existsSync(join(home, 'deps')), 'nothing is created');
  }
  // A wrong checkout: the pinned folder exists and its HEAD is another commit. Refused before any network.
  const home = tmp();
  const dir = join(home, 'deps', 'motion-catalogue', COMMIT);
  mkdirSync(dir, { recursive: true });
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, '-c', 'user.name=catalogue-test', '-c', 'user.email=catalogue-test@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  git('init', '--quiet');
  git('commit', '--quiet', '--allow-empty', '-m', 'another commit');
  const other = git('rev-parse', 'HEAD').stdout.trim();
  const r = runScript(home);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(`HEAD is ${other}, not the pinned commit ${COMMIT}`), r.stderr);
  // A folder that is not a git checkout is refused too.
  rmSync(join(dir, '.git'), { recursive: true, force: true });
  const r2 = runScript(home);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /is not a git checkout/);
});

test('motion-catalogue-pin: the script refuses a repo that is not https:// or file://, a bad tag name, and a path that leaves the repo, before fetching', () => {
  const pin = JSON.parse(readFileSync(PIN_FILE, 'utf8'));
  const refused = (p: Record<string, string>, message: RegExp) => {
    const home = tmp();
    const r = runScript(home, [], besidePin({ ...pin, ...p }));
    assert.equal(r.status, 2, JSON.stringify(p));
    assert.match(r.stderr, message, JSON.stringify(p));
    assert.ok(!existsSync(join(home, 'deps')), 'nothing is created');
  };
  for (const repo of ['', 'ssh://github.com/mdostal/dostal-tools', 'git@github.com:mdostal/dostal-tools', 'http://github.com/mdostal/dostal-tools',
    'ext::sh -c touch% x', '--upload-pack=touch x', ' https://github.com/mdostal/dostal-tools']) {
    refused({ repo }, /configs\/motion-catalogue\.json: repo must be an https:\/\/ or file:\/\/ URL/);
  }
  for (const key of ['repo', 'tag', 'commit', 'catalogue', 'budget']) {
    const { [key]: _gone, ...missing } = pin;
    for (const p of [missing, { ...pin, [key]: null }, { ...pin, [key]: 1 }]) {
      const home = tmp();
      const r = runScript(home, [], besidePin(p));
      assert.equal(r.status, 2, JSON.stringify(p));
      assert.ok(r.stderr.includes(`configs/motion-catalogue.json: ${key} must be a string`), r.stderr);
      assert.ok(!existsSync(join(home, 'deps')), 'nothing is created');
    }
  }
  for (const tag of ['', 'a..b', 'v1^{}', 'v1~1', 'a b', 'x\\y', 'v1.lock', 'v1/']) {
    refused({ tag }, /configs\/motion-catalogue\.json: tag must be a valid tag name/);
  }
  for (const key of ['catalogue', 'budget']) {
    for (const path of ['/etc/passwd', '../LICENSE', 'motion-kit/../../x', '..', 'motion-kit//budget.json', 'motion-kit/budget.json/', 'motion-kit/*.json', '!x', 'a b', '']) {
      refused({ [key]: path }, new RegExp(`configs/motion-catalogue\\.json: ${key} must be a relative path in the repo`));
    }
    for (const path of ['.git/config', 'motion-kit/.git/budget.json', 'motion-kit/.GIT/x', 'motion-kit/.git']) {
      refused({ [key]: path }, new RegExp(`configs/motion-catalogue\\.json: ${key} must not have a \\.git part`));
    }
  }
  // ARIADNE_HOME must be absolute: unset or relative is refused (exit 2) before anything is created, --print included.
  for (const home of [undefined, '', 'relative/home', './home']) {
    for (const args of [[], ['--print']]) {
      const cwd = tmp();
      const env: Record<string, string | undefined> = { ...process.env, ARIADNE_HOME: home };
      if (home === undefined) delete env.ARIADNE_HOME;
      const r = spawnSync('bash', [SCRIPT, ...args], { cwd, env, encoding: 'utf8' });
      assert.equal(r.status, 2, `${home} ${args}`);
      assert.match(r.stderr, /ARIADNE_HOME must be set to an absolute path/);
      assert.deepEqual(readdirSync(cwd), [], 'nothing is created');
    }
  }
  // git may use only those two transports, whatever the user's git config allows, and never asks for credentials.
  const text = readFileSync(SCRIPT, 'utf8');
  assert.match(text, /^export GIT_ALLOW_PROTOCOL=https:file$/m);
  assert.match(text, /^export GIT_TERMINAL_PROMPT=0$/m);
  assert.match(text, /^nogit_creds=\(-c credential\.helper=\)$/m);
  assert.equal(text.match(/git (-C "\$work" )?"\$\{nogit_creds\[@\]\}" (fetch|ls-remote)/g)?.length, 2, 'fetch and ls-remote run without a credential helper');
});

// Without the network: the remote is a bare clone of this host's fetched copy, with the tag made here.
const FETCHED = homePath('deps', 'motion-catalogue', COMMIT);
test('motion-catalogue-pin: the script fetches the pinned commit once, checks that the tag peels to it, accepts a folder another run put in place first, and leaves nothing when a fetch fails', { skip: !existsSync(FETCHED) && `no fetched copy at ${FETCHED}: run scripts/env.sh scripts/motion-catalogue.sh` }, () => {
  const work = tmp();
  const remote = join(work, 'remote.git');
  const git = (...a: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=catalogue-test', '-c', 'user.email=catalogue-test@example.invalid', '-c', 'tag.gpgsign=false', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('clone', '--quiet', '--bare', `file://${FETCHED}`, remote);
  // An annotated tag, so the script has to peel it (^{}) to reach the commit.
  git('-C', remote, 'tag', '-a', 'motion-catalogue-v1', '-m', 'v1', COMMIT);
  const pin = JSON.parse(readFileSync(PIN_FILE, 'utf8'));
  const script = besidePin({ ...pin, repo: `file://${remote}` });

  // First run: fetches the pinned commit and the three paths into <ARIADNE_HOME>/deps/motion-catalogue/<commit>.
  const home = tmp();
  const dir = join(home, 'deps', 'motion-catalogue', COMMIT);
  const r1 = runScript(home, [], script);
  assert.equal(r1.status, 0, r1.stderr);
  assert.ok(r1.stdout.includes(`fetched at ${COMMIT}`) && r1.stdout.endsWith(`${dir}\n`), r1.stdout);
  for (const f of [pin.catalogue, pin.budget, 'LICENSE']) assert.ok(existsSync(join(dir, f)), f);
  // Checked out: the catalogue's folder (the built catalogue and its demos, for the offer), the budget file and
  // LICENSE; nothing else of the repo.
  const distDir = dirname(pin.catalogue);
  const inTree = (p: string) => git('-C', dir, 'ls-tree', '-r', '--name-only', 'HEAD', '--', p).split('\n').filter(Boolean).sort();
  const onDisk = (p: string): string[] => readdirSync(join(dir, p), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? onDisk(join(p, e.name)) : [join(p, e.name)])).sort();
  assert.deepEqual(readdirSync(dir).sort(), ['.git', 'LICENSE', 'motion-kit']);
  assert.deepEqual(readdirSync(join(dir, 'motion-kit')).sort(), ['budget.json', 'catalogue']);
  assert.deepEqual(readdirSync(join(dir, 'motion-kit', 'catalogue')), ['dist']);
  assert.deepEqual(onDisk(distDir), inTree(distDir));
  assert.ok(inTree(distDir).includes(pin.catalogue) && inTree(distDir).length > 1, 'the demos come with the catalogue');
  assert.equal(spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(), COMMIT);
  assert.deepEqual(readdirSync(dirname(dir)), [COMMIT], 'no .fetch-* folder is left');
  // Second run: re-checks HEAD and the tag, and does not fetch again.
  const fetchedAt = statSync(join(dir, '.git', 'FETCH_HEAD')).mtimeMs;
  const r2 = runScript(home, [], script);
  assert.equal(r2.status, 0, r2.stderr);
  assert.ok(r2.stdout.includes('(not fetched again)'), r2.stdout);
  assert.equal(statSync(join(dir, '.git', 'FETCH_HEAD')).mtimeMs, fetchedAt);
  // A folder from the earlier layout (only the two pinned files and LICENSE), or one changed since, is checked out
  // again from its own objects on the next run, without the network (the tag check fails over to a warning here
  // only if the remote does not answer; this remote answers).
  const repaired = (why: string, spoil: () => void) => {
    spoil();
    const r = runScript(home, [], script);
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.ok(r.stdout.includes('checked out again'), `${why}: ${r.stdout}`);
    assert.deepEqual(onDisk(distDir), inTree(distDir), why);
    for (const f of [pin.catalogue, pin.budget, 'LICENSE']) {
      assert.ok(!lstatSync(join(dir, f)).isSymbolicLink(), `${why}: ${f}`);
      assert.equal(git('-C', dir, 'hash-object', join(dir, f)), git('-C', dir, 'rev-parse', `HEAD:${f}`), `${why}: ${f}`);
    }
    assert.equal(git('-C', dir, 'status', '--porcelain', '--untracked-files=all', '--ignored'), '', why);
    assert.equal(statSync(join(dir, '.git', 'FETCH_HEAD')).mtimeMs, fetchedAt, `${why}: not fetched again`);
  };
  repaired('earlier layout', () => git('-C', dir, 'sparse-checkout', 'set', '--no-cone', `/${pin.catalogue}`, `/${pin.budget}`, '/LICENSE'));
  repaired('a pinned file replaced by a symlink', () => {
    rmSync(join(dir, pin.budget));
    symlinkSync('../LICENSE', join(dir, pin.budget));
  });
  repaired('a pinned file edited, its time kept', () => {
    const f = join(dir, pin.catalogue);
    const { atime, mtime } = statSync(f);
    const bytes = readFileSync(f);
    const at = bytes.indexOf('"kind"');
    bytes[at + 1] = 'K'.charCodeAt(0); // the same size, one byte changed
    writeFileSync(f, bytes);
    utimesSync(f, atime, mtime);
  });
  repaired('a file added', () => writeFileSync(join(dir, distDir, 'extra.js'), 'x'));
  // A commit whose pinned file is a symlink (git ls-tree: 120000, not 100644 blob) is refused, and nothing is left.
  const index = join(work, 'index');
  const gi = (...a: string[]) => {
    const r = spawnSync('git', ['-C', remote, ...a], { env: { ...process.env, GIT_INDEX_FILE: index }, encoding: 'utf8', input: '../LICENSE' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  gi('read-tree', COMMIT);
  gi('update-index', '--cacheinfo', `120000,${gi('hash-object', '-w', '--stdin')},${pin.budget}`);
  const linked = git('-C', remote, 'commit-tree', gi('write-tree'), '-p', COMMIT, '-m', 'budget.json is a symlink');
  git('-C', remote, 'update-ref', 'refs/heads/linked', linked);
  const linkHome = tmp();
  const r6 = runScript(linkHome, [], besidePin({ ...pin, repo: `file://${remote}`, commit: linked }));
  assert.equal(r6.status, 1, r6.stderr);
  assert.ok(r6.stderr.includes(`${pin.budget} is not a regular file (git ls-tree: "120000 blob`), r6.stderr);
  assert.deepEqual(readdirSync(join(linkHome, 'deps', 'motion-catalogue')), [], 'nothing is left');
  // Two runs at once: a git on PATH puts another run's folder in place while this run fetches, so the folder
  // appears after the script's first check. At the pin it is accepted; on another commit it is refused. Either
  // way this run's .fetch-* folder is removed, and never moved inside the other one.
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const bin = tmp();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*) [ -e "$RACE_TO" ] || cp -a "$RACE_FROM" "$RACE_TO" ;; esac\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
  const race = (from: string) => {
    const raceHome = tmp();
    const to = join(raceHome, 'deps', 'motion-catalogue', COMMIT);
    const r = runScript(raceHome, [], script, { PATH: `${bin}:${process.env.PATH}`, RACE_FROM: from, RACE_TO: to });
    assert.deepEqual(readdirSync(dirname(to)), [COMMIT], 'no .fetch-* folder is left beside it');
    assert.deepEqual(readdirSync(to).filter((f) => f.startsWith('.fetch-')), [], 'none is left inside it');
    return { r, to };
  };
  const won = race(dir);
  assert.equal(won.r.status, 0, won.r.stderr);
  assert.ok(won.r.stdout.includes('another run fetched it first') && won.r.stdout.endsWith(`${won.to}\n`), won.r.stdout);
  const wrong = tmp();
  const g = (...a: string[]) => git('-C', wrong, ...a);
  g('init', '--quiet');
  g('commit', '--quiet', '--allow-empty', '-m', 'another commit');
  const lost = race(wrong);
  assert.equal(lost.r.status, 1);
  assert.ok(lost.r.stderr.includes(`HEAD is ${g('rev-parse', 'HEAD')}, not the pinned commit ${COMMIT}`), lost.r.stderr);
  // A tag that peels to another commit, or no tag, is refused even when HEAD is the pin.
  const other = git('-C', remote, 'commit-tree', `${COMMIT}^{tree}`, '-p', COMMIT, '-m', 'another commit');
  git('-C', remote, 'tag', '-f', '-a', 'motion-catalogue-v1', '-m', 'v1 moved', other);
  const r3 = runScript(home, [], script);
  assert.equal(r3.status, 1);
  assert.ok(r3.stderr.includes(`tag motion-catalogue-v1^{} is ${other}`) && r3.stderr.includes(`not the pinned commit ${COMMIT}`), r3.stderr);
  git('-C', remote, 'tag', '-d', 'motion-catalogue-v1');
  const r4 = runScript(home, [], script);
  assert.equal(r4.status, 1);
  assert.match(r4.stderr, /tag motion-catalogue-v1 is not on /);
  // A pinned commit the remote does not have: the fetch fails and nothing is left behind.
  const missing = 'f'.repeat(40);
  const home2 = tmp();
  const r5 = runScript(home2, [], besidePin({ ...pin, repo: `file://${remote}`, commit: missing }));
  assert.equal(r5.status, 1);
  assert.ok(r5.stderr.includes(`could not fetch ${missing} from file://${remote} (offline, or the remote does not have that commit); nothing was written`), r5.stderr);
  assert.deepEqual(readdirSync(join(home2, 'deps', 'motion-catalogue')), [], 'no folder, finished or not');
});

// ---------- the fixtures and the notice ----------

test('motion-catalogue-pin: the fixtures are the pinned files, byte for byte', { skip: !existsSync(FETCHED) && `no fetched copy at ${FETCHED}: run scripts/env.sh scripts/motion-catalogue.sh` }, () => {
  const pin = JSON.parse(readFileSync(PIN_FILE, 'utf8'));
  assert.ok(readFileSync(CATALOGUE_FILE).equals(readFileSync(join(FETCHED, pin.catalogue))), 'catalogue.json');
  assert.ok(readFileSync(BUDGET_FILE).equals(readFileSync(join(FETCHED, pin.budget))), 'budget.json');
});

test('motion-catalogue-pin: the fixtures name no private package', () => {
  for (const re of [/@dostal\/motion-transitions/i, /dostal-tools-internal/i]) {
    assert.doesNotMatch(catalogueText, re);
    assert.doesNotMatch(budgetText, re);
  }
});

test('motion-catalogue-pin: the notice credits the catalogue (MIT, copyright, tag, commit, paths)', () => {
  const notices = readFileSync(join(REPO, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  const at = notices.indexOf('## dostal-tools motion catalogue');
  assert.ok(at >= 0, 'the entry is there');
  const entry = notices.slice(at, notices.indexOf('\n## ', at + 1));
  for (const needle of ['https://github.com/mdostal/dostal-tools', 'Copyright (c) 2026 Mathew Dostal', 'Licence: MIT', `/blob/${COMMIT}/LICENSE`,
    'motion-catalogue-v1', COMMIT, 'motion-kit/catalogue/dist/catalogue.json', 'motion-kit/budget.json', 'test/fixtures/motion-catalogue/']) {
    assert.ok(entry.includes(needle), needle);
  }
  assert.ok(readFileSync(join(FIXTURES, 'README.md'), 'utf8').includes(COMMIT), 'the fixture README names the commit');
});
