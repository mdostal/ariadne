// Story motion-offer-page (D24, AC2, AC3): `ariadne motion picks --json -- <snapshot id>`, the offer page's save, and
// writeHouseDefaults. The @node scenarios of .pHive/epics/motion-grading/specs/motion-offer-page.feature for saving
// ratings, picks and notes (AC2) and 'my default' (AC3). Synthetic graphs and an offer built by buildOffer over the
// vendored catalogue (no crawl); the private entry is invented ("Invented hold"). Most cases run the command in
// process with the body handed in; the real CLI is spawned for stdin, the 1 MiB bound and concurrency.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localDate, motionCommand, PICKS_STDIN_MAX, picksCommand, type PicksDeps } from '../src/motion/cli.ts';
import { MOTION_USAGE } from '../src/motion/usage.ts';
import { parseMotionCatalogue, readMotionCataloguePin, type MotionCatalogue } from '../src/motion/catalogue.ts';
import {
  HouseDefaultsError, houseDefaultsPath, houseDefaultsText, readHouseDefaults, withHouseDefault, writeHouseDefaults,
} from '../src/motion/house-defaults.ts';
import { buildOffer, houseDefaultsFor, motionOfferText, writeMotionOffer, type MotionOfferFile } from '../src/motion/offer.ts';
import { MOTION_PICKS_FILE, parseMotionPicks, type MotionPicksFile } from '../src/motion/picks.ts';
import { graph, state } from './chart-helpers.ts';
import { MOTION_FIXTURE, seedPinnedCatalogue } from './helpers/motion-catalogue-home.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CATALOGUE: MotionCatalogue = parseMotionCatalogue(readFileSync(MOTION_FIXTURE.catalogue, 'utf8'), MOTION_FIXTURE.catalogue);
const PIN = readMotionCataloguePin();
const ID = 'snap-1';
const TODAY = '2026-12-31';
const PRIVATE = { id: 'invented-hold', kind: 'solid-buttons', name: 'Invented hold' };

const made: string[] = [];
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), `ariadne-motion-picks-${p}-`));
  made.push(d);
  return d;
};
const saved = { home: process.env.ARIADNE_HOME, runs: process.env.ARIADNE_RUNS, caller: process.env.ARIADNE_CALLER };
let HOME = '';
let RUNS = '';
let RUN = '';
let OFFER: MotionOfferFile;

