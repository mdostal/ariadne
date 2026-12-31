// Story motion-options-offer (D24, motion grading, beta): `ariadne motion offer`, contracts Q8 (motion-offer.json) and
// Q7 (motion-picks.json), the house-defaults reader and the kind detection. Behaviour spec:
// .pHive/epics/motion-grading/specs/motion-options-offer.feature; each test names its scenario (and AC).
// This file is the source of the story metric motion.offer.detected_kinds_with_full_set (the AC1 lab test).
//
// No stored /v2/motion lab snapshot exists, so AC1 crawls the local fixture lab here, once (startFixture and the
// crawler, as test/schema-v2.test.ts does). Everything else uses synthetic graphs (test/chart-helpers.ts), the vendored
// catalogue through an injected loader, and fake private checkouts. Nothing here needs the network or the private
// dostal-tools checkout. The only private id is hold-to-confirm, which the public acceptance criteria name; its name
// here is the invented "Invented hold". Every other private-looking id below is invented for the test.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import tls from 'node:tls';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import type { Control, Graph, State } from '../src/model.ts';
import { ariadneHome } from '../src/paths.ts';
import { readPin, type Checkout, type MotionModule } from '../src/judge/dostal-tools.ts';
import type { JudgeOption, ToolsJudgeFile } from '../src/judge/tools-judge.ts';
import { MotionCatalogueError, parseMotionCatalogue, pinnedCataloguePath, readMotionCataloguePin, type MotionCatalogue, type MotionOption } from '../src/motion/catalogue.ts';
import { MOTION_FILE, writeMotionFile, type MotionFile } from '../src/motion/contract.ts';
import { HouseDefaultsError, houseDefaultsPath, readHouseDefaults } from '../src/motion/house-defaults.ts';
import { motionCommand, offerCommand, type OfferDeps } from '../src/motion/cli.ts';
import { DETECTABLE_KINDS } from '../src/motion/kinds.ts';
import {
  buildOffer, MOTION_OFFER_FILE, MOTION_OFFER_MAX_BYTES, MotionOfferError, motionOfferText, OfferRefused, parseMotionOffer, rankOptions, readMotionOffer,
  UnsupportedMotionOfferError, type MotionOfferFile, type OfferInputs, type OfferKind,
} from '../src/motion/offer.ts';
import {
  MOTION_PICKS_FILE, MOTION_PICKS_MAX_BYTES, MotionPicksError, parseMotionPicks, publicPick, readMotionPicks, UnsupportedMotionPicksError, writeMotionPicks, type MotionPicksFile,
} from '../src/motion/picks.ts';
import { MOTION_LAB } from './fixtures/pages/v2-motion.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { ok, writeContrast } from './fixtures/judge/fakes.ts';
import { ctl, graph, state } from './chart-helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CATALOGUE_FILE = join(REPO, 'test', 'fixtures', 'motion-catalogue', 'catalogue.json');
const CATALOGUE = parseMotionCatalogue(readFileSync(CATALOGUE_FILE, 'utf8'), CATALOGUE_FILE);
const PIN = readMotionCataloguePin();
const KIND_IDS = CATALOGUE.kinds.map((k) => k.id);
const PRIVATE_ID = 'hold-to-confirm';
const PRIVATE_NAME = 'Invented hold';
const ASK = ['cards', 'thumbnails', 'images-viewer', 'scroll-reveals', 'theme-switch', 'toasts-notices', 'loading-progress'];
const EXTRA = CATALOGUE.kinds.filter((k) => !k.core).map((k) => k.id);

// ---------- environment: a fresh ARIADNE_HOME, no checkout override ----------

