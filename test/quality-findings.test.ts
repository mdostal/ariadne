// Story check-stored-rules: the findings file (contract Q1), determinism, the C12 character rule, the SEC
// refusals, no network and no browser, nothing written but findings.json, and the C9 and C12 pins. Small
// invented run folders under TMPDIR; no browser, no network, no key. Spec:
// .pHive/epics/ui-quality-passes/specs/check-stored-rules.feature.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import tls from 'node:tls';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FORBIDDEN_CHAR as C12_FORBIDDEN_CHAR, NOTE_MAX as C12_NOTE_MAX } from '../scripts/ui-quality/findings.ts';
import { readThresholds, thresholdValue } from '../scripts/ui-quality/thresholds.ts';
import type { CrawlSetManifest } from '../src/crawl/crawl-set-types.ts';
import type { Control, Graph, State } from '../src/model.ts';
import { checkCommand } from '../src/quality/cli.ts';
import {
  EVIDENCE_MAX, FINDINGS_KIND, FORBIDDEN_CHAR, findingId, parseFindingsFile, tileOf, type FindingsFile,
} from '../src/quality/findings.ts';
import { EMAIL_PATTERN, secretIn } from '../src/quality/findings-format.ts';
import { CHROME_MAX_FRACTION, RULES_VERSION, TARGET_MIN_TOUCH_PX, TARGET_MIN_WCAG_PX } from '../src/quality/rules.ts';
import { sampleGraph } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `ariadne-quality-${prefix}-`));
}

function ctl(name: string, over: Partial<Control> = {}): Control {
  return {
    key: `button|${name}|0`, role: 'button', name, tag: 'button', selector: { role: 'button', name, nth: 0, testId: null, css: 'button' },
    box: { x: 10, y: 10, width: 80, height: 48 }, visibility: 'visible', disabled: false, inDialog: false, href: null,
    risk: null, riskReason: null, required: null, groupId: null, landmark: null, navLandmark: null, ...over,
  };
}

/** A small invented graph: a home state with a 22x22 icon button (a target-size finding) and a state with no heading. */
function fixtureGraph(over: { controls?: Control[]; signIn?: unknown; schemaVersion?: number } = {}): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  const landmarks = [{ role: 'main' as const, name: null, box: { x: 0, y: 0, width: 1280, height: 3000 } }];
  const states: State[] = [
    { ...base, id: 'a1a1a1a1a1a1a1a1', route: '/home?tab=1', controls: over.controls ?? [ctl('Hide panel', { box: { x: 40, y: 1700, width: 22, height: 22 } }), ctl('Open')], landmarks, explored: false },
    { ...base, id: 'b2b2b2b2b2b2b2b2', route: '/about', headings: [], controls: [ctl('Back')], landmarks, explored: false },
  ];
  const snapshot = { ...g.snapshot, id: 'fixture-desktop-20261204T000000Z', ...(over.schemaVersion !== undefined ? { schemaVersion: over.schemaVersion } : {}), ...(over.signIn !== undefined ? { signIn: over.signIn } : {}) };
  return { snapshot: snapshot as Graph['snapshot'], states, edges: [] };
}

/** A run folder holding graph.json, a screenshot and a measures-free layout like a crawl writes. */
function runFolder(g: Graph | null, root = tmp('run')): string {
  const dir = join(root, g?.snapshot.id ?? 'empty-run');
  mkdirSync(join(dir, 'screens'), { recursive: true });
  if (g) writeFileSync(join(dir, 'graph.json'), JSON.stringify(g, null, 2));
  writeFileSync(join(dir, 'screens', 'a1a1a1a1a1a1a1a1.webp'), Buffer.from('not really an image'));
  writeFileSync(join(dir, 'checkpoint.json'), '{}');
  return dir;
}

/** Every file under `dir` (relative path -> sha256). */
function hashes(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(relative(dir, p), createHash('sha256').update(readFileSync(p)).digest('hex'));
    }
  };
  walk(dir);
  return out;
}

/** checkCommand in process, with its output captured. */
function check(args: string[]): { code: number; out: string; err: string } {
  const [log, error] = [console.log, console.error];
  let out = '';
  let err = '';
  console.log = (...a: unknown[]) => { out += `${a.join(' ')}\n`; };
  console.error = (...a: unknown[]) => { err += `${a.join(' ')}\n`; };
  try {
    return { code: checkCommand(args), out, err };
  } finally {
    console.log = log;
    console.error = error;
  }
}

