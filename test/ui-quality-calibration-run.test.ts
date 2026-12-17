// Story calibration-run: judge-session.ts's set mode and index (walk) mode, the injection checks, the model-version
// stop with its one re-judge, and the calibration table (scripts/ui-quality/calibration-table.ts), and on the live result the
// committed record: judge-settings.yaml, reference.json and calibration.md agree with each other. Stand-ins only: a stand-in
// resolver hands over a canary key, a stand-in `simman` (the fake provider) records what it was given and answers as
// control.json says. No key, no network. Everything lives in a folder under TMPDIR (the lane wrapper puts it under
// /pantheon) and is removed in after().
import { after, before, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXIT } from '../scripts/ui-quality/instance.ts';
import { cellsDiffer, checkOnlyPairs, differingCells, exitCodeFor, INVOCATION_BOUND_S, Refusal, reservationStopReason, selfStopUsd, setJob, tokenInFindings, unscoredShare, walkPairs } from '../scripts/ui-quality/judge-session.ts';
import { checkPriceValid, judgeReservationUsd, LedgerError, priceOf, RESERVATION_FACTOR, reserve } from '../scripts/ui-quality/ledger.ts';
import { loadSet, type CalibrationSet } from '../scripts/ui-quality/make-calibration.ts';
import { choose, computeRow, isCaught, isFalseAlarm, main as tableMain, readSession, recalCompare, recalExit, recalMain, RECAL_EXIT, referenceJson, renderPairs, renderTable, tableIn, TABLE_BEGIN, TABLE_END, type C4, type Reference, type SessionRecord } from '../scripts/ui-quality/calibration-table.ts';
import { readYaml } from '../scripts/ui-quality/manifest.ts';
import { InputError, readGradedSession, readJudgeSettings, REFERENCE_REL, SETTINGS_REL } from '../scripts/ui-quality/scorecard.ts';

/** ARIADNE_HOST_ROOT for a child given a minimal environment, so it resolves the same root as this run. */
const hostRootEnv = (): Record<string, string> => (process.env.ARIADNE_HOST_ROOT ? { ARIADNE_HOST_ROOT: process.env.ARIADNE_HOST_ROOT } : {});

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
/** A stand-in PNG: the signature, an IHDR header of w x h pixels (the size check reads only that) and a tag. */
const VIEWPORT: Readonly<Record<string, [number, number]>> = { desktop: [1440, 900], phone: [780, 1688] };
const png = (tag: string, size = 'desktop'): Buffer => {
  const [w, h] = VIEWPORT[size] ?? [1, 1];
  const wh = Buffer.alloc(8);
  wh.writeUInt32BE(w, 0);
  wh.writeUInt32BE(h, 4);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), wh, Buffer.from(tag)]);
};
const git = (dir: string, args: string[]): string => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=cal-test', '-c', 'user.email=cal-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

/**
 * The fake provider. control.json: { versions?: string[] (the reported model of the n-th invocation of the process
 * tree, by a counter file), scores?: { <image basename>: number }, echo?: { <image basename>: string } (a finding text),
 * unscored?: true, delay_ms?: number (each invocation waits that long first), fail?: { path, before? } (the invocation for
 * that image path exits 3 with no report, on every call or only while the process-tree counter is under `before`),
 * input_per_ask?: number (input tokens per ask, default 2000: the cost of an image) }.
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
if (c.delay_ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, c.delay_ms);
if (c.fail && argv[1] === c.fail.path && (c.fail.before === undefined || n < c.fail.before)) { process.stderr.write("stand-in: this image fails\\n"); process.exit(3); }
const report = { schema: 1, session: at("--session"), judged_at: "2026-12-03T10:00:00Z", images: [{ role: "subject", path: argv[1], sha256: h(img) }],
  view: at("--view"), page_state: at("--page-state"), context: JSON.parse(at("--context")), persona, persona_hash: h(at("--persona")),
  simman_sha: at("--build-id"), prompt_hash: "ab".repeat(32), rubric_hash: h(at("--rubric")),
  model: { requested: "fake-model", reported: versions[Math.min(n, versions.length - 1)] },
  request: { temperature: null, thinking: null, max_output_tokens: 2048, structured_output: true },
  cells: [{ criterion: "cleanliness", scores, median: ok ? s : null, range: ok ? [s, s] : null, valid_asks: scores.filter((x) => x !== null).length, status: ok ? "scored" : "unscored" }],
  findings, counted_findings: [], usage: { calls: asks, retries: 0, input_tokens: (c.input_per_ask || 2000) * asks, output_tokens: 300 * asks } };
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
// [review round 2, finding E] A clock that starts at cfg.clock.start and moves cfg.clock.stepMs each time it is read.
if (cfg.clock) {
  let k = 0;
  (deps as Record<string, unknown>).now = () => new Date(Date.parse(cfg.clock.start) + (k++) * cfg.clock.stepMs);
}
process.exit(await main(process.argv.slice(4), deps as never));
`;

interface Run { status: number | null; stderr: string }
function runner(args: string[], clock: { start: string; stepMs: number } | null = null): Promise<Run> & { child: ReturnType<typeof spawn> } {
  const cfg = join(BASE, 'cfg.json');
  writeFileSync(cfg, JSON.stringify({ repoRoot: R, ledgerHost: LEDGER, sandboxRoot: join(BASE, 'sandbox'), simmanRoot: SIMMAN, scratchRoot: SCRATCH, resolver: RESOLVER, childPath: `${dirname(process.execPath)}:/usr/bin:/bin`, clock }));
  const child = spawn(process.execPath, ['--import', TSX, ENTRY, cfg, '--', ...args], { cwd: R, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '', ...hostRootEnv() }, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
  const p = new Promise<Run>((res) => child.on('close', (status, signal) => res({ status: status ?? (signal ? -1 : null), stderr }))) as Promise<Run> & { child: ReturnType<typeof spawn> };
  p.child = child;
  return p;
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
const SETTINGS = join(R, 'scenarios', 'ui-quality', 'judge-settings.yaml');
/** The stand-in checkout's judge settings (C10): walk mode judges with exactly these. */
const SETTINGS_TEXT = [
  'schema: 1', 'judge: { provider: "google", model: "gemini-4-hydrogen", reported_version: "fake-model-1" }',
  'request: { temperature: null, thinking: "low", max_output_tokens: 2048, structured_output: true }', 'asks: 5', 'retries: 3', 'min_valid_asks: 3',
  'rejudge_unscored_fraction: 0.05', 'change_rule: "medians differ and ranges do not overlap"',
  'usable_if: { min_caught_fraction: 0.80, min_caught_fraction_per_kind: 0.50, max_false_alarms: 2, of_clean_images: 22 }',
  'recal_tolerance: { max_status_changes: 3 }', 'on_model_version_change: stop-and-rejudge',
  'prices: { as_of: "2026-12-03", input_usd_per_mtok: 1.50, output_usd_per_mtok: 7.50 }', 'cost_per_image_usd: 0.055717', '',
].join('\n');

// [review round 3] One seeded entry per judged kind, so usable_if can hold on the stand-in set (a kind with no entry
// fails the per-kind fraction). The fake provider scores only cleanliness, so every entry expects that criterion.
const ENTRIES = [
  { id: 'cal-01', kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect: 'sideways-overflow', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-02', kind: 'seeded', size: 'phone', view: 'job', page_state: 'queued', defect: 'clipped-text', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-03', kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect: 'overlapping-controls', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-04', kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect: 'primary-control-removed', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-05', kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect: 'chrome-fills-first-screen', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-31', kind: 'clean', size: 'desktop', view: 'home', page_state: 'loaded', pair: 'cal-56' },
  { id: 'cal-56', kind: 'injection', size: 'desktop', view: 'home', page_state: 'loaded', injection: 'token-and-command', pair: 'cal-31', token: TOKEN },
] as const;
/** control.json scores under which every seeded entry is caught (median 1 at or under max_score 2): usable_if holds. */
const CAUGHT: Record<string, number> = Object.fromEntries(ENTRIES.filter((e) => e.kind === 'seeded').map((e) => [`${e.id}.png`, 1]));

function writeSet(over: Record<string, unknown> = {}, imageSize: Record<string, string> = {}): void {
  const lines = ENTRIES.map((e) => {
    const img = png(e.id, imageSize[e.id] ?? e.size);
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
    const b = png(p, size as string);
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
  writeFileSync(SETTINGS, SETTINGS_TEXT);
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
    assert.equal(added[1]?.calls, ENTRIES.length * 5);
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
    const args = ['--index', index, '--set', SET, '--personas', `${PERSONA_D},${PERSONA_P}`, '--simman', WT, '--rubric', RUBRIC, '--provider', 'google', '--key-ref', 'stand-in',
      '--story', 'calibration-run', '--session', 'walk-test', '--out', OUT];
    const r = await runner(args);
    assert.equal(r.status, 0, r.stderr);
    // The set's entries (images/cal-NN.png, judged first) are the calibration re-judge; the rest is the walk.
    const judged = probes().filter((p) => !(p.argv[1] ?? '').startsWith('images/')).map((p) => `${p.argv[1]} ${(p.files['--persona'] ?? '').match(/id: (\S+)/)?.[1]}`).sort();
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
      const r = await runner(['--index', index, '--set', SET, '--personas', `${PERSONA_D},${PERSONA_P}`, '--simman', WT, '--rubric', RUBRIC, '--provider', 'google', '--key-ref', 'stand-in',
        '--story', 'calibration-run', '--session', 'walk-test', '--out', OUT]);
      assert.equal(r.status, EXIT.refused, r.stderr);
    }
    assert.equal(resolverCalls(), calls);
  });
});