const dirs: string[] = [];
function tmp(prefix = 'offer'): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-motion-offer-${prefix}-`));
  dirs.push(d);
  return d;
}
const saved = { home: process.env.ARIADNE_HOME, tools: process.env.ARIADNE_DOSTAL_TOOLS_DIR, runs: process.env.ARIADNE_RUNS };
let HOME = '';
before(() => {
  HOME = tmp('home');
  process.env.ARIADNE_HOME = HOME;
  delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
});
after(() => {
  for (const [k, v] of [['ARIADNE_HOME', saved.home], ['ARIADNE_DOSTAL_TOOLS_DIR', saved.tools], ['ARIADNE_RUNS', saved.runs]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function writeHouseDefaults(text: string): void {
  mkdirSync(dirname(houseDefaultsPath()), { recursive: true });
  writeFileSync(houseDefaultsPath(), text);
}
function removeHouseDefaults(): void {
  rmSync(houseDefaultsPath(), { force: true });
}

// ---------- synthetic graphs ----------

function c(over: Partial<Control> & { name: string }): Control {
  const role = over.role ?? 'button';
  return ctl({ key: `${role}|${over.name}|0`, selector: { role, name: over.name, nth: 0, testId: null, css: `${role === 'link' ? 'a' : 'button'}.${over.name.toLowerCase().replace(/\W+/g, '-')}` }, ...over });
}
const btn = (name: string, over: Partial<Control> = {}) => c({ name, ...over });
const link = (name: string, over: Partial<Control> = {}) => c({ name, role: 'link', tag: 'a', ...over });
const S = (n: number) => n.toString(16).padStart(16, '0');

/** One state with these controls (a single state: page-changes is not seen). */
const one = (controls: Control[], over: Partial<State> = {}): Graph => graph([state(S(1), { route: '/', controls, ...over })], []);

function runFolder(g: Graph, root?: string): string {
  const d = root ? join(root, g.snapshot.id) : tmp('run');
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'graph.json'), JSON.stringify(g));
  return d;
}

// ---------- tools-judge.json ----------

function jopt(transition: string, over: Partial<JudgeOption> = {}): JudgeOption {
  return { transition, name: 'Invented option', impact: 5, confidence: 'high', score: 5, presence: 'not-checked', controls: [], matched: 1, why: 'w', use: 'u', ...over };
}

function writeJudge(dir: string, g: Graph, screens: { state: string; options: JudgeOption[] }[], status: 'checked' | 'skipped' = 'checked'): void {
  const f: ToolsJudgeFile = {
    schema: 1, kind: 'ariadne-tools-judge', run: g.snapshot.id, target: g.snapshot.target, member: { name: 'desktop', width: 1280, height: 800 },
    dostal_tools: null, compliance: { status: 'skipped', reason: '--no-compliance' },
    motion: status === 'checked'
      ? { status, version: '0.1.0', detectors_version: '1.0.0', facts: 'stored', screens: screens.map((s) => ({ ...s, path: '/' })), ranked: [], totals: {} }
      : { status, reason: '--no-motion' },
  };
  writeFileSync(join(dir, 'tools-judge.json'), JSON.stringify(f));
}

// ---------- private checkouts ----------

/** A fake motion module: catalogue kinds and names only (the offer never runs the detectors). */
function fakeModule(kinds: Record<string, string>, names: Record<string, string> = {}): MotionModule {
  return {
    VERSION: '0.1.0', DETECTORS_VERSION: '1.0.0', kinds, names,
    auditMotion: () => { throw new Error('the offer does not run the detectors'); },
    fromAriadneGraph: () => { throw new Error('the offer does not run the detectors'); },
  };
}
const checkoutAt = (dir: string, pinned = true): Checkout => ({ dir, pin: readPin(), head: pinned ? readPin().ref : 'a'.repeat(40), pinned });

/** A checkout on disk with a built motion package whose CATALOG has these invented entries (for the real loadMotion). */
function diskCheckout(entries: { id: string; catalogueKind?: string; name?: string; implementation?: { package: string } }[]): string {
  const dir = tmp('checkout');
  const pkg = join(dir, readPin().motion);
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'fake-motion', version: '0.1.0', type: 'module' }));
  writeFileSync(join(pkg, 'dist', 'catalog.js'), `export const VERSION = '0.1.0';\nexport const DETECTORS_VERSION = '1.0.0';\nexport const CATALOG = ${JSON.stringify(entries)};\n`);
  writeFileSync(join(pkg, 'dist', 'index.js'), `export { CATALOG } from './catalog.js';\nexport const fromAriadneGraph = (g) => g.states;\nexport const auditMotion = () => ({});\n`);
  return dir;
}

/** No checkout: what findCheckout reports with no deps folder (the real function, no git). */
const NO_CHECKOUT: OfferDeps = { loadCatalogue: () => CATALOGUE, findCheckout: () => ({ missing: `no dostal-tools-internal checkout at ${join(ariadneHome(), 'deps', 'dostal-tools-internal', readPin().ref)} (run scripts/dostal-tools.sh, which needs access to the private repo, or set ARIADNE_DOSTAL_TOOLS_DIR)` }) };
const WITH_CHECKOUT = (mod: MotionModule = fakeModule({ [PRIVATE_ID]: 'solid-buttons' }, { [PRIVATE_ID]: PRIVATE_NAME })): OfferDeps => ({
  loadCatalogue: () => CATALOGUE, findCheckout: () => checkoutAt('/nonexistent/checkout'), loadMotion: async () => mod,
});

// ---------- running the command ----------

interface Ran { code: number; out: string; err: string }
async function captured(fn: () => Promise<number>): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const log = console.log;
  const error = console.error;
  console.log = (...a: unknown[]) => { out.push(a.join(' ')); };
  console.error = (...a: unknown[]) => { err.push(a.join(' ')); };
  try {
    const code = await fn();
    return { code, out: out.join('\n'), err: err.join('\n') };
  } finally {
    console.log = log;
    console.error = error;
  }
}
const offer = (dir: string, args: string[] = [], deps: OfferDeps = NO_CHECKOUT) => captured(() => offerCommand([dir, ...args], deps));
const readOffer = (dir: string): MotionOfferFile => parseMotionOffer(readFileSync(join(dir, MOTION_OFFER_FILE), 'utf8'), MOTION_OFFER_FILE, CATALOGUE);
const kindIn = (f: MotionOfferFile, id: string): OfferKind => {
  const k = f.kinds.find((x) => x.kind === id);
  assert.ok(k, `kind ${id} is listed`);
  return k;
};
const ids = (k: OfferKind) => k.options.map((o) => o.id);
const offeredKinds = (f: MotionOfferFile) => f.kinds.filter((k) => k.options.length > 0).map((k) => k.kind);

/** Offer on a synthetic graph with no flags; returns the parsed file. */
async function offerOn(g: Graph, args: string[] = [], deps: OfferDeps = NO_CHECKOUT, setup?: (dir: string) => void): Promise<{ f: MotionOfferFile; r: Ran; dir: string }> {
  const dir = runFolder(g);
  setup?.(dir);
  const r = await offer(dir, args, deps);
  assert.equal(r.code, 0, r.err);
  return { f: readOffer(dir), r, dir };
}

/** buildOffer with defaults, for the pure tests. */
function built(over: Partial<OfferInputs> & { graph: Graph }): MotionOfferFile {
  return buildOffer({
    contrast: null, threshold: 3, judge: null, judgeMissing: 'absent', catalogue: CATALOGUE, pin: PIN, houseDefaults: null, measured: false,
    perKind: 10, kinds: null, private: { status: 'skipped', reason: 'none' }, address: null, ...over,
  }).file;
}

// =====================================================================================================================
// AC1: kinds from stored data, on the local /v2/motion lab (crawled here once)
// =====================================================================================================================

let fx: Fixture | null = null;
let labDir: Promise<string> | null = null;
after(async () => { await fx?.close(); });

/** Crawls the local lab once (no stored lab snapshot exists): the hub and the pages it links, /v2/motion/excluded excluded. */
function lab(): Promise<string> {
  labDir ??= (async () => {
    fx = await startFixture();
    const config = buildConfig({
      target: 'fixture',
      startUrl: new URL('v2/motion/', fx.url).href,
      excludeRoutes: ['^/v2/motion/excluded'],
      budget: { maxStates: 30, maxDepth: 1, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
      politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
      screenshots: false,
      quality: { facts: false, axe: false },
      outDir: tmp('lab'),
    });
    const { runDir } = await crawl({ config, viewport: 'desktop', log: () => {} });
    return runDir;
  })();
  return labDir;
}

test('AC1 (metric): every kind detected on the lab has ten options; kinds it cannot detect are "ask the person"', { timeout: 300_000 }, async () => {
  const dir = await lab();
  rmSync(join(dir, MOTION_OFFER_FILE), { force: true });
  for (const f of ['contrast.json', 'tools-judge.json']) assert.equal(existsSync(join(dir, f)), false, `no ${f}`);
  assert.equal(existsSync(houseDefaultsPath()), false, 'no house-defaults.yaml');
  const r = await offer(dir);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(join(dir, MOTION_OFFER_FILE)), 'motion-offer.json beside graph.json');
  const f = readOffer(dir);
  for (const id of ['solid-buttons', 'outline-buttons', 'text-links', 'tabs-navigation', 'rows-lists', 'page-changes']) {
    assert.equal(kindIn(f, id).status, 'detected', `${id} detected: ${JSON.stringify(kindIn(f, id).from)}`);
  }
  const detected = f.kinds.filter((k) => k.status === 'detected');
  for (const k of detected) assert.equal(k.options.length, 10, `${k.kind} has ten options`);
  const form = kindIn(f, 'form-feedback');
  assert.equal(form.status, 'not-seen');
  assert.deepEqual(form.options, []);
  for (const id of [...ASK, ...EXTRA]) {
    assert.equal(kindIn(f, id).status, 'ask-the-person', id);
    assert.deepEqual(kindIn(f, id).options, [], id);
  }
  const line = r.out.split('\n').find((l) => l.includes(MOTION_OFFER_FILE))!;
  assert.match(line, /ask the person: ([a-z-]+, )*cards/);
  for (const id of [...ASK, ...EXTRA]) assert.ok(line.includes(id), `the printed line lists ${id} as ask the person`);
  // The story metric: the fraction of detected kinds with a full set (ten options).
  const metric = detected.filter((k) => k.options.length === 10).length / detected.length;
  assert.equal(metric, 1.0, 'motion.offer.detected_kinds_with_full_set');
});

test('AC1 boundary: the lab is not changed (MOTION_LAB still has 21 pages)', () => {
  assert.equal(MOTION_LAB.length, 21);
});

// ---------- each kind from the stored field it names ----------

const FIELD_CASES: { kinds: string[]; fact: string; g: () => Graph; field: string; states: number; setup?: (d: string, g: Graph) => void }[] = [
  { kinds: ['solid-buttons', 'outline-buttons'], fact: 'a visible control with role button, and no contrast.json', g: () => one([btn('Open')]), field: 'Control.role=button', states: 1 },
  { kinds: ['text-links'], fact: 'a control with role link whose navLandmark is null', g: () => one([link('Docs')]), field: 'Control.role=link outside nav', states: 1 },
  { kinds: ['tabs-navigation'], fact: 'a control with role tab', g: () => one([c({ name: 'Week', role: 'tab' })]), field: 'Control.role=tab', states: 1 },
  { kinds: ['tabs-navigation'], fact: 'a state with a selected tab', g: () => one([], { selectedTabs: ['Week'] }), field: 'State.selectedTabs', states: 1 },
  { kinds: ['tabs-navigation'], fact: 'a control inside a nav landmark', g: () => one([link('Home', { navLandmark: 0 })]), field: 'Control.navLandmark', states: 1 },
  { kinds: ['dialogs-menus'], fact: 'a control with role menuitem', g: () => one([c({ name: 'Rename', role: 'menuitem' })]), field: 'Control.role=menuitem', states: 1 },
  { kinds: ['dialogs-menus'], fact: 'a control with role menuitemcheckbox', g: () => one([c({ name: 'Wrap', role: 'menuitemcheckbox' })]), field: 'Control.role=menuitem', states: 1 },
  { kinds: ['dialogs-menus'], fact: 'a control with role menuitemradio', g: () => one([c({ name: 'Small', role: 'menuitemradio' })]), field: 'Control.role=menuitem', states: 1 },
  { kinds: ['dialogs-menus'], fact: 'a control in a dialog', g: () => one([btn('Close', { inDialog: true })]), field: 'Control.inDialog', states: 1 },
  { kinds: ['dialogs-menus'], fact: 'a state with an open dialog', g: () => one([], { dialogs: ['Settings'] }), field: 'State.dialogs', states: 1 },
  { kinds: ['form-feedback'], fact: 'a state with a textbox and a control whose risk is form-submit', g: () => one([c({ name: 'Email', role: 'textbox', tag: 'input' }), btn('Send', { risk: 'form-submit' })]), field: 'Control.role=textbox, form-submit', states: 1 },
  { kinds: ['rows-lists'], fact: 'six controls on one state sharing one groupId', g: () => one(Array.from({ length: 6 }, (_, i) => btn(`Row ${i}`, { groupId: 'list:0' }))), field: 'Control.groupId', states: 1 },
  { kinds: ['page-changes'], fact: 'two states', g: () => graph([state(S(1)), state(S(2), { route: '/b' })], []), field: 'graph.states', states: 2 },
  {
    kinds: ['dialogs-menus'], fact: 'a tools-judge.json whose motion is checked and names catalogueKind dialogs-menus', g: () => one([]), field: 'tools-judge catalogueKind', states: 1,
    setup: (d, g) => writeJudge(d, g, [{ state: S(1), options: [jopt('invented-sheet', { catalogueKind: 'dialogs-menus' })] }]),
  },
];

for (const fc of FIELD_CASES) {
  test(`AC1 Each kind is detected from the stored field it names: ${fc.kinds.join(' and ')} from ${fc.fact}`, async () => {
    const g = fc.g();
    const { f } = await offerOn(g, [], NO_CHECKOUT, fc.setup ? (d) => fc.setup!(d, g) : undefined);
    for (const id of fc.kinds) {
      const k = kindIn(f, id);
      assert.equal(k.status, 'detected', id);
      assert.ok(k.from.some((x) => x.field === fc.field && x.states === fc.states), `${id} from ${JSON.stringify(k.from)}`);
    }
  });
}

// ---------- near misses ----------

const NEAR_MISSES: { kind: string; fact: string; g: () => Graph }[] = [
  { kind: 'rows-lists', fact: "five controls sharing one groupId (as the lab's slow-rows page)", g: () => one(Array.from({ length: 5 }, (_, i) => btn(`Row ${i}`, { groupId: 'list:0' }))) },
  { kind: 'form-feedback', fact: 'a textbox with no form-submit control', g: () => one([c({ name: 'Email', role: 'textbox', tag: 'input' }), btn('Send')]) },
  { kind: 'text-links', fact: 'links only inside a nav landmark', g: () => one([link('Home', { navLandmark: 0 }), link('About', { navLandmark: 0 })]) },
  { kind: 'page-changes', fact: 'one state', g: () => one([btn('Open')]) },
  { kind: 'text-links', fact: 'its only link is hidden', g: () => one([link('Docs', { visibility: 'hidden' })]) },
  { kind: 'text-links', fact: 'its only link is ignored', g: () => one([{ ...link('Docs'), ignored: true } as Control]) },
];

for (const nm of NEAR_MISSES) {
  test(`AC1 A near miss is not a detection: ${nm.kind}, ${nm.fact}`, async () => {
    const { f } = await offerOn(nm.g());
    const k = kindIn(f, nm.kind);
    assert.equal(k.status, 'not-seen');
    assert.deepEqual(k.options, []);
  });
}

test('AC1 tools-judge.json adds only catalogue kinds, and only when motion was checked', async () => {
  const g = one([]);
  const unknown = await offerOn(g, [], NO_CHECKOUT, (d) => writeJudge(d, g, [{ state: S(1), options: [jopt('invented-a', { catalogueKind: 'not-a-kind' })] }]));
  assert.equal(unknown.f.kinds.some((k) => k.from.some((x) => x.field === 'tools-judge catalogueKind')), false);
  assert.equal(unknown.f.kinds.some((k) => (k.kind as string) === 'not-a-kind'), false, 'the unknown id is ignored');
  const skipped = await offerOn(g, [], NO_CHECKOUT, (d) => writeJudge(d, g, [], 'skipped'));
  assert.equal(skipped.f.kinds.some((k) => k.from.some((x) => x.field === 'tools-judge catalogueKind')), false);
  assert.equal(kindIn(skipped.f, 'dialogs-menus').status, 'not-seen');
});

test('AC1 Every kind has exactly one status; only detected kinds have options; loading-progress is ask-the-person', async () => {
  for (const g of [one([]), one([btn('Open'), link('Docs')]), graph([state(S(1), { controls: [c({ name: 'Week', role: 'tab' })], stepMarkers: { ariaCurrentStep: false, text: null, current: null, total: null, progressbar: true } }), state(S(2))], [])]) {
    const { f } = await offerOn(g);
    assert.deepEqual(f.kinds.map((k) => k.kind), KIND_IDS, 'every catalogue kind once, in catalogue order');
    for (const k of f.kinds) {
      assert.ok(['detected', 'not-seen', 'ask-the-person'].includes(k.status), k.kind);
      assert.equal(k.options.length > 0, k.status === 'detected', `${k.kind}: only detected kinds have options`);
    }
    assert.equal(kindIn(f, 'loading-progress').status, 'ask-the-person', 'stepMarkers.progressbar is a later candidate');
  }
  // The detectable list is the story's.
  assert.deepEqual([...DETECTABLE_KINDS].sort(), ['dialogs-menus', 'form-feedback', 'outline-buttons', 'page-changes', 'rows-lists', 'solid-buttons', 'tabs-navigation', 'text-links']);
});

test('AC1 A detected kind keeps a few scrubbed sample controls; secret-shaped text makes the write refuse', async () => {
  const address = 'tester@app.test';
  const many = Array.from({ length: 6 }, (_, i) => btn(`Mail ${address} ${i}`));
  const g = graph([state(S(1), { route: `/u/${address}/home`, controls: many })], []);
  g.snapshot.role = 'signed-in';
  (g.snapshot as unknown as { signIn: unknown }).signIn = { email: address };
  const dir = runFolder(g);
  // signInAddress reads the run's sign-in address from the graph; the scrub also removes any e-mail-shaped text.
  const r = await offer(dir);
  assert.equal(r.code, 0, r.err);
  const f = readOffer(dir);
  const k = kindIn(f, 'solid-buttons');
  assert.ok(k.samples.length > 0 && k.samples.length <= 3, `a few samples: ${k.samples.length}`);
  for (const s of k.samples) {
    assert.deepEqual(Object.keys(s).sort(), ['css', 'key', 'name', 'path', 'role', 'state']);
    assert.equal(s.state, S(1));
    assert.equal(s.role, 'button');
    assert.ok(s.css.startsWith('button.'), s.css);
    assert.ok(!s.name.includes(address) && !s.path.includes(address) && !s.key.includes(address), JSON.stringify(s));
    assert.match(s.name, /<redacted>/);
    assert.equal(s.path, '/u/<redacted>/home');
  }
  assert.ok(!readFileSync(join(dir, MOTION_OFFER_FILE), 'utf8').includes(address));

  const secret = runFolder(one([btn('Key sk-ant-api03-abcdefghijklmnop')]));
  const refused = await offer(secret);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /would hold an Anthropic API key; nothing written/);
  assert.equal(existsSync(join(secret, MOTION_OFFER_FILE)), false);
});

// ---------- solid vs outline ----------

test('AC1 contrast: Without contrast.json both button kinds are offered, and "from" says the contrast pass did not run', async () => {
  const g = one([btn('Open'), btn('Publish')]);
  for (const setup of [undefined, (d: string) => writeContrast(d, { [S(1)]: { light: { status: 'error', uiLaws: null } } })]) {
    const { f } = await offerOn(g, [], NO_CHECKOUT, setup);
    for (const id of ['solid-buttons', 'outline-buttons']) {
      const k = kindIn(f, id);
      assert.equal(k.status, 'detected');
      assert.equal(k.options.length, 10);
      assert.match(k.from[0].note ?? '', /contrast pass did not run/);
    }
  }
});

test('AC1 contrast: With contrast.json the fill decides solid or outline', async () => {
  const g = one([btn('Publish'), btn('Open')]);
  const { f } = await offerOn(g, [], NO_CHECKOUT, (d) => writeContrast(d, { [S(1)]: { light: ok([['Publish', 4.5]]), dark: ok([['Publish', 4.2]]) } }));
  const solid = kindIn(f, 'solid-buttons');
  assert.equal(solid.status, 'detected');
  assert.deepEqual(solid.from.map((x) => x.field), ['contrast.json ActionFill']);
  assert.deepEqual(solid.samples.map((s) => s.name), ['Publish']);
  const outline = kindIn(f, 'outline-buttons');
  assert.equal(outline.status, 'detected');
  assert.deepEqual(outline.from.map((x) => x.field), ['Control.role=button named in no ActionFill']);
  assert.deepEqual(outline.samples.map((s) => s.name), ['Open']);

  // ActionFill covers the first viewport (800 px tall here) only: a button below the fold was not sampled, so it is
  // not outline. "Buy" at y=100 is primary; "Below" at y=2400 is a solid button the pass never saw (review of #70).
  const g2 = one([btn('Buy', { box: { x: 0, y: 100, width: 80, height: 32 } }), btn('Below', { key: 'button|Below|0', box: { x: 0, y: 2400, width: 80, height: 32 } })], { pageHeight: 3000 });
  const { f: f2 } = await offerOn(g2, [], NO_CHECKOUT, (d) => writeContrast(d, { [S(1)]: { light: ok([['Buy', 4.5]]) } }));
  assert.deepEqual(kindIn(f2, 'solid-buttons').samples.map((s) => s.name), ['Buy']);
  assert.equal(kindIn(f2, 'outline-buttons').status, 'not-seen', 'a button below the sampled viewport is not counted as outline');
  // The same button inside the viewport, with no fill, is outline.
  const g3 = one([btn('Buy', { box: { x: 0, y: 100, width: 80, height: 32 } }), btn('Above', { key: 'button|Above|0', box: { x: 0, y: 700, width: 80, height: 32 } })]);
  const { f: f3 } = await offerOn(g3, [], NO_CHECKOUT, (d) => writeContrast(d, { [S(1)]: { light: ok([['Buy', 4.5]]) } }));
  assert.deepEqual(kindIn(f3, 'outline-buttons').samples.map((s) => s.name), ['Above']);
});

test('AC1 contrast: Every button filled means no outline buttons', async () => {
  const g = one([btn('Publish'), btn('Save')]);
  const { f } = await offerOn(g, [], NO_CHECKOUT, (d) => writeContrast(d, { [S(1)]: { light: ok([['Publish', 4.5], ['Save', 3.2]]) } }));
  assert.equal(kindIn(f, 'solid-buttons').status, 'detected');
  assert.equal(kindIn(f, 'outline-buttons').status, 'not-seen');
});

// =====================================================================================================================
// AC2: --kinds and --per-kind
// =====================================================================================================================

test('AC2 --kinds cards --per-kind 5 offers cards with five options though they cannot be detected', async () => {
  assert.equal(CATALOGUE.options.filter((o) => o.kind === 'cards').length, 12, 'the vendored catalogue has 12 cards options');
  const { f } = await offerOn(one([btn('Open'), link('Docs')]), ['--kinds', 'cards', '--per-kind', '5']);
  const cards = kindIn(f, 'cards');
  assert.equal(cards.status, 'ask-the-person');
  assert.equal(cards.options.length, 5);
  assert.deepEqual(offeredKinds(f), ['cards'], '--kinds replaces the offered set');
  assert.equal(f.perKind, 5);
});

test('AC2 --kinds can name a detected, a not-seen and an ask-the-person kind together', async () => {
  const { f } = await offerOn(one([btn('Open')]), ['--kinds', 'solid-buttons,form-feedback,toasts-notices']);
  assert.equal(kindIn(f, 'solid-buttons').status, 'detected');
  assert.equal(kindIn(f, 'form-feedback').status, 'not-seen');
  assert.equal(kindIn(f, 'toasts-notices').status, 'ask-the-person');
  for (const id of ['solid-buttons', 'form-feedback', 'toasts-notices']) assert.equal(kindIn(f, id).options.length, 10, id);
  assert.deepEqual(offeredKinds(f).sort(), ['form-feedback', 'solid-buttons', 'toasts-notices']);
});

test('AC2 An unknown kind id is a usage error (exit 2, names it and the known ids, nothing written)', async () => {
  const dir = runFolder(one([btn('Open')]));
  const r = await offer(dir, ['--kinds', 'cards,sparkles']);
  assert.equal(r.code, 2);
  assert.match(r.err, /sparkles/);
  for (const id of KIND_IDS) assert.ok(r.err.includes(id), `names ${id}`);
  assert.equal(existsSync(join(dir, MOTION_OFFER_FILE)), false);
});

for (const [value, result] of [['0', 2], ['51', 2], ['-1', 2], ['2.5', 2], ['abc', 2], ['1', 0], ['50', 0]] as const) {
  test(`AC2 --per-kind must be an integer from 1 to 50: ${value}`, async () => {
    const dir = runFolder(one([btn('Open')]));
    const r = await offer(dir, [`--per-kind=${value}`]);
    assert.equal(r.code, result, r.err);
    if (result === 2) {
      assert.equal(existsSync(join(dir, MOTION_OFFER_FILE)), false, 'nothing is written');
      return;
    }
    const f = readOffer(dir);
    assert.equal(f.perKind, Number(value));
    for (const k of f.kinds.filter((x) => x.offered)) assert.equal(k.options.length, Math.min(Number(value), k.available), k.kind);
  });
}

test('AC2 --per-kind -1 as a separate argument is a usage error too', async () => {
  const dir = runFolder(one([btn('Open')]));
  assert.equal((await offer(dir, ['--per-kind', '-1'])).code, 2);
  assert.equal(existsSync(join(dir, MOTION_OFFER_FILE)), false);
});

test('AC2 A kind with fewer options than asked lists all it has', async () => {
  const counters = await offerOn(one([]), ['--kinds', 'counters']);
  assert.equal(kindIn(counters.f, 'counters').options.length, 1);
  assert.equal(kindIn(counters.f, 'counters').available, 1);
  const solid = await offerOn(one([btn('Open')]), ['--kinds', 'solid-buttons', '--per-kind', '12']);
  assert.equal(kindIn(solid.f, 'solid-buttons').options.length, 10);
  assert.equal(kindIn(solid.f, 'solid-buttons').available, 10);
});

// =====================================================================================================================
// AC3: ranking
// =====================================================================================================================

const rowsInCatalogue = () => CATALOGUE.options.filter((o) => o.kind === 'rows-lists' || o.alsoFits.includes('rows-lists')).map((o) => o.id);
const ROWS_GRAPH = () => one(Array.from({ length: 6 }, (_, i) => btn(`Row ${i}`, { groupId: 'list:0' })));

test('AC3 The user\'s own house default is first in its kind and the only preselected option', async () => {
  const last = rowsInCatalogue().at(-1)!;
  writeHouseDefaults(`schema: 1\ndefaults:\n  rows-lists: [${last}]\n`);
  try {
    const { f, dir } = await offerOn(ROWS_GRAPH());
    const rows = kindIn(f, 'rows-lists');
    assert.equal(rows.options[0].id, last);
    assert.equal(rows.options[0].preselected, true);
    assert.equal(rows.options[0].rank.houseDefault, 0);
    const pre = f.kinds.flatMap((k) => k.options.filter((o) => o.preselected).map((o) => `${k.kind}/${o.id}`));
    assert.deepEqual(pre, [`rows-lists/${last}`]);
    assert.deepEqual(f.houseDefaults, { present: true });
    const text = readFileSync(join(dir, MOTION_OFFER_FILE), 'utf8');
    assert.ok(!text.includes('house-defaults.yaml') && !text.includes(HOME), 'never the file path');
  } finally {
    removeHouseDefaults();
  }
});

test('AC3 Several house defaults keep the file\'s order ahead of everything else', async () => {
  const opts = CATALOGUE.options.filter((o) => o.kind === 'rows-lists');
  const picked = opts.filter((o) => o.history.some((h) => h.picked)).map((o) => o.id);
  const mine = opts.filter((o) => !o.history.some((h) => h.picked)).map((o) => o.id).slice(-3).reverse();
  assert.equal(mine.length, 3);
  writeHouseDefaults(`schema: 1\ndefaults:\n  rows-lists:\n${mine.map((id) => `    - ${id}\n`).join('')}`);
  try {
    const { f } = await offerOn(ROWS_GRAPH());
    const rows = kindIn(f, 'rows-lists');
    assert.deepEqual(ids(rows).slice(0, 3), mine);
    assert.ok(rows.options.slice(0, 3).every((o) => o.preselected));
    assert.ok(rows.options.slice(3).every((o) => !o.preselected));
    // Ahead of options picked elsewhere (the fixture has some in this kind, or the order is still mine first).
    for (const p of picked) if (ids(rows).includes(p)) assert.ok(ids(rows).indexOf(p) >= 3, p);
  } finally {
    removeHouseDefaults();
  }
});

/** A catalogue whose cards kind holds exactly these six options, built from a real option. */
function sixOptionCatalogue(): MotionCatalogue {
  const base = CATALOGUE.options.find((o) => o.kind === 'cards')!;
  const row = (id: string, picks: number, mean: number | null, liveliness: MotionOption['liveliness']): MotionOption => ({
    ...structuredClone(base), id, alsoFits: [], liveliness,
    history: [
      ...Array.from({ length: picks }, (_, i) => ({ site: `site-${i}.test`, date: '2026-12-01', offeredAs: 'cards', panelMean: mean, flags: [], picked: true, pickedBy: 'owner' as const })),
      ...(picks === 0 && mean !== null ? [{ site: 'panel.test', date: '2026-12-02', offeredAs: 'cards', panelMean: mean, flags: [], picked: false, pickedBy: null }] : []),
    ],
  });
  return {
    ...CATALOGUE,
    options: [...CATALOGUE.options.filter((o) => o.kind !== 'cards' && !o.alsoFits.includes('cards')),
      row('a', 0, null, 'calm'), row('b', 0, 6, 'playful'), row('c', 2, 5, 'lively'), row('d', 1, 9, 'calm'), row('e', 0, 6, 'calm'), row('f', 0, null, 'calm')],
  };
}

test('AC3 With no house-defaults file, history then panel then liveliness decide (c, d, e, b, a, f)', () => {
  const cat = sixOptionCatalogue();
  const ranked = rankOptions(cat, 'cards');
  assert.deepEqual(ranked.map((o) => o.id), ['c', 'd', 'e', 'b', 'a', 'f']);
  assert.ok(ranked.every((o) => !o.preselected), 'none is preselected');
  const c0 = ranked[0];
  assert.deepEqual(c0.picked, [{ site: 'site-0.test', date: '2026-12-01', pickedBy: 'owner' }, { site: 'site-1.test', date: '2026-12-01', pickedBy: 'owner' }], 'a pick elsewhere is a label');
  // Through the whole offer, too.
  const f = buildOffer({
    graph: one([]), contrast: null, threshold: 3, judge: null, judgeMissing: 'absent', catalogue: cat, pin: PIN, houseDefaults: null, measured: false,
    perKind: 10, kinds: ['cards'], private: { status: 'skipped', reason: 'none' }, address: null,
  }).file;
  assert.deepEqual(ids(kindIn(f, 'cards')), ['c', 'd', 'e', 'b', 'a', 'f']);
});

test('AC3 Every picked entry counts as a pick elsewhere (three, one on this same target)', () => {
  const base = CATALOGUE.options.find((o) => o.kind === 'cards')!;
  const opt: MotionOption = { ...structuredClone(base), history: ['demo', 'other.test', 'third.test'].map((site) => ({ site, date: '2026-12-01', offeredAs: 'cards', panelMean: null, flags: [], picked: true, pickedBy: 'client' as const })) };
  const cat = { ...CATALOGUE, options: CATALOGUE.options.map((o) => (o.id === base.id ? opt : o)) };
  const f = built({ graph: one([]), catalogue: cat, kinds: ['cards'] });
  assert.equal(f.target, 'demo');
  assert.equal(kindIn(f, 'cards').options.find((o) => o.id === base.id)!.rank.pickedElsewhere, 3);
});

// Test swarm addition: the vendored rows-lists options have no picks and no panel means, so the two house-default
// tests above cannot tell "house default first" from "house default after picks and panel". These can.
test('AC3 A house default outranks picks elsewhere, panel means and liveliness (pure, and through the offer)', async () => {
  const cat = sixOptionCatalogue();
  // f has no picks, no panel mean and comes last in catalogue order: only the house default can lift it.
  const one1 = rankOptions(cat, 'cards', ['f']);
  assert.deepEqual(one1.map((o) => o.id), ['f', 'c', 'd', 'e', 'b', 'a']);
  assert.deepEqual(one1.map((o) => o.preselected), [true, false, false, false, false, false]);
  const two = rankOptions(cat, 'cards', ['f', 'a']);
  assert.deepEqual(two.map((o) => o.id), ['f', 'a', 'c', 'd', 'e', 'b'], 'the file order, then the D24 keys');
  assert.deepEqual(two.slice(0, 2).map((o) => o.rank.houseDefault), [0, 1]);

  // Through the offer, on the vendored catalogue: solid-buttons has an option picked elsewhere and options with panel
  // means; the house default is the option that ranks last without the file.
  const g = one([btn('Open')]);
  const plain = ids(kindIn(built({ graph: g }), 'solid-buttons'));
  const top = kindIn(built({ graph: g }), 'solid-buttons').options[0];
  assert.ok(top.rank.pickedElsewhere > 0, `precondition: the first option without defaults was picked elsewhere (${top.id})`);
  const last = plain.at(-1)!;
  const lastOpt = kindIn(built({ graph: g }), 'solid-buttons').options.at(-1)!;
  assert.equal(lastOpt.rank.pickedElsewhere, 0, 'precondition: the last option was never picked');
  writeHouseDefaults(`schema: 1\ndefaults:\n  solid-buttons: [${last}]\n`);
  try {
    const { f } = await offerOn(g);
    const solid = kindIn(f, 'solid-buttons');
    assert.equal(solid.options[0].id, last, 'the house default is first, ahead of the option picked elsewhere');
    assert.equal(solid.options[0].preselected, true);
    assert.deepEqual(ids(solid).slice(1), plain.slice(0, -1), 'the rest keep their order');
  } finally {
    removeHouseDefaults();
  }
});

test('AC3 Liveliness orders calm, lively, playful when picks and panel means tie', () => {
  const base = CATALOGUE.options.find((o) => o.kind === 'cards')!;
  const opt = (id: string, liveliness: MotionOption['liveliness']): MotionOption => ({ ...structuredClone(base), id, alsoFits: [], liveliness, history: [] });
  const cat: MotionCatalogue = {
    ...CATALOGUE,
    options: [...CATALOGUE.options.filter((o) => o.kind !== 'cards' && !o.alsoFits.includes('cards')), opt('p', 'playful'), opt('l', 'lively'), opt('k', 'calm'), opt('l2', 'lively')],
  };
  assert.deepEqual(rankOptions(cat, 'cards').map((o) => o.id), ['k', 'l', 'l2', 'p'], 'calm, lively, playful; catalogue order breaks the tie');
});

test('AC3 The ranking is the same every time (two runs, byte-equal files)', async () => {
  const g = graph([state(S(1), { controls: [btn('Open'), link('Docs'), c({ name: 'Week', role: 'tab' })] }), state(S(2), { route: '/b' })], []);
  const a = runFolder(g);
  const b = runFolder(g);
  assert.equal((await offer(a)).code, 0);
  assert.equal((await offer(b)).code, 0);
  const first = readFileSync(join(a, MOTION_OFFER_FILE));
  assert.ok(first.equals(readFileSync(join(b, MOTION_OFFER_FILE))));
  assert.equal((await offer(a)).code, 0);
  assert.ok(first.equals(readFileSync(join(a, MOTION_OFFER_FILE))), 'and again in the same folder');
});

test('AC3 house-defaults: An absent house-defaults file reads as none', () => {
  removeHouseDefaults();
  assert.equal(readHouseDefaults(), null);
  assert.equal(readHouseDefaults(join(tmp('hd'), 'house-defaults.yaml')), null);
});

test('AC3 house-defaults: A house default the catalogue does not hold is warned and skipped', async () => {
  const rows = rowsInCatalogue();
  const notRows = CATALOGUE.options.find((o) => o.kind === 'cards' && !o.alsoFits.includes('rows-lists'))!.id;
  writeHouseDefaults(`schema: 1\ndefaults:\n  rows-lists: [invented-missing, ${notRows}]\n`);
  try {
    const { f, r } = await offerOn(ROWS_GRAPH());
    assert.match(r.err, /option "invented-missing" \(kind rows-lists\) is not in the pinned catalogue; skipped/);
    assert.match(r.err, new RegExp(`option "${notRows}" does not fit kind rows-lists; skipped`));
    const plain = built({ graph: ROWS_GRAPH() });
    assert.deepEqual(ids(kindIn(f, 'rows-lists')), ids(kindIn(plain, 'rows-lists')), 'ranked as if those entries were absent');
    assert.ok(ids(kindIn(f, 'rows-lists')).every((id) => rows.includes(id)));
    assert.ok(kindIn(f, 'rows-lists').options.every((o) => !o.preselected));
  } finally {
    removeHouseDefaults();
  }
});

test('AC3 house-defaults: An unknown kind id is warned and skipped, like an unknown option id; the offer goes on', async () => {
  const rows = rowsInCatalogue();
  writeHouseDefaults(`schema: 1\ndefaults:\n  sparkles: [a, b]\n  rows-lists: [${rows.at(-1)}]\n`);
  try {
    assert.deepEqual(Object.keys(readHouseDefaults()!.defaults), ['sparkles', 'rows-lists'], 'the reader keeps it; the offer decides');
    const { f, r } = await offerOn(ROWS_GRAPH());
    assert.equal(r.code, 0);
    assert.match(r.err, /house-defaults\.yaml: kind "sparkles" is not a kind of the pinned catalogue; its 2 options skipped/);
    assert.equal(ids(kindIn(f, 'rows-lists'))[0], rows.at(-1), 'the known kind still gets its house default');
  } finally {
    removeHouseDefaults();
  }
});

test('AC3 house-defaults: A kind or option id with control or bidi characters is printed escaped, never raw', async () => {
  // YAML double-quoted escapes, so the file itself is plain ASCII and the parsed ids hold the raw characters.
  const evilKind = 'rows\\u202e-lists';
  const evilOption = 'opt\\e[31m\\u2066x';
  writeHouseDefaults(`schema: 1\ndefaults:\n  "${evilKind}": [a]\n  rows-lists: ["${evilOption}", "UPPER case"]\n`);
  try {
    const { r } = await offerOn(ROWS_GRAPH());
    assert.equal(r.code, 0);
    assert.doesNotMatch(r.err + r.out, /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u, 'no control or bidi character reaches the terminal');
    assert.ok(r.err.includes('kind "rows\\u{202e}-lists" is not a kind of the pinned catalogue'), r.err);
    assert.ok(r.err.includes('option "opt\\u001b[31m\\u{2066}x" (kind rows-lists) is not an option id; skipped'), r.err);
    assert.ok(r.err.includes('option "UPPER case" (kind rows-lists) is not an option id; skipped'), r.err);
  } finally {
    removeHouseDefaults();
  }
});

for (const [problem, text, named] of [
  ['schema 2', 'schema: 2\ndefaults: {}\n', /schema 2/],
  ['an unknown top-level key "x"', 'schema: 1\ndefaults: {}\nx: 1\n', /unknown key "x"/],
  ['a bad YAML tag', 'schema: 1\ndefaults: !!nope {}\n', /not valid YAML/],
  ['an unclosed list', 'schema: 1\ndefaults:\n  rows-lists: [a, b\n', /not valid YAML/],
  ['a duplicate key', 'schema: 1\nschema: 1\ndefaults: {}\n', /not valid YAML/],
  ['a kind whose value is not a list of ids', 'schema: 1\ndefaults:\n  rows-lists: 3\n', /must be a list of option ids/],
  ['defaults that is not a mapping', 'schema: 1\ndefaults: [a, b]\n', /defaults must be a mapping/],
] as const) {
  test(`AC3 house-defaults: A malformed house-defaults file is refused: ${problem}`, async () => {
    writeHouseDefaults(text);
    try {
      assert.throws(() => readHouseDefaults(), (e: Error) => e instanceof HouseDefaultsError && named.test(e.message));
      const dir = runFolder(ROWS_GRAPH());
      const r = await offer(dir);
      assert.equal(r.code, 1);
      assert.match(r.err, named);
      assert.match(r.err, /house-defaults\.yaml/);
      // The message names the file, never its path under the user's home (review of #70).
      for (const msg of [r.err, (() => { try { readHouseDefaults(); return ''; } catch (e) { return (e as Error).message; } })()]) {
        assert.ok(!msg.includes(ariadneHome()), `no ARIADNE_HOME in: ${msg}`);
        assert.ok(!msg.includes(houseDefaultsPath()), `no path in: ${msg}`);
        assert.ok(!msg.includes(homedir()), `no home folder in: ${msg}`);
      }
      assert.equal(existsSync(join(dir, MOTION_OFFER_FILE)), false, 'nothing is written');
    } finally {
      removeHouseDefaults();
    }
  });
}

// =====================================================================================================================
// AC4: private entries
// =====================================================================================================================

const BUTTONS = () => graph([state(S(1), { controls: [btn('Delete')] }), state(S(2), { route: '/b', controls: [btn('Remove')] }), state(S(3), { route: '/c', controls: [btn('Erase')] })], []);
const threeSpotted = (d: string, g: Graph) => writeJudge(d, g, [S(1), S(2), S(3)].map((s) => ({ state: s, options: [jopt(PRIVATE_ID)] })));

test('AC4 Private entries are listed with "spotted here" outside the ten', async () => {
  const g = BUTTONS();
  const { f, r } = await offerOn(g, [], WITH_CHECKOUT(), (d) => threeSpotted(d, g));
  const solid = kindIn(f, 'solid-buttons');
  assert.deepEqual(solid.private, [{ id: PRIVATE_ID, name: PRIVATE_NAME, source: 'private', kind: 'solid-buttons', spotted: 3 }]);
  assert.equal(solid.options.length, 10, 'ten public options; the private entry does not count');
  assert.ok(solid.options.every((o) => o.id !== PRIVATE_ID));
  assert.equal(f.private.status, 'merged');
  assert.match(r.out, /Invented hold \(hold-to-confirm\) in solid-buttons, spotted here: 3/);
});

test('AC4 Private entries stay outside a smaller N too (--per-kind 5)', async () => {
  const g = BUTTONS();
  const { f } = await offerOn(g, ['--per-kind', '5'], WITH_CHECKOUT(), (d) => threeSpotted(d, g));
  const solid = kindIn(f, 'solid-buttons');
  assert.equal(solid.options.length, 5);
  assert.deepEqual(solid.private.map((e) => [e.id, e.spotted]), [[PRIVATE_ID, 3]]);
});

// Test swarm addition: in the test above every screen holds exactly one option and it is the entry, so counting
// screens, or every option, also gives 3. Here only the per-screen entries whose transition is the id count (O3).
test('AC4 "spotted here" counts the screens[].options[] entries for that transition only (not screens, other options or ranked)', async () => {
  const g = BUTTONS();
  const { f } = await offerOn(g, [], WITH_CHECKOUT(), (d) => {
    writeJudge(d, g, [
      { state: S(1), options: [jopt(PRIVATE_ID), jopt('invented-other')] },
      { state: S(2), options: [jopt('invented-other')] },
      { state: S(3), options: [jopt(PRIVATE_ID)] },
    ]);
    const p = join(d, 'tools-judge.json');
    const j = JSON.parse(readFileSync(p, 'utf8'));
    j.motion.ranked = [S(1), S(2), S(3)].map((s) => ({ ...jopt(PRIVATE_ID), state: s, path: '/' }));
    writeFileSync(p, JSON.stringify(j));
  });
  assert.equal(f.private.note, null, 'tools-judge.json was read (motion checked)');
  assert.deepEqual(kindIn(f, 'solid-buttons').private.map((e) => [e.id, e.spotted]), [[PRIVATE_ID, 2]]);
});

test('AC4 A private entry is listed only under a kind that is offered (not an unoffered kind, not one with no kind)', async () => {
  const mod = fakeModule({ 'invented-glide': 'cards' }, { 'invented-glide': 'Invented glide', 'invented-nokind': 'Invented no kind' });
  const { f, r } = await offerOn(BUTTONS(), [], WITH_CHECKOUT(mod));
  assert.deepEqual(f.kinds.flatMap((k) => k.private), []);
  assert.equal(f.private.status, 'merged');
  assert.doesNotMatch(r.out, /^note: /m, 'not spotted here: no note');
  // Spotted here under an unoffered kind: the file still leaves it out, and a note on stdout says so.
  const spotted = (d: string) => writeJudge(d, BUTTONS(), [{ state: S(1), options: [jopt('invented-glide'), jopt('invented-nokind')] }]);
  const hidden = await offerOn(BUTTONS(), [], WITH_CHECKOUT(mod), spotted);
  assert.deepEqual(hidden.f.kinds.flatMap((k) => k.private), []);
  assert.match(hidden.r.out, /^note: 1 private entry spotted here is under kinds not offered \(cards\); --kinds offers them$/m);
  const asked = await offerOn(BUTTONS(), ['--kinds', 'cards'], WITH_CHECKOUT(mod), spotted);
  assert.deepEqual(kindIn(asked.f, 'cards').private.map((e) => [e.id, e.spotted]), [['invented-glide', 1]]);
  assert.doesNotMatch(asked.r.out, /^note: /m, 'offered with --kinds: no note');
});

for (const [why, setup, note] of [
  ['absent', undefined, /no tools-judge\.json/],
  ['refused', (d: string) => writeFileSync(join(d, 'tools-judge.json'), '{"schema": 9}'), /refused/],
  ['motion not checked', (d: string) => writeJudge(d, BUTTONS(), [], 'skipped'), /motion part is skipped/],
] as const) {
  test(`AC4 No usable tools-judge.json means spotted 0 with a note: ${why}`, async () => {
    const { f } = await offerOn(BUTTONS(), [], WITH_CHECKOUT(), setup);
    assert.deepEqual(kindIn(f, 'solid-buttons').private.map((e) => [e.id, e.spotted]), [[PRIVATE_ID, 0]]);
    assert.match(f.private.note ?? '', note);
  });
}

for (const [source, mod, judgeName, shown] of [
  ['a checkout entry named "Invented hold"', fakeModule({ [PRIVATE_ID]: 'solid-buttons' }, { [PRIVATE_ID]: PRIVATE_NAME }), 'Other invented name', PRIVATE_NAME],
  ['no checkout name, a tools-judge option named "Invented hold"', fakeModule({ [PRIVATE_ID]: 'solid-buttons' }), PRIVATE_NAME, PRIVATE_NAME],
  ['neither', fakeModule({ [PRIVATE_ID]: 'solid-buttons' }), null, null],
] as const) {
  test(`AC4 A private entry's name comes from the checkout, then tools-judge.json, then the id: ${source}`, async () => {
    const g = BUTTONS();
    const { f, r } = await offerOn(g, [], WITH_CHECKOUT(mod), judgeName === null ? undefined : (d) => writeJudge(d, g, [{ state: S(1), options: [jopt(PRIVATE_ID, { name: judgeName })] }]));
    const e = kindIn(f, 'solid-buttons').private[0];
    assert.equal(e.name, shown);
    if (shown === null) assert.match(r.out, / hold-to-confirm \(hold-to-confirm\) in solid-buttons/, 'shown by its id only');
  });
}