const readFindings = (dir: string): FindingsFile => parseFindingsFile(readFileSync(join(dir, 'findings.json'), 'utf8'));

test('AC1: `ariadne check <run folder>` writes findings.json, prints one summary line and exits 0 (through src/cli.ts)', () => {
  const dir = runFolder(fixtureGraph());
  const r = childProcess.spawnSync(process.execPath, ['--import', 'tsx', join(REPO, 'src', 'cli.ts'), 'check', dir], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^fixture-desktop-20261204T000000Z \(desktop 1280x800\): 2 states; findings: decisive \d+, judge-confirms \d+; undecided: .*target-size|undecided: .*; excluded 0; .*findings\.json$/);
  assert.ok(existsSync(join(dir, 'findings.json')));
  assert.equal(statSync(join(dir, 'findings.json')).mode & 0o777, 0o600);
  rmSync(dirname(dir), { recursive: true, force: true });
});

test('AC1: a folder with no graph.json, or a graph of another schema, exits non-zero naming the reason and writes nothing', () => {
  const empty = runFolder(null);
  const before = hashes(empty);
  const r1 = check([empty]);
  assert.equal(r1.code, 1);
  assert.match(r1.err, /no graph\.json in /);
  assert.deepEqual(hashes(empty), before);
  const old = runFolder(fixtureGraph({ schemaVersion: 1 }));
  const before2 = hashes(old);
  const r2 = check([old]);
  assert.equal(r2.code, 1);
  assert.match(r2.err, /schemaVersion 1/);
  assert.deepEqual(hashes(old), before2);
  assert.equal(check([]).code, 2);
  rmSync(dirname(empty), { recursive: true, force: true });
  rmSync(dirname(old), { recursive: true, force: true });
});

test('AC1: a crawl set directory checks every member with a graph.json; a member not crawled yet is skipped', () => {
  const root = join(tmp('set'), 'runs');
  const setId = 'fixture-set-20261204T000000Z';
  const desk = fixtureGraph();
  const phone = fixtureGraph();
  phone.snapshot = { ...phone.snapshot, id: 'fixture-mobile-20261204T000000Z', viewport: { name: 'mobile', width: 390, height: 844, class: 'mobile' } };
  runFolder(desk, root);
  runFolder(phone, root);
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: setId, target: 't', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64),
    createdAt: '2026-12-04T00:00:00.000Z',
    viewports: [
      { name: 'desktop', width: 1280, height: 800, class: 'desktop', source: 'preset' },
      { name: 'mobile', width: 390, height: 844, class: 'mobile', source: 'preset' },
      { name: 'tablet', width: 820, height: 1180, class: 'tablet', source: 'preset' },
    ],
    members: [
      { viewportName: 'desktop', snapshotId: desk.snapshot.id, runDir: '/nonexistent', status: 'complete' },
      { viewportName: 'mobile', snapshotId: phone.snapshot.id, runDir: '/nonexistent', status: 'complete' },
      { viewportName: 'tablet', snapshotId: null, runDir: null, status: 'pending' },
    ],
    status: 'unfinished', breakpoints: null,
  };
  mkdirSync(join(root, 'sets', setId), { recursive: true });
  writeFileSync(join(root, 'sets', setId, 'set.json'), JSON.stringify(manifest));
  const r = check([join(root, 'sets', setId)]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim().split('\n').length, 2);
  assert.match(r.err, /skipped tablet: not crawled/);
  assert.equal(readFindings(join(root, desk.snapshot.id)).member.name, 'desktop');
  assert.deepEqual(readFindings(join(root, phone.snapshot.id)).member, { name: 'mobile', width: 390, height: 844 });
  rmSync(dirname(root), { recursive: true, force: true });
});

