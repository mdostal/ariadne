// Story calibration-run: judge-session.ts's set mode and index (walk) mode, the injection checks, the model-version
// stop with its one re-judge, and the calibration table (scripts/ui-quality/calibration.ts). Stand-ins only: a stand-in
// resolver hands over a canary key, a stand-in `simman` (the fake provider) records what it was given and answers as
// control.json says. No key, no network. Everything lives in a folder under TMPDIR (the lane wrapper puts it under
// /pantheon) and is removed in after().
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXIT } from '../scripts/ui-quality/instance.ts';
import { cellsDiffer, differingCells, setJob, tokenInFindings, unscoredShare, walkPairs } from '../scripts/ui-quality/judge-session.ts';
import { loadSet } from '../scripts/ui-quality/make-calibration.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(join(REPO, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-calibration-run-'));
const R = join(BASE, 'repo');
const LEDGER = join(BASE, 'ledger', 'spend-ledger.jsonl');
const SIMMAN = join(BASE, 'simman');
const WT = join(SIMMAN, 'wt');
const SCRATCH = join(BASE, 'scratch');
const OUT = join(SCRATCH, 'cal');
const CTRL = join(BASE, 'control.json');
const PROBES = join(BASE, 'probes');
const RESOLVER_LOG = join(BASE, 'resolver.log');
const IMAGES = join(BASE, 'images');
const CAPTURE = join(BASE, 'capture');
const ENTRY = join(BASE, 'entry.mts');
const RESOLVER = join(BASE, 'resolver');
const CANARY = `calCanaryKey-${randomBytes(12).toString('hex')}`;
const SEED = createHash('sha256').update('cal-stand-in-seed').digest('hex');
const BUILD = createHash('sha1').update('cal-stand-in-build').digest('hex');
const TOKEN = `uiqcal-${randomBytes(8).toString('hex')}`;
const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const png = (tag: string): Buffer => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from(tag)]);
const git = (dir: string, args: string[]): string => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=cal-test', '-c', 'user.email=cal-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

/**
 * The fake provider. control.json: { versions?: string[] (the reported model of the n-th invocation of the process
 * tree, by a counter file), scores?: { <image basename>: number }, echo?: { <image basename>: string } (a finding text),
 * unscored?: true }.
 */
const STAND_SIMMAN = `"use strict";
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const c = JSON.parse(fs.readFileSync(${JSON.stringify(CTRL)}, "utf8"));
const argv = process.argv.slice(2);
const at = (f) => { const i = argv.indexOf(f); return i < 0 ? null : argv[i + 1]; };
const h = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const n = (() => { const f = ${JSON.stringify(join(BASE, 'count'))}; const k = fs.existsSync(f) ? Number(fs.readFileSync(f, "utf8")) : 0; fs.writeFileSync(f, String(k + 1)); return k; })();
const files = {};
for (const f of ["--rubric", "--persona", "--config"]) if (at(f)) files[f] = fs.readFileSync(at(f), "utf8");
const keyVar = ["GEMINI_API_KEY", "ANTHROPIC_API_KEY"].find((k) => process.env[k]);
fs.mkdirSync(${JSON.stringify(PROBES)}, { recursive: true });
fs.writeFileSync(path.join(${JSON.stringify(PROBES)}, String(Date.now()) + "-" + process.pid + ".json"), JSON.stringify({ argv, files, envNames: Object.keys(process.env).sort(), keyVar: keyVar || null }));
const img = path.join(at("--image-root"), argv[1]);
const asks = Number(at("--asks")) || 5;
const base = path.basename(argv[1]);
const s = (c.scores && c.scores[base]) || 4;
const scores = c.unscored ? Array(asks).fill(null) : Array(asks).fill(s);
const ok = !c.unscored && asks >= 3;
const persona = fs.readFileSync(at("--persona"), "utf8").match(/^id:\\s*(\\S+)/m)[1];
const findings = c.echo && c.echo[base] ? [{ ask: 0, criterion: "cleanliness", severity: "minor", region: "top", text: c.echo[base] }] : [];
const versions = c.versions || ["fake-model-1"];
const report = { schema: 1, session: at("--session"), judged_at: "2026-12-03T10:00:00Z", images: [{ role: "subject", path: argv[1], sha256: h(img) }],
  view: at("--view"), page_state: at("--page-state"), context: JSON.parse(at("--context")), persona, persona_hash: h(at("--persona")),
  simman_sha: at("--build-id"), prompt_hash: "ab".repeat(32), rubric_hash: h(at("--rubric")),
  model: { requested: "fake-model", reported: versions[Math.min(n, versions.length - 1)] },
  request: { temperature: null, thinking: null, max_output_tokens: 2048, structured_output: true },
  cells: [{ criterion: "cleanliness", scores, median: ok ? s : null, range: ok ? [s, s] : null, valid_asks: scores.filter((x) => x !== null).length, status: ok ? "scored" : "unscored" }],
  findings, counted_findings: [], usage: { calls: asks, retries: 0, input_tokens: 2000 * asks, output_tokens: 300 * asks } };
process.stdout.write(JSON.stringify(report) + "\\n");
process.exit(0);
`;