test('AC4 The real loadMotion gives names from the package catalogue (additive; kinds unchanged)', async () => {
  const dir = diskCheckout([{ id: PRIVATE_ID, catalogueKind: 'solid-buttons', name: PRIVATE_NAME }, { id: 'invented-nokind', name: 'Invented no kind' }, { id: 'invented-noname', catalogueKind: 'cards' }]);
  const { loadMotion } = await import('../src/judge/dostal-tools.ts');
  const m = await loadMotion(checkoutAt(dir));
  assert.deepEqual(m.kinds, { [PRIVATE_ID]: 'solid-buttons', 'invented-noname': 'cards' });
  assert.deepEqual(m.names, { [PRIVATE_ID]: PRIVATE_NAME, 'invented-nokind': 'Invented no kind' });
  // Rows with no implementation (an older package) all count as private, as before privateIds.
  assert.deepEqual(m.privateIds, [PRIVATE_ID, 'invented-nokind', 'invented-noname']);
  const { f } = await offerOn(BUTTONS(), [], { loadCatalogue: () => CATALOGUE, findCheckout: () => checkoutAt(dir) });
  assert.deepEqual(kindIn(f, 'solid-buttons').private, [{ id: PRIVATE_ID, name: PRIVATE_NAME, source: 'private', kind: 'solid-buttons', spotted: 0 }]);
});