function freshWorld(): void {
  HOME = tmp('home');
  RUNS = tmp('runs');
  process.env.ARIADNE_HOME = HOME;
  process.env.ARIADNE_RUNS = RUNS;
  seedPinnedCatalogue(HOME);
  RUN = join(RUNS, ID);
  mkdirSync(RUN, { recursive: true });
  const g = graph([state('0000000000000001', { route: '/' })], [], ID);
  writeFileSync(join(RUN, 'graph.json'), JSON.stringify(g));
  OFFER = buildOffer({
    graph: g, contrast: null, threshold: 3, judge: null, judgeMissing: 'absent', catalogue: CATALOGUE, pin: PIN, houseDefaults: null, measured: false,
    perKind: 50, kinds: ['solid-buttons', 'rows-lists'], private: { status: 'merged', pinned: true, entries: [PRIVATE] }, address: null,
  }).file;
  writeMotionOffer(RUN, motionOfferText(OFFER, CATALOGUE, null));
}
before(() => {
  delete process.env.ARIADNE_CALLER;
});
beforeEach(freshWorld);
after(() => {
  for (const [k, v] of [['ARIADNE_HOME', saved.home], ['ARIADNE_RUNS', saved.runs], ['ARIADNE_CALLER', saved.caller]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

interface Envelope {
  ok: boolean;
  data?: { written: string[]; date: string };
  error?: { code: string; message: string };
  field?: string;
  list?: string;
  pick?: number;
  kind?: string;
  reason?: string;
}

/** Runs the command in process with `body` as stdin; returns its exit code and the one envelope it printed. */
async function save(body: unknown, argv: string[] = ['--json', '--', ID], deps: PicksDeps = {}): Promise<{ code: number; env: Envelope; out: string }> {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  let out = '';
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((s: string | Uint8Array) => {
    out += String(s);
    return true;
  }) as typeof process.stdout.write;
  let code: number;
  try {
    code = await picksCommand(argv, { readBody: async () => Buffer.from(text, 'utf8'), today: () => TODAY, ...deps });
  } finally {
    process.stdout.write = write;
  }
  const lines = out.trim().split('\n').filter(Boolean);
  return { code, env: lines.length ? JSON.parse(lines[lines.length - 1]) : null, out };
}

const pick = (over: Record<string, unknown> = {}) => ({ kind: 'solid-buttons', option: 'kit-press', source: 'public', myDefault: false, note: null, ...over });
const body = (over: Record<string, unknown> = {}) => ({
  run: ID, pickedBy: 'client',
  picks: [pick({ note: 'Calm, like the rest of the site.' }), pick({ kind: 'rows-lists', option: 'new-rows-hover-edge', note: 'Quiet edge.' })],
  ratings: [{ kind: 'solid-buttons', option: 'kit-press', rating: 5 }, { kind: 'solid-buttons', option: 'kit-bounce', rating: 2 }, { kind: 'rows-lists', option: 'new-rows-hover-edge', rating: 4 }],
  ...over,
});
const picksFile = (): MotionPicksFile => JSON.parse(readFileSync(join(RUN, MOTION_PICKS_FILE), 'utf8')) as MotionPicksFile;

/** Every file under the run folder and ARIADNE_HOME, with its bytes' length and mtime, for "nothing else changed". */
function tree(): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (root: string, d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(root, p);
      else {
        const st = lstatSync(p);
        out.set(`${root === HOME ? 'home' : 'run'}/${relative(root, p)}`, `${st.size}:${st.mtimeMs}:${st.mode.toString(8)}`);
      }
    }
  };
  walk(HOME, HOME);
  walk(RUN, RUN);
  return out;
}

const noTemp = () => {
  for (const d of [RUN, dirname(houseDefaultsPath())]) {
    if (existsSync(d)) assert.deepEqual(readdirSync(d).filter((f) => /\.(tmp|check)-/.test(f)), [], `${d}: no temporary file left`);
  }
};

// ---------------------------------------------------------------- AC2

test('AC2: a save writes motion-picks.json with ratings, one pick per kind, a note per kind, the role and the CLI\'s date', async () => {
  const { code, env } = await save(body());
  assert.equal(code, 0, JSON.stringify(env));
  assert.deepEqual(env, { ok: true, data: { written: ['motion-picks.json'], date: TODAY } });
  const f = picksFile();
  assert.equal(f.schema, 1);
  assert.equal(f.kind, 'ariadne-motion-picks');
  assert.equal(f.run, ID);
  assert.equal(f.catalogue.commit, PIN.commit);
  assert.deepEqual(f.picks.map((p) => [p.kind, p.option, p.note, p.pickedBy, p.date]), [
    ['solid-buttons', 'kit-press', 'Calm, like the rest of the site.', 'client', TODAY], ['rows-lists', 'new-rows-hover-edge', 'Quiet edge.', 'client', TODAY],
  ]);
  assert.equal(f.ratings.length, 3);
  parseMotionPicks(readFileSync(join(RUN, MOTION_PICKS_FILE), 'utf8'), MOTION_PICKS_FILE, CATALOGUE, ID);
  // The story metric motion.offer.page_saves: one saved pick per offered kind.
  const offered = OFFER.kinds.filter((k) => k.offered).length;
  assert.equal(f.picks.length, offered);
  assert.equal((statSync(join(RUN, MOTION_PICKS_FILE)).mode & 0o777), 0o600);
  assert.equal(existsSync(houseDefaultsPath()), false, 'no default asked: no house-defaults.yaml');
  noTemp();
});

test('AC2: the default date is today on the local clock, YYYY-MM-DD', () => {
  assert.equal(localDate(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.match(localDate(), /^\d{4}-\d{2}-\d{2}$/);
});

test('AC2: outsideBudget and trips come from the option\'s budget label (public fits, public trips, private)', async () => {
  const bounce = CATALOGUE.options.find((o) => o.id === 'kit-bounce')!;
  assert.deepEqual(bounce.budget.trips, ['max-duration', 'scale-range']);
  for (const [p, outside, trips] of [
    [pick(), false, []], [pick({ option: 'kit-bounce' }), true, ['max-duration', 'scale-range']], [pick({ option: PRIVATE.id, source: 'private' }), true, []],
  ] as const) {
    freshWorld();
    const { code, env } = await save(body({ picks: [p], ratings: [] }));
    assert.equal(code, 0, JSON.stringify(env));
    const saved = picksFile().picks[0];
    assert.equal(saved.outsideBudget, outside, String(p.option));
    assert.deepEqual(saved.trips, trips, String(p.option));
    assert.equal(saved.source, p.source);
  }
});

test('AC2 @edge: budget fields that disagree with the label are refused and nothing is written', async () => {
  const cases = [
    pick({ option: 'kit-bounce', outsideBudget: false, trips: [] }),
    pick({ outsideBudget: true, trips: ['max-travel'] }),
    pick({ option: PRIVATE.id, source: 'private', outsideBudget: false, trips: [] }),
    pick({ option: 'kit-press', source: 'private', outsideBudget: true, trips: [] }),
  ];
  for (const p of cases) {
    const before = tree();
    const { code, env } = await save(body({ picks: [p], ratings: [] }));
    assert.equal(code, 1, JSON.stringify(p));
    assert.equal(env.error?.code, 'invalid-config');
    assert.deepEqual(tree(), before, `${JSON.stringify(p)}: nothing written`);
  }
  // Fields that agree with the label are accepted.
  const { code } = await save(body({ picks: [pick({ option: 'kit-bounce', outsideBudget: true, trips: ['scale-range', 'max-duration'] })], ratings: [] }));
  assert.equal(code, 0);
});

test('AC2 @edge: invalid input is refused with a field-level answer and nothing is written', async () => {
  const p = (over: Record<string, unknown>) => body({ picks: [pick(over)] });
  const r = (over: Record<string, unknown>) => body({ ratings: [{ kind: 'solid-buttons', option: 'kit-press', rating: 3, ...over }] });
  const cases: [unknown, string][] = [
    [r({ rating: 0 }), 'rating'], [r({ rating: 6 }), 'rating'], [r({ rating: 2.5 }), 'rating'], [r({ rating: '3' }), 'rating'],
    [body({ ratings: [{ kind: 'solid-buttons', option: 'kit-press', rating: 3 }, { kind: 'solid-buttons', option: 'kit-press', rating: 4 }] }), 'rating'],
    [body({ picks: [pick(), pick({ option: 'kit-bounce' })] }), 'picks'],
    [p({ kind: 'no-such-kind' }), 'kind'],
    [r({ kind: 'no-such-kind' }), 'kind'],
    [p({ option: 'kit-thread-edge' }), 'option'],
    [p({ option: 'Not An Id' }), 'option'],
    [p({ option: 'unknown-private', source: 'private' }), 'option'],
    [r({ option: 'kit-thread-edge' }), 'option'],
    [p({ source: 'secret' }), 'source'],
    [body({ pickedBy: 'Mathew' }), 'pickedBy'],
    [p({ note: 'x'.repeat(301) }), 'note'],
    [p({ note: '' }), 'note'],
    [p({ note: '   ' }), 'note'],
    [p({ note: 'line\u2028break' }), 'note'],
    [p({ note: 'tab\there' }), 'note'],
    [p({ note: 'mail me at someone@example.com' }), 'note'],
    [p({ note: 'see https://x.test/?token=abc' }), 'note'],
    [p({ note: 'Cookie: sid=abcdef0123456789' }), 'note'],
    [p({ note: 'password=hunter2hunter2' }), 'note'],
    [p({ note: 'key AKIAIOSFODNN7EXAMPLE' }), 'note'],
    [p({ myDefault: 'yes' }), 'myDefault'],
    [body({ date: '2026-01-01' }), 'body'],
    [body({ path: '/etc' }), 'body'],
    [p({ date: '2026-01-01' }), 'body'],
    [[], 'body'],
    ['"a string"', 'body'],
    ['{not json', 'body'],
    [Buffer.from([0x7b, 0xff, 0x7d]).toString('latin1'), 'body'],
    [body({ run: 'other-snap' }), 'run'],
  ];
  for (const [b, field] of cases) {
    const before = tree();
    const { code, env, out } = await save(b);
    assert.equal(code, 1, `${field}: ${JSON.stringify(b).slice(0, 120)} -> ${JSON.stringify(env)}`);
    assert.equal(env.ok, false);
    assert.equal(env.error?.code, 'invalid-config', field);
    assert.equal(env.field, field, `${JSON.stringify(b).slice(0, 160)}`);
    assert.deepEqual(tree(), before, `${field}: nothing written`);
    // The envelope never carries the body's text, a note or a home path.
    for (const leak of ['someone@example.com', 'token=abc', 'AKIA', 'hunter2', 'sid=', 'Mathew', 'xxxxxxxxxx', HOME, RUNS]) assert.ok(!out.includes(leak), `${field}: ${leak} not echoed`);
  }
});

test('AC2 @edge: a refusal in the second pick or rating names that entry: list, pick index and its kind', async () => {
  const second = (over: Record<string, unknown>) => body({ picks: [pick(), pick({ kind: 'rows-lists', option: 'new-rows-hover-edge', note: null, ...over })] });
  const cases: [unknown, Record<string, unknown>][] = [
    // the shape check (src/motion/picks-body.ts)
    [second({ note: 'line\u2028break' }), { field: 'note', list: 'picks', pick: 1, kind: 'rows-lists' }],
    [second({ myDefault: 'yes' }), { field: 'myDefault', list: 'picks', pick: 1, kind: 'rows-lists' }],
    // the catalogue and offer checks
    [second({ option: 'kit-press' }), { field: 'option', list: 'picks', pick: 1, kind: 'rows-lists' }],
    [second({ option: PRIVATE.id, source: 'private', myDefault: false, outsideBudget: false }), { field: 'option', list: 'picks', pick: 1, kind: 'rows-lists' }],
    [body({ ratings: [{ kind: 'solid-buttons', option: 'kit-press', rating: 3 }, { kind: 'rows-lists', option: 'kit-press', rating: 3 }] }), { field: 'option', list: 'ratings', pick: 1, kind: 'rows-lists' }],
    [body({ ratings: [{ kind: 'solid-buttons', option: 'kit-press', rating: 3 }, { kind: 'rows-lists', option: 'new-rows-hover-edge', rating: 9 }] }), { field: 'rating', list: 'ratings', pick: 1, kind: 'rows-lists' }],
  ];
  for (const [b, want] of cases) {
    const { code, env } = await save(b);
    assert.equal(code, 1, JSON.stringify(env));
    assert.deepEqual({ field: env.field, list: env.list, pick: env.pick, kind: env.kind }, want, JSON.stringify(b).slice(0, 200));
  }
  // A body-level refusal names no entry.
  for (const b of [body({ run: 'other-snap' }), body({ pickedBy: 'Mathew' }), body({ date: '2026-01-01' })]) {
    const { env } = await save(b);
    assert.ok(!('pick' in env) && !('list' in env) && !('kind' in env), JSON.stringify(env));
  }
});

test('AC2 @edge: a body that is not UTF-8 is refused (field body)', async () => {
  const { code, env } = await picksCommandRaw(Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d]));
  assert.equal(code, 1);
  assert.equal(env.field, 'body');
});

async function picksCommandRaw(raw: Buffer | 'too-large'): Promise<{ code: number; env: Envelope }> {
  let out = '';
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((s: string | Uint8Array) => {
    out += String(s);
    return true;
  }) as typeof process.stdout.write;
  try {
    const code = await picksCommand(['--json', '--', ID], { readBody: async () => raw, today: () => TODAY });
    return { code, env: JSON.parse(out.trim()) };
  } finally {
    process.stdout.write = write;
  }
}

test('AC2 @edge: a note of exactly 300 characters is saved as it is', async () => {
  const note = `${'é'.repeat(150)}${'a'.repeat(150)}`;
  const { code } = await save(body({ picks: [pick({ note })] }));
  assert.equal(code, 0);
  assert.equal(picksFile().picks[0].note, note);
});

test('AC2: an existing valid motion-picks.json is replaced whole, mode 0600, no temporary file left', async () => {
  assert.equal((await save(body())).code, 0);
  assert.equal((await save(body({ pickedBy: 'owner', picks: [pick({ option: 'kit-bounce' })], ratings: [] }))).code, 0);
  const f = picksFile();
  assert.deepEqual(f.picks.map((p) => [p.option, p.pickedBy]), [['kit-bounce', 'owner']]);
  assert.deepEqual(f.ratings, []);
  assert.equal(statSync(join(RUN, MOTION_PICKS_FILE)).mode & 0o777, 0o600);
  noTemp();
});

test('AC2 @edge: an existing picks file the reader refuses is never overwritten (409 field motion-picks.json)', async () => {
  const target = join(RUN, 'elsewhere.json');
  const cases: [string, () => void][] = [
    ['malformed JSON', () => writeFileSync(join(RUN, MOTION_PICKS_FILE), '{nope')],
    ['schema 2', () => writeFileSync(join(RUN, MOTION_PICKS_FILE), JSON.stringify({ schema: 2, kind: 'ariadne-motion-picks' }))],
    ['a symbolic link', () => {
      writeFileSync(target, 'kept\n');
      symlinkSync(target, join(RUN, MOTION_PICKS_FILE));
    }],
    ['larger than 1 MiB', () => writeFileSync(join(RUN, MOTION_PICKS_FILE), ' '.repeat(1024 * 1024 + 1))],
    ['a FIFO', () => execFileSync('mkfifo', [join(RUN, MOTION_PICKS_FILE)])],
  ];
  for (const [what, plant] of cases) {
    freshWorld();
    plant();
    const before = tree();
    const linked = existsSync(target) ? readFileSync(target, 'utf8') : null;
    const { code, env } = await save(body({ picks: [pick({ myDefault: true })] }));
    assert.equal(code, 1, what);
    assert.equal(env.error?.code, 'invalid-config', what);
    assert.equal(env.field, 'motion-picks.json', what);
    assert.deepEqual(tree(), before, `${what}: nothing changed`);
    if (linked !== null) assert.equal(readFileSync(target, 'utf8'), linked);
    assert.equal(existsSync(houseDefaultsPath()), false, `${what}: house-defaults.yaml not written`);
  }
});

test('AC2 @edge: a save for a snapshot that does not exist (or has no offer) is not found and writes nothing', async () => {
  const before = tree();
  for (const id of ['no-such-snapshot', '../etc', '/etc/passwd', '-x', 'a/b']) {
    const { code, env } = await save(body({ run: id }), ['--json', '--', id]);
    assert.equal(code, 1, id);
    assert.equal(env.error?.code, 'not-found', id);
  }
  rmSync(join(RUN, 'motion-offer.json'));
  const { code, env } = await save(body());
  assert.equal(code, 1);
  assert.equal(env.error?.code, 'not-found');
  assert.equal(existsSync(join(RUN, MOTION_PICKS_FILE)), false);
  assert.deepEqual([...tree().keys()].filter((k) => !before.has(k)), []);
});

test('AC2 @edge: an offer built from another catalogue commit, or a catalogue not fetched, is refused', async () => {
  writeFileSync(join(RUN, 'motion-offer.json'), readFileSync(join(RUN, 'motion-offer.json'), 'utf8').replace(PIN.commit, 'c'.repeat(40)));
  assert.equal((await save(body())).env.error?.code, 'invalid-config');
  freshWorld();
  rmSync(join(HOME, 'deps'), { recursive: true });
  assert.equal((await save(body())).env.error?.code, 'not-found');
});

test('AC2 usage: without --json, with no id or two ids, or an unknown option, exit 2', async () => {
  assert.equal((await save(body(), ['--', ID])).code, 2);
  assert.equal((await save(body(), ['--json'])).code, 2);
  assert.equal((await save(body(), ['--json', '--', ID, 'x'])).code, 2);
  assert.equal((await save(body(), ['--json', '--force', '--', ID])).code, 2);
  assert.equal(existsSync(join(RUN, MOTION_PICKS_FILE)), false);
  assert.ok(MOTION_USAGE.trimStart().startsWith('ariadne motion offer'), 'help motion still starts with the offer line');
  assert.ok(MOTION_USAGE.includes('ariadne motion picks --json -- <snapshot id>'));
  // At a terminal stdin never ends: refused with the usage at once, not a hang.
  const tty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
  let out = '';
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((c: string | Uint8Array) => ((out += String(c)), true)) as typeof process.stdout.write;
  try {
    assert.equal(await picksCommand(['--json', '--', ID], { today: () => TODAY }), 2);
  } finally {
    process.stdout.write = write;
    if (tty) Object.defineProperty(process.stdin, 'isTTY', tty);
    else delete (process.stdin as { isTTY?: boolean }).isTTY;
  }
  assert.match(JSON.parse(out).error.message, /on stdin, not from a terminal/);
  assert.equal(existsSync(join(RUN, MOTION_PICKS_FILE)), false);
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal(await motionCommand(['nope']), 2);
  } finally {
    console.error = err;
  }
});

// ---------------------------------------------------------------- AC3

test('AC3: my default names the pick first for its kind; the file is 0600, read back cleanly, and the offer preselects it', async () => {
  const { code, env } = await save(body({ picks: [pick({ option: 'kit-bounce', myDefault: true })] }));
  assert.equal(code, 0, JSON.stringify(env));
  assert.deepEqual(env.data, { written: ['motion-picks.json', 'house-defaults.yaml'], date: TODAY });
  assert.equal(statSync(houseDefaultsPath()).mode & 0o777, 0o600);
  assert.equal(statSync(dirname(houseDefaultsPath())).mode & 0o777, 0o700);
  const hd = readHouseDefaults();
  assert.deepEqual(hd, { defaults: { 'solid-buttons': ['kit-bounce'] } });
  const { byKind, warnings } = houseDefaultsFor(CATALOGUE, hd);
  assert.deepEqual(warnings, []);
  assert.equal(byKind.get('solid-buttons')?.indexOf('kit-bounce'), 0);
  const rebuilt = buildOffer({
    graph: graph([state('0000000000000001', { route: '/' })], [], ID), contrast: null, threshold: 3, judge: null, judgeMissing: 'absent', catalogue: CATALOGUE, pin: PIN,
    houseDefaults: hd, measured: false, perKind: 50, kinds: ['solid-buttons'], private: { status: 'skipped', reason: 'none' }, address: null,
  }).file;
  const opt = rebuilt.kinds.find((k) => k.kind === 'solid-buttons')!.options.find((o) => o.id === 'kit-bounce')!;
  assert.equal(opt.preselected, true);
  assert.equal(opt.rank.houseDefault, 0);
  assert.equal(picksFile().picks[0].myDefault, true);
  noTemp();
});

test('AC3: other kinds and other entries are kept; the default moves first and is not repeated', async () => {
  writeHouseDefaults({ defaults: { 'solid-buttons': ['kit-press', 'kit-bounce', 'h-solid-lift'], 'rows-lists': ['new-rows-undo-strip', 'new-rows-hover-edge'] } });
  assert.equal((await save(body({ picks: [pick({ option: 'kit-bounce', myDefault: true })] }))).code, 0);
  assert.deepEqual(readHouseDefaults(), { defaults: { 'solid-buttons': ['kit-bounce', 'kit-press', 'h-solid-lift'], 'rows-lists': ['new-rows-undo-strip', 'new-rows-hover-edge'] } });
  const text = readFileSync(houseDefaultsPath(), 'utf8');
  assert.match(text, /^schema: 1\ndefaults:\n/);
  assert.equal(text.split('\n').filter((l) => /^\S/.test(l)).length, 2, 'only schema and defaults at the top');
});

test('AC3 @edge: ids and kinds that look like YAML scalars round-trip as strings', async () => {
  mkdirSync(dirname(houseDefaultsPath()), { recursive: true });
  writeFileSync(houseDefaultsPath(), 'schema: 1\ndefaults:\n  "true": ["true", "null", "1e3", "yes"]\n  "null": ["no"]\n');
  assert.equal((await save(body({ picks: [pick({ myDefault: true })] }))).code, 0);
  assert.deepEqual(readHouseDefaults(), { defaults: { true: ['true', 'null', '1e3', 'yes'], null: ['no'], 'solid-buttons': ['kit-press'] } });
  const d = { defaults: { yes: ['on', 'off', '0x1f', '~', '2026-12-31'] } };
  writeHouseDefaults(d);
  assert.deepEqual(readHouseDefaults(), d);
});

test('AC3: a save without my default leaves house-defaults.yaml byte-identical (or absent)', async () => {
  assert.equal((await save(body())).code, 0);
  assert.equal(existsSync(houseDefaultsPath()), false);
  writeHouseDefaults({ defaults: { 'rows-lists': ['new-rows-undo-strip'] } });
  const before = readFileSync(houseDefaultsPath());
  const mtime = statSync(houseDefaultsPath()).mtimeMs;
  assert.equal((await save(body())).code, 0);
  assert.deepEqual(readFileSync(houseDefaultsPath()), before);
  assert.equal(statSync(houseDefaultsPath()).mtimeMs, mtime);
});

test('AC3: only the two named files are created or changed', async () => {
  const before = tree();
  assert.equal((await save(body({ picks: [pick({ myDefault: true })] }))).code, 0);
  const after = tree();
  const changed = [...after.keys()].filter((k) => after.get(k) !== before.get(k)).sort();
  assert.deepEqual(changed, ['home/scenarios/motion/house-defaults.yaml', `run/${MOTION_PICKS_FILE}`]);
  assert.deepEqual([...before.keys()].filter((k) => !after.has(k)), []);
  noTemp();
});

test('AC3 @edge: a private pick cannot be a house default; nothing is written', async () => {
  const before = tree();
  const { code, env } = await save(body({ picks: [pick({ option: PRIVATE.id, source: 'private', myDefault: true })] }));
  assert.equal(code, 1);
  assert.equal(env.error?.code, 'invalid-config');
  assert.equal(env.field, 'myDefault');
  assert.deepEqual(tree(), before);
});

test('AC3 @edge: an existing house-defaults.yaml that is refused is never overwritten (409 field house-defaults.yaml)', async () => {
  const bad = [
    'schema: 1\ndefaults: [oops\n', 'schema: 2\ndefaults: {}\n', 'schema: 1\ndefaults: {}\nextra: 1\n', 'schema: 1\ndefaults: [a, b]\n', 'schema: 1\ndefaults:\n  solid-buttons: [1, 2]\n',
  ];
  for (const text of bad) {
    freshWorld();
    mkdirSync(dirname(houseDefaultsPath()), { recursive: true });
    writeFileSync(houseDefaultsPath(), text);
    const { code, env, out } = await save(body({ picks: [pick({ myDefault: true })] }));
    assert.equal(code, 1, text);
    assert.equal(env.error?.code, 'invalid-config');
    assert.equal(env.field, 'house-defaults.yaml', text);
    assert.equal(env.reason, undefined, 'a file its reader refuses is not too-large');
    assert.ok(env.error?.message.includes('house-defaults.yaml') && !out.includes(HOME), 'named by file, never by its path');
    assert.equal(readFileSync(houseDefaultsPath(), 'utf8'), text, 'byte-identical');
    assert.equal(existsSync(join(RUN, MOTION_PICKS_FILE)), false, 'motion-picks.json not written');
    assert.throws(() => writeHouseDefaults({ defaults: {} }), HouseDefaultsError, 'the writer refuses it too');
    assert.equal(readFileSync(houseDefaultsPath(), 'utf8'), text);
  }
});

test('AC3 @edge: a write past the house-defaults limits is refused and the file is unchanged', async () => {
  const many = { defaults: { 'solid-buttons': Array.from({ length: 19_996 }, (_, i) => `o${i}`) } };
  assert.ok(houseDefaultsText(many).length < 256 * 1024);
  writeHouseDefaults(many);
  const before = readFileSync(houseDefaultsPath());
  const { code, env } = await save(body({ picks: [pick({ kind: 'rows-lists', option: 'new-rows-hover-edge', myDefault: true })] }));
  assert.equal(code, 1);
  assert.equal(env.field, 'house-defaults.yaml');
  assert.equal(env.reason, 'too-large', 'the size limit is named as the cause');
  assert.ok(!('pick' in env) && !('kind' in env), 'a file refusal names no entry');
  assert.deepEqual(readFileSync(houseDefaultsPath()), before);
  assert.equal((() => {
    try {
      houseDefaultsText({ defaults: { k: ['x'.repeat(300 * 1024)] } });
    } catch (e) {
      return (e as HouseDefaultsError).reason;
    }
    return 'no error';
  })(), 'too-large', 'the byte limit is too-large as well');
  assert.throws(() => houseDefaultsText({ defaults: { k: ['x'.repeat(300 * 1024)] } }), HouseDefaultsError);
  assert.throws(() => houseDefaultsText({ defaults: { k: [' '] } }), HouseDefaultsError);
  assert.deepEqual(withHouseDefault(null, 'k', 'a'), { defaults: { k: ['a'] } });
});

test('AC3 @edge: house-defaults.yaml changed between the check and its write: a partial save names what was written', async () => {
  mkdirSync(dirname(houseDefaultsPath()), { recursive: true });
  writeFileSync(houseDefaultsPath(), 'schema: 1\ndefaults: {}\n');
  // The writer's own re-read meets a file swapped in after savePicks read it: it refuses (HouseDefaultsError).
  const swapped = 'schema: 1\ndefaults: [oops\n';
  const writeDefaults: PicksDeps['writeDefaults'] = (d, path) => {
    writeFileSync(path, swapped);
    writeHouseDefaults(d, path);
  };
  const { code, env, out } = await save(body({ picks: [pick({ myDefault: true })] }), undefined, { writeDefaults });
  assert.equal(code, 1);
  assert.equal(env.ok, false);
  assert.equal(env.error?.code, 'invalid-config');
  assert.equal(env.field, 'house-defaults.yaml');
  assert.deepEqual((env as Envelope & { written?: string[] }).written, ['motion-picks.json']);
  assert.ok(!/nothing written/i.test(env.error?.message ?? ''), 'never "nothing written" once motion-picks.json was');
  assert.match(env.error?.message ?? '', /motion-picks\.json was written; house-defaults\.yaml was not/);
  assert.ok(!out.includes(HOME), 'named by file, never by its path');
  assert.equal(picksFile().picks[0].myDefault, true, 'motion-picks.json was written');
  assert.equal(readFileSync(houseDefaultsPath(), 'utf8'), swapped, 'the swapped file is not replaced');
  noTemp();
});

test('AC3 @edge: any other failure of the second write (no permission, no space) is a partial save, code internal', async () => {
  const writeDefaults: PicksDeps['writeDefaults'] = () => {
    throw Object.assign(new Error(`EACCES: permission denied, open '${houseDefaultsPath()}'`), { code: 'EACCES' });
  };
  const { code, env, out } = await save(body({ picks: [pick({ myDefault: true })] }), undefined, { writeDefaults });
  assert.equal(code, 1);
  assert.equal(env.error?.code, 'internal');
  assert.equal(env.field, 'house-defaults.yaml');
  assert.deepEqual((env as Envelope & { written?: string[] }).written, ['motion-picks.json']);
  assert.ok(!/nothing written/i.test(env.error?.message ?? ''));
  assert.ok(!out.includes(HOME), 'the path is never printed');
  assert.ok(existsSync(join(RUN, MOTION_PICKS_FILE)));
  assert.equal(existsSync(houseDefaultsPath()), false);
});

test('AC3 @edge: a house-defaults folder that cannot be written is refused before either file is written', { skip: process.getuid?.() === 0 ? 'root ignores mode bits' : false }, async () => {
  const dir = dirname(houseDefaultsPath());
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o500);
  try {
    const { code, env } = await save(body({ picks: [pick({ myDefault: true })] }));
    assert.equal(code, 1);
    assert.equal(env.error?.code, 'internal');
    assert.equal((env as Envelope & { written?: string[] }).written, undefined, 'nothing was written, so no written list');
    assert.match(env.error?.message ?? '', /nothing written/);
    assert.equal(existsSync(join(RUN, MOTION_PICKS_FILE)), false, 'motion-picks.json not written');
  } finally {
    chmodSync(dir, 0o700);
  }
  // A save with no "my default" never touches that folder, so it still saves.
  chmodSync(dir, 0o500);
  try {
    assert.equal((await save(body())).code, 0);
  } finally {
    chmodSync(dir, 0o700);
  }
});