test('AC1: a set listing one snapshot twice checks it once; a member whose graph.json is a symlink is skipped', () => {
  const root = join(tmp('set-dup'), 'runs');
  const setId = 'fixture-set-20261205T000000Z';
  const desk = fixtureGraph();
  const phone = fixtureGraph();
  phone.snapshot = { ...phone.snapshot, id: 'fixture-mobile-20261205T000000Z', viewport: { name: 'mobile', width: 390, height: 844, class: 'mobile' } };
  runFolder(desk, root);
  const phoneDir = runFolder(null, root);
  const outside = runFolder(phone, tmp('outside'));
  const linked = join(root, phone.snapshot.id);
  renameSync(phoneDir, linked);
  symlinkSync(join(outside, 'graph.json'), join(linked, 'graph.json'));
  const vp = (name: string, width: number, height: number) => ({ name, width, height, class: name as 'desktop', source: 'preset' as const });
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: setId, target: 't', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64),
    createdAt: '2026-12-05T00:00:00.000Z',
    viewports: [vp('desktop', 1280, 800), vp('tablet', 820, 1180), vp('mobile', 390, 844)],
    members: [
      { viewportName: 'desktop', snapshotId: desk.snapshot.id, runDir: '/nonexistent', status: 'complete' },
      { viewportName: 'tablet', snapshotId: desk.snapshot.id, runDir: '/nonexistent', status: 'complete' },
      { viewportName: 'mobile', snapshotId: phone.snapshot.id, runDir: '/nonexistent', status: 'complete' },
    ],
    status: 'unfinished', breakpoints: null,
  };
  mkdirSync(join(root, 'sets', setId), { recursive: true });
  writeFileSync(join(root, 'sets', setId, 'set.json'), JSON.stringify(manifest));
  const r = check([join(root, 'sets', setId)]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim().split('\n').length, 1);
  assert.match(r.err, /skipped tablet: snapshot .* is already listed for another viewport/);
  assert.match(r.err, /skipped mobile: snapshot .*: graph\.json is a symlink/);
  assert.ok(!existsSync(join(linked, 'findings.json')));
  assert.ok(!existsSync(join(outside, 'findings.json')));
  rmSync(dirname(root), { recursive: true, force: true });
  rmSync(dirname(outside), { recursive: true, force: true });
});

test('AC1: a schema-2 graph.json missing states, edges or a viewport size is refused naming the file; nothing is written', () => {
  for (const broken of [
    (g: Record<string, unknown>) => { delete g.states; },
    (g: Record<string, unknown>) => { delete g.edges; },
    (g: Record<string, unknown>) => { delete (g.snapshot as Record<string, unknown>).viewport; },
    (g: Record<string, unknown>) => { (g.snapshot as { viewport: { width: number } }).viewport.width = 0; },
  ]) {
    const g = JSON.parse(JSON.stringify(fixtureGraph())) as Record<string, unknown>;
    broken(g);
    const dir = runFolder(null);
    writeFileSync(join(dir, 'graph.json'), JSON.stringify(g));
    const before = hashes(dir);
    const r = check([dir]);
    assert.equal(r.code, 1);
    assert.match(r.err, /graph\.json: /);
    assert.doesNotMatch(r.err, /Cannot read properties/);
    assert.deepEqual(hashes(dir), before);
    rmSync(dirname(dir), { recursive: true, force: true });
  }
});