test('AC4 Motion-kit pieces the package also lists are public, never private entries (D24)', async () => {
  const dir = diskCheckout([
    { id: PRIVATE_ID, catalogueKind: 'solid-buttons', name: PRIVATE_NAME, implementation: { package: '@dostal/motion-transitions' } },
    { id: 'invented-kit-wipe', catalogueKind: 'theme-switch', name: 'Invented kit wipe', implementation: { package: 'dostal-tools/motion-kit' } },
    { id: 'invented-kit-press', catalogueKind: 'solid-buttons', name: 'Invented kit press', implementation: { package: 'dostal-tools/motion-kit' } },
  ]);
  const { loadMotion } = await import('../src/judge/dostal-tools.ts');
  const m = await loadMotion(checkoutAt(dir));
  assert.deepEqual(m.privateIds, [PRIVATE_ID]);
  assert.equal(m.kinds['invented-kit-wipe'], 'theme-switch', 'the judge still tags kit options with their kind');
  const { f, r } = await offerOn(BUTTONS(), ['--kinds', 'solid-buttons,theme-switch'], { loadCatalogue: () => CATALOGUE, findCheckout: () => checkoutAt(dir) });
  assert.deepEqual(f.kinds.flatMap((k) => k.private.map((e) => e.id)), [PRIVATE_ID]);
  assert.doesNotMatch(r.out, /invented-kit/);
});