test('AC2 @edge: a snapshot folder that cannot be written is refused with nothing written', { skip: process.getuid?.() === 0 ? 'root ignores mode bits' : false }, async () => {
  chmodSync(RUN, 0o500);
  try {
    const { code, env } = await save(body({ picks: [pick({ myDefault: true })] }));
    assert.equal(code, 1);
    assert.equal(env.error?.code, 'internal');
    assert.match(env.error?.message ?? '', /nothing written/);
  } finally {
    chmodSync(RUN, 0o700);
  }
  assert.equal(existsSync(join(RUN, MOTION_PICKS_FILE)), false);
  assert.equal(existsSync(houseDefaultsPath()), false, 'house-defaults.yaml not written either');
});

// ---------------------------------------------------------------- the real CLI: stdin, its bound, concurrency

/** The real CLI as the UI spawns it (ARIADNE_CALLER=ui, no shell), with `input` on stdin. */
function realCli(argv: string[], input: Buffer | string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const env: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: HOME, ARIADNE_RUNS: RUNS, ARIADNE_CALLER: 'ui' };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...argv], { cwd: REPO, env, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => (stdout += c));
    child.stderr.on('data', (c: Buffer) => (stderr += c));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
}

test('@security: the real CLI reads the body from stdin, bounds it at 1 MiB, and never echoes it', { timeout: 240_000 }, async () => {
  const ok = await realCli(['motion', 'picks', '--json', '--', ID], JSON.stringify(body({ picks: [pick({ note: 'Echo check note.' })] })));
  assert.equal(ok.code, 0, ok.stderr);
  const env = JSON.parse(ok.stdout.trim()) as Envelope;
  assert.equal(env.ok, true);
  assert.match(env.data?.date ?? '', /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(env.data?.date, localDate(), 'the CLI\'s own clock');
  assert.ok(!ok.stdout.includes('Echo check note.'));
  const big = Buffer.alloc(PICKS_STDIN_MAX + 10, 0x20);
  const before = readFileSync(join(RUN, MOTION_PICKS_FILE), 'utf8');
  const tooBig = await realCli(['motion', 'picks', '--json', '--', ID], big);
  assert.equal(tooBig.code, 1);
  const e = JSON.parse(tooBig.stdout.trim()) as Envelope;
  assert.equal(e.error?.code, 'invalid-config');
  assert.equal(e.field, 'body');
  assert.equal(readFileSync(join(RUN, MOTION_PICKS_FILE), 'utf8'), before, 'nothing written');
  const noJson = await realCli(['motion', 'picks', '--', ID], JSON.stringify(body()));
  assert.equal(noJson.code, 2);
  const path = await realCli(['motion', 'picks', '--json', '--', RUN], JSON.stringify(body()));
  assert.equal(path.code, 1);
  assert.equal((JSON.parse(path.stdout.trim()) as Envelope).error?.code, 'not-found');
  assert.ok(!path.stdout.includes(HOME) && !path.stdout.includes(RUNS));
});

test('@edge: two saves at once leave a complete, valid picks file and a valid house-defaults.yaml (last write wins)', { timeout: 240_000 }, async () => {
  const a = body({ pickedBy: 'owner', picks: [pick({ myDefault: true })] });
  const b = body({ pickedBy: 'team', picks: [pick({ kind: 'rows-lists', option: 'new-rows-hover-edge', myDefault: true })] });
  const [ra, rb] = await Promise.all([realCli(['motion', 'picks', '--json', '--', ID], JSON.stringify(a)), realCli(['motion', 'picks', '--json', '--', ID], JSON.stringify(b))]);
  assert.equal(ra.code, 0, ra.stderr);
  assert.equal(rb.code, 0, rb.stderr);
  const f = parseMotionPicks(readFileSync(join(RUN, MOTION_PICKS_FILE), 'utf8'), MOTION_PICKS_FILE, CATALOGUE, ID);
  assert.ok(['owner', 'team'].includes(f.picks[0].pickedBy));
  assert.ok(readHouseDefaults() !== null, 'house-defaults.yaml passes its reader');
  noTemp();
});
