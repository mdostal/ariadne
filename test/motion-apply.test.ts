// Story motion-picks-apply (D24, motion grading, beta): `ariadne motion apply <motion-picks.json> --out <dir>` and
// `ariadne motion apply --check <url> --patch <dir>`. The @node scenarios of
// .pHive/epics/motion-grading/specs/motion-picks-apply.feature, each test named after its scenario id:
//   AC1  the six patch files, refusals, --out safety              (describe "AC1 patch contents")
//   AC2  a private pick: its import line and class names only     (describe "AC2 private pick"; the fake checkout has
//        invented names only; AC2.7 scans against the real package only when ARIADNE_DOSTAL_TOOLS_DIR is set)
//   AC3  the guard copy's named preferences                       (describe "AC3 guard copy"; the drift test is in
//        test/motion-guard-copy.test.ts)
//   AC4  --check on the fixture hook page (D-E), headless Chromium, the negative controls and the story metric
//        motion.apply.accessibility_findings_after (AC4.3 prints and asserts it)
//   DOCS usage, docs and notice
// Synthetic runs only: buildOffer + writeMotionOffer on a chart-helpers graph, the vendored catalogue seeded into a
// temp ARIADNE_HOME. No crawl, no network, no private code (the fake package is made here, in a temp folder).
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { motionCommand } from '../src/motion/cli.ts';
import { MOTION_USAGE } from '../src/motion/usage.ts';
import { MOTION_CATALOGUE_FETCH, parseMotionCatalogue, readMotionCataloguePin, type MotionCatalogue, type MotionOption } from '../src/motion/catalogue.ts';
import { buildOffer, motionOfferText, writeMotionOffer, type PrivateSource } from '../src/motion/offer.ts';
import { MOTION_OFFER_FILE, type MotionOfferFile } from '../src/motion/offer-file.ts';
import { MOTION_PICKS_FILE, publicPick, writeMotionPicks, type MotionPick, type MotionPicksFile } from '../src/motion/picks.ts';
import { PATCH_FILES, PRIVATE_IMPORT_LINE, privateClassNames, type ApplyDeps, type ClassMapFile } from '../src/motion/apply.ts';
import type { ApplyCheckDeps, ApplyCheckReport } from '../src/motion/apply-check.ts';
import { NEVER_ALLOWED_TEXTS, runGuard, type MotionPreference } from '../src/motion/guard-copy.ts';
import { MOTION_KIND, motionProbeId, writeMotionFile, type MotionFile, type MotionMeasures } from '../src/motion/contract.ts';
import { findCheckout, loadMotion, readPin } from '../src/judge/dostal-tools.ts';
import { openProbePage } from '../src/crawl/probe-browser.ts';
import { ctl, graph, state } from './chart-helpers.ts';
import { MOTION_FIXTURE, seedPinnedCatalogue } from './helpers/motion-catalogue-home.ts';
import { MOTION_APPLY_PATH, startFixture, type Fixture, type MotionPatchOption } from './fixtures/server.ts';
import { MOTION_LAB } from './fixtures/pages/v2-motion.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CATALOGUE: MotionCatalogue = parseMotionCatalogue(readFileSync(MOTION_FIXTURE.catalogue, 'utf8'), MOTION_FIXTURE.catalogue);
const PIN = readMotionCataloguePin();
const ID = 'snap-1';
const STATE = '0000000000000001';
const DATE = '2026-12-30';
const BUTTON_KEY = 'button|Book a call|0';
const KINDS = ['solid-buttons', 'outline-buttons', 'cards', 'images-viewer', 'rows-lists', 'form-feedback', 'text-links', 'page-changes'];
const HOLD = { id: 'invented-hold', kind: 'solid-buttons', name: 'Invented hold' };
/** The real private checkout, when the caller gave one (AC2.7, DOCS.2); every other test runs without it. */
const REAL_PRIVATE = process.env.ARIADNE_DOSTAL_TOOLS_DIR;

const made: string[] = [];
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), `ariadne-motion-apply-${p}-`));
  made.push(d);
  return d;
};
const saved = { home: process.env.ARIADNE_HOME, runs: process.env.ARIADNE_RUNS, tools: process.env.ARIADNE_DOSTAL_TOOLS_DIR };
let HOME = '';
let RUNS = '';
let RUN = '';
let SCRATCH = '';
let KIT = '';
let OFFER: MotionOfferFile;

/** Stubs for the kit names two catalogue options import: the fixture kit is synthetic and has only two functions. */
const KIT_STUBS = `
/** Test stub (made up for this test HOME only). */
export function dragLift(el) { return () => el; }
/** Test stub (made up for this test HOME only). */
export function checkmark(el) { return el; }
/** Test stub (made up for this test HOME only). */
export function drawCheck(el) { return el; }
`;

interface WorldOptions {
  private?: { id: string; kind: string; name: string | null }[];
  catalogue?: MotionCatalogue;
}

/** A fresh HOME, RUNS, run snap-1 with a role=button control (solid-buttons has a "button" sample) and its offer. */
function world(o: WorldOptions = {}): void {
  HOME = tmp('home');
  RUNS = tmp('runs');
  SCRATCH = tmp('scratch');
  process.env.ARIADNE_HOME = HOME;
  process.env.ARIADNE_RUNS = RUNS;
  delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
  const seeded = seedPinnedCatalogue(HOME);
  KIT = join(seeded.dist, 'motion-kit.js');
  writeFileSync(KIT, `${readFileSync(KIT, 'utf8').trimEnd()}\n${KIT_STUBS}`);
  RUN = join(RUNS, ID);
  mkdirSync(RUN, { recursive: true });
  const g = graph([state(STATE, {
    route: '/', controls: [ctl({ name: 'Book a call', key: BUTTON_KEY, selector: { css: 'button' } as unknown as ReturnType<typeof ctl>['selector'] })],
  })], [], ID);
  writeFileSync(join(RUN, 'graph.json'), JSON.stringify(g));
  const cat = o.catalogue ?? CATALOGUE;
  const priv: PrivateSource = o.private ? { status: 'merged', pinned: true, entries: o.private } : { status: 'skipped', reason: 'no private checkout' };
  OFFER = buildOffer({
    graph: g, contrast: null, threshold: 3, judge: null, judgeMissing: 'absent', catalogue: cat, pin: PIN, houseDefaults: null, measured: false,
    perKind: 50, kinds: KINDS, private: priv, address: null,
  }).file;
  writeMotionOffer(RUN, motionOfferText(OFFER, cat, null));
}

before(() => {
  delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
});
beforeEach(() => world());
after(() => {
  for (const [k, v] of [['ARIADNE_HOME', saved.home], ['ARIADNE_RUNS', saved.runs], ['ARIADNE_DOSTAL_TOOLS_DIR', saved.tools]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ---------- picks, runs and the patch ----------

interface P {
  kind: string;
  option: string;
  source?: 'public' | 'private';
  pickedBy?: MotionPick['pickedBy'];
  date?: string;
  note?: string | null;
}
const AC1: P[] = [
  { kind: 'solid-buttons', option: 'h-solid-lift' },
  { kind: 'cards', option: 'h-cards-lift' },
  { kind: 'images-viewer', option: 'h-viewer-settle' },
];

function picksFile(ps: P[], cat: MotionCatalogue = CATALOGUE, ratings: MotionPicksFile['ratings'] = []): MotionPicksFile {
  return {
    schema: 1, kind: 'ariadne-motion-picks', run: ID, catalogue: { commit: PIN.commit },
    picks: ps.map((p): MotionPick => {
      const base = { kind: p.kind, option: p.option, myDefault: false, note: p.note ?? null, pickedBy: p.pickedBy ?? 'owner', date: p.date ?? DATE };
      return p.source === 'private' ? { ...base, source: 'private', outsideBudget: true, trips: [] } : publicPick(cat, base);
    }),
    ratings,
  };
}

/** Writes motion-picks.json beside the offer with the picks writer; returns its path. */
function writePicks(ps: P[], cat: MotionCatalogue = CATALOGUE, ratings: MotionPicksFile['ratings'] = []): string {
  writeMotionPicks(RUN, picksFile(ps, cat, ratings), cat);
  return join(RUN, MOTION_PICKS_FILE);
}

interface Ran {
  code: number;
  out: string;
  err: string;
}
type Deps = ApplyDeps & ApplyCheckDeps;

async function cli(args: string[], deps: Deps = {}): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const log = console.log;
  const error = console.error;
  console.log = (...a: unknown[]) => { out.push(a.join(' ')); };
  console.error = (...a: unknown[]) => { err.push(a.join(' ')); };
  try {
    const code = await motionCommand(['apply', ...args], deps);
    return { code, out: out.join('\n'), err: err.join('\n') };
  } finally {
    console.log = log;
    console.error = error;
  }
}

/** Every guard copy any test here wrote (AC3.6 reads them all). */
const GUARD_COPIES: string[] = [];

function readPatch(dir: string): Record<string, string> {
  const files = Object.fromEntries(PATCH_FILES.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
  GUARD_COPIES.push(files['motion-guard.test.mjs']);
  return files;
}

let patchCount = 0;
/** apply with these picks; asserts exit 0 and returns the patch. */
async function applied(ps: P[], maps: string[] = [], o: { cat?: MotionCatalogue; deps?: Deps; out?: string } = {}): Promise<{ out: string; files: Record<string, string>; ran: Ran; map: ClassMapFile }> {
  const picks = writePicks(ps, o.cat);
  const out = o.out ?? join(SCRATCH, `patch-${++patchCount}`);
  const ran = await cli([picks, '--out', out, ...maps.flatMap((m) => ['--map', m])], { ...(o.cat ? { loadCatalogue: () => o.cat! } : {}), ...o.deps });
  assert.equal(ran.code, 0, `apply exits 0: ${ran.err}`);
  const files = readPatch(out);
  return { out, files, ran, map: JSON.parse(files['class-map.json']) as ClassMapFile };
}

const homeFree = (s: string) => {
  for (const p of [HOME, RUNS, SCRATCH, tmpdir(), process.env.HOME ?? '/nonexistent-home']) assert.ok(!s.includes(p), `names no home or temp path: ${s.slice(0, 300)}`);
};

/** The guard copy's MOTION_PREFERENCES, evaluated (an array literal with regular expressions; nothing else of the file runs). */
function prefsOf(guard: string): MotionPreference[] {
  const m = guard.match(/export const MOTION_PREFERENCES = (\[\]|\[\n[\s\S]*?\n\]);/);
  assert.ok(m, 'the guard copy has MOTION_PREFERENCES');
  return runInNewContext(`(${m![1]})`) as MotionPreference[];
}

/** The environment for a plain `node --test` child: no parent test context. */
function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

/** Runs `node --test motion-guard.test.mjs` in a copy of the patch folder (no package.json, no node_modules). */
function guardRun(patchDir: string, edit?: (dir: string) => void): { code: number; output: string } {
  const copy = tmp('guard');
  for (const f of PATCH_FILES) cpSync(join(patchDir, f), join(copy, f));
  edit?.(copy);
  const r = spawnSync(process.execPath, ['--test', 'motion-guard.test.mjs'], { cwd: copy, env: childEnv(), encoding: 'utf8', timeout: 60_000 });
  return { code: r.status ?? -1, output: `${r.stdout}\n${r.stderr}` };
}

/** The CSS of one pick in motion.css: from its "/* kind: id *\/" comment to the next pick's. */
function pickCss(css: string, kind: string, id: string): string {
  const at = css.indexOf(`/* ${kind}: ${id} */\n`);
  assert.ok(at >= 0, `motion.css has ${kind}: ${id}`);
  const rest = css.slice(at + `/* ${kind}: ${id} */\n`.length);
  const next = rest.search(/\n\/\* [a-z0-9-]+: [a-z0-9-]+ \*\/\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

/** use.css without its top-level :root block. */
const withoutRoot = (css: string) => css.replace(/^:root\s*\{[^}]*\}\n?/m, '').replace(/^\s*\n/, '');

/** `css` with every top-level @media (prefers-reduced-motion) block and html[data-motion="reduce"] rule taken out (comments out first). */
function stripReduce(css: string): string {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let out = '';
  let depth = 0;
  let from = 0;
  let preludeAt = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      if (depth === 0) preludeAt = from;
      depth++;
    } else if (text[i] === '}') {
      depth--;
      if (depth === 0) {
        const chunk = text.slice(preludeAt, i + 1);
        const prelude = chunk.slice(0, chunk.indexOf('{')).trim();
        if (!/prefers-reduced-motion/.test(prelude) && !/^html\[data-motion="reduce"\]/.test(prelude)) out += chunk;
        from = i + 1;
      }
    }
  }
  return out;
}

const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
function shaTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(dir)) return out;
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p)] = e.isFile() ? sha(p) : 'other';
    }
  };
  walk(dir);
  return out;
}