test('AC4 Private entries carry ids, kinds, names and counts, never code; an unpinned checkout warns', async () => {
  const g = BUTTONS();
  const deps: OfferDeps = { ...WITH_CHECKOUT(), findCheckout: () => checkoutAt('/nonexistent/checkout', false) };
  const { f, r, dir } = await offerOn(g, [], deps, (d) => threeSpotted(d, g));
  for (const e of f.kinds.flatMap((k) => k.private)) assert.deepEqual(Object.keys(e).sort(), ['id', 'kind', 'name', 'source', 'spotted']);
  const text = readFileSync(join(dir, MOTION_OFFER_FILE), 'utf8');
  for (const code of ['import ', 'export ', '{ transition', '@keyframes', 'function', '=>', 'require(']) assert.ok(!text.includes(code), `no ${code}`);
  assert.match(r.err, /warning: dostal-tools checkout is at a{40}, not the pinned [0-9a-f]{40}/);
  assert.equal(f.private.pinned, false);
});

// =====================================================================================================================
// AC5: no private checkout
// =====================================================================================================================

function assertNoHomePath(reason: string, extra: string[] = []): void {
  for (const p of [ariadneHome(), homedir(), tmpdir(), ...extra]) assert.ok(!reason.includes(p), `reason ${JSON.stringify(reason)} names ${p}`);
}

test('AC5 Without the private checkout the offer completes with public options only and says why', async () => {
  // The real findCheckout: no deps folder under the fresh ARIADNE_HOME, no ARIADNE_DOSTAL_TOOLS_DIR (no git runs).
  for (const env of [undefined, tmp('empty-checkout')]) {
    if (env) process.env.ARIADNE_DOSTAL_TOOLS_DIR = env;
    try {
      const dir = runFolder(BUTTONS());
      const r = await offer(dir, [], { loadCatalogue: () => CATALOGUE });
      assert.equal(r.code, 0, r.err);
      const f = readOffer(dir);
      assert.equal(f.private.status, 'skipped');
      assert.ok(f.private.reason && f.private.reason.length > 0);
      assert.deepEqual(f.kinds.flatMap((k) => k.private), []);
      for (const k of f.kinds) for (const o of k.options) assert.ok(CATALOGUE.options.some((x) => x.id === o.id));
      assert.ok(r.out.includes(`private motion-transitions entries not offered: ${f.private.reason}`), r.out);
      assertNoHomePath(f.private.reason!, env ? [env] : []);
      assertNoHomePath(r.out.split('\n')[0], env ? [env] : []);
    } finally {
      delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
    }
  }
});