test('AC2: findings.json has the shape of contract Q1, content-derived ids, tiles and query-free paths', () => {
  const g = fixtureGraph();
  const dir = runFolder(g);
  assert.equal(check([dir]).code, 0);
  const raw = JSON.parse(readFileSync(join(dir, 'findings.json'), 'utf8')) as Record<string, unknown>;
  assert.deepEqual(Object.keys(raw), ['schema', 'kind', 'rules_version', 'run', 'target', 'member', 'signed_in', 'facts', 'findings', 'undecided', 'excluded']);
  const f = raw as unknown as FindingsFile;
  assert.equal(f.schema, 1);
  assert.equal(f.kind, FINDINGS_KIND);
  assert.equal(f.rules_version, RULES_VERSION);
  assert.match(f.rules_version, /^\d+\.\d+\.\d+$/);
  assert.equal(f.run, g.snapshot.id);
  assert.equal(f.target, g.snapshot.target);
  assert.deepEqual(f.member, { name: 'desktop', width: 1280, height: 800 });
  assert.equal(f.signed_in, false);
  assert.equal(f.facts, 'stored');
  assert.ok(Array.isArray(f.excluded));
  assert.ok(f.findings.length >= 2);
  for (const x of f.findings) {
    assert.deepEqual(Object.keys(x), ['id', 'state', 'path', 'check', 'class', 'severity', 'boxes', 'tiles', 'controls', 'evidence']);
    assert.match(x.id, /^q-[0-9a-f]{12}$/);
    assert.equal(x.id, findingId(f.target, f.run, x.state, x.check, x.controls));
    assert.ok(['decisive', 'judge-confirms'].includes(x.class));
    assert.ok(['major', 'minor', 'info'].includes(x.severity));
    assert.ok(!x.path.includes('?'));
    assert.deepEqual(x.tiles, x.boxes.map((b) => Math.floor(b.y / 800)));
    assert.ok(!FORBIDDEN_CHAR.test(x.evidence) && [...x.evidence].length <= EVIDENCE_MAX);
  }
  const small = f.findings.find((x) => x.check === 'target-size')!;
  assert.deepEqual([small.path, small.tiles, small.severity], ['/home', [2], 'major']);
  assert.ok(f.findings.some((x) => x.check === 'missing-h1' && x.state === 'b2b2b2b2b2b2b2b2'));
  assert.deepEqual(f.undecided['missing-h1'], { 'heading-level': 1 });
  assert.equal(tileOf({ y: -5 }, 800), 0);
  assert.equal(tileOf({ y: 799.9 }, 800), 0);
  assert.equal(tileOf({ y: 800 }, 800), 1);
  // The reader's version rule: an unknown schema or kind is refused.
  assert.throws(() => parseFindingsFile(JSON.stringify({ ...f, schema: 2 })), /not an ariadne findings file/);
  assert.throws(() => parseFindingsFile(JSON.stringify({ ...f, kind: 'other' })), /not an ariadne findings file/);
  rmSync(dirname(dir), { recursive: true, force: true });
});

test('AC2: running the check twice on the same run gives a byte-identical file', () => {
  const dir = runFolder(fixtureGraph());
  assert.equal(check([dir]).code, 0);
  const first = readFileSync(join(dir, 'findings.json'));
  assert.equal(check([dir]).code, 0);
  assert.ok(first.equals(readFileSync(join(dir, 'findings.json'))));
  rmSync(dirname(dir), { recursive: true, force: true });
});

test('AC2: evidence obeys the C12 character rule: no Cc or Cf character, no U+2028 or U+2029, at most 300 characters', () => {
  const nasty = `get\u200b/api\u200b/health\nnext\u202eline\u2028sep\u2029x\u0007${'y'.repeat(400)}`;
  const NAV = [{ role: 'navigation' as const, name: null, box: { x: 0, y: 0, width: 1280, height: 60 } }, { role: 'main' as const, name: null, box: { x: 0, y: 60, width: 1280, height: 3000 } }];
  const g = fixtureGraph({ controls: [ctl(nasty, { box: { x: 10, y: 10, width: 20, height: 20 } })] });
  // Long navigation names push nav-drift evidence past 300 characters before the writer clips it.
  const navs = (names: string[]) => names.map((n, i) => ctl(`${n}${'z'.repeat(80)}`, { key: `link|${n}|0`, role: 'link', navLandmark: 0, box: { x: 100 * i, y: 10, width: 90, height: 40 } }));
  const base = g.states[0];
  g.states = [
    { ...base, controls: [...base.controls, ...navs(['a', 'b', 'c', 'd', 'e', 'f'])], landmarks: NAV },
    { ...base, id: 'c3c3c3c3c3c3c3c3', controls: navs(['g', 'h', 'i', 'j', 'k', 'l']), landmarks: NAV },
    { ...base, id: 'd4d4d4d4d4d4d4d4', controls: navs(['g', 'h', 'i', 'j', 'k', 'l']), landmarks: NAV },
  ];
  const dir = runFolder(g);
  assert.equal(check([dir]).code, 0);
  const f = readFindings(dir);
  const ts = f.findings.find((x) => x.check === 'target-size')!;
  assert.match(ts.evidence, /^button "get\/api\/health nextline sep xy+…" 20x20 px, under 24 px both ways$/);
  const drift = f.findings.find((x) => x.check === 'nav-drift')!;
  assert.equal([...drift.evidence].length, EVIDENCE_MAX);
  for (const x of f.findings) {
    assert.ok(!FORBIDDEN_CHAR.test(x.evidence), x.evidence);
    assert.ok([...x.evidence].length <= EVIDENCE_MAX);
  }
  rmSync(dirname(dir), { recursive: true, force: true });
});