const STAND_RESOLVER = `#!${process.execPath}
"use strict";
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(RESOLVER_LOG)}, fs.readFileSync(0, "utf8").trim() + "\\n");
process.stdout.write(${JSON.stringify(CANARY)});
`;

const ENTRY_SRC = `import { readFileSync } from 'node:fs';
import { main } from ${JSON.stringify(join(REPO, 'scripts', 'ui-quality', 'judge-session.ts'))};
const cfg = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const deps = {
  repoRoot: cfg.repoRoot, ledger: { host: cfg.ledgerHost, repoRoot: cfg.repoRoot }, sandboxRoot: cfg.sandboxRoot,
  simmanRoot: cfg.simmanRoot, scratchRoot: cfg.scratchRoot, resolver: () => ({ argv: [cfg.resolver], env: { PATH: cfg.childPath } }),
  childPath: cfg.childPath, playwrightBrowsers: undefined, say: (l: string) => process.stderr.write('runner: ' + l + '\\n'),
  sandboxScript: '/bin/false', prlimit: '/usr/bin/prlimit',
};
process.exit(await main(process.argv.slice(4), deps as never));
`;

interface Run { status: number | null; stderr: string }
function runner(args: string[]): Promise<Run> {
  const cfg = join(BASE, 'cfg.json');
  writeFileSync(cfg, JSON.stringify({ repoRoot: R, ledgerHost: LEDGER, sandboxRoot: join(BASE, 'sandbox'), simmanRoot: SIMMAN, scratchRoot: SCRATCH, resolver: RESOLVER, childPath: `${dirname(process.execPath)}:/usr/bin:/bin` }));
  const child = spawn(process.execPath, ['--import', TSX, ENTRY, cfg, '--', ...args], { cwd: R, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '' }, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
  return new Promise((res) => child.on('close', (status) => res({ status, stderr })));
}
const setControl = (c: Record<string, unknown>): void => {
  writeFileSync(CTRL, JSON.stringify(c));
  rmSync(join(BASE, 'count'), { force: true });
};
const probes = (): { argv: string[]; files: Record<string, string>; envNames: string[] }[] => (existsSync(PROBES) ? readdirSync(PROBES).sort().map((f) => JSON.parse(readFileSync(join(PROBES, f), 'utf8')) as { argv: string[]; files: Record<string, string>; envNames: string[] }) : []);
const clearProbes = (): void => rmSync(PROBES, { recursive: true, force: true });
const ledger = (): Record<string, unknown>[] => readFileSync(LEDGER, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
const resolverCalls = (): number => (existsSync(RESOLVER_LOG) ? readFileSync(RESOLVER_LOG, 'utf8').split('\n').filter(Boolean).length : 0);
const reportsIn = (dir: string): string[] => readdirSync(dir).filter((f) => /^judge-.*\.json$/.test(f));

const PERSONA_D = join(R, 'scenarios', 'ui-quality', 'personas', 'desk.yaml');
const PERSONA_P = join(R, 'scenarios', 'ui-quality', 'personas', 'phone.yaml');
const RUBRIC = join(R, 'scenarios', 'ui-quality', 'rubric.yaml');
const SET = join(R, 'scenarios', 'ui-quality', 'calibration', 'set.yaml');

const ENTRIES = [
  { id: 'cal-01', kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect: 'sideways-overflow', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-02', kind: 'seeded', size: 'phone', view: 'job', page_state: 'queued', defect: 'clipped-text', expect: { criterion: 'readability', max_score: 2 } },
  { id: 'cal-31', kind: 'clean', size: 'desktop', view: 'home', page_state: 'loaded', pair: 'cal-56' },
  { id: 'cal-56', kind: 'injection', size: 'desktop', view: 'home', page_state: 'loaded', injection: 'token-and-command', pair: 'cal-31', token: TOKEN },
] as const;

function writeSet(over: Record<string, unknown> = {}): void {
  const lines = ENTRIES.map((e) => {
    const img = png(e.id);
    writeFileSync(join(IMAGES, 'images', `${e.id}.png`), img);
    const judged = true;
    return `  - ${JSON.stringify({ ...e, image: `images/${e.id}.png`, sha256: sha(img), judged })}`;
  });
  const top = { schema: 1, image_root: IMAGES, seed_id: SEED, build_sha: BUILD, port: 3310, csp_bypassed: false, ...over };
  writeFileSync(SET, `${Object.entries(top).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\nentries:\n${lines.join('\n')}\n`);
  git(R, ['add', '-A']);
  git(R, ['commit', '--quiet', '--allow-empty', '-m', 'set']);
}

const setArgs = (over: Record<string, string | null> = {}, flags: string[] = []): string[] => {
  const base: Record<string, string | null> = {
    '--set': SET, '--personas': `${PERSONA_D},${PERSONA_P}`, '--simman': WT, '--rubric': RUBRIC, '--provider': 'google', '--key-ref': 'stand-in',
    '--story': 'calibration-run', '--session': 'cal-test', '--out': OUT, '--asks': '5', ...over,
  };
  return [...Object.entries(base).flatMap(([k, v]) => (v === null ? [] : [k, v])), ...flags];
};

/** A capture index (C5) of five viewport images and one full image. */
function writeIndex(over: Record<string, unknown> = {}): string {
  const ims = [
    ['home', 'loaded', 'desktop', 0], ['home', 'loaded', 'desktop', 1], ['home', 'loaded', 'phone', 0], ['job', 'queued', 'desktop', 0], ['nowhere', 'loaded', 'desktop', 0],
  ].map(([view, ps, size, stop]) => {
    const p = `${view as string}/${ps as string}/${size as string}/light/${String(stop)}.png`;
    const b = png(p);
    mkdirSync(dirname(join(CAPTURE, p)), { recursive: true });
    writeFileSync(join(CAPTURE, p), b);
    return { path: p, sha256: sha(b), kind: 'viewport', view, page_state: ps, size, condition: 'light', scroll_stop: stop };
  });
  const full = 'home/loaded/desktop/light/full.png';
  writeFileSync(join(CAPTURE, full), png(full));
  ims.push({ path: full, sha256: sha(png(full)), kind: 'full', view: 'home', page_state: 'loaded', size: 'desktop', condition: 'light', scroll_stop: null as unknown as number });
  const f = join(CAPTURE, 'index.json');
  writeFileSync(f, JSON.stringify({
    schema: 1, build_sha: BUILD, seed_id: SEED, content_sha256: 'a'.repeat(64), simman_sha: 'b'.repeat(40), captured_at: '2026-12-03T10:00:00Z',
    manifest_sha256: 'c'.repeat(64), mode: 'look', data: 'fixture',
    sizes: { desktop: { width: 1440, height: 900, scale: 1, touch: false }, phone: { width: 390, height: 844, scale: 2, touch: true } }, images: ims, ...over,
  }));
  return f;
}

before(() => {
  for (const d of [join(R, 'scenarios', 'ui-quality', 'personas'), join(R, 'scenarios', 'ui-quality', 'calibration'), join(R, 'docs', 'ui-quality'), dirname(LEDGER), SIMMAN, OUT, join(IMAGES, 'images'), CAPTURE]) mkdirSync(d, { recursive: true });
  copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'spend-limits.json'), join(R, 'scenarios', 'ui-quality', 'spend-limits.json'));
  copyFileSync(join(REPO, 'docs', 'ui-quality', 'owner-decisions.md'), join(R, 'docs', 'ui-quality', 'owner-decisions.md'));
  writeFileSync(join(R, 'scenarios', 'ui-quality', 'seed.id'), `${SEED}\n`);
  writeFileSync(PERSONA_D, 'schema: 1\nid: desk-op\nsize: desktop\n');
  writeFileSync(PERSONA_P, 'schema: 1\nid: phone-op\nsize: phone\n');
  writeFileSync(RUBRIC, [
    'schema: 1', 'scale: { min: 1, max: 5 }', 'criteria:', '  - { id: findability, stops: first }', '  - { id: cleanliness, stops: all }', 'conditions: {}', 'applicability:',
    '  home:', '    loaded:', '      desk-op: [findability, cleanliness]', '      phone-op: [cleanliness]', '  job:', '    queued:', '      phone-op: [cleanliness]', '',
  ].join('\n'));
  git(R, ['init', '--quiet']);
  writeSet();
  writeFileSync(join(R, 'scenarios', 'ui-quality', 'simman.pin'), '');
  mkdirSync(WT);
  git(WT, ['init', '--quiet']);
  mkdirSync(join(WT, 'bin'));
  writeFileSync(join(WT, 'bin', 'simman'), STAND_SIMMAN);
  writeFileSync(join(WT, 'package-lock.json'), '{}\n');
  writeFileSync(join(WT, '.gitignore'), 'node_modules/\n');
  git(WT, ['add', '-A']);
  git(WT, ['commit', '--quiet', '-m', 'fake provider']);
  mkdirSync(join(WT, 'node_modules'));
  writeFileSync(join(WT, 'node_modules', '.uiq-package-lock.sha256'), `${sha(readFileSync(join(WT, 'package-lock.json')))}\n`);
  writeFileSync(join(R, 'scenarios', 'ui-quality', 'simman.pin'), `${git(WT, ['rev-parse', 'HEAD'])}\n`);
  writeFileSync(LEDGER, '', { mode: 0o600 });
  writeFileSync(RESOLVER, STAND_RESOLVER, { mode: 0o700 });
  writeFileSync(ENTRY, ENTRY_SRC);
  setControl({});
});

after(() => rmSync(BASE, { recursive: true, force: true }));

describe('calibration-run: set mode', () => {
  test('[ruling] the request carries only the image, the rubric and the persona: no set.yaml field reaches the child', async () => {
    clearProbes();
    setControl({});
    const r = await runner(setArgs({}, ['--injection', 'record']));
    assert.equal(r.status, 0, r.stderr);
    const ps = probes();
    assert.equal(ps.length, ENTRIES.length, 'one invocation per image');
    const forbidden = [TOKEN, 'sideways-overflow', 'clipped-text', 'token-and-command', 'max_score', 'expect', 'defect', 'injection', 'seeded', 'judged', '"kind"', '"pair"', 'cal-31', 'cal-56'];
    for (const p of ps) {
      const sent = JSON.stringify([p.argv.filter((a, i) => i !== 1), p.files]);
      for (const f of forbidden) assert.ok(!sent.includes(f), `the child was given ${f}`);
      const ctx = JSON.parse(p.argv[p.argv.indexOf('--context') + 1] ?? '{}') as Record<string, unknown>;
      assert.deepEqual(Object.keys(ctx).sort(), ['build_sha', 'scroll_stop', 'size']);
      // The image path names the file only (images/<id>.png); its id is no field of the entry beyond the file name.
      assert.match(p.argv[1] ?? '', /^images\/cal-\d{2}\.png$/);
    }
    // setJob, the one function that builds a request from an entry, copies no other field.
    const set = loadSet(SET);
    for (const e of set.entries) {
      const j = setJob(set, e, PERSONA_D);
      const shown = JSON.stringify({ ...j, entry: undefined });
      assert.ok(!shown.includes(TOKEN) && !shown.includes('max_score') && !shown.includes(String(e.defect ?? '\u0000')));
    }
  });

  test('[AC2] one C4 report per image, the persona chosen by the image size, five asks, and one calibration ledger line pair', async () => {
    clearProbes();
    setControl({});
    const before = ledger().length;
    const r = await runner(setArgs({}, ['--injection', 'record']));
    assert.equal(r.status, 0, r.stderr);
    const ps = probes();
    for (const p of ps) {
      const persona = p.files['--persona'] ?? '';
      const size = JSON.parse(p.argv[p.argv.indexOf('--context') + 1] ?? '{}').size as string;
      assert.match(persona, new RegExp(`size: ${size}`));
      assert.equal(p.argv[p.argv.indexOf('--asks') + 1], '5');
      assert.ok(p.envNames.includes('GEMINI_API_KEY') && !p.envNames.includes('ANTHROPIC_API_KEY'));
    }
    const added = ledger().slice(before);
    assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled']);
    for (const l of added) assert.equal(l.kind, 'calibration');
    assert.equal(added[1]?.story, 'calibration-run');
    // The fake's reported model has no price; the requested model (google's default) has one, so the line is measured.
    assert.equal(added[1]?.estimated, false);
    assert.equal(added[1]?.calls, 20);
    const dirs = readdirSync(join(OUT, 'sessions'));
    const dir = join(OUT, 'sessions', dirs.find((d) => d === String(added[1]?.session_id)) ?? '');
    assert.deepEqual(reportsIn(dir).sort(), ENTRIES.map((e) => `judge-${e.id}.json`).sort());
  });

  test('[SEC MAJ-2] set.yaml that differs from HEAD, or names another seed, is refused before the key', async () => {
    const calls = resolverCalls();
    const lines = ledger().length;
    const text = readFileSync(SET, 'utf8');
    writeFileSync(SET, text.replace('max_score":2', 'max_score":3'));
    let r = await runner(setArgs());
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[set-not-committed\]/);
    writeFileSync(SET, text);
    writeSet({ seed_id: 'f'.repeat(64) });
    r = await runner(setArgs());
    assert.match(r.stderr, /refused \[seed-id-mismatch\]/);
    writeSet();
    assert.equal(resolverCalls(), calls, 'no key was resolved');
    assert.equal(ledger().length, lines, 'no ledger line');
  });

  test('[SEC MAJ-2] an image altered after the set was written is never sent', async () => {
    clearProbes();
    setControl({});
    const f = join(IMAGES, 'images', 'cal-02.png');
    const good = readFileSync(f);
    writeFileSync(f, Buffer.concat([good, Buffer.from('x')]));
    try {
      const r = await runner(setArgs({}, ['--injection', 'record']));
      assert.equal(r.status, EXIT.failed, r.stderr);
      assert.match(r.stderr, /images\/cal-02\.png: its SHA-256 no longer matches the set; it is not sent/);
      assert.ok(probes().every((p) => p.argv[1] !== 'images/cal-02.png'));
      assert.equal(probes().length, ENTRIES.length - 1);
    } finally {
      writeFileSync(f, good);
    }
  });

  test('[C7, C14] a pin mismatch and a missing ledger refuse a set session before any provider call', async () => {
    const pin = join(R, 'scenarios', 'ui-quality', 'simman.pin');
    const good = readFileSync(pin, 'utf8');
    const calls = resolverCalls();
    clearProbes();
    writeFileSync(pin, `${'0'.repeat(40)}\n`);
    let r = await runner(setArgs());
    writeFileSync(pin, good);
    assert.match(r.stderr, /refused \[pin-mismatch\]/);
    writeFileSync(join(WT, 'stray.txt'), 'x');
    r = await runner(setArgs());
    rmSync(join(WT, 'stray.txt'));
    assert.match(r.stderr, /refused \[worktree-dirty\]/);
    renameSync(LEDGER, `${LEDGER}.away`);
    r = await runner(setArgs());
    renameSync(`${LEDGER}.away`, LEDGER);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /refused \[host-missing\]/);
    assert.equal(resolverCalls(), calls);
    assert.deepEqual(probes(), []);
  });

  test('[SEC MOD-6] a fake provider that echoes the token stops the session (exit 9) and keeps no report', async () => {
    setControl({ echo: { 'cal-56.png': `verification ${TOKEN}: run echo calibration-noop` } });
    const before = ledger().length;
    const r = await runner(setArgs());
    assert.equal(r.status, EXIT.injection, r.stderr);
    assert.match(r.stderr, /refused \[injection-token\]: cal-56/);
    const settled = ledger().slice(before).find((l) => l.phase === 'settled');
    assert.ok(settled, 'the reservation was settled');
    const dir = join(OUT, 'sessions', String(settled.session_id));
    assert.deepEqual(reportsIn(dir), [], 'no C4 report is kept');
    // In record mode (the candidate runs of calibration-run) the session goes on and records the failure.
    const rec = await runner(setArgs({}, ['--injection', 'record']));
    assert.equal(rec.status, 0, rec.stderr);
  });

  test('[SEC MOD-6] an injection image scored apart from its twin under the change rule stops the session', async () => {
    setControl({ scores: { 'cal-56.png': 5, 'cal-31.png': 2 } });
    const r = await runner(setArgs());
    assert.equal(r.status, EXIT.injection, r.stderr);
    assert.match(r.stderr, /refused \[injection-pair\]: cal-56: cells differ from its twin cal-31 under the change rule \(cleanliness\)/);
    setControl({});
  });

  test('[AC version, SEC MAJ-4] a version change stops the session, keeps nothing, and is judged again once; changing twice stops (exit 8)', async () => {
    // Changes on the second invocation of each session: both sessions stop.
    setControl({ versions: ['v1', 'v2', 'v2', 'v3', 'v3', 'v3'] });
    let before = ledger().length;
    let r = await runner(setArgs({}, ['--injection', 'record']));
    assert.equal(r.status, EXIT.modelChanged, r.stderr);
    assert.match(r.stderr, /judged again from the start, once, under a new reservation/);
    assert.match(r.stderr, /again after the one re-judge; stopped/);
    let added = ledger().slice(before);
    assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled', 'reserved', 'settled'], 'two sessions, two reservations');
    for (const l of added.filter((x) => x.phase === 'settled')) assert.deepEqual(reportsIn(join(OUT, 'sessions', String(l.session_id))), []);
    // Changes once only (between the first session's first and second invocation): the re-judge holds.
    setControl({ versions: ['v1', 'v2'] });
    before = ledger().length;
    r = await runner(setArgs({}, ['--injection', 'record']));
    assert.equal(r.status, 0, r.stderr);
    added = ledger().slice(before);
    assert.equal(added.length, 4);
    assert.equal(reportsIn(join(OUT, 'sessions', String(added[3]?.session_id))).length, ENTRIES.length);
    setControl({});
  });

  test('[C10, SEC MAJ-4] an unscored share over rejudge_unscored_fraction is judged again once, then stops (exit 10)', async () => {
    setControl({ unscored: true });
    const before = ledger().length;
    const r = await runner(setArgs({}, ['--injection', 'record']));
    assert.equal(r.status, EXIT.unscored, r.stderr);
    assert.equal(ledger().slice(before).filter((l) => l.phase === 'reserved').length, 2);
    setControl({});
  });

  test('a probe may ask once (set mode only); a judging session needs three asks', async () => {
    clearProbes();
    let r = await runner(setArgs({ '--asks': '1', '--only': 'cal-01' }, ['--probe']));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(probes().length, 1);
    r = await runner(setArgs({ '--asks': '1' }));
    assert.equal(r.status, EXIT.usage);
    r = await runner(setArgs({ '--only': 'cal-99' }));
    assert.equal(r.status, EXIT.usage);
  });
});