test('AC5 A checkout that fails to load is a note, not a failure', async () => {
  const dir = tmp('broken-checkout');
  for (const deps of [
    { loadCatalogue: () => CATALOGUE, findCheckout: () => checkoutAt(dir) },
    { loadCatalogue: () => CATALOGUE, findCheckout: () => checkoutAt(dir), loadMotion: async () => { throw new Error(`cannot import ${join(dir, 'packages', 'x', 'dist', 'index.js')}`); } },
  ] as OfferDeps[]) {
    const run = runFolder(BUTTONS());
    const r = await offer(run, [], deps);
    assert.equal(r.code, 0, r.err);
    const f = readOffer(run);
    assert.equal(f.private.status, 'failed');
    assert.ok(f.private.reason);
    assertNoHomePath(f.private.reason!, [dir]);
    assert.deepEqual(f.kinds.flatMap((k) => k.private), []);
    assert.ok(kindIn(f, 'solid-buttons').options.length === 10);
  }
});

// =====================================================================================================================
// AC6 and Q7: motion-picks.json
// =====================================================================================================================

const COMMIT = PIN.commit;
const fitting = CATALOGUE.options.find((o) => o.kind === 'solid-buttons' && o.budget.fits)!;
const tripping = CATALOGUE.options.find((o) => o.budget.trips.includes('max-duration'))!;
const notSolid = CATALOGUE.options.find((o) => o.kind !== 'solid-buttons' && !o.alsoFits.includes('solid-buttons'))!;

function q7(over: Partial<MotionPicksFile> = {}): MotionPicksFile {
  return {
    schema: 1, kind: 'ariadne-motion-picks', run: 'snap-1', catalogue: { commit: COMMIT },
    picks: [
      publicPick(CATALOGUE, { kind: 'solid-buttons', option: fitting.id, myDefault: true, note: 'Feels like the brand.', pickedBy: 'owner', date: '2026-12-30' }),
      { kind: 'outline-buttons', option: PRIVATE_ID, source: 'private', outsideBudget: true, trips: [], myDefault: false, note: null, pickedBy: 'client', date: '2026-12-30' },
    ],
    ratings: [{ kind: 'solid-buttons', option: fitting.id, rating: 5 }, { kind: 'outline-buttons', option: PRIVATE_ID, rating: 3 }],
    ...over,
  };
}
const picksText = (f: unknown) => JSON.stringify(f);

test('AC6 Q7 A file of another kind or schema is refused (UnsupportedMotionPicksError, message starts with the file name)', () => {
  for (const bad of [{ ...q7(), kind: 'ariadne-motion-offer' }, { ...q7(), schema: 2 }]) {
    assert.throws(() => parseMotionPicks(picksText(bad), 'runs/x/motion-picks.json', CATALOGUE), (e: Error) => e instanceof UnsupportedMotionPicksError && e.message.startsWith('runs/x/motion-picks.json: '));
  }
});

test('Q7 A valid file is accepted and round-trips (0600, atomic, after the writer re-parses its own output)', () => {
  const dir = tmp('q7');
  const f = q7();
  writeMotionPicks(dir, f, CATALOGUE);
  const path = join(dir, MOTION_PICKS_FILE);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), [MOTION_PICKS_FILE], 'no temporary file left');
  const back = readMotionPicks(dir, CATALOGUE, 'snap-1')!;
  assert.deepEqual(back.picks, f.picks);
  assert.deepEqual(back.ratings, f.ratings);
  // The writer refuses what its reader refuses: nothing is written.
  const bad = tmp('q7-bad');
  assert.throws(() => writeMotionPicks(bad, q7({ ratings: [{ kind: 'solid-buttons', option: fitting.id, rating: 9 }] }), CATALOGUE), MotionPicksError);
  assert.deepEqual(readdirSync(bad), []);
});

test('Q7 An absent file reads as none', () => {
  assert.equal(readMotionPicks(tmp('q7-none'), CATALOGUE), null);
});

for (const [what, file, read, cap] of [
  ['Q7', MOTION_PICKS_FILE, (d: string) => readMotionPicks(d, CATALOGUE), MOTION_PICKS_MAX_BYTES],
  ['Q8', MOTION_OFFER_FILE, (d: string) => readMotionOffer(d, CATALOGUE), MOTION_OFFER_MAX_BYTES],
] as const) {
  test(`${what} The reader reads only a regular file under its size cap: a link, a FIFO, a folder and an over-size file are refused unread`, () => {
    const real = join(tmp(`${what}-real`), 'elsewhere.json');
    writeFileSync(real, '{}');
    const link = tmp(`${what}-link`);
    symlinkSync(real, join(link, file));
    assert.throws(() => read(link), (e: Error) => e.message === `${join(link, file)}: is a symbolic link; not read`);
    const fifo = tmp(`${what}-fifo`);
    execFileSync('mkfifo', [join(fifo, file)]);
    assert.throws(() => read(fifo), (e: Error) => e.message.endsWith(': is not a regular file; not read'), 'a FIFO is refused without blocking');
    const folder = tmp(`${what}-dir`);
    mkdirSync(join(folder, file));
    assert.throws(() => read(folder), (e: Error) => e.message.endsWith(': is not a regular file; not read'));
    const big = tmp(`${what}-big`);
    writeFileSync(join(big, file), Buffer.alloc(cap + 1, 0x20));
    assert.throws(() => read(big), (e: Error) => e.message.endsWith(`: is over the ${cap}-byte limit; not read`));
    const dangling = tmp(`${what}-dangling`);
    symlinkSync(join(dangling, 'gone.json'), join(dangling, file));
    assert.throws(() => read(dangling), (e: Error) => e.message.endsWith(': is a symbolic link; not read'), 'a dangling link is refused, not read as absent');
  });
}

const pick0 = (f: MotionPicksFile) => f.picks[0];
const Q7_PROBLEMS: [string, (f: MotionPicksFile) => void, RegExp][] = [
  ['two picks for one kind', (f) => { f.picks[1] = { ...f.picks[1], kind: 'solid-buttons' }; }, /picks\[1\]\.kind/],
  ['a rating of 0', (f) => { f.ratings[0].rating = 0; }, /ratings\[0\]\.rating/],
  ['a rating of 6', (f) => { f.ratings[0].rating = 6; }, /ratings\[0\]\.rating/],
  ['a rating of 3.5', (f) => { f.ratings[0].rating = 3.5; }, /ratings\[0\]\.rating/],
  ['a rating of "4" (a string)', (f) => { (f.ratings[0] as { rating: unknown }).rating = '4'; }, /ratings\[0\]\.rating/],
  ['pickedBy "Mathew", a name rather than a role', (f) => { (pick0(f) as { pickedBy: string }).pickedBy = 'Mathew'; }, /picks\[0\]\.pickedBy/],
  ['pickedBy outside owner, client, user and team', (f) => { (pick0(f) as { pickedBy: string }).pickedBy = 'agency'; }, /picks\[0\]\.pickedBy/],
  ['a public pick with outsideBudget true and trips []', (f) => { pick0(f).outsideBudget = true; }, /picks\[0\]\.outsideBudget/],
  ['a public pick with outsideBudget false and trips ["max-duration"]', (f) => { pick0(f).trips = ['max-duration']; }, /picks\[0\]\.outsideBudget/],
  ['a private pick with outsideBudget false', (f) => { f.picks[1].outsideBudget = false; }, /picks\[1\]\.outsideBudget/],
  ['a private pick with trips not empty', (f) => { f.picks[1].trips = ['max-duration']; }, /picks\[1\]\.trips/],
  ['a note with a control character', (f) => { pick0(f).note = 'one\u0007two'; }, /picks\[0\]\.note/],
  ['a note with a format character', (f) => { pick0(f).note = 'one\u200btwo'; }, /picks\[0\]\.note/],
  ['a note with a line-separator character', (f) => { pick0(f).note = 'one\u2028two'; }, /picks\[0\]\.note/],
  ['a note holding a secret (cookie text)', (f) => { pick0(f).note = 'set-cookie: abc'; }, /picks\[0\]\.note holds a cookie name/],
  ['a note holding a credential', (f) => { pick0(f).note = 'key sk-ant-api03-abcdefghijklmnop'; }, /picks\[0\]\.note holds an Anthropic API key/],
  ['a note holding an e-mail address', (f) => { pick0(f).note = 'ask jo@example.com'; }, /picks\[0\]\.note holds an email-shaped string/],
  ['a note longer than 300 characters', (f) => { pick0(f).note = 'x'.repeat(301); }, /picks\[0\]\.note is longer than 300/],
  ['a note that is an empty string (null is allowed)', (f) => { pick0(f).note = ''; }, /picks\[0\]\.note/],
  ['a date that is not YYYY-MM-DD', (f) => { pick0(f).date = '30/12/2026'; }, /picks\[0\]\.date/],
  ['a date that is not a real day', (f) => { pick0(f).date = '2026-02-30'; }, /picks\[0\]\.date/],
  ['an unknown kind id', (f) => { pick0(f).kind = 'sparkles'; }, /picks\[0\]\.kind/],
  ['a source other than public or private', (f) => { (pick0(f) as { source: string }).source = 'shared'; }, /picks\[0\]\.source/],
  ['a private pick whose option is a public catalogue option id', (f) => { f.picks[1].option = tripping.id; }, /picks\[1\]\.option is a public catalogue option/],
  ['a rating of a public option that does not fit its kind', (f) => { f.ratings[0].option = notSolid.id; }, /ratings\[0\]\.option must be a catalogue option id that fits solid-buttons/],
];

for (const [problem, edit, field] of Q7_PROBLEMS) {
  test(`Q7 A file that breaks a rule is refused: ${problem}`, () => {
    const f = structuredClone(q7());
    edit(f);
    assert.throws(() => parseMotionPicks(picksText(f), 'motion-picks.json', CATALOGUE), (e: Error) => e instanceof MotionPicksError && !(e instanceof UnsupportedMotionPicksError) && e.message.startsWith('motion-picks.json: ') && field.test(e.message), problem);
  });
}

test('Q7 a null note is allowed', () => {
  const f = q7();
  pick0(f).note = null;
  assert.equal(parseMotionPicks(picksText(f), 'motion-picks.json', CATALOGUE).picks[0].note, null);
});

test('Q7 An out-of-budget pick is marked, not a preference', () => {
  const p = publicPick(CATALOGUE, { kind: tripping.kind, option: tripping.id, myDefault: false, note: null, pickedBy: 'owner', date: '2026-12-30' });
  assert.equal(p.outsideBudget, true);
  assert.ok(p.trips.includes('max-duration'));
  assert.deepEqual(p.trips, tripping.budget.trips);
  const dir = tmp('q7-budget');
  writeMotionPicks(dir, q7({ picks: [p], ratings: [] }), CATALOGUE);
  assert.deepEqual(readdirSync(dir), [MOTION_PICKS_FILE], 'no preferences file is written');
  assert.equal(existsSync(join(HOME, 'scenarios', 'motion', 'preferences.yaml')), false);
});