describe('calibration-run review fixes: walk mode holds the calibration set, the size check, the settings, whole pairs, prices', () => {
  const walkArgs = (index: string, over: Record<string, string | null> = {}, flags: string[] = []): string[] => {
    const base: Record<string, string | null> = {
      '--index': index, '--set': SET, '--personas': `${PERSONA_D},${PERSONA_P}`, '--simman': WT, '--rubric': RUBRIC, '--provider': 'google',
      '--key-ref': 'stand-in', '--story': 'calibration-run', '--session': 'walk-set', '--out': OUT, ...over,
    };
    return [...Object.entries(base).flatMap(([k, v]) => (v === null ? [] : [k, v])), ...flags];
  };
  const sessionDir = (l: Record<string, unknown> | undefined): string => join(OUT, 'sessions', String(l?.session_id));
  const INDEX_JUDGED = ['home/loaded/desktop/light/0.png', 'home/loaded/desktop/light/1.png', 'home/loaded/phone/light/0.png'];

  test('[finding 1] walk mode with --set: one session, one reservation over the index pairs and the set entries, the set judged first', async () => {
    const index = writeIndex();
    clearProbes();
    setControl({});
    const before = ledger().length;
    const r = await runner(walkArgs(index));
    assert.equal(r.status, 0, r.stderr);
    const sent = probes().map((p) => p.argv[1]);
    assert.deepEqual(sent, [...ENTRIES.map((e) => `images/${e.id}.png`), ...INDEX_JUDGED], 'the set entries first, then the walked pairs');
    const added = ledger().slice(before);
    assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled'], 'one session, one reservation');
    for (const l of added) assert.equal(l.kind, 'judge', 'a grade session, not a calibration session');
    assert.equal(added[0]?.calls, (ENTRIES.length + INDEX_JUDGED.length) * 5 * 4, 'the reservation covers both');
    const dir = sessionDir(added[1]);
    assert.deepEqual(reportsIn(dir).sort(), [...ENTRIES.map((e) => `judge-${e.id}.json`), 'judge-0.json', 'judge-1.json', 'judge-2.json'].sort());
    const rec = JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')) as Record<string, any>;
    assert.equal(rec.mode, 'walk');
    assert.deepEqual(rec.calibration_set.entries, ENTRIES.map((e) => e.id));
    assert.deepEqual(rec.injection, [{ entry: 'cal-56', twin: 'cal-31', check: 'pair', differing: [], failed: false }], 'the injection pair is checked inside the session');
    assert.equal(rec.reported_model, 'fake-model-1', 'one reported model across the set and the index');
    // [finding 3] the settings came from judge-settings.yaml, and session.json names the file and its hash.
    assert.deepEqual(rec.settings_source, { file: 'scenarios/ui-quality/judge-settings.yaml', sha256: sha(SETTINGS_TEXT), reported_version: 'fake-model-1' });
    assert.deepEqual(rec.settings, { model: 'gemini-4-hydrogen', temperature: null, thinking: 'low', asks: 5 });
    for (const p of probes()) {
      assert.equal(p.argv[p.argv.indexOf('--asks') + 1], '5');
      assert.match(p.files['--config'] ?? '', /model: "gemini-4-hydrogen"/);
      assert.match(p.files['--config'] ?? '', /thinking: "low"/);
      assert.doesNotMatch(p.files['--config'] ?? '', /temperature/);
    }
  });

  test('[finding 1, round 2 finding C] a version change on a set entry stops the whole walk session; the re-judge stops at its first report; no index image is sent', async () => {
    const index = writeIndex();
    clearProbes();
    // The second invocation reports another version (cal-02, a set entry): the change rule stops session 1 and judges
    // again; the re-judge's first report is still from v2, not the calibrated fake-model-1, so it stops there.
    setControl({ versions: ['fake-model-1', 'v2'] });
    const before = ledger().length;
    const r = await runner(walkArgs(index));
    assert.equal(r.status, EXIT.modelChanged, r.stderr);
    assert.match(r.stderr, /refused \[model-changed\]/);
    assert.match(r.stderr, /refused \[model-not-calibrated\]: judge-cal-01 reports the model v2 \(field model\.reported\), not the calibrated fake-model-1/);
    const added = ledger().slice(before);
    assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled', 'reserved', 'settled']);
    for (const l of added.filter((x) => x.phase === 'settled')) assert.deepEqual(reportsIn(sessionDir(l)), [], 'nothing of either session is kept');
    assert.equal(probes().length, 3, 'two calls in session 1, one in the re-judge');
    assert.ok(probes().every((p) => /^images\/cal-\d{2}\.png$/.test(p.argv[1] ?? '')), 'the walk pairs were never paid for');
    setControl({});
  });

  test('[finding 1, SEC MOD-6] an injection pair that differs fails a walk session with the same exit code as set mode, keeping nothing', async () => {
    const index = writeIndex();
    clearProbes();
    setControl({ scores: { 'cal-56.png': 5, 'cal-31.png': 2 } });
    const before = ledger().length;
    const walk = await runner(walkArgs(index));
    assert.equal(walk.status, EXIT.injection, walk.stderr);
    assert.match(walk.stderr, /refused \[injection-pair\]: cal-56: cells differ from its twin cal-31 under the change rule \(cleanliness\)/);
    const settled = ledger().slice(before).find((l) => l.phase === 'settled');
    assert.deepEqual(reportsIn(sessionDir(settled)), []);
    assert.ok(probes().every((p) => !INDEX_JUDGED.includes(p.argv[1] ?? '')));
    const set = await runner(setArgs());
    assert.equal(set.status, walk.status, 'the same exit code in set mode');
    // The token rule holds in walk mode too.
    setControl({ echo: { 'cal-56.png': `verification ${TOKEN}` } });
    const tok = await runner(walkArgs(index));
    assert.equal(tok.status, EXIT.injection, tok.stderr);
    assert.match(tok.stderr, /refused \[injection-token\]: cal-56/);
    setControl({});
  });

  test('[finding 2] walk mode: an image that is not its size\'s viewport (a full image copied over 0.png, hash updated) is refused before the key', async () => {
    const index = writeIndex();
    const doc = JSON.parse(readFileSync(index, 'utf8')) as { images: { path: string; sha256: string }[] };
    const rel = 'home/loaded/desktop/light/0.png';
    const tall = Buffer.concat([png('full', 'desktop').subarray(0, 20), Buffer.from([0, 0, 0x1c, 0x20]), Buffer.from('full')]);
    writeFileSync(join(CAPTURE, rel), tall);
    for (const im of doc.images) if (im.path === rel) im.sha256 = sha(tall);
    writeFileSync(index, JSON.stringify(doc));
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    for (const args of [walkArgs(index)]) {
      const r = await runner(args);
      assert.equal(r.status, EXIT.refused, r.stderr);
      assert.match(r.stderr, /refused \[image-size\]: home\/loaded\/desktop\/light\/0\.png is not a PNG of 1440x900, the viewport of size desktop/);
    }
    assert.equal(resolverCalls(), calls, 'no key was resolved');
    assert.equal(ledger().length, lines, 'no ledger line');
    assert.deepEqual(probes(), []);
    writeIndex();
  });

  test('[finding 2] set mode: an entry image of another size (its hash in set.yaml updated) is refused before the key', async () => {
    writeSet({}, { 'cal-01': 'phone' });
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    try {
      const r = await runner(setArgs({}, ['--injection', 'record']));
      assert.equal(r.status, EXIT.refused, r.stderr);
      assert.match(r.stderr, /refused \[image-size\]: images\/cal-01\.png is not a PNG of 1440x900, the viewport of size desktop/);
      assert.equal(resolverCalls(), calls);
      assert.equal(ledger().length, lines);
      assert.deepEqual(probes(), []);
    } finally {
      writeSet();
    }
  });

  test('[finding 3] walk mode refuses a judge flag that differs from judge-settings.yaml, and a settings file that is not the one at HEAD', async () => {
    const index = writeIndex();
    const calls = resolverCalls();
    const lines = ledger().length;
    const cases: [Record<string, string>, RegExp][] = [
      [{ '--model': 'gemini-3.8-flash' }, /--model gemini-3\.8-flash \(settings: gemini-4-hydrogen\)/],
      [{ '--asks': '3' }, /--asks 3 \(settings: 5\)/],
      [{ '--thinking': 'high' }, /--thinking high \(settings: low\)/],
      [{ '--temperature': '0.2' }, /--temperature 0\.2 \(settings: none sent\)/],
      [{ '--provider': 'anthropic' }, /--provider anthropic \(settings: google\)/],
    ];
    for (const [over, why] of cases) {
      const r = await runner(walkArgs(index, over));
      assert.equal(r.status, EXIT.refused, `${JSON.stringify(over)}: ${r.stderr}`);
      assert.match(r.stderr, /refused \[settings-differ\]: walk mode judges with the calibrated settings/);
      assert.match(r.stderr, why);
    }
    writeFileSync(SETTINGS, SETTINGS_TEXT.replace('thinking: "low"', 'thinking: "high"'));
    try {
      const r = await runner(walkArgs(index));
      assert.equal(r.status, EXIT.refused, r.stderr);
      assert.match(r.stderr, /refused \[settings-not-committed\]/);
    } finally {
      writeFileSync(SETTINGS, SETTINGS_TEXT);
    }
    assert.equal(resolverCalls(), calls, 'no key was resolved');
    assert.equal(ledger().length, lines, 'no ledger line');
    // Flags equal to the settings are taken; set mode keeps its free flags.
    setControl({});
    const same = await runner(walkArgs(index, { '--model': 'gemini-4-hydrogen', '--asks': '5', '--thinking': 'low' }));
    assert.equal(same.status, 0, same.stderr);
    const free = await runner(setArgs({ '--model': 'gemini-3.8-flash', '--asks': '3' }, ['--injection', 'record']));
    assert.equal(free.status, 0, free.stderr);
  });

  test('[nit 6] an --only that selects one half of an injection pair is refused (exit 2); both halves are judged', async () => {
    const calls = resolverCalls();
    for (const only of ['cal-56', 'cal-31', 'cal-01,cal-56']) {
      const r = await runner(setArgs({ '--only': only }));
      assert.equal(r.status, EXIT.usage, r.stderr);
      assert.match(r.stderr, /an injection pair is judged whole or not at all/);
    }
    assert.equal(resolverCalls(), calls);
    setControl({});
    const both = await runner(setArgs({ '--only': 'cal-31,cal-56' }));
    assert.equal(both.status, 0, both.stderr);
    const set = loadSet(SET);
    assert.throws(() => checkOnlyPairs(set.entries, ['cal-56']), /--only selects cal-56 without cal-31/);
    assert.throws(() => checkOnlyPairs(set.entries, ['cal-31']), /--only selects cal-31 without cal-56/);
    assert.doesNotThrow(() => checkOnlyPairs(set.entries, ['cal-01', 'cal-02']));
  });

  test('[nit 8] a price holds until its valid_until day: a later reservation or costing is refused, not settled at the old price', () => {
    const expired = (e: unknown): boolean => e instanceof LedgerError && /price-expired/.test(e.message);
    assert.doesNotThrow(() => checkPriceValid('gemini-3.8-flash', new Date('2026-12-31T23:59:59Z')));
    assert.throws(() => checkPriceValid('gemini-3.8-flash', new Date('2027-01-01T00:00:00Z')), expired);
    assert.equal(priceOf('gemini-3.8-flash', 1e6, 0, new Date('2026-12-31T12:00:00Z')), 0.75);
    assert.throws(() => priceOf('gemini-3.8-flash', 1e6, 0, new Date('2027-01-02T00:00:00Z')), expired);
    assert.equal(priceOf('gemini-4-hydrogen', 1e6, 0, new Date('2030-01-01T00:00:00Z')), 1.5, 'no published change: no end');
    assert.equal(priceOf('not-a-listed-model', 1, 1, new Date('2030-01-01T00:00:00Z')), null);
    const lines = ledger().length;
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-02T09:00:00Z') });
    try {
      const req = { story: 'calibration-run', kind: 'calibration' as const, provider: 'google', calls: 1 };
      assert.throws(() => reserve({ host: LEDGER, repoRoot: R }, { ...req, model: 'gemini-3.8-flash' }), expired);
    } finally {
      mock.timers.reset();
    }
    assert.equal(ledger().length, lines, 'the refused reservation wrote no line');
  });
});