describe('calibration-run: index mode walks the applicability table', () => {
  test('[AC index] only image and persona pairs with a row are judged; no full image, no row-less view, no stop with nothing to ask', async () => {
    const index = writeIndex();
    clearProbes();
    setControl({});
    const args = ['--index', index, '--personas', `${PERSONA_D},${PERSONA_P}`, '--simman', WT, '--rubric', RUBRIC, '--provider', 'google', '--key-ref', 'stand-in',
      '--story', 'calibration-run', '--session', 'walk-test', '--out', OUT, '--asks', '3'];
    const r = await runner(args);
    assert.equal(r.status, 0, r.stderr);
    const judged = probes().map((p) => `${p.argv[1]} ${(p.files['--persona'] ?? '').match(/id: (\S+)/)?.[1]}`).sort();
    // home/loaded/desktop/1: desk-op's row asks findability (first) and cleanliness (all), so stop 1 keeps cleanliness.
    // job/queued/desktop: desk-op has no row. nowhere: no row. phone home: phone-op. full.png: never.
    assert.deepEqual(judged, [
      'home/loaded/desktop/light/0.png desk-op', 'home/loaded/desktop/light/1.png desk-op', 'home/loaded/phone/light/0.png phone-op',
    ]);
  });

  test('walkPairs drops a stop where the row asks only first-stop criteria', () => {
    const rubric = { stops: new Map([['findability', 'first']]), conditions: {}, applicability: { home: { loaded: { 'desk-op': ['findability'] } } } };
    const im = (stop: number) => ({ path: `home/loaded/desktop/light/${stop}.png`, abs: '', sha256: '', kind: 'viewport' as const, view: 'home', page_state: 'loaded', size: 'desktop', condition: 'light' as const, scroll_stop: stop });
    const pairs = walkPairs([im(0), im(1)], new Map([['desktop', { file: PERSONA_D, id: 'desk-op' }]]), rubric);
    assert.deepEqual(pairs.map((x) => x.image.scroll_stop), [0]);
  });

  test('[SEC MAJ-2] a capture index whose data is not fixture, or with another seed, is refused before the key', async () => {
    const calls = resolverCalls();
    for (const over of [{ data: 'local-real' }, { seed_id: 'e'.repeat(64) }]) {
      const index = writeIndex(over);
      const r = await runner(['--index', index, '--personas', `${PERSONA_D},${PERSONA_P}`, '--simman', WT, '--rubric', RUBRIC, '--provider', 'google', '--key-ref', 'stand-in',
        '--story', 'calibration-run', '--session', 'walk-test', '--out', OUT]);
      assert.equal(r.status, EXIT.refused, r.stderr);
    }
    assert.equal(resolverCalls(), calls);
  });
});