// Test swarm addition: the Q7 rule table checks outsideBudget against trips, but not trips against the option's own
// catalogue label. A pick may not relabel its option: trips must be the label.
test('Q7 A public pick whose trips are not its option\'s budget label is refused', () => {
  const p = publicPick(CATALOGUE, { kind: tripping.kind, option: tripping.id, myDefault: false, note: null, pickedBy: 'owner', date: '2026-12-30' });
  const other = CATALOGUE.budget.rules.map((r) => r.id).find((id) => !tripping.budget.trips.includes(id))!;
  for (const trips of [[other], [...tripping.budget.trips, other]]) {
    const f = q7({ picks: [{ ...p, trips }], ratings: [] });
    assert.throws(() => parseMotionPicks(picksText(f), 'motion-picks.json', CATALOGUE), (e: Error) => e instanceof MotionPicksError && /^motion-picks\.json: picks\[0\]\.trips must be the option's budget label/.test(e.message), JSON.stringify(trips));
    assert.throws(() => writeMotionPicks(tmp('q7-label'), f, CATALOGUE), MotionPicksError);
  }
  // The same rule ids in another order are the label.
  const reordered = q7({ picks: [{ ...p, trips: [...p.trips].reverse() }], ratings: [] });
  assert.equal(parseMotionPicks(picksText(reordered), 'motion-picks.json', CATALOGUE).picks.length, 1);
});

// =====================================================================================================================
// AC7: offline
// =====================================================================================================================

test('AC7 The offer makes no network call and starts no browser (run folder and set)', async () => {
  const run = runFolder(BUTTONS());
  const { setDir } = handSet([{ name: 'desktop', g: BUTTONS() }, { name: 'mobile', g: BUTTONS() }]);
  const calls: string[] = [];
  const thrower = (what: string) => () => {
    calls.push(what);
    throw new Error(`${what} called during the offer`);
  };
  const saved: [Record<string, unknown>, string, unknown][] = [];
  const stub = (obj: Record<string, unknown>, key: string, what: string): void => {
    saved.push([obj, key, obj[key]]);
    obj[key] = thrower(what);
  };
  stub(globalThis as unknown as Record<string, unknown>, 'fetch', 'fetch');
  for (const [mod, name] of [[http, 'http'], [https, 'https']] as const) {
    stub(mod as unknown as Record<string, unknown>, 'request', `${name}.request`);
    stub(mod as unknown as Record<string, unknown>, 'get', `${name}.get`);
  }
  stub(net as unknown as Record<string, unknown>, 'connect', 'net.connect');
  stub(net as unknown as Record<string, unknown>, 'createConnection', 'net.createConnection');
  stub(net.Socket.prototype as unknown as Record<string, unknown>, 'connect', 'net.Socket.connect');
  stub(tls as unknown as Record<string, unknown>, 'connect', 'tls.connect');
  for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) stub(childProcess as unknown as Record<string, unknown>, k, `child_process.${k}`);
  stub(chromium as unknown as Record<string, unknown>, 'launch', 'chromium.launch');
  syncBuiltinESMExports();
  const results: Ran[] = [];
  try {
    for (const target of [run, setDir]) results.push(await offer(target, [], WITH_CHECKOUT()));
  } finally {
    for (const [obj, key, v] of saved.reverse()) obj[key] = v;
    syncBuiltinESMExports();
  }
  assert.deepEqual(calls, []);
  for (const r of results) assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(join(run, MOTION_OFFER_FILE)));
});

test('AC7 A catalogue that was never fetched is a refusal that names the fetch command', async () => {
  const dir = runFolder(BUTTONS());
  const r = await offer(dir, [], { findCheckout: NO_CHECKOUT.findCheckout });
  assert.equal(r.code, 1);
  assert.match(r.err, /scripts\/env\.sh scripts\/motion-catalogue\.sh/);
  assert.equal(existsSync(join(dir, MOTION_OFFER_FILE)), false);
  assert.equal(existsSync(join(HOME, 'deps', 'motion-catalogue')), false, 'it does not try to fetch it');
});

test('AC7 A malformed catalogue or pin is a refusal (exit 1, the reader\'s message, nothing written)', async () => {
  // The pinned catalogue under ARIADNE_HOME, refused by the strict reader.
  const path = pinnedCataloguePath(PIN);
  mkdirSync(dirname(path), { recursive: true });
  try {
    for (const [text, msg] of [['{"schema": 1, "kind": "dostal-motion-catalogue"}', /catalogue\.json: version must be a semver string/], ['not json', /is not valid JSON/], ['{"schema": 2}', /unsupported schema 2/]] as const) {
      writeFileSync(path, text);
      const dir = runFolder(BUTTONS());
      const r = await offer(dir, [], { findCheckout: NO_CHECKOUT.findCheckout });
      assert.equal(r.code, 1, text);
      assert.match(r.err, msg);
      assertNoHomePath(r.err);
      assert.equal(existsSync(join(dir, MOTION_OFFER_FILE)), false);
    }
    // The real pinned path works with the vendored copy there.
    writeFileSync(path, readFileSync(CATALOGUE_FILE));
    const dir = runFolder(BUTTONS());
    assert.equal((await offer(dir, [], { findCheckout: NO_CHECKOUT.findCheckout })).code, 0);
  } finally {
    rmSync(join(HOME, 'deps', 'motion-catalogue'), { recursive: true, force: true });
  }
  // A pin the reader refuses.
  const good = JSON.parse(readFileSync(join(REPO, 'configs', 'motion-catalogue.json'), 'utf8'));
  for (const [edit, msg] of [
    [{ commit: 'abc' }, /commit must be a full 40-hex commit SHA/],
    [{ catalogue: '/abs/catalogue.json' }, /catalogue must be a relative path/],
    [{ catalogue: 'motion-kit/../catalogue.json' }, /catalogue must be a relative path/],
    [{ budget: '.git/budget.json' }, /budget must be a relative path/],
    [{ catalogue: 'catalogue.json' }, /catalogue must sit in a folder/],
    [{ tag: 7 }, /tag must be a string/],
  ] as const) {
    const pinFile = join(tmp('pin'), 'motion-catalogue.json');
    writeFileSync(pinFile, JSON.stringify({ ...good, ...edit }));
    assert.throws(() => readMotionCataloguePin(pinFile), (e: Error) => e instanceof MotionCatalogueError && msg.test(e.message));
    const dir = runFolder(BUTTONS());
    const r = await offer(dir, [], { ...NO_CHECKOUT, cataloguePinFile: pinFile });
    assert.equal(r.code, 1);
    assert.match(r.err, msg);
    assert.equal(existsSync(join(dir, MOTION_OFFER_FILE)), false);
  }
  assert.deepEqual(readMotionCataloguePin(), { ...good });
  assert.equal(pinnedCataloguePath(PIN), join(HOME, 'deps', 'motion-catalogue', PIN.commit, 'motion-kit', 'catalogue', 'dist', 'catalogue.json'));
});

// =====================================================================================================================
// Q8: motion-offer.json
// =====================================================================================================================

/** A minimal valid motion.json (Q5) for `run`. */
function q5(run: string): MotionFile {
  return {
    schema: 1, kind: 'ariadne-quality-motion', run, crawler: '0.3.1', rules_version: '0.1.0',
    stats: {
      started_at: '2026-12-22T12:00:00.000Z', updated_at: '2026-12-22T12:01:30.000Z', complete: true, sessions: 1,
      states_total: 1, states_measured: 0, probes: 0, frames: 0, settle_ms: 0, settle_capped: 0, blocked_requests: 0,
      limits: { max_states: 200, max_probes_per_state: 12, settle_cap_ms: 3000 },
    },
    probes: [], findings: [], not_reachable: [], not_measurable: [],
  } as MotionFile;
}

test('Q8 motion-offer.json has its own kind and schema and is written safely', async () => {
  const g = BUTTONS();
  const { f, dir } = await offerOn(g);
  const path = join(dir, MOTION_OFFER_FILE);
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(raw.kind, 'ariadne-motion-offer');
  assert.equal(raw.schema, 1);
  assert.equal(raw.beta, true);
  assert.deepEqual(Object.keys(raw).sort(), ['ariadneVersion', 'beta', 'catalogue', 'houseDefaults', 'kind', 'kinds', 'measured', 'perKind', 'private', 'run', 'schema', 'target'].sort());
  assert.equal(f.run, g.snapshot.id);
  assert.equal(f.target, g.snapshot.target);
  assert.equal(f.ariadneVersion, g.snapshot.ariadneVersion);
  assert.deepEqual(f.catalogue, { tag: PIN.tag, commit: PIN.commit, version: CATALOGUE.version });
  assert.equal(f.perKind, 10);
  assert.equal(f.measured, false);
  assert.deepEqual(f.houseDefaults, { present: false });
  assert.equal(f.private.status, 'skipped');
  const o = kindIn(f, 'solid-buttons').options[0];
  assert.deepEqual(Object.keys(o).sort(), ['budget', 'demo', 'id', 'liveliness', 'name', 'picked', 'preselected', 'rank', 'sees', 'spec', 'trigger'].sort());
  assert.deepEqual(Object.keys(o.rank).sort(), ['houseDefault', 'panelMean', 'pickedElsewhere']);
  assert.deepEqual(Object.keys(o.budget).sort(), ['fits', 'trips']);
  const text = readFileSync(path, 'utf8');
  assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'no timestamp');
  assert.ok(!text.includes('"css": "') || !text.includes('transition:'), 'no option code');
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir).sort(), ['graph.json', MOTION_OFFER_FILE].sort(), 'no temporary file left');
  // The writer re-parses its own output: a file its reader refuses is never written.
  const broken = structuredClone(f);
  kindIn(broken, 'solid-buttons').options[0].id = 'invented-not-in-catalogue';
  assert.throws(() => motionOfferText(broken, CATALOGUE, null), MotionOfferError);
});

test('Q8 the whole catalogue can be offered (every kind, 50 per kind) without tripping the secret check', () => {
  const f = built({ graph: BUTTONS(), kinds: KIND_IDS, perKind: 50 });
  const text = motionOfferText(f, CATALOGUE, null);
  assert.equal(parseMotionOffer(text, MOTION_OFFER_FILE, CATALOGUE).kinds.reduce((n, k) => n + k.options.length, 0), KIND_IDS.reduce((n, k) => n + Math.min(50, kindIn(f, k).available), 0));
});

test('Q8 The reader refuses another kind or schema (UnsupportedMotionOfferError, message starts with the file name)', async () => {
  const { f } = await offerOn(BUTTONS());
  for (const bad of [{ ...f, kind: 'ariadne-motion-picks' }, { ...f, schema: 2 }]) {
    assert.throws(() => parseMotionOffer(JSON.stringify(bad), 'runs/x/motion-offer.json', CATALOGUE), (e: Error) => e instanceof UnsupportedMotionOfferError && e.message.startsWith('runs/x/motion-offer.json: '));
  }
});

const solidOptions = (f: MotionOfferFile) => kindIn(f, 'solid-buttons').options;
const Q8_PROBLEMS: [string, (f: MotionOfferFile) => void, string | undefined, RegExp?][] = [
  ['a run that is not a snapshot id', (f) => { f.run = '../x'; }, undefined],
  ['a run that is not the expected snapshot id', () => {}, 'another-run'],
  ['an unknown kind id', (f) => { f.kinds[0].kind = 'sparkles'; }, undefined],
  ['an unknown option id', (f) => { kindIn(f, 'solid-buttons').options[0].id = 'invented-not-in-catalogue'; }, undefined],
  ['an option of another kind', (f) => { kindIn(f, 'solid-buttons').options[0].id = CATALOGUE.options.find((o) => o.kind === 'cards')!.id; }, undefined],
  ['a kind status outside the three', (f) => { (f.kinds[0] as { status: string }).status = 'maybe'; }, undefined],
  ['a kind listed twice', (f) => { f.kinds[1] = { ...f.kinds[0] }; }, undefined],
  ['a private entry of another source', (f) => { (kindIn(f, 'solid-buttons').private as unknown[]).push({ id: PRIVATE_ID, name: null, source: 'public', kind: 'solid-buttons', spotted: 0 }); }, undefined],
  // D24: only the user's own house defaults are preselected; a hand-edited file may not preselect anything else.
  ['an option preselected that is not a house default', (f) => { solidOptions(f)[1].preselected = true; }, undefined, /options\[1\]\.preselected must be false/],
  ['a house default that is not preselected', (f) => { f.houseDefaults.present = true; solidOptions(f)[0].rank.houseDefault = 0; }, undefined, /options\[0\]\.preselected must be true/],
  ['a house default when there is no house-defaults file', (f) => { const o = solidOptions(f)[0]; o.rank.houseDefault = 0; o.preselected = true; }, undefined, /options\[0\]\.rank\.houseDefault must be null when houseDefaults\.present is false/],
  ['more options than perKind', (f) => { f.perKind = solidOptions(f).length - 1; }, undefined, /options holds \d+ options, more than perKind/],
  ['more options than available', (f) => { kindIn(f, 'solid-buttons').available = solidOptions(f).length - 1; }, undefined, /options holds \d+ options, more than available/],
];