test('C12 pin: the character rule and the 300-character limit equal scripts/ui-quality/findings.ts', () => {
  assert.equal(FORBIDDEN_CHAR.source, C12_FORBIDDEN_CHAR.source);
  assert.equal(FORBIDDEN_CHAR.flags, C12_FORBIDDEN_CHAR.flags);
  assert.equal(EVIDENCE_MAX, C12_NOTE_MAX);
});

test('C9 pin: 44 px, 24 px and 0.40 equal scenarios/ui-quality/thresholds.yaml', () => {
  const t = readThresholds();
  assert.equal(TARGET_MIN_TOUCH_PX, thresholdValue(t, 'target_min_px'));
  assert.equal(TARGET_MIN_WCAG_PX, thresholdValue(t, 'exception_rules.inline-link.min_px'));
  assert.equal(CHROME_MAX_FRACTION, thresholdValue(t, 'chrome_max_fraction_phone'));
});

test('AC14: every threshold is a named constant in src/quality/rules.ts, documented in docs/quality.md, and no rule uses a bare literal', () => {
  const src = readFileSync(join(REPO, 'src', 'quality', 'rules.ts'), 'utf8');
  const doc = readFileSync(join(REPO, 'docs', 'quality.md'), 'utf8');
  const constants: [string, string][] = [
    ['PAGE_OVERFLOW_TOLERANCE_PX', '1'], ['TARGET_MIN_WCAG_PX', '24'], ['TARGET_MIN_TOUCH_PX', '44'], ['NARROW_MEMBER_MAX_WIDTH_PX', '720'],
    ['CHROME_MAX_FRACTION', '0.4'], ['OVERLAP_MIN_FRACTION', '0.2'], ['CONTAIN_TOLERANCE_PX', '0.5'], ['EDGE_TOLERANCE_PX', '1'],
    ['ROW_TOLERANCE_PX', '2'], ['ROW_MIN_CONTROLS', '3'], ['VISUALLY_HIDDEN_MAX_PX', '2'],
  ];
  for (const [name, value] of constants) {
    assert.match(src, new RegExp(`export const ${name} = ${value.replace('.', '\\.')};`), name);
    assert.ok(doc.includes(`\`${name}\``), `docs/quality.md documents ${name}`);
  }
  // Below the constants block, no threshold appears as a number.
  const rules = src.slice(src.indexOf('// ---------- output types'));
  const bare = rules.match(/(?<![\w.])(?:24|44|720|0\.4|0\.40|0\.2|0\.5|20)(?![\w.])/g);
  assert.equal(bare, null, `bare threshold literals: ${bare?.join(', ')}`);
});

test('SEC: the check makes no network request and starts no browser (fetch, http, https, net, tls and child_process stubbed to throw)', () => {
  const dir = runFolder(fixtureGraph());
  const calls: string[] = [];
  const thrower = (what: string) => () => {
    calls.push(what);
    throw new Error(`${what} called during ariadne check`);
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
  for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    stub(childProcess as unknown as Record<string, unknown>, k, `child_process.${k}`);
  }
  syncBuiltinESMExports();
  let r: ReturnType<typeof check>;
  try {
    r = check([dir]);
  } finally {
    for (const [obj, key, v] of saved.reverse()) obj[key] = v;
    syncBuiltinESMExports();
  }
  assert.deepEqual(calls, []);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(join(dir, 'findings.json')));
  rmSync(dirname(dir), { recursive: true, force: true });
});

test('SEC: it writes no file other than findings.json in the member folder (every other file hashes the same)', () => {
  const g = fixtureGraph();
  const dir = runFolder(g);
  writeFileSync(join(dir, 'measures.json'), JSON.stringify({ measuresVersion: 1, snapshotId: g.snapshot.id, screens: [] }));
  const before = hashes(dir);
  assert.equal(check([dir]).code, 0);
  const after = hashes(dir);
  assert.ok(after.has('findings.json'));
  after.delete('findings.json');
  assert.deepEqual(after, before);
  rmSync(dirname(dir), { recursive: true, force: true });
});