const clone = (c: MotionCatalogue): MotionCatalogue => structuredClone(c);
const optionOf = (id: string, cat: MotionCatalogue = CATALOGUE): MotionOption => {
  const o = cat.options.find((x) => x.id === id);
  assert.ok(o, `${id} is in the catalogue`);
  return o!;
};
/** A catalogue with one more option, made from `base` with these changes (injected through ApplyDeps.loadCatalogue). */
function withOption(baseId: string, over: Partial<MotionOption>): MotionCatalogue {
  const cat = clone(CATALOGUE);
  cat.options.push({ ...structuredClone(optionOf(baseId)), alsoFits: [], history: [], ...over });
  return cat;
}

// ---------- the fake private checkout (invented names only) ----------

interface FakeEntry {
  id: string;
  catalogueKind: string;
  name: string;
  implementation: { package: string; css?: string; vanilla?: string; react?: string };
  [k: string]: unknown;
}
const FAKE_HOLD: FakeEntry = {
  id: 'invented-hold', catalogueKind: 'solid-buttons', name: 'Invented hold',
  summary: 'planted-private-9c1e summary', when: 'planted-private-9c1e when', whenNot: 'planted-private-9c1e whenNot',
  tokens: ['planted-private-9c1e'], sources: [{ url: 'https://invented.test/planted-private-9c1e' }],
  implementation: { package: '@dostal/motion-transitions', css: '.inv-hold', vanilla: 'inventedHoldFn', react: 'InventedHold' },
};
const FAKE_CSS = '.inv-hold { transition: inv-planted-prop 1ms }\n';
const FAKE_INDEX = `export { CATALOG } from './catalog.js';
export const fromAriadneGraph = (g) => ({ invented: g });
export function auditMotion() { return { schema: 1, kind: 'invented-audit', screens: [], ranked: [] }; }
export function inventedHoldFn(el) { el.style.transition = 'inv-planted-prop 1ms'; return el; }
export const InventedHold = () => null;
`;

/** A made-up built @dostal/motion-transitions checkout in a temp folder: `built: false` leaves dist/ out. */
function fakePrivate(entries: FakeEntry[] = [FAKE_HOLD], built = true): string {
  const dir = tmp('private');
  const pkg = join(dir, readPin().motion);
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@dostal/motion-transitions', version: '0.0.0-invented', type: 'module' }));
  if (built) {
    mkdirSync(join(pkg, 'dist'));
    writeFileSync(join(pkg, 'dist', 'catalog.js'), `export const VERSION = '0.0.0-invented';\nexport const DETECTORS_VERSION = '0.0.0';\nexport const CATALOG = ${JSON.stringify(entries)};\n`);
    writeFileSync(join(pkg, 'dist', 'index.js'), FAKE_INDEX);
    writeFileSync(join(pkg, 'dist', 'motion-transitions.css'), FAKE_CSS);
  }
  return dir;
}

async function withPrivate<T>(dir: string | undefined, fn: () => Promise<T>): Promise<T> {
  if (dir === undefined) delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
  else process.env.ARIADNE_DOSTAL_TOOLS_DIR = dir;
  try {
    return await fn();
  } finally {
    delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
  }
}

/** The import line as a file holds it: as is, or JSON-escaped (class-map.json). */
const hasImport = (text: string) => text.includes(PRIVATE_IMPORT_LINE) || text.includes(JSON.stringify(PRIVATE_IMPORT_LINE).slice(1, -1));

/** Fake package text that must never reach a patch (AC2.2). */
const FAKE_SECRETS = ['inv-planted-prop', 'inventedHoldFn', 'InventedHold', 'planted-private-9c1e', 'transition: inv'];