for (const [problem, edit, expectedRun, field] of Q8_PROBLEMS) {
  test(`Q8 The reader refuses a file that breaks a rule: ${problem}`, async () => {
    const { f } = await offerOn(BUTTONS());
    const bad = structuredClone(f);
    edit(bad);
    assert.throws(() => parseMotionOffer(JSON.stringify(bad), 'runs/x/motion-offer.json', CATALOGUE, expectedRun), (e: Error) => e instanceof MotionOfferError && !(e instanceof UnsupportedMotionOfferError) && e.message.startsWith('runs/x/motion-offer.json: ') && (!field || field.test(e.message)));
  });
}

test('Q8 An absent motion-offer.json reads as none; a present one reads back', async () => {
  assert.equal(readMotionOffer(tmp('q8-none'), CATALOGUE), null);
  const { f, dir } = await offerOn(BUTTONS());
  assert.deepEqual(readMotionOffer(dir, CATALOGUE, f.run), f);
});

test('Q8 motion.json is shown when present (measured true); without it measured is false', async () => {
  const g = BUTTONS();
  const { f } = await offerOn(g, [], NO_CHECKOUT, (d) => writeMotionFile(d, q5(g.snapshot.id)));
  assert.equal(f.measured, true);
  assert.equal((await offerOn(g)).f.measured, false);
});

// =====================================================================================================================
// Sets and the CLI
// =====================================================================================================================

const SET_ID = 'demo-signed-out-set-20261230T000000Z';

/** A crawl set under a fresh runs root: members with a graph get graph.json; `g: null` is a member with no graph.json yet. */
function handSet(members: { name: string; g: Graph | null }[]): { root: string; setDir: string; runDirs: string[] } {
  const root = join(tmp('runs'), 'runs');
  const snap = (name: string) => `demo-signed-out-${name}-20261230T000000Z`;
  const runDirs: string[] = [];
  for (const m of members) {
    const d = join(root, snap(m.name));
    mkdirSync(d, { recursive: true });
    runDirs.push(d);
    if (m.g) writeFileSync(join(d, 'graph.json'), JSON.stringify({ ...m.g, snapshot: { ...m.g.snapshot, id: snap(m.name), crawlSet: SET_ID } }));
  }
  const setDir = join(root, 'sets', SET_ID);
  mkdirSync(setDir, { recursive: true });
  writeFileSync(join(setDir, 'set.json'), JSON.stringify({
    setVersion: 1, id: SET_ID, target: 'demo', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64), createdAt: '2026-12-30T00:00:00.000Z',
    viewports: members.map((m) => ({ name: m.name, width: 1280, height: 800, class: 'desktop', source: 'preset' })),
    members: members.map((m) => ({ viewportName: m.name, snapshotId: snap(m.name), runDir: '/nonexistent/elsewhere', status: m.g ? 'complete' : 'interrupted' })),
    status: 'complete', breakpoints: null,
  }, null, 2));
  return { root, setDir, runDirs };
}

test('set: A set with several members gets one offer per member; a member without graph.json is skipped', async () => {
  const { root, setDir, runDirs } = handSet([{ name: 'desktop', g: BUTTONS() }, { name: 'tablet', g: null }, { name: 'mobile', g: one([link('Docs')]) }]);
  for (const arg of [setDir, SET_ID]) {
    for (const d of runDirs) rmSync(join(d, MOTION_OFFER_FILE), { force: true });
    process.env.ARIADNE_RUNS = root;
    let r: Ran;
    try {
      r = await offer(arg);
    } finally {
      delete process.env.ARIADNE_RUNS;
    }
    assert.equal(r.code, 0, r.err);
    assert.ok(existsSync(join(runDirs[0], MOTION_OFFER_FILE)));
    assert.ok(!existsSync(join(runDirs[1], MOTION_OFFER_FILE)));
    assert.ok(existsSync(join(runDirs[2], MOTION_OFFER_FILE)));
    assert.match(r.err, /skipped tablet: no graph\.json yet/);
    assert.equal(readOffer(runDirs[0]).run, 'demo-signed-out-desktop-20261230T000000Z');
    assert.equal(kindIn(readOffer(runDirs[2]), 'text-links').status, 'detected');
    assert.equal(r.out.split('\n').filter((l) => l.includes(MOTION_OFFER_FILE)).length, 2);
  }
  const empty = handSet([{ name: 'desktop', g: null }, { name: 'mobile', g: null }]);
  const r = await offer(empty.setDir);
  assert.equal(r.code, 1);
  for (const d of empty.runDirs) assert.deepEqual(readdirSync(d), []);
});

test('set: Every member is checked before any is written; a write that fails exits 1 and names the file', async () => {
  // A refusal on the second member writes nothing, not even the first member's file.
  const refused = handSet([{ name: 'desktop', g: BUTTONS() }, { name: 'mobile', g: one([btn('Key sk-ant-api03-abcdefghijklmnop')]) }]);
  const r = await offer(refused.setDir);
  assert.equal(r.code, 1);
  assert.match(r.err, /motion offer refused: .*would hold an Anthropic API key; nothing written/);
  for (const d of refused.runDirs) assert.equal(existsSync(join(d, MOTION_OFFER_FILE)), false, d);
  // A write that fails (here the second member's motion-offer.json is a folder) is exit 1, not a thrown error: the
  // message names the file and what was already written.
  const blocked = handSet([{ name: 'desktop', g: BUTTONS() }, { name: 'mobile', g: one([link('Docs')]) }]);
  const obstacle = join(blocked.runDirs[1], MOTION_OFFER_FILE);
  mkdirSync(obstacle);
  const w = await offer(blocked.setDir);
  assert.equal(w.code, 1, w.err);
  assert.ok(w.err.includes(`motion offer failed: could not write ${obstacle}: `), w.err);
  assert.ok(w.err.endsWith(`already written: ${join(blocked.runDirs[0], MOTION_OFFER_FILE)}`), w.err);
  assert.equal(readOffer(blocked.runDirs[0]).run, 'demo-signed-out-desktop-20261230T000000Z');
  assert.ok(statSync(obstacle).isDirectory());
  assert.deepEqual(readdirSync(blocked.runDirs[1]).sort(), ['graph.json', MOTION_OFFER_FILE].sort(), 'no temporary file left');
  assert.doesNotMatch(w.out, /motion offer \(beta\)/, 'no member line after a failed write');
});

test('cli: The command is labelled beta and has its own usage; an unknown subcommand is a usage error', async () => {
  const help = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'help', 'motion'], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /^Usage:\n {2}ariadne motion offer <run-dir\|set-dir\|set-id> \[--kinds k1,k2\] \[--per-kind N\]/);
  assert.match(help.stdout, /\(beta, D24/);
  assert.deepEqual([...new Set([...help.stdout.matchAll(/^ {2}ariadne (\S+)/gm)].map((m) => m[1]))], ['motion']);
  for (const argv of [['bogus'], [], ['panel', 'x']]) {
    const r = await captured(() => motionCommand(argv));
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.err, /^Usage:\n {2}ariadne motion offer /);
  }
  // Each member's printed line names the detected kinds, the ask-the-person kinds, the private status and the path.
  const { r, dir } = await offerOn(BUTTONS());
  const line = r.out.split('\n').find((l) => l.includes(MOTION_OFFER_FILE))!;
  assert.match(line, /motion offer \(beta\): detected solid-buttons, outline-buttons, page-changes; ask the person: cards, /);
  assert.match(line, /; private skipped; /);
  assert.ok(line.endsWith(join(dir, MOTION_OFFER_FILE)));
  assert.equal((await offer(dir, ['extra'])).code, 2, 'two positionals');
  assert.equal((await captured(() => offerCommand([], NO_CHECKOUT))).code, 2);
});

// =====================================================================================================================
// Boundaries
// =====================================================================================================================

function tree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(root, p)] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  if (existsSync(root)) walk(root);
  return out;
}

test('boundary: The offer reads and writes only its own file', async () => {
  const g = BUTTONS();
  const dir = runFolder(g);
  writeContrast(dir, { [S(1)]: { light: ok([['Delete', 4.5]]) } });
  threeSpotted(dir, g);
  writeMotionFile(dir, q5(g.snapshot.id));
  for (const f of ['findings.json', 'triage.json', 'scores.json']) writeFileSync(join(dir, f), '{}');
  const before = tree(dir);
  const homeBefore = tree(HOME);
  const r = await offer(dir, [], WITH_CHECKOUT());
  assert.equal(r.code, 0, r.err);
  const after = tree(dir);
  assert.deepEqual(Object.keys(after).filter((k) => !(k in before)), [MOTION_OFFER_FILE], 'only motion-offer.json is created');
  for (const [k, v] of Object.entries(before)) assert.equal(after[k], v, `${k} is unchanged`);
  assert.deepEqual(tree(HOME), homeBefore, 'no preferences file and no house-defaults.yaml is written');
});

test('boundary privacy: Private text never reaches the files this story adds', () => {
  const files = ['src/motion/offer.ts', 'src/motion/kinds.ts', 'src/motion/picks.ts', 'src/motion/house-defaults.ts', 'src/motion/cli.ts', 'src/motion/usage.ts', 'test/motion-offer.test.ts', 'docs/motion-offer.md']
    .filter((f) => existsSync(join(REPO, f)));
  // The sha256 of a private entry's name, lower-cased; the name itself is never written here. Every run of one to four
  // words in each file (lower-cased, split on anything but a-z, 0-9 and -) is hashed and compared with it.
  const PRIVATE_NAME_SHA256 = '45bc95640825d74388274c0c4176bae7e9571552ae47ca12e84dd5828a0cab38';
  const holdsPrivateName = (text: string): boolean => {
    const words = text.toLowerCase().match(/[a-z0-9-]+/g) ?? [];
    for (let i = 0; i < words.length; i++) {
      for (let n = 1; n <= 4 && i + n <= words.length; n++) {
        if (createHash('sha256').update(words.slice(i, i + n).join(' ')).digest('hex') === PRIVATE_NAME_SHA256) return true;
      }
    }
    return false;
  };
  for (const f of files) {
    const text = readFileSync(join(REPO, f), 'utf8');
    assert.ok(!holdsPrivateName(text), `${f} holds a private entry's name`);
    assert.doesNotMatch(text, /packages\/motion-transitions\/src\//, `${f} names a private source path`);
    assert.doesNotMatch(text, /dostal-tools-internal\/(?:packages|scripts|src)\//, `${f} names a private source path`);
  }
});