test('SEC: the writer refuses a finding holding query text, an email-shaped string, the sign-in address or a cookie name; nothing is written', () => {
  const address = 'owner@example.org';
  const planted: [string, RegExp][] = [
    ['open /x?token=abc', /query text/],
    ['mail someone@example.com', /email-shaped/],
    [`account ${address}`, /the sign-in address/],
    ['Set-Cookie', /cookie name/],
    ['Cookie: a=b', /cookie name/],
    ['__session', /cookie name/],
    ['__clerk_db_jwt', /cookie name/],
  ];
  for (const [name, why] of planted) {
    const dir = runFolder(fixtureGraph({ signIn: { email: address }, controls: [ctl(name, { box: { x: 10, y: 10, width: 20, height: 20 } })] }));
    const before = hashes(dir);
    const r = check([dir]);
    assert.equal(r.code, 1, name);
    assert.match(r.err, why, name);
    assert.ok(!r.err.includes(name), 'the refusal never repeats the planted text');
    assert.deepEqual(hashes(dir), before, name);
    rmSync(dirname(dir), { recursive: true, force: true });
  }
  // A question mark in prose and a cookie-consent button are not secrets.
  const ok = runFolder(fixtureGraph({ controls: [ctl('Need help?', { box: { x: 10, y: 10, width: 20, height: 20 } }), ctl('Cookie settings', { box: { x: 40, y: 10, width: 20, height: 20 } })] }));
  assert.equal(check([ok]).code, 0);
  rmSync(dirname(ok), { recursive: true, force: true });
});

test('SEC: EMAIL_PATTERN and the sign-in address rule match an @ in every encoded form, in any letter case', () => {
  const forms = ['@', '%40', '%2540', '&#64;', '&#064;', '&#x40;', '&#X40;', '&#x0040;', '&commat;', '&COMMAT;', '\uFF20'];
  for (const at of forms) {
    assert.ok(EMAIL_PATTERN.test(`write to Ann.Lee${at}Example.COM today`), at);
    assert.equal(secretIn(`mail ann${at}example.com`, null), 'an email-shaped string', at);
    // No top-level domain, so only the sign-in address rule can catch it.
    assert.equal(secretIn(`hi TESTER${at}LocalHost`, 'tester@localhost'), 'the sign-in address', at);
  }
  // Not an @: a bare percent sign, another entity, prose "at".
  for (const text of ['50%4 off example.com', 'a &#65; b.com', 'jane (at) example (dot) com']) assert.equal(EMAIL_PATTERN.test(text), false, text);
});

test('SEC: the sign-in address is read in memory only: signed_in is true and the address appears nowhere in the file', () => {
  const address = 'owner@example.org';
  const dir = runFolder(fixtureGraph({ signIn: { email: address, storageStateAt: '2026-12-04T00:00:00Z' } }));
  assert.equal(check([dir]).code, 0);
  const text = readFileSync(join(dir, 'findings.json'), 'utf8');
  assert.equal(JSON.parse(text).signed_in, true);
  assert.ok(!text.toLowerCase().includes(address));
  rmSync(dirname(dir), { recursive: true, force: true });
});

test('SEC: a target\'s findings stay in its run folders: nothing goes to docs/ui-quality/findings.json, a scorecard or ui/e2e/known-failures/', () => {
  const watched = [join(REPO, 'docs', 'ui-quality'), join(REPO, 'ui', 'e2e', 'known-failures')].filter((p) => existsSync(p));
  const before = watched.map((p) => hashes(p));
  const dir = runFolder(fixtureGraph());
  assert.equal(check([dir]).code, 0);
  assert.deepEqual(watched.map((p) => hashes(p)), before);
  for (const f of ['rules.ts', 'findings.ts', 'cli.ts']) {
    const src = readFileSync(join(REPO, 'src', 'quality', f), 'utf8');
    assert.ok(!/docs\/ui-quality|known-failures|scorecard/.test(src), `src/quality/${f} names no C12, scorecard or C8 path`);
  }
  rmSync(dirname(dir), { recursive: true, force: true });
});