// ================================================================ AC1
describe('AC1 patch contents', () => {
  test('AC1.1 The AC1 picks give exactly the six patch files, private on disk', async () => {
    const out = join(SCRATCH, 'patch-1');
    const ran = await cli([writePicks(AC1), '--out', out, '--map', 'cards=.card']);
    assert.equal(ran.code, 0, ran.err);
    assert.deepEqual(readdirSync(out).sort(), [...PATCH_FILES].sort());
    for (const f of readdirSync(out)) assert.ok(lstatSync(join(out, f)).isFile(), `${f} is a plain file`);
    assert.equal(statSync(out).mode & 0o777, 0o700);
    for (const f of PATCH_FILES) assert.equal(statSync(join(out, f)).mode & 0o777, 0o600, f);
    for (const f of PATCH_FILES) assert.ok(ran.out.includes(f), `stdout names ${f}`);
    assert.match(ran.out, /for a person to apply/);
    homeFree(ran.out);
    homeFree(ran.err);
  });

  test('AC1.2 motion.css holds the licence header, one :root block and each public pick\'s CSS verbatim', async () => {
    const { files } = await applied(AC1, ['cards=.card']);
    const css = files['motion.css'];
    const head = css.slice(0, css.indexOf('*/'));
    assert.ok(css.startsWith('/*'));
    for (const s of ['MIT', 'dostal-tools motion catalogue', 'motion-catalogue-v1', 'f394dc9760dd8b1c6d5a2bbcb40905fbf4a4b76d', '(c) 2026 Mathew Dostal']) {
      assert.ok(head.toLowerCase().includes(s.toLowerCase()), `the header names ${s}`);
    }
    assert.equal(css.match(/^:root\s*\{/gm)?.length, 1, 'one :root block');
    const root = css.match(/^:root\s*\{([^}]*)\}/m)![1];
    const vars = new Set(AC1.flatMap((p) => [...(optionOf(p.option).use.css.match(/^:root\s*\{([^}]*)\}/m)?.[1] ?? '').matchAll(/(--mk-[\w-]+)\s*:/g)].map((m) => m[1])));
    for (const v of vars) assert.equal(root.split(`${v}:`).length - 1, 1, `${v} once`);
    for (const p of AC1) assert.ok(css.includes(`/* ${p.kind}: ${p.option} */\n${withoutRoot(optionOf(p.option).use.css).trimEnd()}\n`), `${p.option} verbatim`);
    for (const o of CATALOGUE.options) {
      if (AC1.some((p) => p.option === o.id) || !o.use.css.trim()) continue;
      const first = withoutRoot(o.use.css).split('\n').find((l) => /^\.[\w-]+.*\{$/.test(l) && !AC1.some((p) => optionOf(p.option).use.css.includes(l)));
      if (first) assert.ok(!css.includes(`\n${first}\n`), `no rule of ${o.id}`);
    }
  });

  test('AC1.3 Two picks that give one --mk-* variable different values are refused', async () => {
    const cat = clone(CATALOGUE);
    const o = cat.options.find((x) => x.id === 'h-cards-lift')!;
    o.use.css = o.use.css.replace(/--mk-ease-out:[^;]*;/, '--mk-ease-out: ease-out;');
    const out = join(SCRATCH, 'p');
    const ran = await cli([writePicks(AC1.slice(0, 2), cat), '--out', out, '--map', 'cards=.card'], { loadCatalogue: () => cat });
    assert.equal(ran.code, 1);
    for (const s of ['h-solid-lift', 'h-cards-lift', '--mk-ease-out']) assert.ok(ran.err.includes(s), s);
    assert.ok(!existsSync(out));
  });

  test('AC1.4 motion.js is one self-contained ES module that parses', async () => {
    const { files } = await applied(AC1, ['cards=.card']);
    const js = files['motion.js'];
    const header = files['motion.css'].slice(0, files['motion.css'].indexOf('*/') + 2);
    assert.ok(js.startsWith(header), 'the same licence header');
    assert.ok(js.includes('// CSS only: add the class to a solid button.'), 'h-solid-lift comment kept');
    assert.ok(js.includes('// CSS only: add the class to a card that is a link.'), 'h-cards-lift comment kept');
    const at = js.indexOf('// images-viewer: h-viewer-settle\n{\n');
    assert.ok(at > 0, 'h-viewer-settle in its own block');
    assert.ok(js.slice(at).includes("const dlg = Object.assign(document.createElement('dialog')"));
    assert.ok(!/^\s*(import|export)\b/m.test(js), 'no import or export statement');
    const dir = tmp('js');
    writeFileSync(join(dir, 'motion.mjs'), js);
    assert.equal(spawnSync(process.execPath, ['--check', join(dir, 'motion.mjs')], { env: childEnv() }).status, 0, 'node --check');
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(`file://${join(dir, 'motion.mjs')}`)}); console.log('imported');`], { env: childEnv(), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /imported/);
  });

  test('AC1.5 A pick whose script imports ./motion-kit.js gets motion-kit.js inlined once', async () => {
    const ps: P[] = [{ kind: 'rows-lists', option: 'kit-drag-lift' }, { kind: 'form-feedback', option: 'kit-checkmark-draw' }];
    const { files } = await applied(ps);
    const js = files['motion.js'];
    const kit = readFileSync(KIT, 'utf8').replace(/^(\s*)export\s+/gm, '$1').trimEnd();
    assert.equal(js.split(kit).length - 1, 1, 'the kit once, exports removed');
    const kitAt = js.indexOf(kit);
    for (const p of ps) {
      const at = js.indexOf(`// ${p.kind}: ${p.option}\n{\n`);
      assert.ok(at > 0, `${p.option} in its own block`);
      assert.ok(at > kitAt, `${p.option}'s block comes after the inlined kit`);
      // Each named import is a top-level declaration of the inlined kit, so the block's free name is bound to it.
      const names = [...(optionOf(p.option).use.js ?? '').matchAll(/^\s*import\s*\{([^}]*)\}\s*from\s*'\.\/motion-kit\.js'/gm)].flatMap((m) => m[1].split(',').map((x) => x.trim()).filter(Boolean));
      assert.ok(names.length > 0, `${p.option} imports from the kit`);
      for (const n of names) assert.match(js.slice(0, at), new RegExp(`^(?:async\\s+)?(?:function\\*?|const|let|class)\\s+${n}\\b`, 'm'), `${p.option}: ${n} is declared by the inlined kit`);
    }
    assert.ok(!/^\s*(import|export)\b/m.test(js), 'no import or export statement');
    const dir = tmp('js');
    writeFileSync(join(dir, 'motion.mjs'), js);
    assert.equal(spawnSync(process.execPath, ['--check', join(dir, 'motion.mjs')], { env: childEnv() }).status, 0);
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(`file://${join(dir, 'motion.mjs')}`)})`], { env: childEnv(), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  });

  test('AC1.5 A pick whose script imports ./motion-kit.js gets motion-kit.js inlined once: an aliased named import is bound to the inlined name', async () => {
    const base = optionOf('kit-drag-lift');
    const aliased = base.use.js!.replace("import { dragLift } from './motion-kit.js';", "import { dragLift as lift } from './motion-kit.js';").replace(/\bdragLift\(/g, 'lift(');
    assert.notEqual(aliased, base.use.js, 'the alias changed the script');
    const cat = withOption('kit-drag-lift', { id: 'invented-alias', name: 'Invented alias', use: { css: base.use.css, js: aliased } });
    const { files } = await applied([{ kind: 'rows-lists', option: 'invented-alias' }], [], { cat });
    const js = files['motion.js'];
    const at = js.indexOf('// rows-lists: invented-alias\n{\n');
    assert.ok(at > 0, 'invented-alias in its own block');
    assert.ok(js.slice(at).startsWith('// rows-lists: invented-alias\n{\nconst lift = dragLift;\n'), js.slice(at, at + 200));
    assert.ok(!/^\s*(import|export)\b/m.test(js), 'no import or export statement');
    const dir = tmp('js');
    writeFileSync(join(dir, 'motion.mjs'), js);
    assert.equal(spawnSync(process.execPath, ['--check', join(dir, 'motion.mjs')], { env: childEnv() }).status, 0);
  });

  for (const form of [
    "import kit from './motion-kit.js';",
    "import * as kit from './motion-kit.js';",
    "import { spring } from './other.js';",
    "const kit = await import('./motion-kit.js');",
    "import './motion-kit.js';",
  ]) {
    test(`AC1.6 An import form the generator cannot rewrite is refused, never written broken: ${form}`, async () => {
      const cat = withOption('h-solid-lift', { id: 'invented-esm', name: 'Invented esm', use: { css: optionOf('h-solid-lift').use.css, js: `${form}\nkit;\n` } });
      const out = join(SCRATCH, 'p');
      const ran = await cli([writePicks([{ kind: 'solid-buttons', option: 'invented-esm' }], cat), '--out', out], { loadCatalogue: () => cat });
      assert.equal(ran.code, 1, ran.err);
      assert.match(ran.err, /invented-esm/);
      assert.match(ran.err, /import form cannot be bundled/);
      assert.ok(!existsSync(out));
    });
  }

  test('AC1.7 class-map.json maps each pick to its hooks, selectors and spec', async () => {
    const { map } = await applied(AC1, ['cards=.card']);
    assert.equal(map.entries.length, 3);
    assert.deepEqual(map.entries.map((e) => e.option), AC1.map((p) => p.option));
    const [solid, cards, viewer] = map.entries;
    const samples = OFFER.kinds.find((k) => k.kind === 'solid-buttons')!.samples;
    assert.ok(samples.length > 0 && samples[0].css === 'button');
    assert.deepEqual({ ...solid, classes: undefined }, {
      kind: 'solid-buttons', option: 'h-solid-lift', source: 'public', name: optionOf('h-solid-lift').name, hooks: [{ type: 'class', value: 'hs-lift' }],
      classes: undefined, selectors: samples.map((s) => ({ css: s.css, key: s.key, state: s.state })), placement: null,
      spec: optionOf('h-solid-lift').spec, trigger: ['hover', 'focus', 'press'],
    });
    assert.deepEqual(solid.spec, { durationMs: 160, easing: optionOf('h-solid-lift').spec.easing, travelPx: 2, scale: [0.98, 1], properties: ['transform', 'box-shadow'] });
    assert.deepEqual(cards.hooks, [{ type: 'class', value: 'hc-lift' }]);
    assert.deepEqual(cards.selectors, [{ css: '.card', key: null, state: null }]);
    assert.equal(cards.placement, null);
    assert.equal(cards.spec!.durationMs, 180);
    assert.deepEqual(viewer.hooks, [{ type: 'attribute', value: 'data-imv=settle' }]);
    assert.deepEqual(viewer.classes, ['imv-settle']);
    assert.deepEqual(viewer.selectors, []);
    assert.equal(viewer.spec!.durationMs, 200);
    assert.match(viewer.placement!, /data-imv="settle"/);
    for (const e of map.entries) assert.ok(!('import' in e), `${e.option} has no import`);
  });

  test('AC1.8 --map replaces the offer\'s samples for that kind only', async () => {
    const { map } = await applied(AC1, ['solid-buttons=.btn-buy', 'cards=.card']);
    assert.deepEqual(map.entries[0].selectors, [{ css: '.btn-buy', key: null, state: null }]);
    assert.deepEqual(map.entries[2].selectors, []);
    assert.ok(map.entries[2].placement);
  });

  for (const [why, maps] of [
    ['no "="', ['cards']],
    ['no kind', ['=.card']],
    ['not a catalogue kind', ['not-a-kind=.x']],
    ['a kind with no pick', ['outline-buttons=.x']],
    ['holds "{"', ['cards=.a { color: red }']],
    ['holds ";"', ['cards=.a;b']],
    ['over 300 characters', [`cards=.${'a'.repeat(300)}`]],
    ['the same kind twice', ['cards=.a', 'cards=.a']],
  ] as const) {
    test(`AC1.9 A bad --map is a usage error and nothing is written: ${why}`, async () => {
      const out = join(SCRATCH, 'p');
      const ran = await cli([writePicks(AC1), '--out', out, ...maps.flatMap((m) => ['--map', m])]);
      assert.equal(ran.code, 2, ran.err);
      assert.ok(ran.err.includes('ariadne motion apply <motion-picks.json> --out <dir>'), 'prints the usage');
      assert.match(ran.err.split('\n')[0], /--map/);
      assert.ok(!existsSync(out));
    });
  }

  test('AC1.10 reduced-motion.css turns every hook off under reduced motion', async () => {
    const { files } = await applied(AC1, ['cards=.card']);
    const r = files['reduced-motion.css'];
    assert.equal(r.match(/@media \(prefers-reduced-motion: reduce\)/g)?.length, 1);
    const media = r.slice(r.indexOf('@media (prefers-reduced-motion: reduce)'));
    const inner = media.slice(0, media.indexOf('\n}\n'));
    const twin = media.slice(media.indexOf('\n}\n'));
    for (const t of ['.hs-lift', '.hc-lift', '.imv-settle', '[data-imv="settle"]']) {
      for (const s of [t, `${t}::before`, `${t}::after`]) {
        assert.ok(inner.includes(`  ${s}`), `@media holds ${s}`);
        assert.ok(twin.includes(`html[data-motion="reduce"] ${s}`), `twin holds ${s}`);
      }
    }
    assert.equal(inner.match(/transition: none;/g)?.length, 4);
    assert.equal(twin.match(/transition: none;/g)?.length, 4);
    for (const p of AC1) {
      const own = withoutRoot(optionOf(p.option).use.css);
      assert.ok(files['motion.css'].includes(own.slice(own.indexOf('@media (prefers-reduced-motion: reduce)')).trimEnd()), `${p.option}'s own reduce rules stay`);
    }
    assert.deepEqual(runGuard(r, []), []);
  });

  test('AC1.11 CHANGES.md names whose pick each effect was, by role and date only', async () => {
    const ps: P[] = [
      { ...AC1[0], pickedBy: 'owner' },
      { ...AC1[1], pickedBy: 'client', note: 'planted-note-7f3a' },
      { ...AC1[2], pickedBy: 'team' },
    ];
    const { files } = await applied(ps, ['cards=.card'], {});
    // The rating: rewrite the picks file with one (the writer takes ratings) and apply again.
    world();
    const picks = writePicks(ps, CATALOGUE, [{ kind: 'solid-buttons', option: 'h-solid-lift', rating: 5 }]);
    const out = join(SCRATCH, 'rated');
    assert.equal((await cli([picks, '--out', out, '--map', 'cards=.card'])).code, 0);
    const rated = readPatch(out);
    assert.deepEqual(rated, files, 'a rating changes nothing in the patch');
    const lines = files['CHANGES.md'].split('\n').filter((l) => l.startsWith('- '));
    assert.equal(lines.length, 3);
    ps.forEach((p, i) => {
      const l = lines[i];
      for (const s of [p.kind, p.option, optionOf(p.option).name, 'source public', `picked by ${p.pickedBy} on ${DATE}`, 'inside the budget']) assert.ok(l.includes(s), `${p.option}: ${s}`);
    });
    for (const [f, text] of Object.entries(files)) {
      assert.ok(!text.includes('planted-note-7f3a'), `${f} holds no note`);
      assert.ok(!/\brating\b/i.test(text), `${f} holds no rating`);
    }
    for (const m of files['CHANGES.md'].matchAll(/picked by (\S+) on/g)) assert.ok(['owner', 'client', 'user', 'team'].includes(m[1]), m[1]);
  });

  for (const [kind, option, reason] of [
    ['images-viewer', 'kit-image-viewer', 'its budget label trips reduced-motion; accessibility is never a preference'],
    ['text-links', 'new-tl-wave', 'it trips no-keyframes, a whole-file rule no preference can excuse'],
    ['page-changes', 'h-pages-crossfade', 'it trips no-keyframes and no-view-transitions'],
  ] as const) {
    test(`AC1.12 A pick whose accessibility or whole-file findings can never pass is refused: ${option}`, async () => {
      const out = join(SCRATCH, 'p');
      const picks = writePicks([{ kind, option }]);
      const before = { scratch: shaTree(SCRATCH), run: shaTree(RUN), home: shaTree(HOME) };
      const ran = await cli([picks, '--out', out]);
      assert.equal(ran.code, 1, ran.err);
      assert.ok(ran.err.includes(option) && ran.err.includes(reason), ran.err);
      assert.ok(!existsSync(out));
      assert.deepEqual({ scratch: shaTree(SCRATCH), run: shaTree(RUN), home: shaTree(HOME) }, before, 'no file is written anywhere');
    });
  }

  const noReduce = `.inv-a {
  transition: transform 160ms ease;
}
.inv-a:focus-visible {
  transform: translateY(-2px);
}
@media (hover: hover) and (pointer: fine) {
  .inv-a:hover {
    transform: translateY(-2px);
  }
}
`;
  const noFocus = `.inv-b {
  transition: transform 160ms ease;
}
@media (hover: hover) and (pointer: fine) {
  .inv-b:hover {
    transform: translateY(-2px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .inv-b {
    transition: none;
  }
}
html[data-motion="reduce"] .inv-b {
  transition: none;
}
`;
  for (const [option, kind, css, trigger, cls, check] of [
    ['invented-no-reduce', 'solid-buttons', noReduce, ['hover', 'focus'], 'inv-a', 'reduced-motion'],
    ['invented-no-focus', 'cards', noFocus, ['hover'], 'inv-b', 'focus'],
  ] as const) {
    test(`AC1.13 The per-pick accessibility pre-check refuses what the whole-file guard cannot see: ${option}`, async () => {
      const base = kind === 'cards' ? 'h-cards-lift' : 'h-solid-lift';
      const cat = withOption(base, { id: option, kind, name: option, trigger: [...trigger], use: { css, js: null }, budget: { fits: true, trips: [] } });
      // Another pick with a reduce rule of its own, so the whole-file guard alone would pass.
      const other: P = kind === 'cards' ? AC1[0] : AC1[1];
      const out = join(SCRATCH, 'p');
      const ran = await cli([writePicks([other, { kind, option }], cat), '--out', out, '--map', 'cards=.card'], { loadCatalogue: () => cat });
      assert.equal(ran.code, 1, ran.err);
      for (const s of [option, cls, check]) assert.ok(ran.err.includes(s), `${s}: ${ran.err}`);
      assert.ok(!existsSync(out));
    });
  }

  const valid = () => picksFile(AC1) as unknown as Record<string, unknown>;
  const rows: [string, (picksPath: string) => string, (string | RegExp)[]][] = [
    ['the picks path does not exist', () => join(RUN, 'gone.json'), ['cannot be opened']],
    ['the picks path is a symbolic link to a valid picks file', (p) => {
      const link = join(RUN, 'link.json');
      symlinkSync(p, link);
      return link;
    }, ['is a symbolic link; not read']],
    ['the picks file is a FIFO', () => {
      const f = join(RUN, 'fifo.json');
      execFileSync('mkfifo', [f]);
      return f;
    }, ['is not a regular file; not read']],
    ['the picks file is over 1 MiB', () => {
      const f = join(RUN, 'big.json');
      writeFileSync(f, `${JSON.stringify(valid())}${' '.repeat(1024 * 1024)}`);
      return f;
    }, ['1048576-byte limit']],
    ['the picks file is not JSON', () => {
      const f = join(RUN, 'bad.json');
      writeFileSync(f, '{ not json');
      return f;
    }, ['is not valid JSON']],
    ['the picks file has schema 2', () => {
      const f = join(RUN, 's2.json');
      writeFileSync(f, JSON.stringify({ ...valid(), schema: 2 }));
      return f;
    }, ['unsupported schema']],
    ['a pick names option "h-solid-lift" for kind cards', () => {
      const v = valid() as unknown as MotionPicksFile;
      v.picks = [{ ...v.picks[0], kind: 'cards' }];
      const f = join(RUN, 'k.json');
      writeFileSync(f, JSON.stringify(v));
      return f;
    }, ['picks[0].option', 'fits cards']],
    ['a pick\'s outsideBudget disagrees with its option\'s budget label', () => {
      const v = valid() as unknown as MotionPicksFile;
      v.picks[0] = { ...v.picks[0], outsideBudget: true };
      const f = join(RUN, 'o.json');
      writeFileSync(f, JSON.stringify(v));
      return f;
    }, ['picks[0].outsideBudget']],
    ['a pick\'s pickedBy is "Jane"', () => {
      const v = valid() as unknown as MotionPicksFile;
      v.picks[0] = { ...v.picks[0], pickedBy: 'Jane' as MotionPick['pickedBy'] };
      const f = join(RUN, 'j.json');
      writeFileSync(f, JSON.stringify(v));
      return f;
    }, ['picks[0].pickedBy', 'never a name']],
    ['the picks file\'s catalogue.commit is not the pinned commit', () => {
      const f = join(RUN, 'c.json');
      writeFileSync(f, JSON.stringify({ ...valid(), catalogue: { commit: 'a'.repeat(40) } }));
      return f;
    }, ['not the pinned']],
    ['there is no motion-offer.json beside the picks file', (p) => {
      rmSync(join(RUN, MOTION_OFFER_FILE));
      return p;
    }, [`there is no ${MOTION_OFFER_FILE}`]],
    ['motion-offer.json\'s catalogue.commit is not the pinned commit', (p) => {
      const o = JSON.parse(readFileSync(join(RUN, MOTION_OFFER_FILE), 'utf8'));
      o.catalogue.commit = 'b'.repeat(40);
      writeFileSync(join(RUN, MOTION_OFFER_FILE), JSON.stringify(o));
      return p;
    }, [`${MOTION_OFFER_FILE} was built from catalogue commit bbbbbbb`]],
    ['motion-offer.json\'s run is not the picks file\'s run', (p) => {
      const o = JSON.parse(readFileSync(join(RUN, MOTION_OFFER_FILE), 'utf8'));
      o.run = 'snap-2';
      writeFileSync(join(RUN, MOTION_OFFER_FILE), JSON.stringify(o));
      return p;
    }, ['is for run snap-2']],
    ['the pinned catalogue was never fetched (no deps/motion-catalogue/<commit>)', (p) => {
      rmSync(join(HOME, 'deps', 'motion-catalogue'), { recursive: true });
      return p;
    }, [MOTION_CATALOGUE_FETCH]],
    ['the picks array is empty', () => {
      const f = join(RUN, 'e.json');
      writeFileSync(f, JSON.stringify({ ...valid(), picks: [] }));
      return f;
    }, ['nothing to apply']],
  ];
  for (const [setup, make, names] of rows) {
    test(`AC1.14 A picks file that fails validation is refused and nothing is written: ${setup}`, async () => {
      const path = make(writePicks(AC1));
      const out = join(SCRATCH, 'p');
      const ran = await cli([path, '--out', out]);
      assert.equal(ran.code, 1, ran.err);
      for (const n of names) assert.ok(typeof n === 'string' ? ran.err.includes(n) : n.test(ran.err), `${n}: ${ran.err}`);
      homeFree(ran.err);
      assert.ok(!existsSync(out));
    });
  }

  for (const args of [
    [],
    ['<picks>'],
    ['--out', '<out>'],
    ['<picks>', '<picks>', '--out', '<out>'],
    ['<picks>', '--out', '<out>', '--push'],
    ['<picks>', '--out'],
    ['<picks>', '--out', '<out>', '--check', 'http://127.0.0.1:1/'],
  ]) {
    test(`AC1.15 A usage error exits 2 and writes nothing: ${args.join(' ') || '(none)'}`, async () => {
      const picks = writePicks(AC1);
      const out = join(SCRATCH, 'p');
      const before = shaTree(RUN);
      let launched = 0;
      const ran = await cli(args.map((a) => (a === '<picks>' ? picks : a === '<out>' ? out : a)), { launch: (async () => { launched++; throw new Error('no browser'); }) as unknown as typeof openProbePage });
      assert.equal(ran.code, 2, ran.err);
      assert.ok(ran.err.includes('ariadne motion apply <motion-picks.json> --out <dir>') && ran.err.includes('ariadne motion apply --check <url>'), 'the motion usage with the apply lines');
      assert.ok(!existsSync(out));
      assert.deepEqual(shaTree(RUN), before);
      assert.equal(launched, 0);
    });
  }

  const unsafe: [string, () => string, RegExp][] = [
    ['--out is an existing folder holding a file "keep.txt" (it is left unchanged)', () => {
      const d = join(SCRATCH, 'full');
      mkdirSync(d);
      writeFileSync(join(d, 'keep.txt'), 'keep');
      return d;
    }, /--out is not empty/],
    ['--out is the run folder itself', () => RUN, /--out is the run folder/],
    ['--out is <run>/patch, inside the run folder', () => join(RUN, 'patch'), /--out is the run folder or inside it/],
    ['--out is inside the repo root (resolved from the module\'s own location)', () => join(REPO, `motion-apply-out-${process.pid}`), /--out is inside the Ariadne repo/],
    ['--out is an existing regular file', () => {
      const f = join(SCRATCH, 'file');
      writeFileSync(f, 'x');
      return f;
    }, /--out exists and is not a folder/],
    ['--out is a symbolic link to an empty folder', () => {
      mkdirSync(join(SCRATCH, 'empty'));
      symlinkSync(join(SCRATCH, 'empty'), join(SCRATCH, 'link'));
      return join(SCRATCH, 'link');
    }, /--out is a symbolic link/],
    ['--out cannot be resolved by writeTarget', () => `${SCRATCH}/a/../p`, /--out cannot be resolved/],
  ];
  for (const [what, make, problem] of unsafe) {
    test(`AC1.16 An unsafe --out is refused and nothing is written: ${what}`, async () => {
      const picks = writePicks(AC1);
      const out = make();
      const before = { scratch: shaTree(SCRATCH), run: shaTree(RUN), git: execFileSync('git', ['-C', REPO, 'status', '--porcelain'], { encoding: 'utf8' }) };
      const ran = await cli([picks, '--out', out, '--map', 'cards=.card']);
      assert.equal(ran.code, 1, ran.err);
      assert.match(ran.err, problem, 'the message names the problem');
      homeFree(ran.err);
      assert.deepEqual(shaTree(SCRATCH), before.scratch);
      assert.deepEqual(shaTree(RUN), before.run);
      assert.equal(execFileSync('git', ['-C', REPO, 'status', '--porcelain'], { encoding: 'utf8' }), before.git);
      assert.ok(!existsSync(join(REPO, `motion-apply-out-${process.pid}`)));
      assert.ok(!existsSync(join(SCRATCH, 'p')));
    });
  }

  test('AC1.17 An existing empty --out is used and tightened to 0700', async () => {
    const empty = join(SCRATCH, 'empty');
    mkdirSync(empty, { mode: 0o755 });
    execFileSync('chmod', ['0755', empty]);
    assert.equal(statSync(empty).uid, process.getuid!());
    await applied(AC1, ['cards=.card'], { out: empty });
    assert.equal(statSync(empty).mode & 0o777, 0o700);
    for (const f of PATCH_FILES) assert.equal(statSync(join(empty, f)).mode & 0o777, 0o600);
    world();
    const deep = join(SCRATCH, 'new-parent', 'patch');
    await applied(AC1, ['cards=.card'], { out: deep });
    assert.equal(statSync(dirname(deep)).mode & 0o777, 0o700, 'a missing parent is made 0700');
  });

  test('AC1.18 Every file is built and checked before the first write; a failed write names what was written', async () => {
    const out = join(SCRATCH, 'p');
    const seen: string[] = [];
    const writeFile = (path: string, text: string) => {
      seen.push(path);
      if (seen.length === 4) throw new Error('injected write failure');
      writeFileSync(path, text, { mode: 0o600 });
    };
    const ran = await cli([writePicks(AC1), '--out', out, '--map', 'cards=.card'], { writeFile });
    assert.equal(ran.code, 1);
    for (const f of PATCH_FILES.slice(0, 3)) assert.ok(ran.err.includes(f), `names ${f}`);
    assert.match(ran.err, new RegExp(`could not write ${PATCH_FILES[3].replace('.', '\\.')}`));
    homeFree(ran.err);
    for (const p of seen) assert.match(p.slice(out.length + 1), /^[\w.-]+\.check-\d+-[0-9a-f]+$/, 'written to a .check- name');
    assert.deepEqual(readdirSync(out).sort(), [...PATCH_FILES.slice(0, 3)].sort(), 'no .check- or temporary file left');
    // The three renamed files hold the built text: the same bytes a normal apply of the same picks writes.
    const whole = join(SCRATCH, 'whole');
    assert.equal((await cli([join(RUN, MOTION_PICKS_FILE), '--out', whole, '--map', 'cards=.card'])).code, 0);
    for (const f of PATCH_FILES.slice(0, 3)) assert.equal(readFileSync(join(out, f), 'utf8'), readFileSync(join(whole, f), 'utf8'), `${f} is the built text`);
  });

  test('AC1.18 Every file is built and checked before the first write: a write that reads back different is refused', async () => {
    const out = join(SCRATCH, 'p');
    let writes = 0;
    const writeFile = (path: string, text: string) => {
      writes++;
      writeFileSync(path, writes === 2 ? `${text}/* changed on disk */\n` : text, { mode: 0o600 });
    };
    const ran = await cli([writePicks(AC1), '--out', out, '--map', 'cards=.card'], { writeFile });
    assert.equal(ran.code, 1, ran.err);
    assert.match(ran.err, new RegExp(PATCH_FILES[1].replace('.', '\\.')), ran.err);
    homeFree(ran.err);
    assert.ok(!readdirSync(out).some((f) => /\.check-/.test(f)), `no .check- file left: ${readdirSync(out).join(', ')}`);
    assert.ok(!existsSync(join(out, PATCH_FILES[1])), `${PATCH_FILES[1]} is not renamed into place`);
  });

  test('AC1.19 apply only reads the run, changes no Ariadne state and pushes nothing', async () => {
    const picks = writePicks(AC1);
    mkdirSync(join(HOME, 'scenarios'), { recursive: true });
    writeFileSync(join(HOME, 'scenarios', 'keep.yaml'), 'keep: 1\n');
    const before = { run: shaTree(RUN), scenarios: shaTree(join(HOME, 'scenarios')), git: execFileSync('git', ['-C', REPO, 'status', '--porcelain'], { encoding: 'utf8' }) };
    let launched = 0;
    const ran = await cli([picks, '--out', join(SCRATCH, 'p'), '--map', 'cards=.card'], { launch: (async () => { launched++; throw new Error('no browser'); }) as unknown as typeof openProbePage });
    assert.equal(ran.code, 0, ran.err);
    assert.deepEqual(shaTree(RUN), before.run);
    assert.deepEqual(shaTree(join(HOME, 'scenarios')), before.scenarios);
    assert.ok(!existsSync(join(HOME, 'scenarios', 'motion', 'house-defaults.yaml')));
    assert.equal(execFileSync('git', ['-C', REPO, 'status', '--porcelain'], { encoding: 'utf8' }), before.git);
    assert.equal(launched, 0, 'no browser is launched');
  });
});