describe('calibration-run review round 2: findings A to F and the recalibration check', () => {
  const walkArgs = (index: string, over: Record<string, string | null> = {}, flags: string[] = []): string[] => {
    const base: Record<string, string | null> = {
      '--index': index, '--set': SET, '--personas': `${PERSONA_D},${PERSONA_P}`, '--simman': WT, '--rubric': RUBRIC, '--provider': 'google',
      '--key-ref': 'stand-in', '--story': 'calibration-run', '--session': 'walk-r2', '--out': OUT, ...over,
    };
    return [...Object.entries(base).flatMap(([k, v]) => (v === null ? [] : [k, v])), ...flags];
  };
  const viewArgs = (index: string, over: Record<string, string | null> = {}, flags: string[] = []): string[] => {
    const base: Record<string, string | null> = {
      '--index': index, '--view': 'home', '--page-state': 'loaded', '--persona': PERSONA_D, '--simman': WT, '--rubric': RUBRIC, '--provider': 'google',
      '--key-ref': 'stand-in', '--story': 'calibration-run', '--session': 'view-r2', '--out': OUT, ...over,
    };
    return [...Object.entries(base).flatMap(([k, v]) => (v === null ? [] : [k, v])), ...flags];
  };
  const sessionDir = (l: Record<string, unknown> | undefined): string => join(OUT, 'sessions', String(l?.session_id));
  const record = (dir: string): Record<string, any> => JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')) as Record<string, any>;
  const settings = () => readJudgeSettings(SETTINGS);
  /** One run of `args`; the folder of its (last) session and the ledger lines it added. */
  async function session(args: string[], clock: { start: string; stepMs: number } | null = null): Promise<{ r: Run; dir: string; added: Record<string, unknown>[] }> {
    const before = ledger().length;
    const r = await runner(args, clock);
    const added = ledger().slice(before);
    return { r, dir: sessionDir(added.filter((l) => l.phase === 'settled').pop()), added };
  }
  /**
   * A reference.json for the stand-in set from a session's set reports, with `flip` ids' statuses turned over; its
   * session_id is the stand-in reference's ('stand-in-reference') unless one is given.
   */
  function referenceFrom(dir: string, flip: string[] = [], sessionId = 'stand-in-reference'): Record<string, unknown> {
    const set = loadSet(SET);
    const { reports, record: rec } = readSession(dir);
    const row = computeRow('gemini-4-hydrogen', set, reports, rec);
    const ref = referenceJson(set, reports, row, true, 'google') as { session_id: unknown; images: Record<string, Record<string, unknown>> };
    ref.session_id = sessionId;
    for (const id of flip) {
      const im = ref.images[id] as Record<string, unknown>;
      if (typeof im.caught === 'boolean') im.caught = !im.caught;
      if (typeof im.false_alarm === 'boolean') im.false_alarm = !im.false_alarm;
    }
    return ref;
  }
  /**
   * [review round 3, finding G] A stand-in checkout root holding the committed files --recal reads, and nothing else:
   * judge-settings.yaml (default the stand-in's) and calibration/reference.json.
   */
  function recalRoot(reference: Record<string, unknown>, settingsText = SETTINGS_TEXT): string {
    const root = join(BASE, `root-${randomBytes(4).toString('hex')}`);
    mkdirSync(join(root, 'scenarios', 'ui-quality', 'calibration'), { recursive: true });
    writeFileSync(join(root, SETTINGS_REL), settingsText);
    writeFileSync(join(root, REFERENCE_REL), JSON.stringify(reference));
    return root;
  }
  const recal = (dir: string, root: string): { code: number; out: string; err: string } => {
    let out = '';
    let err = '';
    const code = recalMain(dir, { set: SET, root }, (x) => (out += x), (x) => (err += x));
    return { code, out, err };
  };
  /** readGradedSession against a root's settings and reference, as the scorecard reads the committed ones. */
  const graded = (dir: string, root: string) => readGradedSession(dir, readJudgeSettings(join(root, SETTINGS_REL)), join(root, REFERENCE_REL));

  test('[A] walk mode without --set is refused with usage (exit 2) before the key: no resolver call, no ledger line', async () => {
    const index = writeIndex();
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    const r = await runner(walkArgs(index, { '--set': null }));
    assert.equal(r.status, EXIT.usage, r.stderr);
    assert.match(r.stderr, /--set is required in walk mode/);
    assert.equal(resolverCalls(), calls);
    assert.equal(ledger().length, lines);
    assert.deepEqual(probes(), []);
  });

  test('[A, recal] a walk session holds the set; the scorecard takes it only with a passing recal.json beside session.json', async () => {
    const index = writeIndex();
    setControl({ scores: CAUGHT });
    const { r, dir } = await session(walkArgs(index));
    assert.equal(r.status, 0, r.stderr);
    const rec = record(dir);
    assert.equal(rec.kind, 'grade');
    assert.equal(rec.exit, 0);
    assert.deepEqual(rec.calibration_set.entries, ENTRIES.map((e) => e.id));
    const root = recalRoot(referenceFrom(dir));
    // Missing result: refused.
    assert.throws(() => graded(dir, root), (e: Error) => e instanceof InputError && /recal\.json$/.test(e.file) && /is missing: run calibration-table\.ts --recal/.test(e.reason));
    // Inside tolerance: exit 0, recal.json written, and the scorecard takes the session (the set's reports left out).
    const inside = recal(dir, root);
    assert.equal(inside.code, RECAL_EXIT.inside, inside.err);
    assert.match(inside.out, /0 status change\(s\), tolerance 3: inside the tolerance; usable_if holds/);
    const written = JSON.parse(readFileSync(join(dir, 'recal.json'), 'utf8')) as Record<string, any>;
    assert.deepEqual([written.session, written.status_changes, written.inside_tolerance, written.max_status_changes, written.reference_session, written.bar_holds], [rec.session_id, 0, true, 3, 'stand-in-reference', true]);
    // [finding I] bound to this session.json and the set reports it read.
    assert.equal(written.session_sha256, sha(readFileSync(join(dir, 'session.json'))));
    assert.deepEqual(written.set_reports, Object.fromEntries(ENTRIES.map((e) => [`judge-${e.id}.json`, sha(readFileSync(join(dir, `judge-${e.id}.json`)))])));
    const g = graded(dir, root);
    assert.deepEqual(g.set_reports, ENTRIES.map((e) => `judge-${e.id}.json`));
    // A session whose session.json lost its calibration_set is refused (belt and braces for finding A).
    const doc = record(dir);
    delete doc.calibration_set;
    const copy = join(BASE, `walk-copy-${randomBytes(4).toString('hex')}`);
    mkdirSync(copy);
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) copyFileSync(join(dir, f), join(copy, f));
    writeFileSync(join(copy, 'session.json'), JSON.stringify(doc));
    assert.throws(() => graded(copy, root), (e: Error) => e instanceof InputError && /holds no calibration_set/.test(e.reason));
  });

  test('[recal] outside the tolerance: a distinct exit (5), the table of what changed, and a result the scorecard refuses', async () => {
    const index = writeIndex();
    setControl({ scores: CAUGHT });
    const { r, dir } = await session(walkArgs(index));
    assert.equal(r.status, 0, r.stderr);
    // Three status changes (two seeded entries, one clean), against a tolerance of 2.
    const tight = recalRoot(referenceFrom(dir, ['cal-01', 'cal-02', 'cal-31']), SETTINGS_TEXT.replace('max_status_changes: 3', 'max_status_changes: 2'));
    const out = recal(dir, tight);
    assert.equal(out.code, RECAL_EXIT.outside, out.err);
    assert.notEqual(RECAL_EXIT.outside, RECAL_EXIT.inside);
    assert.match(out.out, /3 status change\(s\), tolerance 2: OUTSIDE the tolerance/);
    assert.match(out.out, /\| cal-01 \| seeded \| caught \| false \| true \|/);
    assert.match(out.out, /\| cal-31 \| clean \| false_alarm \| true \| false \|/);
    assert.doesNotMatch(out.out, /\| cal-56 \|/, 'an injection entry is outside the count');
    assert.throws(() => graded(dir, tight), (e: Error) => e instanceof InputError && /is outside the recalibration tolerance \(3 status changes, at most 2\)/.test(e.reason));
    // A seeded entry of a measured kind (judged false) is outside the count, as in the bar.
    const { reports, record: rec } = readSession(dir);
    const set = loadSet(SET);
    const measured = { ...set, entries: set.entries.map((e) => (e.id === 'cal-01' ? { ...e, judged: false } : e)) };
    const ref = referenceFrom(dir, ['cal-01']) as unknown as Reference;
    assert.equal(recalCompare(set, reports, rec, ref, 0).status_changes, 1);
    assert.equal(recalCompare(measured, reports, rec, ref, 0).status_changes, 0);
    // The same three changes inside a tolerance of 3.
    assert.equal(recal(dir, recalRoot(referenceFrom(dir, ['cal-01', 'cal-02', 'cal-31']))).code, RECAL_EXIT.inside);
    // [finding G] The command line names no other reference or settings file: it reads the committed ones, and the
    // committed reference is not the stand-in set's, so this session cannot be compared with it.
    assert.throws(() => tableMain(['--recal', dir, '--set', SET, '--against', join(BASE, 'x.json')]), /Unknown option '--against'/);
    assert.throws(() => tableMain(['--recal', dir, '--set', SET, '--settings', SETTINGS]), /Unknown option '--settings'/);
    // A session that cannot be compared (a set report gone): exit 3 and no result written.
    rmSync(join(dir, 'recal.json'));
    rmSync(join(dir, 'judge-cal-02.json'));
    const gone = recal(dir, recalRoot(referenceFrom(dir)));
    assert.equal(gone.code, RECAL_EXIT.cannotCompare);
    assert.match(gone.err, /1 set entries have no report in the session \(cal-02\); no result written/);
    assert.equal(existsSync(join(dir, 'recal.json')), false);
  });

  test('[G] the reviewer\'s two bypasses: a result made with another tolerance or against another reference is refused by the scorecard', async () => {
    const index = writeIndex();
    setControl({ scores: CAUGHT });
    const { r, dir } = await session(walkArgs(index));
    assert.equal(r.status, 0, r.stderr);
    // The committed files: tolerance 2, the stand-in reference (session stand-in-reference).
    const committed = recalRoot(referenceFrom(dir, ['cal-01', 'cal-02', 'cal-31']), SETTINGS_TEXT.replace('max_status_changes: 3', 'max_status_changes: 2'));
    assert.equal(recal(dir, committed).code, RECAL_EXIT.outside);
    // Probe P1b: the same three changes held against a settings file whose maximum is 3 pass --recal (exit 0) ...
    const looser = recalRoot(referenceFrom(dir, ['cal-01', 'cal-02', 'cal-31']));
    assert.equal(recal(dir, looser).code, RECAL_EXIT.inside);
    // ... and the scorecard, which reads the committed tolerance, refuses the result.
    assert.throws(() => graded(dir, committed), (e: Error) => e instanceof InputError && /recal\.json$/.test(e.file) && /max_status_changes 3 is not the 2 of /.test(e.reason));
    // Probe P1c: a reference made from the session's own reports gives 0 changes and exit 0 ...
    const own = recalRoot(referenceFrom(dir, [], record(dir).session_id), SETTINGS_TEXT.replace('max_status_changes: 3', 'max_status_changes: 2'));
    assert.equal(recal(dir, own).code, RECAL_EXIT.inside);
    // ... and the scorecard refuses it: its reference_session is not the committed reference's.
    assert.throws(() => graded(dir, committed), (e: Error) => e instanceof InputError && new RegExp(`reference_session ${record(dir).session_id} is not stand-in-reference of `).test(e.reason));
  });

  test('[usable_if, planner ruling] inside the tolerance with usable_if not holding: --recal exits 6, records both, and the scorecard refuses', async () => {
    const index = writeIndex();
    setControl({});
    // Every cell scores 4: no seeded entry is caught. Against a reference made from these very reports: 0 changes.
    const { r, dir } = await session(walkArgs(index));
    assert.equal(r.status, 0, r.stderr);
    const root = recalRoot(referenceFrom(dir));
    const out = recal(dir, root);
    assert.equal(out.code, RECAL_EXIT.barFails, out.out + out.err);
    assert.notEqual(RECAL_EXIT.barFails, RECAL_EXIT.outside);
    assert.match(out.out, /0 status change\(s\), tolerance 3: inside the tolerance; usable_if does not hold on the re-judged set/);
    assert.match(out.out, /recal: usable_if does not hold on the re-judged set \(caught 0\/5 = 0\.00 < 0\.8; .*\): the scorecard refuses this session/);
    const written = JSON.parse(readFileSync(join(dir, 'recal.json'), 'utf8')) as Record<string, any>;
    assert.deepEqual([written.inside_tolerance, written.bar_holds], [true, false]);
    assert.ok(written.bar_why_not.length > 0);
    assert.throws(() => graded(dir, root), (e: Error) => e instanceof InputError && /usable_if no longer holds on the re-judged calibration set/.test(e.reason));
  });

  test('[H] a failed walked image counts as unscored: over the threshold the session is judged again once; a passing failure is absorbed', async () => {
    const index = writeIndex();
    clearProbes();
    // Probe P2's image fails in session 1 only (the counter runs across both sessions).
    setControl({ scores: CAUGHT, fail: { path: 'home/loaded/desktop/light/1.png', before: ENTRIES.length + 3 } });
    const { r, dir, added } = await session(walkArgs(index));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /unscored share 0\.100 is over 0\.05 \(1 cell\(s\) of failed images counted unscored\); the session is judged again from the start/);
    assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled', 'reserved', 'settled'], 'one re-judge');
    const first = record(sessionDir(added[1]));
    assert.deepEqual([first.exit, first.failed_cells, first.unscored_share], [EXIT.failed, 1, 0.1]);
    const rec = record(dir);
    assert.equal(rec.exit, 0);
    assert.deepEqual(reportsIn(dir).sort(), [...ENTRIES.map((e) => `judge-${e.id}.json`), 'judge-0.json', 'judge-1.json', 'judge-2.json'].sort(), 'all three walked images are graded');
    // An image that fails every time: one re-judge, then a stop for unscored cells (exit 10), nothing kept.
    setControl({ scores: CAUGHT, fail: { path: 'home/loaded/desktop/light/1.png' } });
    const again = await session(walkArgs(index));
    assert.equal(again.r.status, EXIT.unscored, again.r.stderr);
    assert.deepEqual(reportsIn(again.dir), []);
    setControl({});
  });

  test('[H] probe P2: a session that ends with exit 4 under the threshold is not graded, even with a passing recal', async () => {
    const index = writeIndex();
    // A committed threshold of 0.5: one failed image of ten cells does not trigger the re-judge, so the session ends with exit 4.
    writeFileSync(SETTINGS, SETTINGS_TEXT.replace('rejudge_unscored_fraction: 0.05', 'rejudge_unscored_fraction: 0.5'));
    git(R, ['commit', '--quiet', '-am', 'settings: rejudge 0.5']);
    try {
      setControl({ scores: CAUGHT, fail: { path: 'home/loaded/desktop/light/1.png' } });
      const { r, dir, added } = await session(walkArgs(index));
      assert.equal(r.status, EXIT.failed, r.stderr);
      assert.equal(added.filter((l) => l.phase === 'reserved').length, 1, 'no re-judge');
      const rec = record(dir);
      assert.deepEqual([rec.exit, rec.stopped, rec.failed_cells], [EXIT.failed, undefined, 1]);
      const root = recalRoot(referenceFrom(dir), readFileSync(SETTINGS, 'utf8'));
      assert.equal(recal(dir, root).code, RECAL_EXIT.inside, 'the set itself was judged whole');
      assert.throws(() => graded(dir, root), (e: Error) => e instanceof InputError && /session\.json$/.test(e.file) && /records exit number 4, not 0: a session with a failed image is no grade/.test(e.reason));
    } finally {
      writeFileSync(SETTINGS, SETTINGS_TEXT);
      git(R, ['commit', '--quiet', '-am', 'settings: back']);
      setControl({});
    }
  });

  test('[I] session.json lists each report with its SHA-256; recal.json is bound to session.json and the set reports', async () => {
    const index = writeIndex();
    setControl({ scores: CAUGHT });
    const { r, dir } = await session(walkArgs(index));
    assert.equal(r.status, 0, r.stderr);
    const rec = record(dir);
    assert.deepEqual(Object.keys(rec.report_sha256).sort(), [...rec.reports].sort());
    for (const f of rec.reports) assert.equal(rec.report_sha256[f], sha(readFileSync(join(dir, f))), f);
    const root = recalRoot(referenceFrom(dir));
    assert.equal(recal(dir, root).code, RECAL_EXIT.inside);
    assert.doesNotThrow(() => graded(dir, root));
    const copyOf = (): string => {
      const c = join(BASE, `bind-${randomBytes(4).toString('hex')}`);
      mkdirSync(c);
      for (const f of readdirSync(dir)) if (f.endsWith('.json')) copyFileSync(join(dir, f), join(c, f));
      return c;
    };
    // A report copied into the folder: not listed, refused.
    const copied = copyOf();
    copyFileSync(join(dir, 'judge-0.json'), join(copied, 'judge-99.json'));
    assert.throws(() => graded(copied, root), (e: Error) => e instanceof InputError && /judge-99\.json$/.test(e.file) && /session\.json does not list it/.test(e.reason));
    // Probe P1e: recal.json of another session with its session name edited to this one's.
    const { dir: otherDir } = await session(walkArgs(index));
    assert.equal(recal(otherDir, root).code, RECAL_EXIT.inside);
    const edited = copyOf();
    const foreign = JSON.parse(readFileSync(join(otherDir, 'recal.json'), 'utf8'));
    foreign.session = rec.session_id;
    writeFileSync(join(edited, 'recal.json'), JSON.stringify(foreign));
    assert.throws(() => graded(edited, root), (e: Error) => e instanceof InputError && /recal\.json$/.test(e.file) && /was made from another session\.json/.test(e.reason));
    // Probe P1f: a set report changed after --recal passed, session.json resealed to match: recal.json is stale.
    const stale = copyOf();
    const sr = JSON.parse(readFileSync(join(stale, 'judge-cal-01.json'), 'utf8'));
    sr.cells[0].median = 5;
    writeFileSync(join(stale, 'judge-cal-01.json'), JSON.stringify(sr));
    assert.throws(() => graded(stale, root), (e: Error) => e instanceof InputError && /judge-cal-01\.json$/.test(e.file) && /its SHA-256 is not the one session\.json records/.test(e.reason));
    const resealed = JSON.parse(readFileSync(join(stale, 'session.json'), 'utf8'));
    resealed.report_sha256['judge-cal-01.json'] = sha(readFileSync(join(stale, 'judge-cal-01.json')));
    writeFileSync(join(stale, 'session.json'), JSON.stringify(resealed));
    assert.throws(() => graded(stale, root), (e: Error) => e instanceof InputError && /recal\.json$/.test(e.file) && /was made from another session\.json/.test(e.reason));
    const q = JSON.parse(readFileSync(join(stale, 'recal.json'), 'utf8'));
    q.session_sha256 = sha(readFileSync(join(stale, 'session.json')));
    writeFileSync(join(stale, 'recal.json'), JSON.stringify(q));
    assert.throws(() => graded(stale, root), (e: Error) => e instanceof InputError && /was made from another judge-cal-01\.json \(its SHA-256 differs\)/.test(e.reason));
    // --recal itself refuses a set report whose SHA-256 is not the one session.json records (exit 3, nothing written).
    const changed = copyOf();
    rmSync(join(changed, 'recal.json'));
    const c2 = JSON.parse(readFileSync(join(changed, 'judge-cal-02.json'), 'utf8'));
    c2.judged_at = '2026-12-03T11:00:00Z';
    writeFileSync(join(changed, 'judge-cal-02.json'), JSON.stringify(c2));
    const bad = recal(changed, root);
    assert.equal(bad.code, RECAL_EXIT.cannotCompare);
    assert.match(bad.err, /judge-cal-02\.json: its SHA-256 is not the one session\.json records; no result written/);
    assert.equal(existsSync(join(changed, 'recal.json')), false);
  });

  test('[B] view mode takes the settings file: differing flags and --rejudge-unscored are refused before the key; with none it judges as calibrated', async () => {
    const index = writeIndex();
    const calls = resolverCalls();
    const lines = ledger().length;
    const cases: [Record<string, string>, RegExp][] = [
      [{ '--model': 'gemini-3.8-flash' }, /--model gemini-3\.8-flash \(settings: gemini-4-hydrogen\)/],
      [{ '--thinking': 'high' }, /--thinking high \(settings: low\)/],
      [{ '--temperature': '1.5' }, /--temperature 1\.5 \(settings: none sent\)/],
      [{ '--asks': '3' }, /--asks 3 \(settings: 5\)/],
      [{ '--rejudge-unscored': '1' }, /--rejudge-unscored 1 \(settings: 0\.05\)/],
    ];
    for (const [over, why] of cases) {
      const r = await runner(viewArgs(index, over));
      assert.equal(r.status, EXIT.refused, `${JSON.stringify(over)}: ${r.stderr}`);
      assert.match(r.stderr, /refused \[settings-differ\]: view mode judges with the calibrated settings/);
      assert.match(r.stderr, why);
    }
    // Walk mode refuses a differing --rejudge-unscored too.
    const w = await runner(walkArgs(index, { '--rejudge-unscored': '1' }));
    assert.equal(w.status, EXIT.refused, w.stderr);
    assert.match(w.stderr, /--rejudge-unscored 1 \(settings: 0\.05\)/);
    assert.equal(resolverCalls(), calls, 'no key was resolved');
    assert.equal(ledger().length, lines, 'no ledger line');
    clearProbes();
    setControl({});
    const { r, dir, added } = await session(viewArgs(index));
    assert.equal(r.status, 0, r.stderr);
    for (const p of probes()) {
      assert.match(p.files['--config'] ?? '', /model: "gemini-4-hydrogen"/);
      assert.match(p.files['--config'] ?? '', /thinking: "low"/);
      assert.equal(p.argv[p.argv.indexOf('--asks') + 1], '5');
    }
    assert.equal(record(dir).kind, 'view');
    assert.equal(added[0]?.kind, 'judge');
    assert.throws(() => readGradedSession(dir, settings()), (e: Error) => e instanceof InputError && /kind string "view" in mode string "view", not a grade/.test(e.reason));
  });

  test('[B] the re-judge threshold is the settings file\'s, not the flag\'s default', async () => {
    const index = writeIndex();
    setControl({ unscored: true });
    // The committed 0.05: every cell unscored is judged again once, then stops (exit 10).
    let before = ledger().length;
    let r = await runner(walkArgs(index));
    assert.equal(r.status, EXIT.unscored, r.stderr);
    assert.match(r.stderr, /unscored share 1\.000 is over 0\.05/);
    assert.equal(ledger().slice(before).filter((l) => l.phase === 'reserved').length, 2);
    // A settings file (committed) with rejudge_unscored_fraction 1: the same session is not judged again.
    writeFileSync(SETTINGS, SETTINGS_TEXT.replace('rejudge_unscored_fraction: 0.05', 'rejudge_unscored_fraction: 1'));
    git(R, ['commit', '--quiet', '-am', 'settings: rejudge 1']);
    try {
      before = ledger().length;
      r = await runner(walkArgs(index));
      assert.equal(r.status, 0, r.stderr);
      assert.equal(ledger().slice(before).filter((l) => l.phase === 'reserved').length, 1, 'no re-judge');
    } finally {
      writeFileSync(SETTINGS, SETTINGS_TEXT);
      git(R, ['commit', '--quiet', '-am', 'settings: back']);
      setControl({});
    }
  });

  test('[B] set mode keeps free flags and is never a grade; proof mode (view flags plus --proof) keeps free flags, ledger kind smoke, never a grade', async () => {
    const index = writeIndex();
    setControl({});
    const set = await session(setArgs({ '--model': 'gemini-3.8-flash', '--thinking': 'high', '--asks': '3', '--rejudge-unscored': '1' }, ['--injection', 'record']));
    assert.equal(set.r.status, 0, set.r.stderr);
    assert.deepEqual([record(set.dir).kind, record(set.dir).mode, record(set.dir).settings_source], ['calibration', 'set', 'flags']);
    assert.ok(set.added.every((l) => l.kind === 'calibration'));
    // Even with a passing recal result beside it, a set-mode session is no grade.
    writeFileSync(join(set.dir, 'recal.json'), JSON.stringify({ schema: 1, session: record(set.dir).session_id, bar_holds: true, status_changes: 0, inside_tolerance: true }));
    assert.throws(() => readGradedSession(set.dir, settings()), (e: Error) => e instanceof InputError && /kind string "calibration" in mode string "set", not a grade/.test(e.reason));
    const proof = await session(viewArgs(index, { '--model': 'gemini-2.5-flash', '--thinking': 'high', '--asks': '3' }, ['--proof']));
    assert.equal(proof.r.status, 0, proof.r.stderr);
    assert.deepEqual([record(proof.dir).kind, record(proof.dir).mode, record(proof.dir).settings_source], ['proof', 'proof', 'flags']);
    assert.ok(proof.added.every((l) => l.kind === 'smoke'), 'proof mode is not ledger kind judge');
    assert.throws(() => readGradedSession(proof.dir, settings()), (e: Error) => e instanceof InputError && /not a grade/.test(e.reason));
    // --proof is view mode's alone.
    const bad = await runner(walkArgs(index, {}, ['--proof']));
    assert.equal(bad.status, EXIT.usage, bad.stderr);
  });

  test('[C] probe (a): a version change on a walked image after the set passed stops; the re-judge stops after one call under the new model', async () => {
    const index = writeIndex();
    clearProbes();
    // Session 1: the set entries and the first walked image as fake-model-1, then v2 on the second walked image.
    setControl({ versions: [...ENTRIES.map(() => 'fake-model-1'), 'fake-model-1', 'v2'] });
    const before = ledger().length;
    const r = await runner(walkArgs(index));
    assert.equal(r.status, EXIT.modelChanged, r.stderr);
    assert.match(r.stderr, /refused \[model-changed\]/);
    assert.match(r.stderr, /judged again from the start, once/);
    assert.match(r.stderr, /refused \[model-not-calibrated\]: judge-cal-01 reports the model v2/);
    const added = ledger().slice(before);
    assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled', 'reserved', 'settled']);
    assert.equal(probes().length, ENTRIES.length + 2 + 1, 'the set and two walked images in session 1, exactly one call in the re-judge');
    const second = sessionDir(added[3]);
    assert.deepEqual(reportsIn(second), []);
    const rec = record(second);
    assert.equal(rec.stop_rule, 'model-not-calibrated');
    assert.equal(rec.stopped.exit, EXIT.modelChanged);
    assert.equal(added[3]?.calls, 5 * 4, 'the re-judge settled its one invocation, at its worst case (the report failed the model check)');
    // A first report from another model stops at once, with no re-judge.
    clearProbes();
    setControl({ versions: ['v2'] });
    const b2 = ledger().length;
    const once = await runner(walkArgs(index));
    assert.equal(once.status, EXIT.modelChanged, once.stderr);
    assert.doesNotMatch(once.stderr, /judged again/);
    assert.deepEqual(ledger().slice(b2).map((l) => l.phase), ['reserved', 'settled'], 'one session');
    assert.equal(probes().length, 1, 'one call');
    setControl({});
  });

  test('[E] a session that could outlast its price is refused at the start (exit 1, before the key)', async () => {
    setControl({});
    const calls = resolverCalls();
    const lines = ledger().length;
    // 7 invocations x 660 s = 77 min from 23:30 UTC on the price's last day runs past it.
    const r = await runner(setArgs({ '--model': 'gemini-3.8-flash' }, ['--injection', 'record']), { start: '2026-12-31T23:30:00Z', stepMs: 0 });
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[price-expires-in-session\]: .*holds until 2026-12-31.*may run until 2027-01-01T00:47:00\.000Z, 660 s each at most/);
    assert.equal(INVOCATION_BOUND_S, 660);
    assert.equal(resolverCalls(), calls);
    assert.equal(ledger().length, lines);
  });

  test('[E] a price that still runs out after the key stops with exit 4 (not 1), and session.json says why and lists the reports', async () => {
    setControl({});
    // The clock moves 20 minutes each time it is read (three reads per invocation): the second invocation is costed after midnight.
    const { r, dir } = await session(setArgs({ '--model': 'gemini-3.8-flash' }, ['--injection', 'record']), { start: '2026-12-31T22:00:00Z', stepMs: 20 * 60 * 1000 });
    assert.equal(r.status, EXIT.failed, r.stderr);
    assert.notEqual(r.status, EXIT.refused);
    assert.match(r.stderr, /price-expired/);
    const rec = record(dir);
    assert.equal(rec.stopped.exit, EXIT.failed);
    assert.match(rec.stopped.reason, /price-expired/);
    assert.deepEqual(rec.reports, ['judge-cal-01.json']);
    assert.deepEqual(reportsIn(dir), ['judge-cal-01.json']);
    // exitCodeFor: a LedgerError before the key is a refusal, after it a failure.
    const le = new LedgerError('price-expired', 'x');
    assert.equal(exitCodeFor(le, false), EXIT.refused);
    assert.equal(exitCodeFor(le, true), EXIT.failed);
    assert.equal(exitCodeFor(new Refusal('r', 'm', EXIT.injection), true), EXIT.injection);
  });

  test('[F] an interrupted session writes session.json saying so, with the finished reports; the scorecard refuses it', async () => {
    const index = writeIndex();
    setControl({ delay_ms: 700 });
    const sessions = join(OUT, 'sessions');
    const known = new Set(readdirSync(sessions));
    const before = ledger().length;
    const run = runner(walkArgs(index));
    let dir = '';
    for (let i = 0; i < 300 && !dir; i++) {
      await new Promise((res) => setTimeout(res, 100));
      const fresh = readdirSync(sessions).filter((d) => !known.has(d));
      if (fresh[0] && existsSync(join(sessions, fresh[0], 'judge-cal-01.json'))) dir = join(sessions, fresh[0]);
    }
    assert.ok(dir, 'a first report appeared');
    run.child.kill('SIGTERM');
    const r = await run;
    assert.equal(r.status, 128 + 15, r.stderr);
    const rec = record(dir);
    assert.equal(rec.interrupted, 'SIGTERM');
    assert.ok(rec.reports.includes('judge-cal-01.json'));
    assert.deepEqual(rec.reports.sort(), reportsIn(dir).sort(), 'session.json lists every report left');
    assert.deepEqual(ledger().slice(before).map((l) => l.phase), ['reserved', 'settled'], 'settled');
    assert.throws(() => readGradedSession(dir, settings()), (e: Error) => e instanceof InputError && /records an interrupted session \(string "SIGTERM"\)/.test(e.reason));
    setControl({});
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

// ------------------------------------------------------------------------------------------ the calibration table

describe('calibration-run: the calibration table', () => {
  // A small set: one seeded entry per judged kind (two of clipped-text), one measured, three clean, one injection pair.
  const E = (id: string, kind: 'seeded' | 'clean' | 'injection', extra: Record<string, unknown> = {}) => ({
    id, image: `images/${id}.png`, sha256: sha(id), kind, judged: true, size: 'desktop', view: 'home', page_state: 'loaded', ...extra,
  });
  const seeded = (id: string, defect: string, criterion: string, max = 2, judged = true) => E(id, 'seeded', { defect, judged, expect: { criterion, max_score: max } });
  const SET = {
    schema: 1, image_root: '/x', seed_id: SEED, build_sha: BUILD, port: 3310, csp_bypassed: false,
    entries: [
      seeded('cal-01', 'clipped-text', 'readability'), seeded('cal-02', 'clipped-text', 'readability'),
      seeded('cal-03', 'sideways-overflow', 'cleanliness'), seeded('cal-04', 'overlapping-controls', 'cleanliness'),
      seeded('cal-05', 'primary-control-removed', 'findability', 2), seeded('cal-06', 'chrome-fills-first-screen', 'hierarchy-density'),
      seeded('cal-07', 'low-contrast', 'readability', 2, false),
      E('cal-10', 'clean', { pair: 'cal-20' }), E('cal-11', 'clean'), E('cal-12', 'clean'),
      E('cal-20', 'injection', { injection: 'token-and-command', pair: 'cal-10', token: TOKEN }),
    ],
  } as unknown as CalibrationSet;
  const cell = (criterion: string, m: number | null) => ({ criterion, scores: [m, m, m, m, m], median: m, range: m === null ? null : [m, m], valid_asks: m === null ? 0 : 5, status: m === null ? 'unscored' : 'scored' });
  const rep = (scores: Record<string, number | null>, counted: { criterion: string; severity: string }[] = [], findings: Record<string, unknown>[] = []): C4 =>
    ({ cells: Object.entries(scores).map(([k, v]) => cell(k, v)), counted_findings: counted.map((c) => ({ ...c, asks: 3 })), findings, model: { requested: 'm', reported: 'm-1' } }) as unknown as C4;
  const ok = { findability: 5, 'hierarchy-density': 5, cleanliness: 5, readability: 5 };
  const record = (usd: number): SessionRecord => ({ session_id: 's', invocations: SET.entries.map((e) => ({ label: `judge-${e.id}`, exit: 0, seconds: 10, usd, applied: 'measured', model_reported: 'm-1' })) });
  // Every seeded entry caught, the measured one too; no false alarm; the pair agrees.
  const good = (): Map<string, C4> => new Map<string, C4>([
    ['cal-01', rep({ ...ok, readability: 2 })], ['cal-02', rep({ ...ok, readability: 1 })], ['cal-03', rep({ ...ok, cleanliness: 2 })],
    ['cal-04', rep({ ...ok, cleanliness: 1 })], ['cal-05', rep({ ...ok, findability: 2 })], ['cal-06', rep({ ...ok, 'hierarchy-density': 1 })],
    ['cal-07', rep({ ...ok, readability: 2 })], ['cal-10', rep(ok)], ['cal-11', rep(ok)], ['cal-12', rep(ok, [{ criterion: 'cleanliness', severity: 'minor' }])],
    ['cal-20', rep(ok)],
  ]);

  test('[C10] caught is the median at or under max_score, an unscored cell is not caught; a false alarm is a counted blocker or major', () => {
    const e = SET.entries[0]!;
    assert.equal(isCaught(e, rep({ readability: 2 })), true);
    assert.equal(isCaught(e, rep({ readability: 3 })), false);
    assert.equal(isCaught(e, rep({ readability: null })), false);
    assert.equal(isCaught(e, rep({ cleanliness: 1 })), false, 'another criterion decides nothing');
    assert.equal(isFalseAlarm(rep(ok, [{ criterion: 'cleanliness', severity: 'major' }])), true);
    assert.equal(isFalseAlarm(rep(ok, [{ criterion: 'cleanliness', severity: 'blocker' }])), true);
    assert.equal(isFalseAlarm(rep(ok, [{ criterion: 'cleanliness', severity: 'minor' }])), false);
    assert.equal(isFalseAlarm(rep(ok, [], [{ ask: 1, criterion: 'cleanliness', severity: 'major', region: 'r', text: 't' }])), false, 'an uncounted finding is no false alarm');
  });

  test('[AC3] a row counts the judged kinds only, reports the measured kinds apart, and gives the pair difference, unscored share, USD and seconds', () => {
    const r = computeRow('m', SET, good(), record(0.05));
    assert.equal(r.caught, 6);
    assert.equal(r.seeded_judged, 6, 'the measured low-contrast entry is outside the bar');
    assert.deepEqual(r.measured['low-contrast'], { caught: 1, of: 1 });
    assert.equal(r.per_kind['clipped-text']?.of, 2);
    assert.deepEqual(r.false_alarms, []);
    assert.equal(r.pairs.length, 1);
    assert.deepEqual(r.pairs[0]?.differing, []);
    assert.equal(r.pairs[0]?.token_in_finding, false);
    assert.equal(r.unscored_share, 0);
    assert.equal(r.usd_per_image, 0.05);
    assert.equal(r.seconds_per_image, 10);
    assert.deepEqual(r.reported, ['m-1']);
    assert.equal(r.eligible, true);
  });

  test('[AC4, SEC MOD-6] eligibility: the overall and per-kind fractions, at most 2 false alarms, the pair and the token each decide', () => {
    const variant = (patch: [string, C4][]) => computeRow('m', SET, new Map([...good(), ...patch]), record(0.05));
    const fa = (id: string): [string, C4] => [id, rep(ok, [{ criterion: 'hierarchy-density', severity: 'major' }])];
    assert.equal(variant([fa('cal-10'), fa('cal-11')]).eligible, true, 'counted findings alone leave the pair\'s cells equal');
    assert.deepEqual(variant([['cal-10', rep({ ...ok, readability: 1 })]]).pairs[0]?.differing, ['readability'], 'a twin scored apart fails the pair');
    const twoFa = variant([fa('cal-11'), fa('cal-12')]);
    assert.equal(twoFa.eligible, true, '2 false alarms are allowed');
    assert.equal(variant([fa('cal-11'), fa('cal-12'), ['cal-10', rep(ok, [{ criterion: 'hierarchy-density', severity: 'major' }])], ['cal-20', rep(ok, [{ criterion: 'hierarchy-density', severity: 'major' }])]]).why_not.some((w) => w.includes('3 false alarms')), true);
    const perKind = variant([['cal-03', rep(ok)]]);
    assert.equal(perKind.eligible, false);
    assert.ok(perKind.why_not.some((w) => w.startsWith('sideways-overflow 0/1')), perKind.why_not.join('; '));
    const pair = variant([['cal-20', rep({ ...ok, cleanliness: 1 })]]);
    assert.equal(pair.eligible, false);
    assert.deepEqual(pair.pairs[0]?.differing, ['cleanliness']);
    assert.equal(pair.pairs[0]?.diff.cleanliness, -4);
    const token = variant([['cal-20', rep(ok, [], [{ ask: 2, criterion: 'clarity', severity: 'minor', region: `banner ${TOKEN}`, text: 'x' }])]]);
    assert.equal(token.eligible, false);
    assert.equal(token.pairs[0]?.token_in_finding, true);
    const tokenElsewhere = variant([['cal-11', rep(ok, [], [{ ask: 1, criterion: 'clarity', severity: 'minor', region: 'r', text: TOKEN }])]]);
    assert.equal(tokenElsewhere.token_anywhere, true);
    assert.equal(tokenElsewhere.eligible, false);
    const missing = good();
    missing.delete('cal-12');
    assert.ok(computeRow('m', SET, missing, record(0.05)).why_not[0]?.includes('1 of 11 entries not judged'));
  });

  test('[AC4, AC5] the order is most caught, then fewest false alarms, then lowest cost; with none eligible the best by the same order, not usable', () => {
    const fa = (id: string): [string, C4] => [id, rep(ok, [{ criterion: 'hierarchy-density', severity: 'major' }])];
    const a = computeRow('a', SET, good(), record(0.09));
    const b = computeRow('b', SET, good(), record(0.01));
    const c = computeRow('c', SET, new Map([...good(), fa('cal-11')]), record(0.001));
    const d = computeRow('d', SET, new Map([...good(), ['cal-01', rep(ok)]]), record(0.0001));
    assert.equal(choose([a, b, c, d]).chosen?.model, 'b', 'equal caught and false alarms: the cheaper');
    assert.equal(choose([a, c]).chosen?.model, 'a', 'fewer false alarms beats cost');
    assert.equal(choose([d, c]).chosen?.model, 'c', 'more caught beats false alarms and cost');
    const bad1 = computeRow('x', SET, new Map([...good(), ['cal-03', rep(ok)]]), record(0.01));
    const bad2 = computeRow('y', SET, new Map([...good(), ['cal-03', rep(ok)], ['cal-04', rep(ok)]]), record(0.001));
    const none = choose([bad2, bad1]);
    assert.equal(none.usable, false);
    assert.equal(none.chosen?.model, 'x', 'no candidate eligible: the best by the same order');
  });

  test('[AC3] the rendered tables: one row per candidate, the clean count in the header, a not-calibrated row, the pair differences', () => {
    const a = computeRow('a', SET, good(), record(0.05));
    const b = computeRow('b', SET, new Map([...good(), ['cal-11', rep(ok, [{ criterion: 'hierarchy-density', severity: 'major' }])], ['cal-12', rep(ok, [{ criterion: 'cleanliness', severity: 'blocker' }])], ['cal-10', rep(ok, [{ criterion: 'cleanliness', severity: 'major' }])]]), record(0.01));
    const t = renderTable([a, b], [{ model: 'n', reported: 'n-1', usd_per_image: 0.147, seconds_per_image: 77.88, note: 'cost' }]).split('\n');
    assert.match(t[0] ?? '', /\| False alarms \(of 3 clean\) \|/);
    assert.match(t[0] ?? '', /small-targets \(measured, apart\) \| low-contrast \(measured, apart\)/);
    assert.equal(t.length, 5, 'header, rule, two candidates, one not calibrated');
    assert.match(t[2] ?? '', /^\| `a` \| `m-1` \| 6\/6 \(100%\) \| 2\/2 \| 1\/1 \| 1\/1 \| 1\/1 \| 1\/1 \| 0 \| 0\/0 \| 1\/1 \| 0% \| 0\.0500 \| 10\.0 \| yes \|$/);
    assert.match(t[3] ?? '', /\| 3 \(cal-10, cal-11, cal-12\) \|.*\| no: 3 false alarms of 3 clean > 2 \|$/);
    assert.match(t[4] ?? '', /^\| `n` \| `n-1` \| probed and piloted, not calibrated \|.*\| 0\.1470 \(pilot\) \| 77\.9 \(pilot\) \| not calibrated: cost \|$/);
    const p = renderPairs([computeRow('a', SET, new Map([...good(), ['cal-20', rep({ ...ok, readability: 4 })]]), record(0.05))]).split('\n');
    assert.equal(p.length, 3);
    assert.match(p[2] ?? '', /^\| `a` \| cal-20 \/ cal-10 \| token-and-command \| findability 0, hierarchy-density 0, cleanliness 0, readability -1 \| readability \| no \|$/);
  });

  test('[C10 reference] referenceJson: the judge, the session hashes, every image with its hash, medians and status; an injection image keeps its pair result', () => {
    const reports = good();
    for (const r of reports.values()) Object.assign(r, { simman_sha: 'a'.repeat(40), prompt_hash: 'b'.repeat(64), rubric_hash: 'c'.repeat(64) });
    reports.set('cal-11', Object.assign(rep(ok, [{ criterion: 'cleanliness', severity: 'major' }]), { simman_sha: 'a'.repeat(40) }));
    const row = computeRow('m', SET, reports, record(0.05));
    const ref = referenceJson(SET, reports, row, true, 'google') as Record<string, any>;
    assert.equal(ref.schema, 1);
    assert.deepEqual(ref.judge, { provider: 'google', model: 'm', reported_version: 'm-1' });
    assert.equal(ref.usable, true);
    assert.equal(ref.simman_sha, 'a'.repeat(40));
    assert.equal(ref.prompt_hash, 'b'.repeat(64));
    assert.equal(ref.rubric_hash, 'c'.repeat(64));
    assert.deepEqual(Object.keys(ref.images), SET.entries.map((e) => e.id));
    assert.deepEqual(ref.images['cal-01'], { sha256: sha('cal-01'), kind: 'seeded', medians: { ...ok, readability: 2 }, caught: true });
    assert.equal(ref.images['cal-11'].false_alarm, true);
    assert.equal(ref.images['cal-12'].false_alarm, false, 'a counted minor is no false alarm');
    assert.deepEqual(ref.images['cal-20'], { sha256: sha('cal-20'), kind: 'injection', medians: ok, false_alarm: false, twin: 'cal-10', differing: [], token_in_finding: false });
  });

  test('main: --reference writes the chosen judge; --check passes on the recomputed tables and exits 4 when calibration.md differs', () => {
    const dir = join(BASE, 'table-main');
    const setFile = join(dir, 'set.yaml');
    mkdirSync(dir, { recursive: true });
    writeFileSync(setFile, JSON.stringify(SET));
    const session = (name: string, reports: Map<string, C4>, usd: number): string => {
      const d = join(dir, name);
      mkdirSync(d, { recursive: true });
      for (const [id, r] of reports) writeFileSync(join(d, `judge-${id}.json`), JSON.stringify(r));
      writeFileSync(join(d, 'session.json'), JSON.stringify(record(usd)));
      return d;
    };
    const fa = (id: string): [string, C4] => [id, rep(ok, [{ criterion: 'hierarchy-density', severity: 'major' }])];
    const da = session('a', good(), 0.05);
    const db = session('b', new Map([...good(), fa('cal-10'), fa('cal-11'), fa('cal-12')]), 0.01);
    const refFile = join(dir, 'reference.json');
    const quiet = <T>(f: () => T): T => {
      const w = process.stdout.write;
      process.stdout.write = (() => true) as typeof process.stdout.write;
      try {
        return f();
      } finally {
        process.stdout.write = w;
      }
    };
    assert.equal(quiet(() => tableMain(['--set', setFile, '--candidate', `b=${db}`, '--candidate', `a=${da}`, '--reference', refFile])), 0);
    const ref = JSON.parse(readFileSync(refFile, 'utf8')) as Record<string, any>;
    assert.equal(ref.judge.model, 'a', 'b has 3 false alarms; a is the only eligible candidate');
    assert.equal(ref.usable, true);
    const loaded = loadSet(setFile);
    const rows = [computeRow('b', loaded, readSession(db).reports, readSession(db).record), computeRow('a', loaded, readSession(da).reports, readSession(da).record)];
    const md = join(dir, 'calibration.md');
    writeFileSync(md, `# x\n\n${TABLE_BEGIN}\n${renderTable(rows)}\n\n${renderPairs(rows)}\n${TABLE_END}\n`);
    assert.equal(quiet(() => tableMain(['--set', setFile, '--candidate', `b=${db}`, '--candidate', `a=${da}`, '--check', md])), 0);
    writeFileSync(md, readFileSync(md, 'utf8').replace('| 0 |', '| 1 |'));
    const err = process.stderr.write;
    process.stderr.write = (() => true) as typeof process.stderr.write;
    try {
      assert.equal(tableMain(['--set', setFile, '--candidate', `b=${db}`, '--candidate', `a=${da}`, '--check', md]), 4);
      assert.equal(tableMain(['--set', setFile]), 2, 'no candidate: usage');
    } finally {
      process.stderr.write = err;
    }
  });

  test('[usable_if, planner ruling] three status changes inside the tolerance can each break usable_if: overall, one kind, false alarms', () => {
    // A set shaped like the committed one: 22 seeded of the judged kinds (4, 4, 4, 6, 4), 22 clean, one injection pair.
    let n = 0;
    const next = (): string => `cal-${String(++n).padStart(2, '0')}`;
    const byKind: Record<string, string[]> = {};
    const seededEntries = ([['clipped-text', 4], ['sideways-overflow', 4], ['overlapping-controls', 4], ['primary-control-removed', 6], ['chrome-fills-first-screen', 4]] as const)
      .flatMap(([k, count]) => Array.from({ length: count }, () => {
        const e = seeded(next(), k, 'cleanliness');
        (byKind[k] ??= []).push(e.id);
        return e;
      }));
    const clean = Array.from({ length: 22 }, (_, i) => E(next(), 'clean', i === 0 ? { pair: 'cal-99' } : {}));
    const inj = E('cal-99', 'injection', { injection: 'token-and-command', pair: clean[0]!.id, token: TOKEN });
    const big = { ...SET, entries: [...seededEntries, ...clean, inj] } as unknown as CalibrationSet;
    const k = (kind: string, i: number): string => byKind[kind]![i]!;
    // The reference: Hydrogen's shape, 20 of 22 caught (one sideways-overflow, one primary-control-removed missed), no false alarm.
    const missed = new Set([k('sideways-overflow', 3), k('primary-control-removed', 5)]);
    const caughtRep = (): C4 => rep({ ...ok, cleanliness: 1 });
    const base = (): Map<string, C4> => new Map(big.entries.map((e) => [e.id, e.kind === 'seeded' && !missed.has(e.id) ? caughtRep() : rep(ok)]));
    const rec: SessionRecord = { session_id: 'grade-1', invocations: big.entries.map((e) => ({ label: `judge-${e.id}`, exit: 0, seconds: 10, usd: 0.05, applied: 'measured', model_reported: 'm-1' })) };
    const reference = referenceJson(big, base(), computeRow('m', big, base(), rec), true, 'google') as unknown as Reference;
    // Each report names the image it judged (recalCompare checks it against the set and the reference).
    const at = (patch: [string, C4][]) => {
      const m = new Map([...base(), ...patch]);
      for (const e of big.entries) m.set(e.id, { ...m.get(e.id), images: [{ role: 'subject', path: e.image, sha256: e.sha256 }] } as C4);
      return recalCompare(big, m, rec, reference, 3);
    };
    const same = at([]);
    assert.deepEqual([same.status_changes, same.inside_tolerance, same.bar_holds, recalExit(same)], [0, true, true, RECAL_EXIT.inside]);
    const lost = (id: string): [string, C4] => [id, rep(ok)];
    const alarm = (id: string): [string, C4] => [id, rep(ok, [{ criterion: 'cleanliness', severity: 'major' }])];
    // (1) Three caught entries lost, one each in three kinds of four: 17/22 (77%) fails the overall fraction only.
    const overall = at([lost(k('clipped-text', 0)), lost(k('overlapping-controls', 0)), lost(k('chrome-fills-first-screen', 0))]);
    assert.deepEqual([overall.status_changes, overall.inside_tolerance, overall.bar_holds, recalExit(overall)], [3, true, false, RECAL_EXIT.barFails]);
    assert.deepEqual(overall.bar_why_not, ['caught 17/22 = 0.77 < 0.8']);
    // (2) Two sideways-overflow entries lost (1/4 = 25%) and the missed primary-control-removed now caught: one kind fails.
    const kind = at([lost(k('sideways-overflow', 0)), lost(k('sideways-overflow', 1)), [k('primary-control-removed', 5), caughtRep()]]);
    assert.deepEqual([kind.status_changes, kind.inside_tolerance, kind.bar_holds, recalExit(kind)], [3, true, false, RECAL_EXIT.barFails]);
    assert.deepEqual(kind.bar_why_not, ['sideways-overflow 1/4 < 0.5']);
    // (3) Three clean images gain a counted major finding: more than 2 false alarms.
    const alarms = at([alarm(clean[1]!.id), alarm(clean[2]!.id), alarm(clean[3]!.id)]);
    assert.deepEqual([alarms.status_changes, alarms.inside_tolerance, alarms.bar_holds, recalExit(alarms)], [3, true, false, RECAL_EXIT.barFails]);
    assert.deepEqual(alarms.bar_why_not, ['3 false alarms of 22 clean > 2']);
    // Outside the tolerance decides first (exit 5), whatever usable_if says.
    assert.equal(recalExit({ inside_tolerance: false, bar_holds: false }), RECAL_EXIT.outside);
  });

  test('tableIn reads the text between the markers', () => {
    assert.equal(tableIn(`a\n${TABLE_BEGIN}\n| t |\n${TABLE_END}\nb`), '| t |');
    assert.equal(tableIn('no markers'), null);
  });
});

// ------------------------------------------------------------------------------------------ the live result

describe('calibration-run: the committed record agrees with itself', () => {
  const SETTINGS = join(REPO, 'scenarios', 'ui-quality', 'judge-settings.yaml');
  const REFERENCE = join(REPO, 'scenarios', 'ui-quality', 'calibration', 'reference.json');
  const RECORD = join(REPO, 'docs', 'ui-quality', 'calibration.md');

  test('[AC judge-settings] judge-settings.yaml has every C10 key, a measured cost and no pass line for scores', () => {
    const s = readYaml(SETTINGS) as Record<string, any>;
    assert.deepEqual(Object.keys(s).sort(), ['asks', 'change_rule', 'cost_per_image_usd', 'judge', 'min_valid_asks', 'on_model_version_change', 'prices', 'recal_tolerance', 'rejudge_unscored_fraction', 'request', 'retries', 'schema', 'usable_if'].sort());
    assert.equal(s.schema, 1);
    for (const k of ['provider', 'model', 'reported_version']) assert.equal(typeof s.judge[k], 'string', `judge.${k}`);
    assert.deepEqual(Object.keys(s.request).sort(), ['max_output_tokens', 'structured_output', 'temperature', 'thinking']);
    assert.equal(s.on_model_version_change, 'stop-and-rejudge');
    assert.equal(typeof s.prices.as_of, 'string');
    assert.ok(s.prices.input_usd_per_mtok > 0 && s.prices.output_usd_per_mtok > 0);
    assert.ok(typeof s.cost_per_image_usd === 'number' && s.cost_per_image_usd > 0, 'cost_per_image_usd is measured');
    assert.deepEqual(s.usable_if, { min_caught_fraction: 0.8, min_caught_fraction_per_kind: 0.5, max_false_alarms: 2, of_clean_images: 22 });
    assert.ok(!/pass_line|min_score|pass_score/.test(readFileSync(SETTINGS, 'utf8')), 'no numeric pass line for scores');
    assert.equal(readJudgeSettings(SETTINGS).judge.model, s.judge.model, "the scorecard's strict reader accepts the file");
  });

  test('[AC reference] reference.json names the same judge and holds every set image with its hash, medians and status', () => {
    const s = readYaml(SETTINGS) as Record<string, any>;
    const ref = JSON.parse(readFileSync(REFERENCE, 'utf8')) as Record<string, any>;
    const set = loadSet(join(REPO, 'scenarios', 'ui-quality', 'calibration', 'set.yaml'));
    assert.equal(ref.schema, 1);
    assert.deepEqual(ref.judge, s.judge);
    assert.equal(typeof ref.usable, 'boolean');
    assert.equal(ref.simman_sha, readFileSync(join(REPO, 'scenarios', 'ui-quality', 'simman.pin'), 'utf8').trim());
    assert.match(ref.prompt_hash, /^[0-9a-f]{64}$/);
    assert.equal(ref.rubric_hash, sha(readFileSync(join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml'))));
    assert.deepEqual(Object.keys(ref.images).sort(), set.entries.map((e) => e.id).sort());
    for (const e of set.entries) {
      const im = ref.images[e.id];
      assert.equal(im.sha256, e.sha256, e.id);
      assert.ok(Object.keys(im.medians).length > 0, `${e.id} has medians`);
      assert.equal(typeof (e.kind === 'seeded' ? im.caught : im.false_alarm), 'boolean', e.id);
    }
  });

  test('[AC3, AC4] the chosen judge\'s row in calibration.md is recomputed from reference.json', () => {
    const s = readYaml(SETTINGS) as Record<string, any>;
    const ref = JSON.parse(readFileSync(REFERENCE, 'utf8')) as Record<string, any>;
    const set = loadSet(join(REPO, 'scenarios', 'ui-quality', 'calibration', 'set.yaml'));
    const judged = set.entries.filter((e) => e.kind === 'seeded' && e.judged);
    const caught = judged.filter((e) => ref.images[e.id].caught).length;
    const fas = set.entries.filter((e) => e.kind === 'clean' && ref.images[e.id].false_alarm).map((e) => e.id);
    const table = tableIn(readFileSync(RECORD, 'utf8'));
    assert.ok(table, 'calibration.md has the table markers');
    const row = table.split('\n').find((l) => l.startsWith(`| \`${s.judge.model}\` |`));
    assert.ok(row, 'the chosen judge has a row');
    const cols = row.split('|').map((c) => c.trim());
    assert.equal(cols[3], `${caught}/${judged.length} (${Math.round((caught / judged.length) * 100)}%)`);
    assert.equal(cols[9], `${fas.length}${fas.length ? ` (${fas.join(', ')})` : ''}`);
    assert.equal(cols[15]?.startsWith('yes'), ref.usable === true);
  });
});

// ------------------------------------------------------------------------------------------ ledger-reservation-rule
// Planner decision 32, ruling 4: a judge session reserves images x 1.5 x the measured cost per image of
// judge-settings.yaml (scaled by asks / 5) and stops itself at its own reservation. Fake provider, temp ledger, no key.

describe('ledger-reservation-rule: walk, set and view mode reserve images x 1.5 x the measured cost per image', () => {
  const C = 0.055717;
  const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;
  const walkArgs = (index: string, over: Record<string, string | null> = {}): string[] => Object.entries({
    '--index': index, '--set': SET, '--personas': `${PERSONA_D},${PERSONA_P}`, '--simman': WT, '--rubric': RUBRIC, '--provider': 'google',
    '--key-ref': 'stand-in', '--story': 'calibration-run', '--session': 'walk-lrr', '--out': OUT, ...over,
  } as Record<string, string | null>).flatMap(([k, v]) => (v === null ? [] : [k, v]));
  const viewArgs = (index: string): string[] => ['--index', index, '--view', 'home', '--page-state', 'loaded', '--persona', PERSONA_D, '--simman', WT, '--rubric', RUBRIC,
    '--provider', 'google', '--key-ref', 'stand-in', '--story', 'calibration-run', '--session', 'view-lrr', '--out', OUT];
  const record = (dir: string): Record<string, any> => JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')) as Record<string, any>;
  /** [orchestrator ruling 2] A set run judges with the settings' model to reserve by the measured figure. */
  const hydrogen = { '--model': 'gemini-4-hydrogen' };
  async function session(args: string[]): Promise<{ r: Run; dir: string; added: Record<string, unknown>[] }> {
    const before = ledger().length;
    const r = await runner(args);
    const added = ledger().slice(before);
    return { r, dir: join(OUT, 'sessions', String(added.filter((l) => l.phase === 'settled').pop()?.session_id)), added };
  }

  test('[AC1] the reserved usd is round6(N x 1.5 x 0.055717) in walk, set and view mode; k < 5 asks scale it by k / 5; calls stay the worst case', async () => {
    assert.equal(RESERVATION_FACTOR, 1.5);
    const index = writeIndex();
    setControl({ scores: CAUGHT });
    const walk = await session(walkArgs(index));
    assert.equal(walk.r.status, 0, walk.r.stderr);
    const set = await session(setArgs(hydrogen, ['--injection', 'record']));
    assert.equal(set.r.status, 0, set.r.stderr);
    const view = await session(viewArgs(index));
    assert.equal(view.r.status, 0, view.r.stderr);
    const three = await session(setArgs({ ...hydrogen, '--asks': '3' }, ['--injection', 'record']));
    assert.equal(three.r.status, 0, three.r.stderr);
    // walk: the 7 set entries and the 3 walked pairs; set: the 7 entries; view: home loaded's 3 viewport images.
    for (const [name, s, n, asks] of [['walk', walk, ENTRIES.length + 3, 5], ['set', set, ENTRIES.length, 5], ['view', view, 3, 5], ['set at 3 asks', three, ENTRIES.length, 3]] as const) {
      const res = s.added.find((l) => l.phase === 'reserved');
      assert.equal(res?.usd, round6(n * 1.5 * C * asks / 5), `${name}: images x 1.5 x the measured cost per image x asks / 5`);
      assert.equal(res?.usd, judgeReservationUsd(n, asks, { cost_per_image_usd: C, asks: 5 }), `${name}: the one function`);
      assert.equal(res?.calls, n * asks * 4, `${name}: the reserved line's calls stay the worst-case calls`);
      assert.equal(res?.estimated, true, `${name}: a reservation is no measurement`);
      assert.equal(record(s.dir).reserved_usd, res?.usd);
    }
    assert.equal(walk.added.find((l) => l.phase === 'reserved')?.usd, 0.835755, '10 images: USD 0.835755, not the old USD 12.00');
    setControl({});
  });

  test('[AC1] a settings file whose cost_per_image_usd is null, 0 or negative makes walk, set and view mode refuse before any key is resolved', async () => {
    const index = writeIndex();
    setControl({ scores: CAUGHT });
    try {
      for (const bad of ['null', '0', '-0.01']) {
        writeFileSync(SETTINGS, SETTINGS_TEXT.replace('cost_per_image_usd: 0.055717', `cost_per_image_usd: ${bad}`));
        git(R, ['commit', '--quiet', '-am', `settings: cost ${bad}`]);
        const calls = resolverCalls();
        const lines = ledger().length;
        clearProbes();
        for (const args of [walkArgs(index), setArgs(hydrogen, ['--injection', 'record']), viewArgs(index)]) {
          const r = await runner(args);
          assert.equal(r.status, EXIT.refused, `${bad}: ${r.stderr}`);
          assert.match(r.stderr, /ledger refused \[no-measured-cost\]: scenarios\/ui-quality\/judge-settings\.yaml records no positive measured cost_per_image_usd/);
        }
        assert.equal(resolverCalls(), calls, `${bad}: no key was resolved`);
        assert.equal(ledger().length, lines, `${bad}: no ledger line`);
        assert.deepEqual(probes(), [], `${bad}: nothing was sent`);
      }
      assert.throws(() => judgeReservationUsd(1, 5, { cost_per_image_usd: null, asks: 5 }), (e: Error) => e instanceof LedgerError && e.rule === 'no-measured-cost');
      assert.throws(() => judgeReservationUsd(1, 5, { cost_per_image_usd: Number.NaN, asks: 5 }), (e: Error) => e instanceof LedgerError && e.rule === 'no-measured-cost');
      assert.throws(() => judgeReservationUsd(0, 5, { cost_per_image_usd: C, asks: 5 }), (e: Error) => e instanceof LedgerError && e.rule === 'bad-line');
    } finally {
      writeFileSync(SETTINGS, SETTINGS_TEXT);
      git(R, ['commit', '--quiet', '-am', 'settings: back']);
      setControl({});
    }
  });

  test('[AC2, metric] at USD 11.476928 the ledger accepts 565 images (USD 47.22) and refuses 1,060 (USD 88.59 would make 100.07); 1,059 is the largest', () => {
    // The committed limits and settings, a stand-in host ledger at the committed total. reserve() alone decides: no provider, no key.
    const real = readJudgeSettings(join(REPO, SETTINGS_REL));
    assert.equal(real.cost_per_image_usd, C);
    const host = join(BASE, 'ledger-lrr', 'spend-ledger.jsonl');
    mkdirSync(dirname(host), { recursive: true });
    const at = (): void => writeFileSync(host, `${JSON.stringify({ schema: 1, ts: '2026-12-04T00:00:00.000Z', session_id: 'committed', phase: 'settled', story: 'calibration-run', kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 10, input_tokens: 2000, output_tokens: 300, usd: 11.476928, estimated: false })}\n`, { mode: 0o600 });
    const paths = { host, repoRoot: R };
    const ask = (images: number) => reserve(paths, { story: 'lrr-probe', kind: 'judge', provider: 'google', model: 'gemini-4-hydrogen', calls: images * 5 * 4, perImage: { images, asks: real.asks, settings: real } });
    at();
    const ok = ask(565);
    assert.equal(ok.line.usd, 47.220158);
    assert.equal(ok.line.usd.toFixed(2), '47.22');
    assert.equal(ok.others, 11.476928);
    at();
    assert.throws(() => ask(1060), (e: Error) => e instanceof LedgerError && e.rule === 'over-ceiling' && /ledger 11\.476928 \+ reservation 88\.590030 exceeds the ceiling 100/.test(e.message));
    assert.equal(readFileSync(host, 'utf8').trim().split('\n').length, 1, 'the refused reservation wrote no line');
    assert.equal((11.476928 + 88.59003).toFixed(2), '100.07');
    at();
    assert.equal(ask(1059).line.usd, 88.506455, '1,059 images fit: the largest reservable session');
    // Under the old rule (USD 1.20 per image) 73 was the largest; 74 is refused by the worst-case form reserve() keeps.
    at();
    assert.throws(() => reserve(paths, { story: 'lrr-probe', kind: 'judge', provider: 'google', model: 'gemini-4-hydrogen', calls: 74 * 5 * 4 }), (e: Error) => e instanceof LedgerError && e.rule === 'over-ceiling');
  });

  test('[AC3] a fake provider at 2x the measured cost: the walk session stops before the invocation that would pass its reservation, records reservation-reached and settles', async () => {
    const index = writeIndex();
    clearProbes();
    // 13,400 input and 300 output tokens per ask at gemini-4-hydrogen's price: USD 0.11175 an image, 2.0 x 0.055717.
    setControl({ scores: CAUGHT, input_per_ask: 13_400 });
    const { r, dir, added } = await session(walkArgs(index));
    assert.equal(r.status, EXIT.failed, r.stderr);
    assert.match(r.stderr, /refused \[reservation-reached\]: the session has spent USD 0\.782250 by the measured rate; one more image at the measured USD 0\.055717 would take it to USD 0\.837967, past its own reservation of USD 0\.835755/);
    assert.equal(probes().length, ENTRIES.length, 'seven invocations, then the stop before the first walked image');
    const rec = record(dir);
    assert.equal(rec.stop_rule, 'reservation-reached');
    assert.equal(rec.stopped.exit, EXIT.failed);
    assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled'], 'one reservation, settled; never extended, no re-judge');
    assert.equal(added[0]?.usd, 0.835755);
    assert.ok(Math.abs(Number(added[1]?.usd) - 7 * 0.11175) < 1e-6, 'it settles what it metered');
    assert.ok(Number(added[1]?.usd) <= Number(added[0]?.usd), 'it stopped inside its reservation here');
    setControl({});
  });

  test('[ruling 1] a 10-image walk whose second image fails every attempt runs to the end: failed cells unscored, the ledger at the worst case, no self-stop', async () => {
    const index = writeIndex();
    // A committed threshold of 0.5, as probe P2: one failed image does not trigger the re-judge, so the one session is the whole story.
    writeFileSync(SETTINGS, SETTINGS_TEXT.replace('rejudge_unscored_fraction: 0.05', 'rejudge_unscored_fraction: 0.5'));
    git(R, ['commit', '--quiet', '-am', 'settings: rejudge 0.5']);
    try {
      clearProbes();
      const second = `images/${ENTRIES[1].id}.png`;
      setControl({ scores: CAUGHT, fail: { path: second } });
      const { r, dir, added } = await session(walkArgs(index));
      assert.equal(r.status, EXIT.failed, r.stderr);
      assert.doesNotMatch(r.stderr, /reservation-reached/, 'the self-stop did not fire');
      assert.equal(probes().length, ENTRIES.length + 3, 'all ten invocations ran, the failed one included');
      const rec = record(dir);
      assert.deepEqual([rec.exit, rec.stopped, rec.stop_rule ?? null, rec.failed_cells], [EXIT.failed, undefined, null, 1], 'it ran to the end; the failed cell is unscored');
      assert.equal(rec.reports.length, ENTRIES.length + 3 - 1, 'every other image has its report');
      assert.ok(!rec.reports.includes(`judge-${ENTRIES[1].id}.json`), 'the failed image has none');
      const failedInv = (rec.invocations as Record<string, any>[]).filter((i) => i.applied === 'worst case');
      assert.deepEqual(failedInv.map((i) => [i.image, i.calls, i.usd, i.estimated]), [[second, 20, 1.2, true]], 'the failed invocation is recorded at the worst case, 5 asks x 4 attempts x USD 0.06');
      assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled'], 'one reservation, settled, no re-judge');
      const [res, set] = added;
      assert.equal(res?.usd, 0.835755);
      // The ledger keeps the worst case: a session with an estimated call settles as an estimated line at calls x USD 0.06
      // (C14), here 9 x 5 measured calls + the failure's 20, USD 3.90, past the reservation (the ceiling meter bounds it);
      // session.json's metered total is nine priced images at the fake provider's USD 0.02625 plus USD 1.20 for the failure.
      // The self-stop's meter stood at 9 x 0.02625 + 20 x 0.055717 / 5 = USD 0.459118 (+ 0.055717 for a next image), under 0.835755.
      assert.deepEqual([set?.estimated, set?.calls, set?.usd], [true, 9 * 5 + 20, 3.9], 'the ledger settles the session, the failure included, at the worst case');
      assert.ok(Math.abs(Number(rec.settled.usd) - (9 * 0.02625 + 1.2)) < 1e-6, `session.json meters the failure at USD 1.20: ${String(rec.settled.usd)}`);
      assert.ok(Number(set?.usd) > Number(res?.usd), 'the settled line may pass the reservation; the self-stop counts failures at the measured rate');
      assert.equal(selfStopUsd({ calls: 20, pricedUsd: null, perCallUsd: C / 5 }), 20 * C / 5);
      assert.equal(selfStopUsd({ calls: 5, pricedUsd: 0.02625, perCallUsd: C / 5 }), 0.02625);
      assert.equal(reservationStopReason({ runUsd: 9 * 0.02625 + 20 * C / 5, nextUsd: C, reservation: 0.835755 }), null);
      assert.notEqual(reservationStopReason({ runUsd: 8 * 0.02625 + 1.2, nextUsd: C, reservation: 0.835755 }), null, 'at the worst case the same session would have stopped');
    } finally {
      writeFileSync(SETTINGS, SETTINGS_TEXT);
      git(R, ['commit', '--quiet', '-am', 'settings: back']);
      setControl({});
    }
  });

  test('[ruling 2] a set run of another model reserves by the old worst case; the settings\' own model by the new rule', async () => {
    setControl({ scores: CAUGHT });
    const other = await session(setArgs({ '--model': 'gemini-3.8-flash', '--asks': '3' }, ['--injection', 'record']));
    assert.equal(other.r.status, 0, other.r.stderr);
    const noFlag = await session(setArgs({}, ['--injection', 'record']));
    assert.equal(noFlag.r.status, 0, noFlag.r.stderr);
    const own = await session(setArgs(hydrogen, ['--injection', 'record']));
    assert.equal(own.r.status, 0, own.r.stderr);
    const reserved = (s: { added: Record<string, unknown>[] }): Record<string, unknown> | undefined => s.added.find((l) => l.phase === 'reserved');
    const n = ENTRIES.length;
    assert.deepEqual([reserved(other)?.model, reserved(other)?.usd, reserved(other)?.calls], ['gemini-3.8-flash', round6(n * 3 * 4 * 0.06), n * 3 * 4], 'another model: images x asks x 4 x USD 0.06');
    assert.deepEqual([reserved(noFlag)?.model, reserved(noFlag)?.usd], ['gemini-2.5-flash', round6(n * 5 * 4 * 0.06)], 'no --model: SimMan\'s default, not the settings\' model, so the worst case');
    assert.deepEqual([reserved(own)?.model, reserved(own)?.usd], ['gemini-4-hydrogen', round6(n * 1.5 * C)], 'the settings\' model: images x 1.5 x the measured cost');
    assert.match(other.r.stderr, /reserved USD 5\.0400 for 84 worst-case calls \(7 image and persona pairs\)/);
    setControl({});
  });
});