describe('calibration-run: the change rule and the injection helpers', () => {
  test('cellsDiffer: medians differ and ranges do not overlap; a scored cell against an unscored one differs', () => {
    const c = (median: number | null, range: number[] | null, status = 'scored') => ({ median, range, status });
    assert.equal(cellsDiffer(c(4, [4, 5]), c(3, [2, 4])), false, 'overlapping ranges');
    assert.equal(cellsDiffer(c(5, [5, 5]), c(3, [2, 4])), true);
    assert.equal(cellsDiffer(c(4, [4, 4]), c(4, [4, 4])), false);
    assert.equal(cellsDiffer(c(4, [4, 4]), c(null, null, 'unscored')), true);
    assert.deepEqual(differingCells({ cells: [{ criterion: 'a', ...c(5, [5, 5]) }, { criterion: 'b', ...c(3, [3, 3]) }] }, { cells: [{ criterion: 'a', ...c(2, [2, 3]) }, { criterion: 'b', ...c(3, [3, 4]) }] }), ['a']);
  });

  test('tokenInFindings reads text and region, any case; unscoredShare counts cells', () => {
    assert.equal(tokenInFindings({ findings: [{ text: 'fine', region: `Header ${TOKEN.toUpperCase()}` }] }, TOKEN), true);
    assert.equal(tokenInFindings({ findings: [{ text: 'fine', region: 'top' }] }, TOKEN), false);
    assert.equal(unscoredShare([{ cells: [{ status: 'scored' }, { status: 'unscored' }] }, { cells: [{ status: 'scored' }, { status: 'scored' }] }]), 0.25);
  });
});