// ================================================================ AC2
describe('AC2 private pick', () => {
  const AC21: P[] = [{ kind: 'solid-buttons', option: 'invented-hold', source: 'private' }, AC1[1]];

  async function privateApplied(ps: P[], maps: string[], checkout = fakePrivate()) {
    world({ private: [HOLD] });
    return withPrivate(checkout, () => applied(ps, maps));
  }

  test('AC2.1 A private pick is written as the CSS import line and its class names, each only where D-G2 allows', async () => {
    const { files, map } = await privateApplied(AC21, ['cards=.card']);
    const samples = OFFER.kinds.find((k) => k.kind === 'solid-buttons')!.samples;
    assert.deepEqual(map.entries[0], {
      kind: 'solid-buttons', option: 'invented-hold', source: 'private', name: 'Invented hold', hooks: [{ type: 'class', value: 'inv-hold' }],
      selectors: samples.map((s) => ({ css: s.css, key: s.key, state: s.state })), placement: null, import: PRIVATE_IMPORT_LINE, spec: null,
    });
    const line = files['CHANGES.md'].split('\n').find((l) => l.includes('invented-hold'))!;
    for (const s of [PRIVATE_IMPORT_LINE, 'inv-hold', `picked by owner on ${DATE}`]) assert.ok(line.includes(s), s);
    const r = files['reduced-motion.css'];
    const inner = r.slice(r.indexOf('@media (prefers-reduced-motion: reduce)'), r.indexOf('\n}\n'));
    for (const s of ['.inv-hold', '.inv-hold::before', '.inv-hold::after']) {
      assert.ok(inner.includes(`  ${s}`), `@media holds ${s}`);
      assert.ok(r.includes(`html[data-motion="reduce"] ${s}`), `twin holds ${s}`);
    }
    const guardLines = files['motion-guard.test.mjs'].split('\n').filter((l) => l.includes('inv-hold'));
    assert.equal(guardLines.length, 1);
    assert.match(guardLines[0], /^\s+selector: /);
    for (const f of ['motion.css', 'motion.js']) {
      assert.ok(!files[f].includes('inv-hold'), `${f} has no private class`);
      assert.ok(!hasImport(files[f]), `${f} has no import line`);
    }
    for (const [f, text] of Object.entries(files)) assert.equal(hasImport(text), f === 'class-map.json' || f === 'CHANGES.md', `${f}: import line`);
  });

  test('AC2.2 No private code, CSS or export name reaches any patch file', async () => {
    const checkout = fakePrivate();
    const { files } = await privateApplied(AC21, ['cards=.card'], checkout);
    const dist = join(checkout, readPin().motion, 'dist');
    const lines = ['catalog.js', 'index.js', 'motion-transitions.css'].flatMap((f) => readFileSync(join(dist, f), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean));
    for (const [f, text] of Object.entries(files)) {
      for (const s of FAKE_SECRETS) assert.ok(!text.includes(s), `${f} holds no ${s}`);
      for (const l of lines) assert.ok(!text.includes(l), `${f} holds no line of the fake package`);
    }
    const leftOver = Object.values(files).join('\n').replaceAll(PRIVATE_IMPORT_LINE, '').replaceAll('invented-hold', '').replaceAll('Invented hold', '').replace(/inv-hold/g, '');
    assert.ok(!/inv-|invented|@dostal/i.test(leftOver.replace(/@dostal\/motion-transitions/g, '')), 'only the import line and inv-hold come from the package');
    const m = await loadMotion({ dir: checkout, pin: readPin(), head: null, pinned: false });
    assert.deepEqual([...m.classSelectors!], [['invented-hold', '.inv-hold']]);
  });

  test('AC2.3 Class names are the class tokens of the private selector string', async () => {
    const busy: FakeEntry = { id: 'invented-busy', catalogueKind: 'cards', name: 'Invented busy', implementation: { package: '@dostal/motion-transitions', css: '.inv-busy[data-busy], .inv-skel > .inv-part' } };
    world({ private: [{ id: 'invented-busy', kind: 'cards', name: 'Invented busy' }] });
    const { map } = await withPrivate(fakePrivate([FAKE_HOLD, busy]), () => applied([{ kind: 'cards', option: 'invented-busy', source: 'private' }], ['cards=.card']));
    assert.deepEqual(map.entries[0].hooks, ['inv-busy', 'inv-skel', 'inv-part'].map((value) => ({ type: 'class', value })));
    assert.deepEqual(privateClassNames('.inv-busy[data-busy], .inv-skel > .inv-part'), ['inv-busy', 'inv-skel', 'inv-part']);
  });

  const refusals: [string, () => { checkout: string | undefined; offered: boolean }][] = [
    ['ARIADNE_DOSTAL_TOOLS_DIR is unset and ARIADNE_HOME has no pinned dostal-tools-internal checkout', () => ({ checkout: undefined, offered: true })],
    ['ARIADNE_DOSTAL_TOOLS_DIR points at a folder that is not a built checkout', () => ({ checkout: fakePrivate([FAKE_HOLD], false), offered: true })],
    ['the checkout\'s catalog has no entry invented-hold', () => ({ checkout: fakePrivate([{ ...FAKE_HOLD, id: 'invented-other' }]), offered: true })],
    ['the checkout\'s entry invented-hold has implementation.package "dostal-tools/motion-kit"', () => ({ checkout: fakePrivate([{ ...FAKE_HOLD, implementation: { ...FAKE_HOLD.implementation, package: 'dostal-tools/motion-kit' } }]), offered: true })],
    ['the checkout\'s entry invented-hold has implementation.css ".inv-hold { color: red }"', () => ({ checkout: fakePrivate([{ ...FAKE_HOLD, implementation: { ...FAKE_HOLD.implementation, css: '.inv-hold { color: red }' } }]), offered: true })],
    ['the checkout\'s entry invented-hold has an implementation.css over 200 characters', () => ({ checkout: fakePrivate([{ ...FAKE_HOLD, implementation: { ...FAKE_HOLD.implementation, css: `.inv-hold, ${Array.from({ length: 40 }, (_, i) => `.inv-x${i}`).join(', ')}` } }]), offered: true })],
    ['motion-offer.json\'s solid-buttons private[] does not list invented-hold', () => ({ checkout: fakePrivate(), offered: false })],
  ];
  for (const [setup, make] of refusals) {
    test(`AC2.4 A private pick that cannot be written safely is refused and nothing is written: ${setup}`, async () => {
      const { checkout, offered } = make();
      world(offered ? { private: [HOLD] } : {});
      const picks = writePicks([{ kind: 'solid-buttons', option: 'invented-hold', source: 'private' }]);
      const out = join(SCRATCH, 'p');
      const ran = await withPrivate(checkout, () => cli([picks, '--out', out]));
      assert.equal(ran.code, 1, ran.err);
      assert.match(ran.err, /invented-hold/);
      if (offered) assert.match(ran.err, /Invented hold/);
      homeFree(ran.err);
      if (checkout) assert.ok(!ran.err.includes(checkout), 'no checkout path');
      for (const s of [...FAKE_SECRETS, 'color: red', '@dostal', 'inv-x', 'dostal-tools/motion-kit']) assert.ok(!ran.err.includes(s), `no package text ${s}`);
      assert.ok(!existsSync(out));
    });
  }

  test('AC2.5 The guard copy names a private pick by its class names, excusing nothing', async () => {
    const { out, files } = await privateApplied(AC21, ['cards=.card']);
    const prefs = prefsOf(files['motion-guard.test.mjs']);
    assert.equal(prefs.length, 1);
    const p = prefs[0];
    assert.deepEqual({ id: p.id, pickedBy: p.pickedBy, decided: p.decided, panel: p.panel, reason: p.reason }, {
      id: 'invented-hold', pickedBy: 'owner', decided: DATE, panel: 'no panel view yet', reason: 'private package; its CSS is not in this patch',
    });
    for (const s of ['.inv-hold', 'html[data-motion="reduce"] .inv-hold']) assert.ok(p.selector.test(s), s);
    for (const s of ['.inv-holder', '.hc-lift']) assert.ok(!p.selector.test(s), `not ${s}`);
    assert.equal(p.allows.source, '(?!)');
    assert.ok(!JSON.stringify({ ...p, selector: String(p.selector), allows: String(p.allows) }).includes('@dostal'));
    const g = guardRun(out);
    assert.equal(g.code, 0, g.output);
  });

  test('AC2.6 A picks file with only private picks is written, and its guard copy passes (D-G2)', async () => {
    const { out, files, map } = await privateApplied([AC21[0]], []);
    assert.deepEqual(readdirSync(out).sort(), [...PATCH_FILES].sort());
    for (const f of ['motion.css', 'motion.js']) {
      assert.match(files[f], /MIT License/);
      assert.ok(!/\{[^}]*transition/.test(files[f].replace(/\/\*[\s\S]*?\*\//g, '')), `${f} holds no option code`);
    }
    assert.ok(files['reduced-motion.css'].includes('  .inv-hold::after') && files['reduced-motion.css'].includes('html[data-motion="reduce"] .inv-hold::after'));
    assert.deepEqual(runGuard(`${files['motion.css']}\n${files['reduced-motion.css']}`, prefsOf(files['motion-guard.test.mjs'])), []);
    assert.equal(map.entries.length, 1);
    assert.equal(map.entries[0].import, PRIVATE_IMPORT_LINE);
    assert.equal(files['CHANGES.md'].split('\n').filter((l) => l.startsWith('- ')).length, 1);
    const g = guardRun(out);
    assert.equal(g.code, 0, g.output);
  });

  test('AC2.7 Leak test against the real private package, only when ARIADNE_DOSTAL_TOOLS_DIR is set', { skip: REAL_PRIVATE ? false : 'ARIADNE_DOSTAL_TOOLS_DIR is not set: no real private checkout to scan against' }, async () => {
    const real = resolve(REAL_PRIVATE!);
    const found = await withPrivate(real, async () => findCheckout());
    assert.ok(!('missing' in found), 'the real checkout is there');
    const m = await loadMotion(found as Exclude<typeof found, { missing: string }>);
    const ids = [...(m.classSelectors ?? new Map()).keys()].filter((id) => KINDS.includes(m.kinds[id]) && privateClassNames(m.classSelectors!.get(id)) !== null);
    assert.ok(ids.length > 0, 'a private entry under an offered kind');
    const id = ids[0];
    const kind = m.kinds[id];
    const classes = privateClassNames(m.classSelectors!.get(id))!;
    const pub: P = kind === 'cards' ? AC1[0] : AC1[1];
    world({ private: [{ id, kind, name: m.names?.[id] ?? null }] });
    const maps = ['cards=.card'];
    const { files } = await withPrivate(real, () => applied([{ kind, option: id, source: 'private' }, pub], maps));
    // The same apply with the private pick left out: lines it writes are not private text.
    const base = (await applied([pub], maps)).files;
    const publicText = [
      ...CATALOGUE.options.flatMap((o) => [o.use.css, o.use.js ?? '']), readFileSync(KIT, 'utf8'), ...Object.values(base),
    ].join('\n');
    const dist = join(real, readPin().motion, 'dist');
    const sources = readdirSync(dist).filter((f) => f.endsWith('.js') || f === 'motion-transitions.css');
    const lines = [...new Set(sources.flatMap((f) => readFileSync(join(dist, f), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.length >= 20)))].filter((l) => !publicText.includes(l));
    const hits: string[] = [];
    for (const [f, text] of Object.entries(files)) {
      for (const l of lines) {
        const at = text.indexOf(l);
        if (at >= 0) hits.push(`${f}@${at}`);
      }
    }
    assert.equal(hits.length, 0, `${hits.length} private line(s) in the patch at ${hits.slice(0, 20).join(', ')}`);
    // Class names: only class-map.json, CHANGES.md, reduced-motion.css and the guard copy's preference selector (D-G2).
    const count = (s: string, c: string) => s.split(c).length - 1;
    const guardBody = files['motion-guard.test.mjs'].split('\n').filter((l) => !/^\s+selector: /.test(l)).join('\n');
    const baseGuard = base['motion-guard.test.mjs'].split('\n').filter((l) => !/^\s+selector: /.test(l)).join('\n');
    classes.forEach((c, i) => {
      assert.equal(count(files['motion.css'], c), count(base['motion.css'], c), `motion.css: private class #${i}`);
      assert.equal(count(files['motion.js'], c), count(base['motion.js'], c), `motion.js: private class #${i}`);
      assert.equal(count(guardBody, c), count(baseGuard, c), `motion-guard.test.mjs outside the selector: private class #${i}`);
    });
    for (const [f, text] of Object.entries(files)) assert.equal(hasImport(text), f === 'class-map.json' || f === 'CHANGES.md', `${f}: import line`);
  });
});

// ================================================================ AC3
describe('AC3 guard copy', () => {
  test('AC3.1 An outsideBudget pick is a named preference with role, date and the panel\'s view', async () => {
    const { files } = await applied([{ kind: 'cards', option: 'h-cards-spring-lift', pickedBy: 'client', date: '2026-12-29', note: 'planted-note-3b' }, AC1[0]], ['cards=.card']);
    const prefs = prefsOf(files['motion-guard.test.mjs']);
    assert.equal(prefs.length, 1);
    const p = prefs[0];
    assert.equal(p.id, 'h-cards-spring-lift');
    assert.equal(p.pickedBy, 'client');
    assert.equal(p.decided, '2026-12-29');
    for (const s of ['.hc-spring-lift', '.hc-spring-lift:hover', '.hc-spring-lift:focus-visible', 'html[data-motion="reduce"] .hc-spring-lift']) assert.ok(p.selector.test(s), s);
    for (const s of ['.hc-spring-lifted', '.hc-lift']) assert.ok(!p.selector.test(s), `not ${s}`);
    const css = `${files['motion.css']}\n${files['reduced-motion.css']}`;
    assert.ok(runGuard(css, []).some((f) => /380ms is over 320 ms/.test(f.message) && p.allows.test(f.message)), 'allows the 380 ms finding');
    for (const t of NEVER_ALLOWED_TEXTS) assert.ok(!p.allows.test(t), `never ${t}`);
    const mean = OFFER.kinds.find((k) => k.kind === 'cards')!.options.find((o) => o.id === 'h-cards-spring-lift')!.rank.panelMean;
    assert.equal(p.panel, `mean ${mean} of 10; too much 27/30, too slow 30/30, too much 26/30, too slow 21/30`);
    assert.match(p.reason, /max-duration/);
    assert.ok(!p.reason.includes('planted-note-3b'));
    assert.ok(!files['motion-guard.test.mjs'].includes('planted-note-3b'));
  });

  test('AC3.2 The guard copy runs with plain node and passes on the patch\'s CSS', async () => {
    const { out, files } = await applied([{ kind: 'cards', option: 'h-cards-spring-lift', pickedBy: 'client', date: '2026-12-29' }, AC1[0]], ['cards=.card']);
    const g = guardRun(out);
    assert.equal(g.code, 0, g.output);
    const guard = files['motion-guard.test.mjs'];
    assert.match(guard, /readFileSync\(join\(HERE, f\), 'utf8'\)/);
    assert.match(guard, /\['motion\.css', 'reduced-motion\.css'\]/);
    const imports = [...guard.matchAll(/^import .* from '([^']+)';$/gm)].map((x) => x[1]);
    assert.ok(imports.length > 0 && imports.every((s) => s.startsWith('node:')), imports.join(', '));
  });

  for (const [plant, finding] of [
    ['.other { transition: transform 400ms ease; }', '400ms is over 320 ms'],
    ['.hc-spring-lift { transition: transform 400ms ease; }', '400ms is over 320 ms'],
    ['.hc-spring-lift:hover { transform: rotate(3deg); }', 'no rotation, skew or 3D'],
    ['@keyframes hc-x { to { opacity: 1 } }', 'animations and keyframes are not in the budget'],
    ['(every prefers-reduced-motion rule removed from both stylesheets)', 'no @media (prefers-reduced-motion: reduce) block'],
  ] as const) {
    test(`AC3.3 The guard copy still catches what the preference does not name: ${plant}`, async () => {
      const { out } = await applied([{ kind: 'cards', option: 'h-cards-spring-lift', pickedBy: 'client', date: '2026-12-29' }, AC1[0]], ['cards=.card']);
      const g = guardRun(out, (dir) => {
        const css = join(dir, 'motion.css');
        if (plant.startsWith('(')) {
          writeFileSync(css, stripReduce(readFileSync(css, 'utf8')));
          writeFileSync(join(dir, 'reduced-motion.css'), '');
        } else writeFileSync(css, `${readFileSync(css, 'utf8')}\n${plant}\n`);
      });
      assert.notEqual(g.code, 0);
      assert.ok(g.output.includes(finding), `names ${finding}: ${g.output.slice(0, 2000)}`);
    });
  }

  test('AC3.4 An outsideBudget pick with no panel history says "no panel view yet"', async () => {
    const { out, files } = await applied([{ kind: 'rows-lists', option: 'kit-drag-lift' }, AC1[0]]);
    const p = prefsOf(files['motion-guard.test.mjs']).find((x) => x.id === 'kit-drag-lift')!;
    assert.equal(p.panel, 'no panel view yet');
    const own = runGuard(pickCss(files['motion.css'], 'rows-lists', 'kit-drag-lift'), []);
    const travel = own.filter((f) => /translateY\(var\(--mk-[^)]*\) travels in a unit other than px/.test(f.message));
    assert.ok(travel.length > 0);
    for (const f of travel) assert.ok(p.allows.test(f.message), f.message);
    for (const f of runGuard(`${files['motion.css']}\n${files['reduced-motion.css']}`, [])) {
      if (!travel.some((t) => t.message.replace(/^\d+: /, '') === f.message.replace(/^\d+: /, ''))) assert.ok(!p.allows.test(f.message), `not ${f.message}`);
    }
    const g = guardRun(out);
    assert.equal(g.code, 0, g.output);
  });

  for (const [kind, option, maps, allows, specOnly] of [
    ['cards', 'h-cards-tilt', ['cards=.card'], 'only the "(no rotation, skew or 3D)" finding', 'max-travel'],
    ['rows-lists', 'new-rows-move-buttons', [], 'nothing (/(?!)/)', 'max-travel'],
  ] as const) {
    test(`AC3.5 allows is built only from findings the guard really reports; spec-only trips are noted: ${option}`, async () => {
      const { out, files } = await applied([{ kind, option }, AC1[0]], [...maps]);
      const prefs = prefsOf(files['motion-guard.test.mjs']);
      const p = prefs.find((x) => x.id === option)!;
      const raw = runGuard(`${files['motion.css']}\n${files['reduced-motion.css']}`, []);
      if (allows.startsWith('nothing')) assert.equal(p.allows.source, '(?!)');
      else {
        const excused = raw.filter((f) => p.allows.test(f.message));
        assert.ok(excused.length > 0 && excused.every((f) => /\(no rotation, skew or 3D\)/.test(f.message)), excused.map((f) => f.message).join(' | '));
      }
      assert.ok(p.reason.includes(`spec only: ${specOnly}`), p.reason);
      for (const x of prefs) if (x.allows.source !== '(?!)') assert.ok(raw.some((f) => x.allows.test(f.message)), `${x.id} excuses a real finding`);
      const g = guardRun(out);
      assert.equal(g.code, 0, g.output);
    });
  }

  test('AC3.7 A patch the guard copy fails is refused before anything is written', async () => {
    const css = `.inv-slow {
  transition: transform 400ms ease;
}
.inv-slow:focus-visible {
  transform: translateY(-2px);
}
@media (hover: hover) and (pointer: fine) {
  .inv-slow:hover {
    transform: translateY(-2px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .inv-slow {
    transition: none;
  }
}
html[data-motion="reduce"] .inv-slow {
  transition: none;
}
`;
    const cat = withOption('h-cards-lift', { id: 'invented-slow', name: 'Invented slow', use: { css, js: null }, budget: { fits: true, trips: [] } });
    const out = join(SCRATCH, 'p');
    const ran = await cli([writePicks([{ kind: 'cards', option: 'invented-slow' }], cat), '--out', out, '--map', 'cards=.card'], { loadCatalogue: () => cat });
    assert.equal(ran.code, 1, ran.err);
    assert.match(ran.err, /invented-slow/);
    assert.match(ran.err, /400ms is over 320 ms/);
    assert.ok(!existsSync(out));
  });

  test('AC3.9 Only outsideBudget picks are preferences', async () => {
    const { out, files } = await applied(AC1, ['cards=.card']);
    assert.equal(prefsOf(files['motion-guard.test.mjs']).length, 0);
    assert.match(files['motion-guard.test.mjs'], /export const MOTION_PREFERENCES = \[\];/);
    const g = guardRun(out);
    assert.equal(g.code, 0, g.output);
  });
});

// ================================================================ AC4
const AC4_MAPS = ['cards=.card', 'images-viewer=a[href$="pic.svg"]'];

/** A served patch, from a patch folder, with test-only changes. */
function served(files: Record<string, string>, over: Partial<MotionPatchOption> = {}): MotionPatchOption {
  return { css: files['motion.css'], reducedCss: files['reduced-motion.css'], js: files['motion.js'], classMap: files['class-map.json'], ...over };
}

const fixtures: Fixture[] = [];
async function fixture(patch: MotionPatchOption): Promise<Fixture> {
  const fx = await startFixture({ motionPatch: patch });
  fixtures.push(fx);
  return fx;
}
after(async () => {
  for (const fx of fixtures) await fx.close();
});

const pageUrl = (fx: Fixture) => new URL(MOTION_APPLY_PATH, fx.url).href;
const report = (r: Ran): ApplyCheckReport => JSON.parse(r.out) as ApplyCheckReport;
const pick = (r: ApplyCheckReport, option: string) => r.picks.find((p) => p.option === option)!;
const ACCESSIBILITY = ['reduced-motion', 'focus', 'layout'];

/** A patch folder copy whose class-map.json `edit` changes; returns the folder and its files. */
function editedPatch(out: string, edit: (m: ClassMapFile) => void): { dir: string; files: Record<string, string> } {
  const dir = tmp('patch-edit');
  for (const f of PATCH_FILES) cpSync(join(out, f), join(dir, f));
  const m = JSON.parse(readFileSync(join(dir, 'class-map.json'), 'utf8')) as ClassMapFile;
  edit(m);
  writeFileSync(join(dir, 'class-map.json'), `${JSON.stringify(m, null, 2)}\n`);
  return { dir, files: Object.fromEntries(PATCH_FILES.map((f) => [f, readFileSync(join(dir, f), 'utf8')])) };
}

function motionRun(dir: string): void {
  const measures = (over: Partial<MotionMeasures> = {}): MotionMeasures => ({
    total_ms: 160, properties: ['transform', 'box-shadow'], easings: ['cubic-bezier(0.2, 0.8, 0.2, 1)'], iterations: 1, infinite: false,
    travel_px: 2, snap_px: 0, overshoot_px: 0, scale_range: [1, 1], opacity_range: [1, 1], rotate_deg: 0, skew_deg: 0,
    transform_3d: false, pointer_tracking: false, animates_layout: false, neighbour_shift_px: 0, feedback: true, ...over,
  });
  const file: MotionFile = {
    schema: 1, kind: MOTION_KIND, run: ID, crawler: '0.3.1', rules_version: '0.1.0',
    stats: {
      started_at: '2026-12-30T12:00:00.000Z', updated_at: '2026-12-30T12:01:00.000Z', complete: true, sessions: 1,
      states_total: 1, states_measured: 1, probes: 1, frames: 0, settle_ms: 200, settle_capped: 0, blocked_requests: 0,
      limits: { max_states: 200, max_probes_per_state: 12, settle_cap_ms: 3000 },
    },
    probes: [{
      id: motionProbeId('hover', BUTTON_KEY), state: STATE, type: 'hover', control: BUTTON_KEY, frequency_class: 'occasional',
      enter: { declared: [], measures: measures() }, exit: null, reduce: null, frames: [], computed_transitions: null,
    }],
    findings: [], not_reachable: [], not_measurable: [],
  } as unknown as MotionFile;
  writeMotionFile(dir, file);
}

describe('AC4 apply --check', () => {
  let AC4_OUT = '';
  let AC4_FILES: Record<string, string> = {};
  let AC4_FX: Fixture;
  let AC4_REPORT: ApplyCheckReport;
  let AC4_RAN: Ran;

  before(async () => {
    world();
    ({ out: AC4_OUT, files: AC4_FILES } = await applied(AC1, AC4_MAPS));
    AC4_FX = await fixture(served(AC4_FILES));
  });

  test('AC4.1 The hook page exists only with the hook, and the planted lab pages do not change', async () => {
    const plain = await startFixture();
    fixtures.push(plain);
    assert.equal((await fetch(new URL(MOTION_APPLY_PATH, plain.url))).status, 404);
    assert.equal((await fetch(new URL(`${MOTION_APPLY_PATH}motion.css`, plain.url))).status, 404);
    const html = await (await fetch(pageUrl(AC4_FX))).text();
    assert.match(html, /<div class="slot" id="slot-button"><button type="button">[^<]+<\/button><\/div>\s*<p class="neighbour">/);
    assert.match(html, /<div class="slot" id="slot-card"><div class="card" tabindex="0">[^<]+<\/div><\/div>\s*<p class="neighbour">/);
    assert.match(html, /<div class="slot" id="slot-picture"><a href="\/v2\/motion\/apply\/pic\.svg"><img [^>]+><\/a><\/div>\s*<p class="neighbour">/);
    assert.ok(html.includes(`<link rel="stylesheet" href="${MOTION_APPLY_PATH}motion.css">`) && html.includes(`<link rel="stylesheet" href="${MOTION_APPLY_PATH}reduced-motion.css">`));
    assert.ok(html.includes(`<script type="module" src="${MOTION_APPLY_PATH}motion.js"></script>`));
    assert.match(html, /for \(const e of map\.entries\)/);
    assert.equal(await (await fetch(new URL(`${MOTION_APPLY_PATH}motion.css`, AC4_FX.url))).text(), AC4_FILES['motion.css']);
    for (const path of ['/v2/motion/', ...MOTION_LAB.map((e) => e.route)]) {
      const a = await (await fetch(new URL(path, plain.url))).text();
      const b = await (await fetch(new URL(path, AC4_FX.url))).text();
      assert.equal(b, a, `${path} is the same with and without the hook`);
    }
  });

  test('AC4.2 Each pick is reported present with its measured transition, and no accessibility finding', { timeout: 600_000 }, async () => {
    AC4_RAN = await cli(['--check', pageUrl(AC4_FX), '--patch', AC4_OUT, '--json']);
    assert.equal(AC4_RAN.code, 0, `${AC4_RAN.err}\n${AC4_RAN.out}`);
    AC4_REPORT = report(AC4_RAN);
    assert.equal(AC4_REPORT.schema, 1);
    assert.equal(AC4_REPORT.kind, 'ariadne-motion-apply-check');
    assert.equal(AC4_REPORT.url, pageUrl(AC4_FX));
    const solid = pick(AC4_REPORT, 'h-solid-lift');
    assert.deepEqual(solid.present, { matched: 1, hooked: 1 });
    assert.ok(Math.abs(solid.measured!.durationMs - 160) <= 1, String(solid.measured!.durationMs));
    for (const p of ['transform', 'box-shadow']) assert.ok(solid.measured!.properties.includes(p), p);
    const cards = pick(AC4_REPORT, 'h-cards-lift');
    assert.ok(cards.present.hooked >= 1);
    assert.ok(Math.abs(cards.measured!.durationMs - 180) <= 1);
    for (const p of ['transform', 'box-shadow']) assert.ok(cards.measured!.properties.includes(p), p);
    const viewer = pick(AC4_REPORT, 'h-viewer-settle');
    assert.ok(viewer.present.hooked >= 1);
    assert.ok(Math.abs(viewer.measured!.durationMs - 200) <= 1);
    for (const p of ['opacity', 'transform']) assert.ok(viewer.measured!.properties.includes(p), p);
    for (const p of AC4_REPORT.picks) {
      assert.ok(p.measured!.easing.length > 0, `${p.option}: easing reported`);
      assert.deepEqual(p.findings, [], `${p.option}: no finding`);
    }
    assert.equal(AC4_REPORT.accessibility_findings, 0);
  });

  test('AC4.3 The story metric is printed from the patched lab', () => {
    assert.ok(AC4_REPORT, 'the AC4.2 report');
    const n = AC4_REPORT.picks.reduce((s, p) => s + p.findings.filter((f) => ACCESSIBILITY.includes(f.type)).length, 0);
    console.log(`metric motion.apply.accessibility_findings_after=${AC4_REPORT.accessibility_findings}`);
    assert.equal(AC4_REPORT.accessibility_findings, n);
    assert.equal(n, 0);
  });

  test('AC4.4 Under reduced motion each pick\'s end state holds with nothing over 1 ms', () => {
    // The reduce phase drives each trigger again under prefers-reduced-motion: reduce and would add a reduced-motion
    // finding; the negative control in AC4.12 shows it does when the reduce rules are gone.
    for (const p of AC4_REPORT.picks) assert.ok(!p.findings.some((f) => f.type === 'reduced-motion'), p.option);
  });

  test('AC4.5 Each hover has a focus twin, reached from the keyboard', () => {
    for (const o of ['h-solid-lift', 'h-cards-lift']) assert.ok(!pick(AC4_REPORT, o).findings.some((f) => f.type === 'focus'), o);
    assert.ok(pick(AC4_REPORT, 'h-viewer-settle').notes.some((n) => /no hover/.test(n)));
  });

  test('AC4.6 Nothing outside the element\'s container moves', () => {
    for (const p of AC4_REPORT.picks) assert.ok(!p.findings.some((f) => f.type === 'layout'), p.option);
  });

  test('AC4.7 An outsideBudget pick is checked against its own spec, not the budget', { timeout: 600_000 }, async () => {
    world();
    const { out, files } = await applied([AC1[0], { kind: 'cards', option: 'h-cards-spring-lift' }, AC1[2]], AC4_MAPS);
    const fx = await fixture(served(files));
    const ran = await cli(['--check', pageUrl(fx), '--patch', out, '--json']);
    assert.equal(ran.code, 0, `${ran.err}\n${ran.out}`);
    const spring = pick(report(ran), 'h-cards-spring-lift');
    assert.ok(Math.abs(spring.measured!.durationMs - 380) <= 1);
    assert.equal(spring.spec!.durationMs, 380);
  });

  test('AC4.8 The text report has one line per pick and no home path', { timeout: 600_000 }, async () => {
    const ran = await cli(['--check', pageUrl(AC4_FX), '--patch', AC4_OUT]);
    assert.equal(ran.code, 0, ran.err);
    const lines = ran.out.trim().split('\n');
    assert.equal(lines.length, 4);
    AC1.forEach((p, i) => {
      assert.ok(lines[i].startsWith(`${p.kind} ${p.option}: present `), lines[i]);
      assert.match(lines[i], /measured \d+(\.\d+)? ms, spec \d+ ms: ok$/);
    });
    assert.equal(lines[3], 'accessibility findings: 0');
    homeFree(ran.out);
    assert.ok(!ran.out.includes(AC4_OUT));
  });

  test('AC4.9 A private pick is checked for presence only', { timeout: 600_000 }, async () => {
    world({ private: [HOLD] });
    const { out, files } = await withPrivate(fakePrivate(), () => applied([{ kind: 'solid-buttons', option: 'invented-hold', source: 'private' }, AC1[1]], ['cards=.card']));
    const fx = await fixture(served(files));
    const ran = await cli(['--check', pageUrl(fx), '--patch', out, '--json']);
    assert.equal(ran.code, 0, `${ran.err}\n${ran.out}`);
    const r = report(ran);
    const hold = pick(r, 'invented-hold');
    assert.ok(hold.present.hooked >= 1);
    assert.ok(hold.notes.includes('presence only (private)'));
    assert.equal(hold.measured, null);
    assert.deepEqual(hold.findings, []);
    const cards = pick(r, 'h-cards-lift');
    assert.ok(Math.abs(cards.measured!.durationMs - 180) <= 1);
  });

  test('AC4.10 S2 motion measures join when the run has a motion.json', { timeout: 600_000 }, async () => {
    const run = tmp('motion-run');
    motionRun(run);
    const ran = await cli(['--check', pageUrl(AC4_FX), '--patch', AC4_OUT, '--run', run, '--json']);
    assert.equal(ran.code, 0, ran.err);
    const r = report(ran);
    const m = pick(r, 'h-solid-lift').motion!;
    assert.equal(m.length, 1);
    assert.equal(m[0].id, motionProbeId('hover', BUTTON_KEY));
    assert.equal(m[0].type, 'hover');
    assert.equal(m[0].enter.total_ms, 160);
    assert.equal(pick(r, 'h-cards-lift').motion, undefined);
    assert.equal(pick(r, 'h-viewer-settle').motion, undefined);
  });

  let AC419: { ran: Ran; before: Record<string, string>[]; after: Record<string, string>[]; noCatalogue: boolean } | null = null;
  const ac419 = async () => {
    if (AC419) return AC419;
    rmSync(join(HOME, 'deps', 'motion-catalogue'), { recursive: true, force: true });
    const run = tmp('plain-run');
    writeFileSync(join(run, 'graph.json'), '{}');
    const before = [shaTree(AC4_OUT), shaTree(run)];
    const noCatalogue = !existsSync(join(HOME, 'deps', 'motion-catalogue'));
    const ran = await cli(['--check', pageUrl(AC4_FX), '--patch', AC4_OUT, '--run', run, '--json']);
    AC419 = { ran, before, after: [shaTree(AC4_OUT), shaTree(run)], noCatalogue };
    return AC419;
  };

  test('AC4.11 Without a usable motion.json the check still runs, or stops with a clear error: a run folder with no motion.json', { timeout: 600_000 }, async () => {
    const { ran } = await ac419();
    assert.equal(ran.code, 0, ran.err);
    for (const p of report(ran).picks) assert.equal(p.motion, undefined);
    assert.ok(!/motion\.json/.test(ran.err));
  });

  test('AC4.11 Without a usable motion.json the check still runs, or stops with a clear error: a motion.json the reader refuses', async () => {
    const run = tmp('bad-run');
    writeFileSync(join(run, 'motion.json'), JSON.stringify({ schema: 1, kind: 'not-motion' }));
    let launched = 0;
    const ran = await cli(['--check', pageUrl(AC4_FX), '--patch', AC4_OUT, '--run', run], { launch: (async () => { launched++; throw new Error('no'); }) as unknown as typeof openProbePage });
    assert.equal(ran.code, 2);
    assert.match(ran.err, /motion\.json cannot be read/);
    homeFree(ran.err);
    assert.ok(!ran.err.includes(run));
    assert.equal(launched, 0);
  });

  test('AC4.11 Without a usable motion.json the check still runs, or stops with a clear error: --run names a path that does not exist', async () => {
    const ran = await cli(['--check', pageUrl(AC4_FX), '--patch', AC4_OUT, '--run', join(SCRATCH, 'no-such-run')]);
    assert.equal(ran.code, 2);
  });

  const tampers: [string, (f: Record<string, string>) => Partial<MotionPatchOption>, string[], string, number][] = [
    ['every reduce rule removed from motion.css, and reduced-motion.css served empty', (f) => ({ css: stripReduce(f['motion.css']), reducedCss: '' }), ['h-solid-lift', 'h-cards-lift', 'h-viewer-settle'], 'reduced-motion', 3],
    ['h-solid-lift\'s :focus-visible rule removed from motion.css', (f) => ({ css: f['motion.css'].replace(/\n\.hs-lift:focus-visible \{[^}]*\}\n/, '\n') }), ['h-solid-lift'], 'focus', 1],
    ['".hc-lift:hover, .hc-lift:focus-visible { margin-bottom: 40px }" added to motion.css', (f) => ({ css: `${f['motion.css']}\n.hc-lift:hover, .hc-lift:focus-visible { margin-bottom: 40px }\n` }), ['h-cards-lift'], 'layout', 1],
    ['h-solid-lift\'s transition duration changed to 400ms in the served motion.css', (f) => ({ css: f['motion.css'].replace('transition: transform 160ms var(--mk-ease-out), box-shadow 160ms var(--mk-ease-out);', 'transition: transform 400ms var(--mk-ease-out), box-shadow 400ms var(--mk-ease-out);') }), ['h-solid-lift'], 'spec', 0],
    ['the inline script that applies class-map.json left out', () => ({ applyClassMap: false }), ['h-solid-lift', 'h-cards-lift', 'h-viewer-settle'], 'missing', 0],
  ];
  for (const [tamper, change, picks, type, count] of tampers) {
    test(`AC4.12 Negative controls: each planted defect is found, so the check cannot pass vacuously: ${tamper}`, { timeout: 600_000 }, async () => {
      const over = change(AC4_FILES);
      if (over.css !== undefined) assert.notEqual(over.css, AC4_FILES['motion.css'], 'the tamper changed motion.css');
      const fx = await fixture(served(AC4_FILES, over));
      const ran = await cli(['--check', pageUrl(fx), '--patch', AC4_OUT, '--json']);
      assert.equal(ran.code, 1, `${ran.err}\n${ran.out}`);
      const r = report(ran);
      for (const o of picks) assert.ok(pick(r, o).findings.some((f) => f.type === type), `${o}: ${type} (${JSON.stringify(pick(r, o).findings)})`);
      assert.equal(r.accessibility_findings, count, JSON.stringify(r.picks.map((p) => [p.option, p.findings])));
      const metric = `metric motion.apply.accessibility_findings_after=${r.accessibility_findings}`;
      console.log(`${metric} (negative control: ${type})`);
      if (count !== 0) assert.notEqual(metric, 'metric motion.apply.accessibility_findings_after=0');
    });
  }

  test('AC4.13 A selector that does not parse is skipped and said, never a pass', { timeout: 600_000 }, async () => {
    const two = editedPatch(AC4_OUT, (m) => { m.entries[0].selectors = [{ css: 'button:::', key: null, state: null }, { css: 'button', key: null, state: null }]; });
    const fx = await fixture(served(two.files));
    const ran = await cli(['--check', pageUrl(fx), '--patch', two.dir, '--json']);
    const solid = pick(report(ran), 'h-solid-lift');
    assert.ok(solid.notes.some((n) => n.includes('"button:::"') && /skipped/.test(n)), solid.notes.join(' | '));
    assert.ok(solid.present.hooked >= 1);
    assert.equal(ran.code, 0, ran.err);
    const one = editedPatch(AC4_OUT, (m) => { m.entries[0].selectors = [{ css: 'button:::', key: null, state: null }]; });
    const fx1 = await fixture(served(one.files));
    const ran1 = await cli(['--check', pageUrl(fx1), '--patch', one.dir, '--json']);
    assert.equal(ran1.code, 1);
    assert.ok(pick(report(ran1), 'h-solid-lift').findings.some((f) => f.type === 'missing'));
  });

  const badPatches: [string, () => string | null][] = [
    ['--patch is missing from the command line', () => null],
    ['the folder has no class-map.json', () => tmp('no-map')],
    ['class-map.json is a symbolic link', () => {
      const d = tmp('link-map');
      symlinkSync(join(AC4_OUT, 'class-map.json'), join(d, 'class-map.json'));
      return d;
    }],
    ['class-map.json is not JSON', () => {
      const d = tmp('bad-map');
      writeFileSync(join(d, 'class-map.json'), '{ nope');
      return d;
    }],
    ['class-map.json has no entries ("nothing to check")', () => editedPatch(AC4_OUT, (m) => { m.entries = []; }).dir],
    ['an entry has a hook type other than class or attribute', () => editedPatch(AC4_OUT, (m) => { (m.entries[0].hooks[0] as { type: string }).type = 'script'; }).dir],
    ['class-map.json is over its size limit', () => {
      const d = tmp('big-map');
      writeFileSync(join(d, 'class-map.json'), `${readFileSync(join(AC4_OUT, 'class-map.json'), 'utf8')}${' '.repeat(300 * 1024)}`);
      return d;
    }],
  ];
  for (const [what, make] of badPatches) {
    test(`AC4.14 A patch folder --check cannot use is an error (exit 2), not a pass: ${what}`, async () => {
      const dir = make();
      let launched = 0;
      const ran = await cli(['--check', pageUrl(AC4_FX), ...(dir === null ? [] : ['--patch', dir])], { launch: (async () => { launched++; throw new Error('no'); }) as unknown as typeof openProbePage });
      assert.equal(ran.code, 2, ran.err);
      assert.match(ran.err, /class-map\.json/);
      if (what.includes('no entries')) assert.match(ran.err, /nothing to check/);
      homeFree(ran.err);
      if (dir) assert.ok(!ran.err.includes(dir));
      assert.equal(launched, 0);
    });
  }

  test('AC4.15 The check sends GET and HEAD only; every other method is aborted', { timeout: 600_000 }, async () => {
    const extraBody = (ctx: { url: string; crossOriginUrl: string }) => `<iframe name="sink" title="sink"></iframe>
<form id="planted-form" method="post" action="${MOTION_APPLY_PATH}echo" target="sink"><input name="a" value="1"></form>
<script>
addEventListener('load', () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) fetch('${MOTION_APPLY_PATH}echo', { method, body: method === 'OPTIONS' ? undefined : 'x' }).catch(() => {});
  fetch('${ctx.crossOriginUrl}x/echo', { headers: { 'x-planted': '1' } }).catch(() => {});
  document.getElementById('planted-form').submit();
});
</script>`;
    const fx = await fixture(served(AC4_FILES, { extraBody }));
    const ran = await cli(['--check', pageUrl(fx), '--patch', AC4_OUT, '--json']);
    const methods = [...fx.hits, ...fx.crossOriginHits].map((h) => h.method.toUpperCase());
    assert.ok(methods.every((m): boolean => m === 'GET' || m === 'HEAD'), methods.join(', '));
    for (const m of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.ok(!methods.includes(m), m);
    assert.equal(ran.code, 0, `${ran.err}\n${ran.out}`);
    for (const p of report(ran).picks) assert.deepEqual(p.findings, [], p.option);
  });

  test('AC4.16 The check fetches only the given URL\'s origin', { timeout: 600_000 }, async () => {
    const extraBody = (ctx: { url: string; crossOriginUrl: string }) => {
      const port = new URL(ctx.url).port;
      return `<img src="${ctx.crossOriginUrl}x/planted.svg" alt="">
<link rel="stylesheet" href="${ctx.crossOriginUrl}x/breakpoints.css">
<script src="${ctx.crossOriginUrl}x/planted.js"></script>
<img src="http://localhost:${port}${MOTION_APPLY_PATH}via-localhost.svg" alt="">`;
    };
    const fx = await fixture(served(AC4_FILES, { extraBody }));
    const ran = await cli(['--check', pageUrl(fx), '--patch', AC4_OUT, '--json']);
    assert.deepEqual(fx.crossOriginHits, []);
    assert.ok(!fx.hits.some((h) => h.path.endsWith('via-localhost.svg')), 'nothing through the localhost origin');
    assert.ok([0, 1].includes(ran.code), ran.err);
    assert.equal(report(ran).picks.length, 3);
  });

  for (const url of ['<page>', 'http://localhost:<port>/', 'http://[::1]:<port>/', 'https://example.test/', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://127.0.0.1/', '(none)']) {
    test(`AC4.17 Only an http or https URL typed on the command line is loaded: ${url}`, async () => {
      const port = new URL(AC4_FX.url).port;
      const typed = url === '<page>' ? pageUrl(AC4_FX) : url.replace('<port>', port);
      // A url planted in the patch is never fetched.
      const planted = editedPatch(AC4_OUT, (m) => { (m as unknown as Record<string, unknown>).url = 'http://planted.test/'; (m.entries[0] as unknown as Record<string, unknown>).origin = 'http://planted.test/'; }).dir;
      const asked: string[] = [];
      const launch = (async (_cfg: unknown, o: { url: string }) => { asked.push(o.url); throw new Error('injected launch: no browser'); }) as unknown as typeof openProbePage;
      const args = url === '(none)' ? ['--check'] : ['--check', typed];
      const ran = await cli([...args, '--patch', planted], { launch });
      const loads = /^(https?):/.test(typed) && url !== '(none)';
      if (loads) {
        assert.deepEqual(asked, [typed]);
        if (url.includes('example.test')) assert.match(ran.err, /not a loopback address/);
        else assert.ok(!/not a loopback address/.test(ran.err));
      } else {
        assert.equal(ran.code, 2);
        assert.deepEqual(asked, []);
      }
    });
  }

  test('AC4.18 A page that never loads times out, closes the browser and exits 2', { timeout: 600_000 }, async () => {
    const fx = await fixture(served(AC4_FILES));
    fx.hangUnder = MOTION_APPLY_PATH;
    let closes = 0;
    const launch = (async (cfg: Parameters<typeof openProbePage>[0], o: Parameters<typeof openProbePage>[1]) => {
      const p = await openProbePage(cfg, o);
      const close = p.close.bind(p);
      p.close = async () => {
        closes++;
        await close();
      };
      return p;
    }) as typeof openProbePage;
    const timeoutMs = 20_000;
    const t0 = Date.now();
    const ran = await cli(['--check', pageUrl(fx), '--patch', AC4_OUT], { launch, checkTimeoutMs: timeoutMs });
    const took = Date.now() - t0;
    assert.equal(ran.code, 2, ran.err);
    assert.match(ran.err, /timed out/);
    homeFree(ran.err);
    assert.ok(took < timeoutMs + 5000, `${took} ms`);
    for (let i = 0; i < 100 && closes === 0; i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(closes >= 1, 'the browser was closed');
    fx.hangUnder = null;
  });

  test('AC4.19 The check is read-only and needs no catalogue', { timeout: 600_000 }, async () => {
    const { ran, before, after: now, noCatalogue } = await ac419();
    assert.ok(noCatalogue, 'ARIADNE_HOME held no deps/motion-catalogue');
    assert.equal(ran.code, 0, ran.err);
    assert.deepEqual(now, before);
  });
});

// ================================================================ AC3.6 (after every patch above is written)
describe('AC3 guard copy, every patch', () => {
  test('AC3.6 Accessibility is never a preference', () => {
    assert.ok(GUARD_COPIES.length > 10, `${GUARD_COPIES.length} guard copies`);
    for (const g of GUARD_COPIES) {
      for (const p of prefsOf(g)) {
        for (const t of NEVER_ALLOWED_TEXTS) assert.ok(!p.allows.test(t), `${p.id} never excuses "${t}"`);
        assert.ok(!/reduced|hover\)|focus|keyframes|view transitions/i.test(p.allows.source), `${p.id}: ${p.allows.source}`);
      }
    }
    for (const t of NEVER_ALLOWED_TEXTS.slice(2)) {
      const css = t.startsWith('animations') ? '@keyframes x { to { opacity: 1 } }' : '@view-transition { navigation: auto; }';
      const all = /(?:)/;
      const found = runGuard(`${css}\n@media (prefers-reduced-motion: reduce) { .x { transition: none; } }`, [{ id: 'x', selector: all, allows: all, pickedBy: 'owner', decided: DATE, panel: 'p', reason: 'r' }]);
      assert.ok(found.length > 0, `${t} is never excused`);
    }
  });
});

// ================================================================ DOCS
describe('docs and usage', () => {
  test('DOCS.1 The usage text names both apply forms', () => {
    const a = 'ariadne motion apply <motion-picks.json> --out <dir> [--map <kind>=<css>]...';
    const c = 'ariadne motion apply --check <url> --patch <dir> [--run <dir>] [--json]';
    assert.ok(MOTION_USAGE.includes(a) && MOTION_USAGE.includes(c));
    const after = (s: string) => MOTION_USAGE.slice(MOTION_USAGE.indexOf(s), MOTION_USAGE.indexOf(s) + 900);
    assert.match(after(a), /exit 0[\s\S]*1[\s\S]*2/i);
    assert.match(after(c), /exit 0[\s\S]*1[\s\S]*2/i);
    const header = readFileSync(join(REPO, 'src', 'motion', 'cli.ts'), 'utf8').split('\n').filter((l) => l.startsWith('//')).join('\n');
    for (const s of ['offer', 'picks', 'apply']) assert.ok(header.includes(`\`${s}\``), s);
  });

  test('DOCS.2 The docs and the notice say what apply writes', async () => {
    const offerDoc = readFileSync(join(REPO, 'docs', 'motion-offer.md'), 'utf8');
    const at = offerDoc.indexOf('\n## Applying picks');
    const notYet = offerDoc.indexOf('\n## Not done yet');
    assert.ok(at > 0 && notYet > at, '"## Applying picks" before "## Not done yet"');
    const section = offerDoc.slice(at, notYet);
    for (const s of [...PATCH_FILES, '--map', PRIVATE_IMPORT_LINE, 'MOTION_PREFERENCES', 'refuse', '--check', 'GET and HEAD', 'origin', '/v2/motion/apply/', 'exit']) {
      assert.ok(section.includes(s), `"Applying picks" names ${s}`);
    }
    const rest = offerDoc.slice(notYet);
    assert.match(rest.slice(0, rest.indexOf('\n## ', 5) > 0 ? rest.indexOf('\n## ', 5) : undefined), /S6/);
    const ref = readFileSync(join(REPO, 'docs', 'reference.md'), 'utf8');
    const o = ref.indexOf('### Motion offer (beta)');
    const ap = ref.indexOf('### Motion apply (beta)');
    assert.ok(o > 0 && ap > o, '"### Motion apply (beta)" after "### Motion offer (beta)"');
    const notice = readFileSync(join(REPO, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    assert.ok(!notice.includes('No dostal-tools code is included or run'));
    for (const s of ['ariadne motion apply', 'use.css', 'use.js', 'motion-kit.js', 'MIT']) assert.ok(notice.includes(s), `the notice names ${s}`);
    assert.match(notice, /runs none of it/);
    const texts = [offerDoc, ref, notice];
    for (const t of texts) {
      for (const s of t.match(/@dostal\/[\w-]+/g) ?? []) assert.equal(s, '@dostal/motion-transitions');
      assert.ok(!/invented-|inv-hold/.test(t), 'no test fixture names');
    }
    // As motion-offer.test.ts's boundary check: the sha256 of a private entry's name (never the name), against every
    // run of one to four words in this story's files.
    const PRIVATE_NAME_SHA256 = '45bc95640825d74388274c0c4176bae7e9571552ae47ca12e84dd5828a0cab38';
    for (const f of ['src/motion/apply.ts', 'src/motion/apply-check.ts', 'src/motion/guard-copy.ts', 'src/motion/guard-copy/motion-budget.js', 'test/motion-apply.test.ts', 'test/motion-guard-copy.test.ts', 'docs/motion-offer.md', 'docs/reference.md', 'THIRD_PARTY_NOTICES.md']) {
      const words = readFileSync(join(REPO, f), 'utf8').toLowerCase().match(/[a-z0-9-]+/g) ?? [];
      let held = false;
      for (let i = 0; i < words.length && !held; i++) {
        for (let n = 1; n <= 4 && i + n <= words.length; n++) if (createHash('sha256').update(words.slice(i, i + n).join(' ')).digest('hex') === PRIVATE_NAME_SHA256) held = true;
      }
      assert.ok(!held, `${f} holds a private entry's name`);
    }
    if (REAL_PRIVATE) {
      const found = await withPrivate(resolve(REAL_PRIVATE), async () => findCheckout());
      if (!('missing' in found)) {
        const m = await loadMotion(found);
        const words = [...(m.classSelectors ?? new Map()).entries()].flatMap(([id, css]) => [id, ...(privateClassNames(css) ?? [])]).filter((w) => w.length > 5);
        const hits = texts.reduce((n, t) => n + words.filter((w) => new RegExp(`(?<![\\w-])${w.replace(/[-]/g, '\\-')}(?![\\w-])`).test(t)).length, 0);
        assert.equal(hits, 0, `${hits} private id or class name(s) in the docs`);
      }
    }
  });
});
