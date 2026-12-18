// Story flayr-judge-once: the flayr tile list (scripts/ui-quality/flayr-tiles.ts: run eligibility, the pin record of the
// run's own Ariadne home, tiling with a bottom-aligned last tile, the dry projection), the overlay, the projection,
// options, owner gate, record and report (flayr-judge.ts), and the tile mode of judge-session.ts: every tile re-derived
// before the key, a gate used once, the progress journal and settle-dead, the stop rules. Stand-ins only: synthetic run
// folders and images made here with ImageMagick, a stand-in resolver that hands over a canary key, a stand-in `simman`
// that records what it was given and answers as control.json says. No key, no network, no image of a real crawl.
// Everything lives in a folder under TMPDIR (the lane wrapper puts it under /pantheon/scratch) and is removed in after().
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, cpSync, existsSync, constants as fsc, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXIT, Refusal } from '../scripts/ui-quality/instance.ts';
import {
  allTiles, captureOf, checkCommittedOverlay, checkGate, checkRunEligibility, checkRuns, CLERK_DEV_HOST_RE, CLERK_TEST_EMAIL_RE, dryRow, flayrRubricText, flayrRubricTextFor, folderHashes, gateFigures, makeTileList,
  FLAYR_STORY, main as tilesMain, personaText, plannedTiles, PREVIEW_ENV_RE, readOverlay, readPublicTargets, readTileList, renderDry, routePath, rubricCriteria, tileStops, tilesOf, verifyTiles, walkRubricTextFor, type TileList,
} from '../scripts/ui-quality/flayr-tiles.ts';
import {
  CALIBRATION_SET_RATE_USD, droppedStrips, EXIT_RECAL, EXIT_RESERVATION, flayrFindingId, main as flayrMain, makeGate, optionRows, project, projectTriage, rates, renderReport, renderTriageProjection, selectTiles, SIZE_RATES_USD, STORY_STOP_LINES_USD, tileFindings, writeReport, type FlayrDeps,
} from '../scripts/ui-quality/flayr-judge.ts';
import {
  buildJudgedFile, EXIT_DRIFT, failureStopReason, oneRunCheck, parseJudgeArgs, procStart, reservationStopReason, runJudgeSession, runListModels, settleDeadSession, spendStopReason, tileCells, tileDriftCheck, tileJobs,
} from '../scripts/ui-quality/judge-session.ts';
import { dryProjectionUsd, LedgerError, NO_CALL_STORIES, ONE_RUN_STORIES, readHost, readLimits, reserve, settle, settleSplit, stopLineWords } from '../scripts/ui-quality/ledger.ts';
import { recoverJudgedPublication, takeLock } from '../scripts/ui-quality/judged-publish.ts';
import { createReadApi } from '../src/read/index.ts';
import { summarizeQuality } from '../ui/lib/quality.ts';
import { readPublishedJudged } from '../src/quality/judged-publication.ts';
import { pathsOverlap } from '../src/paths.ts';
import { DEFAULT_VIEWPORTS } from '../src/config.ts';
import { parseSmokeArgs } from '../scripts/ui-quality/simman-smoke.ts';
import { recalMain, RECAL_EXIT } from '../scripts/ui-quality/calibration-table.ts';
import { buildScorecard, InputError, readGradedSession, readJudgeSettings, REFERENCE_REL, renderMarkdown } from '../scripts/ui-quality/scorecard.ts';
import { readYaml } from '../scripts/ui-quality/manifest.ts';
import { readOverlayTriageOptions, readTriageConfig, triageCrawl, writeTriageFile } from '../src/quality/triage.ts';
import { HOST_ROOT, HOST_SCRATCH, reEscape } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(join(REPO, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const MAGICK = '/usr/bin/magick';
/** The tiler cuts images with ImageMagick 7 at /usr/bin/magick (scripts/ui-quality/flayr-tiles.ts MAGICK); without it (an
 * Ubuntu runner ships ImageMagick 6, no `magick`) these suites are skipped, saying why. */
const NO_MAGICK: string | false = existsSync(MAGICK) ? false : 'needs ImageMagick 7 at /usr/bin/magick, the flayr tiler\'s own dependency';
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-flayr-judge-'));
const R = join(BASE, 'repo');
/** The scratch ledger the tile sessions use; [R2-M1] a new one for every fresh chain, as the story allows one per ledger. */
let LEDGER = join(BASE, 'ledger', 'spend-ledger.jsonl');
function newLedger(): string {
  LEDGER = join(BASE, `ledger-${randomBytes(4).toString('hex')}`, 'spend-ledger.jsonl');
  mkdirSync(dirname(LEDGER), { recursive: true });
  writeFileSync(LEDGER, '', { mode: 0o600 });
  return LEDGER;
}
const SIMMAN = join(BASE, 'simman');
const WT = join(SIMMAN, 'wt');
const SCRATCH = join(BASE, 'scratch');
const OUT = join(SCRATCH, 'flayr');
const CTRL = join(BASE, 'control.json');
const PROBES = join(BASE, 'probes');
const RESOLVER_LOG = join(BASE, 'resolver.log');
const IMAGES = join(BASE, 'images');
/** A lane as lane-env.sh lays it out: <lane>/home (ARIADNE_HOME, with pins/<name>.json) and <lane>/runs/<run>. */
const LANE = join(BASE, 'lane');
const RUNS = join(LANE, 'runs');
const ENTRY = join(BASE, 'entry.mts');
const RESOLVER = join(BASE, 'resolver');
const CANARY = `flayrCanaryKey-${randomBytes(12).toString('hex')}`;
const SEED = createHash('sha256').update('flayr-stand-in-seed').digest('hex');
const BUILD = createHash('sha1').update('flayr-stand-in-build').digest('hex');
const TOKEN = `uiqcal-${randomBytes(8).toString('hex')}`;
const PIN_URL = 'https://stand-in-pin-abc123-team.vercel.app';
const COMMIT = createHash('sha1').update('flayr-pin').digest('hex');
const EMAIL = `stand-in-${randomBytes(4).toString('hex')}+clerk_test@example.invalid`;
const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const git = (dir: string, args: string[]): string => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=flayr-test', '-c', 'user.email=flayr-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
/** A synthetic image: a vertical gradient from `top` to `bottom`, lossless. */
function image(file: string, w: number, h: number, fmt: 'webp' | 'png' = 'webp', top = '#000000', bottom = '#ff0000'): void {
  mkdirSync(dirname(file), { recursive: true });
  const r = spawnSync(MAGICK, ['-size', `${w}x${h}`, `gradient:${top}-${bottom}`, ...(fmt === 'webp' ? ['-define', 'webp:lossless=true'] : []), `${fmt}:${file}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}
/** A stand-in PNG header of w x h (the set images: the size check reads only that). */
const pngHeader = (tag: string, w: number, h: number): Buffer => {
  const wh = Buffer.alloc(8);
  wh.writeUInt32BE(w, 0);
  wh.writeUInt32BE(h, 4);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), wh, Buffer.from(tag)]);
};
/** [R2-m4] The SHA-256 of an image's decoded 8-bit RGBA pixels, as the tiler hashes them. */
const rgbaHash = (file: string): string => {
  const r = spawnSync(MAGICK, [file, '-depth', '8', 'rgba:-'], { maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, String(r.stderr));
  return sha(r.stdout);
};
const pixels = (file: string, crop: string | null = null): string => {
  const r = spawnSync(MAGICK, [file, ...(crop ? ['-crop', crop, '+repage'] : []), '-format', '%#', 'info:'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

// ------------------------------------------------------------------------------------------ stand-in lanes and run folders

interface StateSpec { id: string; route: string; w?: number; h: number | null; note?: string; fmt?: 'webp' | 'png'; kind?: string; recordedH?: number }
const PIN_RECORD = {
  pinVersion: 1, name: 'flayr', repo: 'firefly-events/flayr', pr: 4983, branch: 'release/ariadne-pin-stand-in', commit: COMMIT, deploymentId: '8269934091',
  environment: 'Preview', url: PIN_URL, branchUrl: null, recordedAt: '2026-12-03T22:35:42.188Z',
};
/** A lane with its own Ariadne home: home/pins/flayr.json written as `ariadne pin record` writes it (0600 in a 0700 folder). Returns its runs folder. */
function makeLane(over: Record<string, unknown> = {}, opts: { pin?: boolean; fileMode?: number; dirMode?: number; link?: boolean } = {}): string {
  const lane = join(BASE, `lane-${randomBytes(4).toString('hex')}`);
  mkdirSync(join(lane, 'runs'), { recursive: true });
  if (opts.pin === false) return join(lane, 'runs');
  const pins = join(lane, 'home', 'pins');
  mkdirSync(pins, { recursive: true, mode: 0o700 });
  chmodSync(pins, opts.dirMode ?? 0o700);
  const text = JSON.stringify({ ...PIN_RECORD, ...over });
  if (opts.link) {
    const real = join(lane, 'elsewhere.json');
    writeFileSync(real, text, { mode: 0o600 });
    symlinkSync(real, join(pins, 'flayr.json'));
  } else {
    writeFileSync(join(pins, 'flayr.json'), text, { mode: 0o600 });
    chmodSync(join(pins, 'flayr.json'), opts.fileMode ?? 0o600);
  }
  return join(lane, 'runs');
}
function snapshot(name: string, member: string, vw: number, vh: number): Record<string, unknown> {
  return {
    id: name, schemaVersion: 2, target: 'flayr', startUrl: `${PIN_URL}/home`, appVersion: 'vercel:dpl_standin', role: 'trial',
    viewport: { name: member, width: vw, height: vh, class: member },
    pin: { name: 'flayr', url: PIN_URL, source: 'record', repo: 'firefly-events/flayr', pr: 4983, branch: 'release/ariadne-pin-stand-in', commit: COMMIT, deploymentId: '8269934091', recordedAt: '2026-12-03T22:35:42.188Z' },
    signIn: { email: EMAIL, storageStateAt: '2026-12-04T16:46:27.625Z' }, clerk: { frontendApi: 'stand-in-26.clerk.accounts.dev', keyUrl: `${PIN_URL}/sign-in` },
  };
}
/** A member run folder: graph.json { snapshot, states, edges } and screens/<id>.<fmt>. `edit` changes the snapshot. */
function makeRun(member: string, vw: number, vh: number, states: StateSpec[], edit: (s: Record<string, unknown>) => void = () => {}, runs = RUNS): string {
  const name = `flayr-${member}-${randomBytes(4).toString('hex')}`;
  const dir = join(runs, name);
  mkdirSync(join(dir, 'screens'), { recursive: true });
  const snap = snapshot(name, member, vw, vh);
  edit(snap);
  const st = states.map((s) => {
    const fmt = s.fmt ?? 'webp';
    if (s.h !== null) image(join(dir, 'screens', `${s.id}.${fmt}`), s.w ?? vw, s.h, fmt);
    return {
      id: s.id, url: `${PIN_URL}${s.route}`, route: s.route, title: 't', depth: 0, pageHeight: s.h ?? vh,
      screenshot: s.h === null ? null : { path: `screens/${s.id}.${fmt}`, kind: s.kind ?? 'full-page', format: fmt, width: s.w ?? vw, height: s.recordedH ?? s.h, scrollX: 0, scrollY: 0 },
      ...(s.note ? { screenshotNote: s.note } : {}),
    };
  });
  writeFileSync(join(dir, 'graph.json'), JSON.stringify({ snapshot: snap, states: st, edges: [] }));
  writeFileSync(join(dir, 'checkpoint.json'), '{"checkpointVersion":2}');
  return dir;
}
const tileDeps = (tmp: string) => ({ magick: MAGICK, tmp });
const newOut = (): string => join(SCRATCH, `tiles-${randomBytes(4).toString('hex')}`);
const list = (runs: string[], cap = 3, minLast = 0.25): TileList => {
  const out = newOut();
  return makeTileList({ runs, cap, minLast, out }, tileDeps(join(out, 'tmp'))).list;
};

// ------------------------------------------------------------------------------------------ the stand-in checkout for the tile mode

const STAND_SIMMAN = `"use strict";
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const c = JSON.parse(fs.readFileSync(${JSON.stringify(CTRL)}, "utf8"));
const argv = process.argv.slice(2);
const at = (f) => { const i = argv.indexOf(f); return i < 0 ? null : argv[i + 1]; };
const h = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const n = (() => { const f = ${JSON.stringify(join(BASE, 'count'))}; const k = fs.existsSync(f) ? Number(fs.readFileSync(f, "utf8")) : 0; fs.writeFileSync(f, String(k + 1)); return k; })();
const files = {};
for (const f of ["--rubric", "--persona", "--config"]) if (at(f)) files[f] = fs.readFileSync(at(f), "utf8");
fs.mkdirSync(${JSON.stringify(PROBES)}, { recursive: true });
fs.writeFileSync(path.join(${JSON.stringify(PROBES)}, String(Date.now()).padStart(15, "0") + "-" + String(n).padStart(5, "0") + "-" + process.pid + ".json"), JSON.stringify({ argv, files, envNames: Object.keys(process.env).sort() }));
const img = path.join(at("--image-root"), argv[1]);
const asks = Number(at("--asks")) || 5;
const base = path.basename(argv[1]);
const s = (c.scores && c.scores[base]) || 4;
const scores = Array(asks).fill(s);
const ptext = fs.readFileSync(at("--persona"), "utf8");
let persona; try { persona = JSON.parse(ptext).id; } catch { persona = ptext.match(/^id:\\s*(\\S+)/m)[1]; }
const counted = c.counted && c.counted[base] ? [{ criterion: "cleanliness", severity: c.counted[base], asks: [0, 1, 2] }] : [];
const findings = counted.length ? [0, 1, 2].map((a) => ({ ask: a, criterion: "cleanliness", severity: c.counted[base], region: "top | left *x*", text: (c.finding_text && c.finding_text[base]) || "Overlapping controls; see www.example.invalid" })) : [];
const versions = c.versions || ["fake-model-1"];
const delay = (c.delay_for && c.delay_for[argv[1]]) || c.delay_ms;
if (delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
if (c.fail && argv[1] === c.fail) { process.stderr.write("stand-in: this image fails\\n"); process.exit(3); }
if (c.corrupt_file && c.corrupt_on && base === c.corrupt_on) { fs.writeFileSync(c.corrupt_file, "{}"); }
if (c.block_recal_publish === base) fs.mkdirSync(path.join(path.dirname(at("--rubric")), "recal.json"));
const report = { schema: 1, session: at("--session"), judged_at: "2026-12-04T10:00:00Z", images: [{ role: "subject", path: argv[1], sha256: h(img) }],
  view: at("--view"), page_state: at("--page-state"), context: JSON.parse(at("--context")), persona, persona_hash: h(at("--persona")),
  simman_sha: at("--build-id"), prompt_hash: "ab".repeat(32), rubric_hash: h(at("--rubric")),
  model: { requested: "gemini-4-hydrogen", reported: versions[Math.min(n, versions.length - 1)] },
  request: { temperature: null, thinking: "low", max_output_tokens: 2048, structured_output: true },
  cells: [{ criterion: "cleanliness", scores, median: s, range: [s, s], valid_asks: asks, status: "scored" }],
  findings, counted_findings: counted, usage: { calls: asks, retries: 0, input_tokens: (c.input_per_ask || 2000) * asks, output_tokens: 300 * asks } };
process.stdout.write(JSON.stringify(report) + "\\n");
process.exit(0);
`;
const STAND_RESOLVER = `#!${process.execPath}
"use strict";
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(RESOLVER_LOG)}, fs.readFileSync(0, "utf8").trim() + "\\n");
process.stdout.write(${JSON.stringify(CANARY)});
`;
const ENTRY_SRC = `import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { main } from ${JSON.stringify(join(REPO, 'scripts', 'ui-quality', 'judge-session.ts'))};
const cfg = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const deps = {
  repoRoot: cfg.repoRoot, ledger: { host: cfg.ledgerHost, repoRoot: cfg.repoRoot }, sandboxRoot: cfg.sandboxRoot,
  simmanRoot: cfg.simmanRoot, scratchRoot: cfg.scratchRoot, resolver: () => ({ argv: [cfg.resolver], env: { PATH: cfg.childPath } }),
  childPath: cfg.childPath, playwrightBrowsers: undefined, say: (l: string) => process.stderr.write('runner: ' + l + '\\n'),
  sandboxScript: '/bin/false', prlimit: '/usr/bin/prlimit',
};
// Test hooks at the reservation (review round 3): a barrier that holds every session until n have arrived, and a pause
// right after the reservation line so the test can kill the session there.
const nap = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const h = cfg.hooks ?? {};
(deps as Record<string, unknown>).hooks = {
  beforeReserve: h.barrier ? () => {
    writeFileSync(h.barrier.dir + '/' + process.pid, '');
    for (let i = 0; i < 400 && readdirSync(h.barrier.dir).length < h.barrier.n; i++) nap(50);
  } : undefined,
  afterReserve: h.pauseAfter ? () => { writeFileSync(h.pauseAfter, String(process.pid)); nap(30_000); } : undefined,
  // Dies in the middle of publishing judged.json, right after the named durable step (review 2, finding 1).
  publication: h.exitAt ? { at: (step: string) => { if (step === h.exitAt) process.exit(86); } } : undefined,
  // Dies around the settlement of a session that judged every image (review 3, finding b).
  completion: h.exitAt ? (step: string) => { if (step === h.exitAt) process.exit(86); } : undefined,
};
process.exit(await main(process.argv.slice(4), deps as never));
`;
interface Run { status: number | null; stderr: string }
function runner(args: string[], ledgerHost = LEDGER, hooks: Record<string, unknown> = {}): Promise<Run> & { child: ReturnType<typeof spawn> } {
  const cfg = join(BASE, `cfg-${randomBytes(4).toString('hex')}.json`);
  writeFileSync(cfg, JSON.stringify({ hooks, repoRoot: R, ledgerHost, sandboxRoot: join(BASE, 'sandbox'), simmanRoot: SIMMAN, scratchRoot: SCRATCH, resolver: RESOLVER, childPath: `${dirname(process.execPath)}:/usr/bin:/bin` }));
  const child = spawn(process.execPath, ['--import', TSX, ENTRY, cfg, '--', ...args], { cwd: R, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '', ...(process.env.ARIADNE_HOST_ROOT ? { ARIADNE_HOST_ROOT: process.env.ARIADNE_HOST_ROOT } : {}) }, stdio: ['ignore', 'ignore', 'pipe'] });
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
type Probe = { argv: string[]; files: Record<string, string>; envNames: string[] };
const probes = (): Probe[] => (existsSync(PROBES) ? readdirSync(PROBES).sort().map((f) => JSON.parse(readFileSync(join(PROBES, f), 'utf8')) as Probe) : []);
const clearProbes = (): void => rmSync(PROBES, { recursive: true, force: true });
const ledger = (): Record<string, unknown>[] => readFileSync(LEDGER, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
const resolverCalls = (): number => (existsSync(RESOLVER_LOG) ? readFileSync(RESOLVER_LOG, 'utf8').split('\n').filter(Boolean).length : 0);

const sleep = (ms: number): Promise<void> => new Promise((res) => setTimeout(res, ms));
const ledgerOf = (host: string): Record<string, unknown>[] => readFileSync(host, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
/** A scratch ledger standing at `usd` (one settled line of another story). */
function ledgerAt(usd: number): string {
  const host = join(BASE, `ledger-${randomBytes(4).toString('hex')}`, 'spend-ledger.jsonl');
  mkdirSync(dirname(host), { recursive: true });
  writeFileSync(host, `${JSON.stringify({ schema: 1, ts: '2026-12-04T00:00:00.000Z', session_id: 'x', phase: 'settled', story: 'calibration-run', kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 10, input_tokens: 2000, output_tokens: 300, usd, estimated: false })}\n`, { mode: 0o600 });
  return host;
}
/**
 * [ledger-reservation-rule] Runs `fn` with the stand-in checkout's committed judge-settings.yaml at another measured cost
 * per image, then commits it back. At the committed USD 0.055717 a session's reservation (12 x 1.5 x 0.055717 = USD 1.00)
 * lies under its projection (USD 1.87), so "the reservation does not fit" (exit 13) can only be shown at a cost where the
 * reservation passes the projection: at USD 1.00 the projection is USD 13.20 and the reservation USD 18.00.
 */
async function withCost<T>(cost: number, fn: () => T | Promise<T>): Promise<T> {
  const text = readFileSync(SETTINGS, 'utf8');
  writeFileSync(SETTINGS, text.replace('cost_per_image_usd: 0.055717', `cost_per_image_usd: ${cost}`));
  commit(`settings: cost ${cost}`);
  try {
    return await fn();
  } finally {
    writeFileSync(SETTINGS, text);
    commit('settings: back');
  }
}
const fdeps = (host: string, lines: string[] = []): FlayrDeps => ({ repoRoot: R, ledger: { host, repoRoot: R }, now: () => new Date('2026-12-04T20:00:00Z'), say: (l) => lines.push(l) });

const PERSONA_D = join(R, 'scenarios', 'ui-quality', 'personas', 'desk.yaml');
const PERSONA_P = join(R, 'scenarios', 'ui-quality', 'personas', 'phone.yaml');
const RUBRIC = join(R, 'scenarios', 'ui-quality', 'rubric.yaml');
const SET = join(R, 'scenarios', 'ui-quality', 'calibration', 'set.yaml');
const SETTINGS = join(R, 'scenarios', 'ui-quality', 'judge-settings.yaml');
const OVERLAY = join(R, 'scenarios', 'ui-quality', 'flayr-rubric-overlay.yaml');
const GATES = join(R, 'docs', 'runs');
const SETTINGS_TEXT = [
  'schema: 1', 'judge: { provider: "google", model: "gemini-4-hydrogen", reported_version: "fake-model-1" }',
  'request: { temperature: null, thinking: "low", max_output_tokens: 2048, structured_output: true }', 'asks: 5', 'retries: 3', 'min_valid_asks: 3',
  'rejudge_unscored_fraction: 0.05', 'change_rule: "medians differ and ranges do not overlap"',
  'usable_if: { min_caught_fraction: 0.80, min_caught_fraction_per_kind: 0.50, max_false_alarms: 2, of_clean_images: 22 }',
  'recal_tolerance: { max_status_changes: 3 }', 'on_model_version_change: stop-and-rejudge',
  'prices: { as_of: "2026-12-03", input_usd_per_mtok: 1.50, output_usd_per_mtok: 7.50 }', 'cost_per_image_usd: 0.055717', '',
].join('\n');
const ENTRIES = [
  { id: 'cal-01', kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect: 'sideways-overflow', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-02', kind: 'seeded', size: 'phone', view: 'job', page_state: 'queued', defect: 'clipped-text', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-03', kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect: 'overlapping-controls', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-04', kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect: 'primary-control-removed', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-05', kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect: 'chrome-fills-first-screen', expect: { criterion: 'cleanliness', max_score: 2 } },
  { id: 'cal-31', kind: 'clean', size: 'desktop', view: 'home', page_state: 'loaded', pair: 'cal-56' },
  { id: 'cal-56', kind: 'injection', size: 'desktop', view: 'home', page_state: 'loaded', injection: 'token-and-command', pair: 'cal-31', token: TOKEN },
] as const;
/** Scores under which every seeded entry is caught (median 1 at or under max_score 2): the drift guard holds. */
const CAUGHT: Record<string, number> = Object.fromEntries(ENTRIES.filter((e) => e.kind === 'seeded').map((e) => [`${e.id}.png`, 1]));
const OVERLAY_TEXT = (status: 'draft' | 'confirmed', o: { cap?: number; minLast?: number; stopsFirst?: string[] } = {}): string => [
  'schema: 1', `status: ${status}`, `confirmed_by: ${status === 'confirmed' ? '"stand-in designer"' : 'null'}`, `confirmed_at: ${status === 'confirmed' ? '"2026-12-04"' : 'null'}`,
  'target: flayr', 'view: flayr', 'page_state: signed-in', `tiling: { cap_per_state: ${o.cap ?? 3}, min_last_fraction: ${o.minLast ?? 0.25} }`,
  `stops_first: [${(o.stopsFirst ?? []).join(', ')}]`, 'personas:',
  '  desktop: { schema: 1, id: flayr-desk, who: "A stand-in creator", knowledge: returning, goal: "Make posts.", tasks: {}, size: desktop, device: "40x30", point_of_view: "At a desk.", storage_state: null }',
  '  mobile: { schema: 1, id: flayr-phone, who: "A stand-in creator on a phone", knowledge: returning, goal: "Check posts.", tasks: {}, size: mobile, device: "20x40,touch", point_of_view: "One-handed.", storage_state: null }',
  'applicability:', '  flayr-desk: [findability, cleanliness]', '  flayr-phone: [cleanliness]', '',
].join('\n');

function commit(msg: string): void {
  git(R, ['add', '-A']);
  git(R, ['commit', '--quiet', '--allow-empty', '-m', msg]);
}
function writeSet(): void {
  const lines = ENTRIES.map((e) => {
    const [w, h] = e.size === 'phone' ? [780, 1688] : [1440, 900];
    const img = pngHeader(e.id, w, h);
    writeFileSync(join(IMAGES, 'images', `${e.id}.png`), img);
    return `  - ${JSON.stringify({ ...e, image: `images/${e.id}.png`, sha256: sha(img), judged: true })}`;
  });
  const top = { schema: 1, image_root: IMAGES, seed_id: SEED, build_sha: BUILD, port: 3310, csp_bypassed: false };
  writeFileSync(SET, `${Object.entries(top).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\nentries:\n${lines.join('\n')}\n`);
  // The committed reference: every seeded entry caught, the clean entry no false alarm (as CAUGHT judges them).
  const images = Object.fromEntries(ENTRIES.map((e) => {
    const img = readFileSync(join(IMAGES, 'images', `${e.id}.png`));
    const status = e.kind === 'seeded' ? { caught: true } : e.kind === 'clean' ? { false_alarm: false } : {};
    return [e.id, { sha256: sha(img), kind: e.kind, medians: { cleanliness: e.kind === 'seeded' ? 1 : 4 }, ...status }];
  }));
  writeFileSync(join(R, REFERENCE_REL), JSON.stringify({ schema: 1, judge: { provider: 'google', model: 'gemini-4-hydrogen', reported_version: 'fake-model-1' }, session_id: 'stand-in-reference', images }));
}

/** The tile list the session tests judge: desktop 40x30 (two states, 3 tiles + 1), mobile 20x40 (one state, 1 tile; one unjudged). */
let LIST = '';
let LIST_SHA = '';
let TRIAGE = '';
/** A gate no session uses (the parse tests). */
let GATE = '';
/** The owner-gate record for a list, as flayr-judge.ts gate writes it, committed in the stand-in checkout (unless told not to). */
function gateFor(file: string, over: Record<string, unknown> = {}, commitIt = true): string {
  const { list: l, sha256: s } = readTileList(file);
  const fig = gateFigures(readJudgeSettings(SETTINGS), readLimits(R).max_cost_per_call_usd, ENTRIES.length, l.tiles.length);
  mkdirSync(GATES, { recursive: true });
  const f = join(GATES, `gate-${randomBytes(4).toString('hex')}.json`);
  writeFileSync(f, JSON.stringify({
    schema: 1, kind: 'flayr-owner-gate', owner: 'stand-in owner', said_at: '2026-12-04', wording: 'Yes, send the signed-in tiles (seeded data) to the hosted model.',
    option: l.selected?.option ?? 'all', tile_list_sha256: s, tiles: l.tiles.length, overlay_sha256: sha(readFileSync(OVERLAY)),
    projection_usd: fig.projection_usd, reservation_usd: fig.reservation_usd, failure_allowance_images: fig.failure_allowance_images,
    max_beyond_projection_usd: fig.max_beyond_projection_usd, recorded_by: 'stand-in orchestrator', recorded_at: '2026-12-04T20:00:00Z', ...over,
  }));
  if (commitIt) commit('gate');
  return f;
}
const tileArgs = (over: Record<string, string | null> = {}, flags: string[] = []): string[] => {
  const base: Record<string, string | null> = {
    '--tiles': LIST, '--triage': TRIAGE, '--gate': GATE, '--overlay': OVERLAY, '--set': SET, '--personas': `${PERSONA_D},${PERSONA_P}`, '--simman': WT, '--rubric': RUBRIC,
    '--provider': 'google', '--key-ref': 'stand-in', '--story': FLAYR_STORY, '--session': 'flayr-test', '--out': OUT, ...over,
  };
  return [...Object.entries(base).flatMap(([k, v]) => (v === null ? [] : [k, v])), ...flags];
};
const jobsDeps = (root = R) => ({ repoRoot: root, scratchRoot: SCRATCH, ledger: { host: LEDGER, repoRoot: root } });
/** The checks of tile mode that come before the key and the ledger, called directly. */
const jobsFor = (over: Record<string, string | null> = {}, flags: string[] = []) => tileJobs(parseJudgeArgs(tileArgs(over, flags)), jobsDeps());
const isWorst = (l: Record<string, unknown>): boolean => String(l.session_id).endsWith('-worst');
const record = (dir: string): Record<string, any> => JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')) as Record<string, any>;
async function session(args: string[]): Promise<{ r: Run; dir: string; added: Record<string, unknown>[] }> {
  const before = ledger().length;
  const r = await runner(args);
  const added = ledger().slice(before);
  const id = added.find((l) => l.phase === 'reserved' && !isWorst(l))?.session_id;
  return { r, dir: join(OUT, 'sessions', String(id)), added };
}
const TILE_IDS = ['desktop-s1-0', 'desktop-s1-1', 'desktop-s1-2', 'desktop-s2-0', 'mobile-m1-0'];
const sentTiles = (): string[] => probes().map((p) => p.argv[1] ?? '').filter((x) => !x.startsWith('images/'));
/** Nothing of a refused session happened: no key, no ledger line, nothing sent. */
function nothingHappened(calls: number, lines: number): void {
  assert.equal(resolverCalls(), calls, 'no key was resolved');
  assert.equal(ledger().length, lines, 'no ledger line');
  assert.deepEqual(probes(), [], 'nothing was sent');
}

before(() => {
  // The fixtures below are drawn with ImageMagick; with no `magick` every suite is skipped, so build nothing.
  if (NO_MAGICK) return;
  for (const d of [join(R, 'scenarios', 'ui-quality', 'personas'), join(R, 'scenarios', 'ui-quality', 'calibration'), join(R, 'docs', 'ui-quality'), dirname(LEDGER), SIMMAN, OUT, join(IMAGES, 'images'), RUNS]) mkdirSync(d, { recursive: true });
  mkdirSync(join(LANE, 'home', 'pins'), { recursive: true, mode: 0o700 });
  chmodSync(join(LANE, 'home', 'pins'), 0o700);
  writeFileSync(join(LANE, 'home', 'pins', 'flayr.json'), JSON.stringify(PIN_RECORD), { mode: 0o600 });
  copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'spend-limits.json'), join(R, 'scenarios', 'ui-quality', 'spend-limits.json'));
  copyFileSync(join(REPO, 'docs', 'ui-quality', 'owner-decisions.md'), join(R, 'docs', 'ui-quality', 'owner-decisions.md'));
  copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml'), RUBRIC);
  writeFileSync(join(R, 'scenarios', 'ui-quality', 'seed.id'), `${SEED}\n`);
  writeFileSync(PERSONA_D, 'schema: 1\nid: desktop-operator\nsize: desktop\n');
  writeFileSync(PERSONA_P, 'schema: 1\nid: phone-check-in\nsize: phone\n');
  writeFileSync(SETTINGS, SETTINGS_TEXT);
  writeFileSync(OVERLAY, OVERLAY_TEXT('confirmed'));
  git(R, ['init', '--quiet']);
  writeSet();
  writeFileSync(join(R, 'scenarios', 'ui-quality', 'simman.pin'), '');
  commit('stand-in');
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
  commit('pin');
  writeFileSync(LEDGER, '', { mode: 0o600 });
  writeFileSync(RESOLVER, STAND_RESOLVER, { mode: 0o700 });
  writeFileSync(ENTRY, ENTRY_SRC);
  setControl({ scores: CAUGHT });
  const desk = makeRun('desktop', 40, 30, [{ id: 's1', route: '/home', h: 70 }, { id: 's2', route: '/studio?tab=:id', h: 30 }]);
  const mob = makeRun('mobile', 20, 40, [{ id: 'm1', route: '/home', h: 40 }, { id: 'm2', route: '/chat?prompt=hello there', h: null, note: 'no image: the capture failed' }]);
  const deskG = JSON.parse(readFileSync(join(desk, 'graph.json'), 'utf8')) as any;
  const mobG = JSON.parse(readFileSync(join(mob, 'graph.json'), 'utf8')) as any;
  TRIAGE = join(SCRATCH, 'list-triage.json');
  writeFileSync(TRIAGE, JSON.stringify({
    schema: 1,
    kind: 'ariadne-triage',
    form: 'crawl',
    rule: { r: 0.1, min: 2, seed_sha256: sha('stand-in-seed') },
    members: [
      {
        run: deskG.snapshot.id,
        target: 'flayr',
        member: { name: 'desktop', width: 40, height: 30 },
        findings_sha256: 'a'.repeat(64),
        judged: [
          {
            state: 's1', path: '/home', reason: 'representative', flags: [],
            image_sha256: sha(readFileSync(join(desk, deskG.states[0].screenshot.path))),
            tiles: [
              { index: 0, asked: ['findability', 'cleanliness'] },
              { index: 1, asked: ['findability'] },
              { index: 2, asked: ['findability'] },
            ],
          },
          {
            state: 's2', path: '/studio', reason: 'representative', flags: [],
            image_sha256: sha(readFileSync(join(desk, deskG.states[1].screenshot.path))),
            tiles: [{ index: 0, asked: ['findability', 'cleanliness'] }],
          },
        ],
        not_judged: [],
      },
      {
        run: mobG.snapshot.id,
        target: 'flayr',
        member: { name: 'mobile', width: 20, height: 40 },
        findings_sha256: 'b'.repeat(64),
        judged: [
          {
            state: 'm1', path: '/home', reason: 'representative', flags: [],
            image_sha256: sha(readFileSync(join(mob, mobG.states[0].screenshot.path))),
            tiles: [{ index: 0, asked: ['cleanliness'] }],
          },
        ],
        not_judged: [{ state: 'm2', reason: 'unjudged', detail: 'no image: the capture failed' }],
      },
    ],
  }, null, 2));
  const made = makeTileList({ runs: [desk, mob], cap: 3, minLast: 0.25, triage: TRIAGE, out: join(SCRATCH, 'list') }, tileDeps(join(SCRATCH, 'list-tmp')));
  LIST = made.file;
  LIST_SHA = sha(readFileSync(LIST));
  GATE = gateFor(LIST);
});

after(() => rmSync(BASE, { recursive: true, force: true }));

// ------------------------------------------------------------------------------------------ eligibility

describe('flayr-judge-once: run eligibility [SEC]', { skip: NO_MAGICK }, () => {
  test('a signed-in pin run is eligible; its member is the snapshot viewport; the pin record is its own home\'s; the address is never copied', () => {
    const dir = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }]);
    const run = checkRunEligibility(dir);
    assert.equal(run.member, 'desktop');
    assert.deepEqual(run.viewport, { width: 40, height: 30 });
    assert.equal(run.clerk_instance, 'stand-in-26.clerk.accounts.dev');
    assert.equal(run.pin_record, join(LANE, 'home', 'pins', 'flayr.json'));
    const text = readFileSync(LIST, 'utf8');
    assert.ok(!text.includes(EMAIL) && !text.includes('clerk_test@'), 'the tile list holds no account address');
    assert.match(text, /\+clerk_test user on a Clerk development instance/);
  });

  test('[R2-m3] --check-run: whether a run can be judged and exactly why not, with the pin record path it looked for', () => {
    const run = (args: string[]): { code: number; out: string } => {
      let out = '';
      const code = tilesMain(args, undefined, (x) => (out += x), (x) => (out += x));
      return { code, out };
    };
    const good = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }], () => {}, makeLane());
    const ok = run(['--check-run', good]);
    assert.equal(ok.code, EXIT.ok, ok.out);
    const base = dirname(dirname(realpathSync(good)));
    assert.ok(ok.out.includes(`pin record looked for: ${join(base, 'home', 'pins', 'flayr.json')} (present)`), ok.out);
    assert.ok(ok.out.includes(`Ariadne home:      ${join(base, 'home')}`), ok.out);
    assert.match(ok.out, /snapshot pin: +name flayr, source "record"/);
    assert.match(ok.out, /verdict: +eligible: member desktop \(40x30\), 1 states, 1 with a stored screenshot; pin firefly-events\/flayr PR #4983 deployment 8269934091/);
    // A crawl made with another layout: no pin record in the home beside its runs folder. Two runs, one of them bad: exit 1.
    const bad = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }], () => {}, makeLane({}, { pin: false }));
    const no = run(['--check-run', good, '--check-run', bad]);
    assert.equal(no.code, EXIT.refused);
    const bbase = dirname(dirname(realpathSync(bad)));
    assert.ok(no.out.includes(`pin record looked for: ${join(bbase, 'home', 'pins', 'flayr.json')} (MISSING)`), no.out);
    assert.match(no.out, /verdict: +NOT eligible \[pin-record\]: there is no pin record at /);
    assert.equal((no.out.match(/^verdict:/gm) ?? []).length, 2, 'both runs reported');
    // A citation from the environment, and a folder that is not a run.
    const env = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }], (sn) => { (sn.pin as Record<string, unknown>).source = 'flag'; }, makeLane());
    assert.match(run(['--check-run', env]).out, /source "flag"[\s\S]*NOT eligible \[not-a-pin-run\]: .*snapshot\.pin\.source is not record or env/);
    assert.match(run(['--check-run', BASE]).out, /NOT eligible \[no-graph\]/);
  });

  test('any other run is refused, naming the field, before a tile is cut', () => {
    const cases: [(s: Record<string, unknown>) => void, RegExp][] = [
      [(s) => { delete s.pin; }, /\[not-a-pin-run\].*snapshot\.pin is missing/],
      [(s) => { (s.pin as Record<string, unknown>).deploymentId = '1'; }, /\[pin-mismatch\].*snapshot\.pin\.deploymentId/],
      [(s) => { (s.pin as Record<string, unknown>).branch = 'main'; }, /\[pin-mismatch\].*snapshot\.pin\.branch/],
      [(s) => { (s.pin as Record<string, unknown>).recordedAt = '2026-12-01T00:00:00.000Z'; }, /\[pin-mismatch\].*snapshot\.pin\.recordedAt/],
      [(s) => { (s.pin as Record<string, unknown>).commit = null; }, /\[not-a-pin-run\].*snapshot\.pin\.commit is missing/],
      [(s) => { delete s.signIn; }, /\[not-signed-in\]/],
      [(s) => { s.signIn = { email: 'someone@example.invalid', storageStateAt: null }; }, /\[not-clerk-test-user\]/],
      // [review n2] A list of addresses is not one +clerk_test address.
      [(s) => { s.signIn = { email: `real.person@example.invalid,${EMAIL}`, storageStateAt: null }; }, /\[not-clerk-test-user\]/],
      [(s) => { s.clerk = { frontendApi: 'clerk.flayr.social', keyUrl: '' }; }, /\[not-clerk-dev-instance\]/],
      [(s) => { s.clerk = { frontendApi: 'x.clerk.accounts.dev.evil.example', keyUrl: '' }; }, /\[not-clerk-dev-instance\]/],
      [(s) => { s.target = 'ariadne'; }, /\[not-flayr\]/],
      [(s) => { s.startUrl = 'https://flayr.social/home'; }, /\[not-on-pin\]/],
    ];
    for (const [edit, why] of cases) {
      const dir = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }], edit);
      assert.throws(() => checkRunEligibility(dir), (e: Error) => e instanceof Refusal && why.test(e.message), String(why));
      const out = newOut();
      assert.throws(() => makeTileList({ runs: [dir], cap: 3, minLast: 0.25, out }, tileDeps(join(out, 'tmp'))), Refusal);
      assert.ok(!existsSync(join(out, 'tiles')), 'no tile written');
    }
    const twice = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }, { id: 'a', route: '/x', h: 30 }]);
    assert.throws(() => checkRunEligibility(twice), /\[bad-state\].*listed twice/);
  });

  test('[review m4] the pin record is the one of the Ariadne home the run was made from: a Preview deployment, 0600, agreeing with the citation', () => {
    const at = (over: Record<string, unknown>, opts: Parameters<typeof makeLane>[1] = {}): string => makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }], () => {}, makeLane(over, opts));
    assert.throws(() => checkRunEligibility(at({ environment: 'Production' })), /\[pin-not-preview\]/);
    assert.throws(() => checkRunEligibility(at({ deploymentId: '999' })), /\[pin-mismatch\]/);
    assert.throws(() => checkRunEligibility(at({ branch: 'release/other' })), /\[pin-mismatch\].*branch/);
    assert.throws(() => checkRunEligibility(at({ recordedAt: '2026-12-04T00:00:00.000Z' })), /\[pin-mismatch\].*recordedAt/);
    assert.throws(() => checkRunEligibility(at({ extra: 1 })), /\[pin-record\]/);
    assert.ok(checkRunEligibility(at({ environment: 'Preview – social-engine' })));
    // Not the home's own file: group-readable, in a folder others can write, or a link.
    assert.throws(() => checkRunEligibility(at({}, { fileMode: 0o644 })), /\[pin-record\].*mode 0600/);
    assert.throws(() => checkRunEligibility(at({}, { dirMode: 0o777 })), /\[pin-record\].*pins folder/);
    assert.throws(() => checkRunEligibility(at({}, { link: true })), /\[pin-record\].*not a regular file/);
    // A pin record lying beside the run (or in its folder) is not read on its own: the home's is.
    const bare = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }], () => {}, makeLane({}, { pin: false }));
    writeFileSync(join(bare, 'flayr.json'), JSON.stringify(PIN_RECORD), { mode: 0o600 });
    writeFileSync(join(dirname(bare), 'flayr.json'), JSON.stringify(PIN_RECORD), { mode: 0o600 });
    assert.throws(() => checkRunEligibility(bare), /\[pin-record\].*there is no pin record at .*home\/pins\/flayr\.json/);
    // Runs of one list come from one home; one run per member.
    const here = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }]);
    const other = makeRun('mobile', 20, 40, [{ id: 'a', route: '/home', h: 40 }], () => {}, makeLane());
    assert.throws(() => checkRuns([here, other]), /\[pin-mismatch\].*different Ariadne homes/);
    const twin = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }]);
    assert.throws(() => checkRuns([here, twin]), /\[member-twice\]/);
  });

  test('[review n3] the Preview and Clerk patterns agree with src/pin.ts and src/clerk.ts of feat/signed-in-pinned-preview', (t) => {
    const show = (path: string): string | null => {
      const r = spawnSync('git', ['-C', REPO, 'show', `feat/signed-in-pinned-preview:${path}`], { encoding: 'utf8' });
      return r.status === 0 ? r.stdout : null;
    };
    const pin = show('src/pin.ts');
    const clerk = show('src/clerk.ts');
    if (pin === null || clerk === null) {
      t.skip('the branch feat/signed-in-pinned-preview is not in this clone');
      return;
    }
    assert.ok(pin.includes(`export const PREVIEW_ENV_RE = ${PREVIEW_ENV_RE.toString()};`), 'PREVIEW_ENV_RE is a copy of src/pin.ts');
    const pattern = clerk.match(/emailPattern: '([^']+)'/)?.[1]?.replace(/\\\\/g, '\\');
    const fapi = clerk.match(/const FAPI_HOST_RE = (\/[^\n]+\/);/)?.[1];
    assert.ok(pattern && fapi, 'the patterns are found in src/clerk.ts');
    const theirsEmail = new RegExp(pattern!, 'i');
    const theirsHost = new RegExp(fapi!.slice(1, -1));
    // Ours is the same rule, anchored to one address and one host: everything ours accepts, theirs accepts.
    for (const e of [EMAIL, 'a+clerk_test@b.c', 'x+clerk_test@example.invalid']) assert.ok(CLERK_TEST_EMAIL_RE.test(e) && theirsEmail.test(e), e);
    for (const e of [`real.person@example.invalid,${EMAIL}`, 'a@b.c', 'a+clerk_test@b c']) assert.ok(!CLERK_TEST_EMAIL_RE.test(e), e);
    for (const h of ['stand-in-26.clerk.accounts.dev', 'abc.clerk.accounts.dev']) assert.ok(CLERK_DEV_HOST_RE.test(h) && theirsHost.test(h), h);
    for (const h of ['x.clerk.accounts.dev.evil.example', 'clerk.flayr.social']) assert.ok(!CLERK_DEV_HOST_RE.test(h) && !theirsHost.test(h), h);
  });
});

// ------------------------------------------------------------------------------------------ tiling

describe('flayr-judge-once: tiling (decision 31)', { skip: NO_MAGICK }, () => {
  test('allTiles: top-aligned while a viewport remains, then one bottom-aligned tile; a remainder under min_last_fraction gives none; no padding', () => {
    assert.deepEqual(allTiles(70, 30, 0.25), [
      { k: 0, y: 0, aligned: 'top', overlap: 0 }, { k: 1, y: 30, aligned: 'top', overlap: 0 }, { k: 2, y: 40, aligned: 'bottom', overlap: 20 },
    ]);
    assert.deepEqual(allTiles(60, 30, 0.25).map((t) => [t.y, t.aligned]), [[0, 'top'], [30, 'top']], 'no remainder, no bottom tile');
    assert.deepEqual(allTiles(63, 30, 0.25).map((t) => t.k), [0, 1], 'a 3 px remainder is under 0.25 of a viewport');
    assert.deepEqual(allTiles(63, 30, 0).map((t) => [t.y, t.overlap]), [[0, 0], [30, 0], [33, 27]]);
    assert.deepEqual(allTiles(20, 30, 0), [], 'an image shorter than the viewport gives no tile (it is not padded)');
    assert.deepEqual([tilesOf(70, 30, 0.25), tilesOf(30, 30, 0.25)], [3, 1]);
    assert.deepEqual(plannedTiles(150, 30, 2, 0.25), { tiles: allTiles(150, 30, 0.25).slice(0, 2), total: 5, uncovered: 90 });
    assert.equal(plannedTiles(63, 30, 3, 0.25).uncovered, 3);
  });

  test('a full-page image is cut into viewport tiles, the last aligned to the bottom of the page, exactly its pixels', () => {
    const { list } = readTileList(LIST);
    const s1 = list.tiles.filter((t) => t.state_id === 's1');
    assert.deepEqual(s1.map((t) => [t.tile_index, t.y, t.aligned, t.overlap_px]), [[0, 0, 'top', 0], [1, 30, 'top', 0], [2, 40, 'bottom', 20]]);
    for (const t of s1) {
      assert.deepEqual([t.width, t.height, t.member, t.route, t.tiles_in_state, t.uncovered_below_px], [40, 30, 'desktop', '/home', 3, 0]);
      assert.match(t.source.path, /screens\/s1\.webp$/);
      assert.equal(t.source.sha256, sha(readFileSync(t.source.path)));
      const r = spawnSync(MAGICK, ['identify', '-format', '%w %h %m', join(list.root, t.path)], { encoding: 'utf8' });
      assert.equal(r.stdout, '40 30 PNG');
      assert.equal(t.sha256, sha(readFileSync(join(list.root, t.path))));
      // The tile is the source's window at y, pixel for pixel (no padding anywhere).
      const cmp = spawnSync(MAGICK, ['compare', '-metric', 'AE', join(list.root, t.path), '(', t.source.path, '-crop', `40x30+0+${t.y}`, '+repage', ')', 'null:'], { encoding: 'utf8' });
      assert.equal(cmp.status, 0, `${t.id}: ${cmp.stderr}`);
    }
    assert.ok(!('padded_px' in s1[2]!) && !('pad' in s1[2]!));
  });

  test('the cap, a viewport-only fallback image, a png source, a null screenshot, and [ruling 2] narrower, wider or shorter images unjudged', () => {
    const dir = makeRun('desktop', 40, 30, [
      { id: 'tall', route: '/a', h: 150 },
      { id: 'fallback', route: '/b', h: 30, note: 'the full-page shot did not finish within 30 s; a viewport-height shot in a fresh page' },
      { id: 'wide', route: '/c', w: 60, h: 30 },
      { id: 'narrow', route: '/c2', w: 30, h: 60 },
      { id: 'short', route: '/c3', h: 20 },
      { id: 'pngsrc', route: '/d', h: 45, fmt: 'png' },
      { id: 'none', route: '/e?x=:id', h: null, note: 'no image: the capture failed' },
    ]);
    const l = list([dir], 2);
    const of = (id: string) => l.tiles.filter((t) => t.state_id === id);
    assert.deepEqual(of('tall').map((t) => t.tile_index), [0, 1]);
    assert.deepEqual([of('tall')[0]?.tiles_in_state, of('tall')[0]?.uncovered_below_px], [5, 90], 'the state records all its tiles; the cap lists 2');
    assert.equal(of('fallback').length, 1);
    assert.deepEqual([of('fallback')[0]?.source.capture, of('fallback')[0]?.source.stored_kind], ['viewport-only', 'full-page'], 'the crawler\'s label is kept, not trusted');
    assert.match(of('fallback')[0]?.note ?? '', /viewport-height shot/);
    assert.equal(of('tall')[0]?.source.capture, 'full-page');
    assert.deepEqual(of('pngsrc').map((t) => [t.y, t.aligned, t.overlap_px]), [[0, 'top', 0], [15, 'bottom', 15]]);
    for (const id of ['wide', 'narrow', 'short']) assert.deepEqual(of(id), [], `${id} is not cut`);
    const why = Object.fromEntries(l.unjudged.map((u) => [u.state_id, u.note]));
    assert.match(why.wide ?? '', /60 px wide and the viewport 40 px: it is not cut/);
    assert.match(why.narrow ?? '', /30 px wide and the viewport 40 px/);
    assert.match(why.short ?? '', /20 px high, shorter than the viewport's 30 px: it is not cut \(no padding\)/);
    assert.equal(why.none, 'no image: the capture failed');
    assert.deepEqual([l.runs[0]?.unjudged, l.runs[0]?.with_image], [4, 3]);
  });

  test('[review n7] two state ids that differ only in case are two tiles', () => {
    const dir = makeRun('desktop', 40, 30, [{ id: 'Ab', route: '/a', h: 30 }, { id: 'ab', route: '/b', h: 30 }]);
    assert.deepEqual(list([dir]).tiles.map((t) => t.id).sort(), ['desktop-Ab-0', 'desktop-ab-0']);
  });

  test('[n3] per state, the page px no tile covers: cut by the cap kept apart from a remainder under min_last_fraction', () => {
    const r = makeRun('desktop', 40, 30, [{ id: 'a', route: '/a?x=1', h: 100 }, { id: 'b', route: '/b', h: 65 }, { id: 'c', route: '/c', h: 60 }], () => {}, makeLane());
    const l = list([r], 2, 0.25);
    assert.deepEqual(droppedStrips(l.tiles), [
      { member: 'desktop', state_id: 'a', route: '/a', px: 40, listed: 2, tiles_in_state: 4, why: 'cap' },
      { member: 'desktop', state_id: 'b', route: '/b', px: 5, listed: 2, tiles_in_state: 2, why: 'remainder' },
    ]);
  });

  test('the capture is decided from the stored image\'s own size, never from the kind label or the note', () => {
    assert.deepEqual([captureOf(null, 30), captureOf(29, 30), captureOf(30, 30), captureOf(31, 30)], ['none', 'viewport-only', 'viewport-only', 'full-page']);
    const dir = makeRun('desktop', 40, 30, [
      { id: 'fb', route: '/a', h: 30, kind: 'full-page' },                      // a fallback labelled full-page, with no note
      { id: 'tall', route: '/c', h: 70, kind: 'viewport', note: 'mislabelled' }, // a tall image labelled viewport
      { id: 'liar', route: '/d', h: 30, recordedH: 90 },                        // the record says 90, the image is 30
      { id: 'none', route: '/e', h: null, note: 'no image' },
    ]);
    const l = list([dir]);
    const of = (id: string) => l.tiles.filter((t) => t.state_id === id);
    assert.deepEqual(of('fb').map((t) => [t.source.capture, t.source.stored_kind]), [['viewport-only', 'full-page']]);
    assert.deepEqual(of('tall').map((t) => t.source.capture), ['full-page', 'full-page', 'full-page']);
    assert.deepEqual(of('liar'), [], 'an image whose measured size differs from its record is not cut');
    assert.deepEqual(l.unjudged.map((u) => u.state_id).sort(), ['liar', 'none']);
    assert.match(l.unjudged.find((u) => u.state_id === 'liar')?.note ?? '', /the stored image is 40x30, the state records 40x90/);
    // The dry projection measures the images too: the record's 90 px is not believed.
    const row = dryRow(checkRunEligibility(dir), 0.25, (st) => (st.id === 'liar' ? { width: 40, height: 30 } : st.screenshot ? { width: st.screenshot.width, height: st.screenshot.height } : null));
    assert.deepEqual([row.images, row.full_page_images, row.viewport_only_images, row.unjudged], [3, 1, 2, 1]);
  });

  test('the run folders do not change: hashes before and after are written and equal; tiles are new files under the host scratch', () => {
    const { list: l } = readTileList(LIST);
    for (const r of l.runs) {
      assert.equal(r.unchanged, true);
      const b = readFileSync(r.hashes_before, 'utf8');
      assert.equal(b, readFileSync(r.hashes_after, 'utf8'));
      assert.match(b, /graph\.json/);
      assert.ok(r.hashes_before.startsWith(`${HOST_SCRATCH}/`));
    }
    assert.ok(l.root.startsWith(`${HOST_SCRATCH}/`));
    const dir = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }]);
    assert.throws(() => makeTileList({ runs: [dir], cap: 3, minLast: 0.25, out: join(HOST_ROOT, 'code/not-here') }, tileDeps(join(SCRATCH, 'x'))), /\[out-outside-scratch\]/);
    assert.throws(() => makeTileList({ runs: [dir], cap: 3, minLast: 0.25, out: join(SCRATCH, 'list') }, tileDeps(join(SCRATCH, 'x'))), /\[out-not-empty\]/);
  });

  test('readTileList refuses a tile whose file is outside the root, of the wrong size, listed twice, past the cap or without its window', () => {
    const { list: l0 } = readTileList(LIST);
    const bad = (edit: (l: TileList) => void): string => {
      const l = JSON.parse(JSON.stringify(l0)) as TileList;
      edit(l);
      const f = join(SCRATCH, `bad-${randomBytes(4).toString('hex')}.json`);
      writeFileSync(f, JSON.stringify(l));
      return f;
    };
    assert.throws(() => readTileList(bad((l) => { l.tiles[0]!.path = '../x.png'; })), /\[bad-tile-list\]/);
    assert.throws(() => readTileList(bad((l) => { l.tiles[0]!.width = 41; })), /viewport size/);
    assert.throws(() => readTileList(bad((l) => { l.tiles[1]!.id = l.tiles[0]!.id; })), /listed twice/);
    assert.throws(() => readTileList(bad((l) => { l.tiles[0]!.tile_index = 3; })), /under the cap/);
    assert.throws(() => readTileList(bad((l) => { delete (l.tiles[0] as unknown as Record<string, unknown>).aligned; })), /lacks y, aligned, overlap_px or its source/);
  });

  test('the dry projection: states, images, heights in tiles, bottom-aligned and dropped remainders, caps 1, 2, 3 and uncapped, criteria per cap, no tile', () => {
    const dir = makeRun('desktop', 40, 30, [{ id: 'a', route: '/a', h: 30 }, { id: 'b', route: '/b', h: 70 }, { id: 'c', route: '/c', h: 100 }, { id: 'd', route: '/d', h: null }, { id: 'w', route: '/w', w: 50, h: 30 }]);
    const crit = [{ id: 'hierarchy-density', first: true }, { id: 'readability', first: false }];
    const row = dryRow(checkRunEligibility(dir), 0.25, undefined, crit);
    assert.deepEqual([row.states, row.images, row.unjudged, row.not_cut, row.full_page_images, row.viewport_only_images], [5, 3, 2, 1, 2, 1]);
    assert.deepEqual(row.tiles_per_image, { median: 3, p90: 4, max: 4 });
    assert.deepEqual(row.tiles_at_cap, { '1': 3, '2': 5, '3': 7, uncapped: 8 });
    assert.deepEqual([row.bottom_tiles, row.dropped_remainders], [2, 0]);
    assert.deepEqual(row.asked, { 'hierarchy-density': { '1': 3, '2': 3, '3': 3, uncapped: 3 }, readability: { '1': 3, '2': 5, '3': 7, uncapped: 8 } });
    // At min_last_fraction 0.5 the 10 px remainders give no tile.
    const half = dryRow(checkRunEligibility(dir), 0.5);
    assert.deepEqual([half.tiles_at_cap.uncapped, half.bottom_tiles, half.dropped_remainders], [6, 0, 2]);
    const text = renderDry([row], 0.0557, 55, { states: 700, members: 3 }, 0.25);
    assert.match(text, /\| desktop \| 5 \| 3 \| 2 \(1\) \| 2 \/ 1 \| 3 \/ 4 \/ 4 \| 2 \/ 0 \| 3 \(USD 0\.17\) \| 5 \(USD 0\.28\) \| 7 \(USD 0\.39\) \| 8 \(USD 0\.45\) \|/);
    assert.match(text, /\| hierarchy-density \| 3 \| 3 \| 3 \| 3 \|/);
    assert.match(text, /ESTIMATE \(not measured\)/);
    assert.match(text, /\| 1 \| 1\.00 \| 2100 \| 116\.97 \| 2100 \| 116\.97 \|/);
    const before = readdirSync(dir, { recursive: true }).length;
    const r = spawnSync(process.execPath, ['--import', TSX, join(REPO, 'scripts', 'ui-quality', 'flayr-tiles.ts'), '--dry', '--run', dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /min_last_fraction 0\.25/);
    assert.match(r.stdout, /pin record .*home\/pins\/flayr\.json/);
    assert.equal(readdirSync(dir, { recursive: true }).length, before);
    const flag = spawnSync(process.execPath, ['--import', TSX, join(REPO, 'scripts', 'ui-quality', 'flayr-tiles.ts'), '--dry', '--run', dir, '--pin-record', join(LANE, 'home', 'pins', 'flayr.json')], { encoding: 'utf8' });
    assert.equal(flag.status, EXIT.usage, 'a pin record is never passed by flag');
  });
});

// ------------------------------------------------------------------------------------------ the overlay

describe('flayr-judge-once: the rubric overlay', { skip: NO_MAGICK }, () => {
  test('the committed confirmed overlay: a persona per member, rubric criteria only, cleanliness on tile 0 only, readability flagged_only, no touch-comfort, min_last_fraction 0.25', () => {
    const rubric = join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml');
    const criteria = rubricCriteria(rubric);
    const o = readOverlay(join(REPO, 'scenarios', 'ui-quality', 'flayr-rubric-overlay.yaml'), criteria);
    assert.equal(o.status, 'confirmed');
    assert.equal(o.confirmed_by, 'ui-designer');
    assert.deepEqual(o.flagged_only, ['readability']);
    assert.equal(o.cleanliness_on_flagged_later_tiles, false);
    assert.ok(o.cleanliness_later_tiles_note && o.cleanliness_later_tiles_note.length > 20);
    assert.deepEqual(Object.keys(o.personas).sort(), ['desktop', 'mobile', 'tablet']);
    for (const [m, p] of Object.entries(o.personas)) assert.equal(p.size, m);
    for (const row of Object.values(o.applicability)) for (const c of row) assert.ok(criteria.includes(c), c);
    assert.ok(Object.values(o.applicability).every((row) => !row.includes('touch-comfort')), 'touch-comfort is not judged (decision 31)');
    assert.deepEqual(o.stops_first, ['cleanliness']);
    assert.deepEqual(o.tiling, { cap_per_state: 3, min_last_fraction: 0.25 });
    const stops = tileStops(rubric, o);
    assert.deepEqual([stops.get('cleanliness'), stops.get('hierarchy-density'), stops.get('readability')], ['first', 'first', 'all']);
  });

  test('the tile rubric keeps rubric.yaml\'s criteria and anchors, takes the overlay\'s applicability, and marks stops_first', () => {
    const o = readOverlay(OVERLAY, rubricCriteria(RUBRIC));
    const r = JSON.parse(flayrRubricText(RUBRIC, o)) as Record<string, any>;
    assert.deepEqual(r.applicability, { flayr: { 'signed-in': { 'flayr-desk': ['findability', 'cleanliness'], 'flayr-phone': ['cleanliness'] } } });
    const doc = readYaml(RUBRIC) as Record<string, unknown>;
    assert.deepEqual([r.scale, r.criteria, r.severity], [doc.scale, doc.criteria, doc.severity]);
    const f = join(BASE, `ov-${randomBytes(4).toString('hex')}.yaml`);
    writeFileSync(f, OVERLAY_TEXT('confirmed', { stopsFirst: ['cleanliness'] }));
    const o2 = readOverlay(f, rubricCriteria(RUBRIC));
    const r2 = JSON.parse(flayrRubricText(RUBRIC, o2)) as { criteria: { id: string; stops?: string }[] };
    assert.equal(r2.criteria.find((c) => c.id === 'cleanliness')?.stops, 'first');
    const stops = tileStops(RUBRIC, o2);
    assert.equal(tileCells(['findability', 'cleanliness'], stops, 0), 2);
    assert.equal(tileCells(['findability', 'cleanliness'], stops, 1), stops.get('findability') === 'first' ? 0 : 1);
  });

  test('an overlay with an unknown criterion, a missing persona row, no stops_first, or confirmed without a name is refused', () => {
    const write = (text: string): string => {
      const f = join(BASE, `ov-${randomBytes(4).toString('hex')}.yaml`);
      writeFileSync(f, text);
      return f;
    };
    const crit = rubricCriteria(RUBRIC);
    assert.throws(() => readOverlay(write(OVERLAY_TEXT('confirmed').replace('[cleanliness]\n', '[sparkle]\n')), crit), /applicability\.flayr-phone is not a list of rubric criteria/);
    assert.throws(() => readOverlay(write(OVERLAY_TEXT('confirmed').replace('  flayr-phone: [cleanliness]\n', '')), crit), /applicability\.flayr-phone/);
    assert.throws(() => readOverlay(write(OVERLAY_TEXT('confirmed').replace('stops_first: []\n', '')), crit), /stops_first is not a list of rubric criteria/);
    assert.throws(() => readOverlay(write(OVERLAY_TEXT('confirmed', { stopsFirst: ['sparkle'] })), crit), /stops_first/);
    assert.throws(() => readOverlay(write(OVERLAY_TEXT('confirmed').replace('confirmed_by: "stand-in designer"', 'confirmed_by: null')), crit), /confirmed without confirmed_by/);
  });
});

// ------------------------------------------------------------------------------------------ projection, options, gate

describe('flayr-judge-once: the projection, the stop for the owner and the gate', { skip: NO_MAGICK }, () => {
  const settings = () => readJudgeSettings(SETTINGS);
  const limits = { schema: 1 as const, ceiling_usd: 100, max_cost_per_call_usd: 0.06 };

  test('tiles x asks x cost per ask, plus the set once, plus failures at the worst case; the most beyond it is one invocation\'s worst case', () => {
    const r = rates(settings(), limits, 55);
    const p = project(1000, 5, r, 11.476928, limits);
    assert.equal(p.tiles_usd, 55.72);
    assert.equal(p.set_usd, 3.06);
    assert.equal(p.allowance_images, Math.ceil(0.05 * 1055));
    assert.equal(p.allowance_usd, 63.6);
    assert.equal(p.over, true);
    assert.equal(p.reservation_usd, 88.17);
    assert.equal(p.reservation_fits, true);
    assert.equal(p.max_beyond_usd, 1.2);
    assert.equal(p.bound_usd, Number((p.session_usd + 1.2).toFixed(2)));
    const fig = gateFigures(settings(), 0.06, 55, 1000);
    assert.deepEqual([fig.projection_usd, fig.reservation_usd, fig.failure_allowance_images, fig.max_beyond_projection_usd], [p.session_usd, 88.17, 53, 1.2]);
    const small = project(10, 5, r, 11.476928, limits);
    assert.equal(small.over, false);
    assert.equal(small.reservation_fits, true, '65 images reserve USD 5.43, inside the headroom of USD 88.52');
    const three = project(1000, 3, r, 11.476928, limits);
    assert.equal(three.tiles_usd, Number((1000 * 3 * 0.055717 / 5).toFixed(2)));
  });

  test('the options carry real counts and costs: first tile, fewer asks, fewer members, one state per route', () => {
    const { list: l } = readTileList(LIST);
    const rows = optionRows(l, rates(settings(), limits, 55), 11.476928, limits);
    const by = (id: string) => rows.find((x) => x.option === id);
    assert.equal(by('all')?.tiles, 5);
    assert.equal(by('first-tile')?.tiles, 3);
    assert.equal(by('members=desktop')?.tiles, 4);
    assert.equal(by('members=mobile')?.tiles, 1);
    assert.equal(by('one-state-per-route')?.tiles, 5, '/home on desktop and on mobile are two members');
    assert.equal(by('first-tile+asks-3')?.asks, 3);
    assert.deepEqual(selectTiles(l.tiles, 'first-tile+members=desktop').map((t) => t.id), ['desktop-s1-0', 'desktop-s2-0']);
    assert.throws(() => selectTiles(l.tiles, 'asks-3'), /judge-settings\.yaml/);
    assert.throws(() => selectTiles(l.tiles, 'members=tablet'), /name members of the list/);
  });

  test('[review M4, m1] project prints the stop rules and the most beyond the projection; exits 5 over the ceiling, 13 when the reservation does not fit, 0 otherwise', async () => {
    const lines: string[] = [];
    const big = ledgerAt(99);
    assert.equal(await flayrMain(['project', '--tile-list', LIST], fdeps(big, lines)), EXIT.ceiling);
    let text = lines.join('\n');
    assert.match(text, /ledger total now: +USD 99\.000000/);
    assert.match(text, /OVER the ceiling/);
    assert.match(text, /\| first-tile \| first tile per state \| 3 \| 5 \|/);
    assert.match(text, /\| members=desktop \|/);
    assert.match(text, /\| one-state-per-route \|/);
    assert.match(text, /\+asks-3 \|/);
    assert.match(text, /stopped: the plan total would pass USD 100/);
    // [ledger-reservation-rule] At USD 1.00 per image and a ledger of USD 84 the projection (USD 13.20) fits under the
    // ceiling, but the reservation (12 x 1.5 x USD 1.00) does not (withCost says why the committed cost cannot show it).
    lines.length = 0;
    const at84 = ledgerAt(84);
    assert.equal(await withCost(1, () => flayrMain(['project', '--tile-list', LIST], fdeps(at84, lines))), EXIT_RESERVATION);
    text = lines.join('\n');
    assert.equal(EXIT_RESERVATION, 13);
    assert.match(text, /within the ceiling/);
    assert.match(text, /stopped: the session must reserve up front images x 1\.5 x the measured cost per image \(planner decision 32\), USD 18\.00, and the ledger at USD 84\.000000 leaves only USD 16\.00/);
    lines.length = 0;
    assert.equal(await flayrMain(['project', '--tile-list', LIST], fdeps(LEDGER, lines)), EXIT.ok);
    text = lines.join('\n');
    assert.match(text, /within the ceiling/);
    assert.match(text, /stops, resumably, when 1 invocations of the chain have failed \(the allowance above\) or 3 fail in a row/);
    assert.match(text, /the owner agrees to at most USD 1\.20 beyond the projection \(one invocation's worst case\): USD 3\.07 in all/);
    assert.equal(readFileSync(big, 'utf8').split('\n').filter(Boolean).length, 1, 'the projection writes no ledger line');
  });

  test('[review M1, M4, m1, n6] the owner-gate record binds the list, the overlay and the figures; none when the reservation does not fit; written into the checkout to be committed', async () => {
    const deps = fdeps(LEDGER);
    const g = makeGate(LIST, { owner: 'the owner', saidAt: '2026-12-04', wording: 'Yes: send them.', option: 'all', recordedBy: 'orchestrator' }, deps);
    const fig = gateFigures(readJudgeSettings(SETTINGS), 0.06, ENTRIES.length, 5);
    assert.deepEqual([g.owner, g.said_at, g.wording, g.option, g.tile_list_sha256, g.tiles, g.overlay_sha256], ['the owner', '2026-12-04', 'Yes: send them.', 'all', LIST_SHA, 5, sha(readFileSync(OVERLAY))]);
    assert.deepEqual([g.projection_usd, g.reservation_usd, g.failure_allowance_images, g.max_beyond_projection_usd], [fig.projection_usd, fig.reservation_usd, 1, 1.2]);
    assert.equal(g.projection_usd, 1.87);
    assert.throws(() => makeGate(LIST, { owner: 'o', saidAt: '2026-12-04', wording: 'yes', option: 'first-tile', recordedBy: 'x' }, deps), /\[gate-other-option\]/);
    assert.throws(() => makeGate(LIST, { owner: 'o', saidAt: 'today', wording: 'yes', option: 'all', recordedBy: 'x' }, deps), /said_at date/);
    assert.throws(() => makeGate(LIST, { owner: 'o', saidAt: '2026-12-04', wording: ' ', option: 'all', recordedBy: 'x' }, deps), /no wording/);
    // [ledger-reservation-rule] At USD 1.00 per image and USD 84 (see withCost).
    await withCost(1, () => assert.throws(() => makeGate(LIST, { owner: 'o', saidAt: '2026-12-04', wording: 'yes', option: 'all', recordedBy: 'x' }, fdeps(ledgerAt(84))),
      (e: Error) => e instanceof Refusal && e.code === EXIT_RESERVATION && /\[reservation-does-not-fit\]: no yes can be recorded for this list: .*planner decision 32/.test(e.message)));
    const want = { listSha: LIST_SHA, tiles: 5, overlaySha: sha(readFileSync(OVERLAY)), repoRoot: R };
    assert.throws(() => checkGate(null, want), /\[no-owner-gate\]/);
    assert.throws(() => checkGate(gateFor(LIST, { tile_list_sha256: 'e'.repeat(64) }), want), /\[gate-other-list\]/);
    assert.throws(() => checkGate(gateFor(LIST, { overlay_sha256: 'e'.repeat(64) }), want), /\[gate-other-overlay\]/);
    assert.throws(() => checkGate(gateFor(LIST, {}, false), want), /\[gate-not-committed\]/);
    assert.ok(checkGate(GATE, want));
    // The CLI writes the gate into this checkout, never into docs/ui-quality or scratch, and says to commit it.
    const lines: string[] = [];
    const gargs = (out: string): string[] => ['gate', '--tile-list', LIST, '--owner', 'the owner', '--said-at', '2026-12-04', '--wording', 'Yes.', '--option', 'all', '--recorded-by', 'orchestrator', '--out', out];
    assert.equal(await flayrMain(gargs(join(SCRATCH, 'gate.json')), fdeps(LEDGER, lines)), EXIT.usage);
    assert.equal(await flayrMain(gargs(join(R, 'docs', 'ui-quality', 'gate.json')), fdeps(LEDGER, lines)), EXIT.usage);
    const out = join(GATES, 'gate-cli.json');
    lines.length = 0;
    assert.equal(await flayrMain(gargs(out), fdeps(LEDGER, lines)), EXIT.ok);
    assert.match(lines.join('\n'), /at most USD 1\.20 beyond it\); commit it before the session/);
    assert.throws(() => checkGate(out, want), /\[gate-not-committed\]/);
    commit('the cli gate');
    assert.equal(checkGate(out, want).gate.max_beyond_projection_usd, 1.2);
  });
});

// ------------------------------------------------------------------------------------------ the tile mode of judge-session.ts

/** A copy of the tile list (and its tiles) under a new folder, edited by hand. */
function forge(edit: (l: TileList, root: string) => void): string {
  const { list: l0 } = readTileList(LIST);
  const l = JSON.parse(JSON.stringify(l0)) as TileList;
  const dir = join(SCRATCH, `forged-${randomBytes(4).toString('hex')}`);
  cpSync(l0.root, join(dir, 'tiles'), { recursive: true });
  l.root = join(dir, 'tiles');
  edit(l, l.root);
  const f = join(dir, 'tile-list.json');
  writeFileSync(f, JSON.stringify(l));
  return f;
}

describe('flayr-judge-once: the tile mode of judge-session.ts', { skip: NO_MAGICK }, () => {
  beforeEach(() => newLedger());
  test('parse: --tiles is tile mode; it needs the gate, the overlay, the set and its personas; tile flags are refused elsewhere', () => {
    const p = parseJudgeArgs(tileArgs());
    assert.equal(p.mode, 'tiles');
    assert.throws(() => parseJudgeArgs(tileArgs({ '--gate': null })), /--gate is required in tiles mode/);
    assert.throws(() => parseJudgeArgs(tileArgs({ '--index': LIST })), /--index is not taken in tiles mode/);
    assert.throws(() => parseJudgeArgs(['--set', SET, '--personas', PERSONA_D, '--simman', WT, '--rubric', RUBRIC, '--provider', 'google', '--key-ref', 'k', '--story', 's', '--session', 's', '--out', OUT, '--gate', GATE]), /--gate is not taken in set mode/);
    assert.throws(() => parseJudgeArgs(tileArgs({ '--rejudge-reason': 'x' })), /--rejudge-reason is taken with --resume/);
  });

  test('[review M1] a tile list or tile made by hand is refused before the key and before any ledger line', async () => {
    const { list: l0 } = readTileList(LIST);
    const t1 = l0.tiles.findIndex((t) => t.id === 'desktop-s1-1');
    const t2 = l0.tiles.findIndex((t) => t.id === 'desktop-s1-2');
    const other = join(SCRATCH, `other-${randomBytes(4).toString('hex')}.png`);
    image(other, 40, 30, 'png', '#00ff00', '#0000ff');
    const outside = join(SCRATCH, `copy-${randomBytes(4).toString('hex')}.webp`);
    copyFileSync(l0.tiles[t1]!.source.path, outside);
    const cases: [string, (l: TileList, root: string) => void, RegExp][] = [
      ['another picture in the tile\'s place, its hash updated', (l, root) => {
        copyFileSync(other, join(root, l.tiles[t1]!.path));
        l.tiles[t1]!.sha256 = sha(readFileSync(other));
      }, /\[tile-recut-differs\]: tile desktop-s1-1/],
      ['a source outside the run folder (same bytes)', (l) => { l.tiles[t1]!.source.path = outside; }, /\[tile-not-from-run\]: tile desktop-s1-1: its source path is not its state's stored screenshot/],
      ['a source hash that is not the image\'s', (l) => { l.tiles[t1]!.source.sha256 = 'e'.repeat(64); }, /\[tile-source-changed\]/],
      ['a window the tiler does not cut', (l) => { Object.assign(l.tiles[t2]!, { y: 30, aligned: 'top', overlap_px: 0 }); }, /\[tile-window-differs\]: tile desktop-s1-2/],
      ['a state the run does not hold', (l) => { l.tiles[t1]!.state_id = 'zz'; }, /\[tile-not-from-run\].*state zz has no stored screenshot/],
      ['a route that is not its state\'s', (l) => { l.tiles[t1]!.route = '/elsewhere'; }, /\[tile-not-from-run\].*route/],
      ['a tile file changed after the list was made', (_l, root) => { copyFileSync(other, join(root, 'desktop', 'desktop-s1-1.png')); }, /\[tile-changed\]: tile desktop-s1-1/],
      ['[R2-m4] one pixel of the tile changed, its file and pixel hashes updated', (l, root) => {
        const f = join(root, l.tiles[t1]!.path);
        const r = spawnSync(MAGICK, [f, '-fill', '#123456', '-draw', 'point 3,3', `png:${f}`], { encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        l.tiles[t1]!.sha256 = sha(readFileSync(f));
        l.tiles[t1]!.pixels_sha256 = rgbaHash(f);
      }, /\[tile-recut-differs\]: tile desktop-s1-1/],
    ];
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    for (const [what, edit, why] of cases) {
      const f = forge(edit);
      assert.throws(() => jobsFor({ '--tiles': f, '--gate': gateFor(f) }), (e: Error) => e instanceof Refusal && why.test(e.message), `${what}: ${String(why)}`);
    }
    // [R2-m4] The same pixels re-encoded (another compression level: other bytes) pass once the file hash is updated.
    const reenc = forge((l, root) => {
      const f = join(root, l.tiles[t1]!.path);
      const before = sha(readFileSync(f));
      const r = spawnSync(MAGICK, [f, '-define', 'png:compression-level=0', '-define', 'png:exclude-chunks=date,time', `png:${f}`], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      assert.notEqual(sha(readFileSync(f)), before, 'the re-encoded file has other bytes');
      assert.equal(rgbaHash(f), l.tiles[t1]!.pixels_sha256, 'and the same pixels');
      l.tiles[t1]!.sha256 = sha(readFileSync(f));
    });
    const okJobs = jobsFor({ '--tiles': reenc, '--gate': gateFor(reenc) });
    assert.equal(okJobs.tiles.imageToolNow, readTileList(reenc).list.image_tool);
    assert.match(readTileList(LIST).list.image_tool, /^Version: ImageMagick /);
    // And through the runner: refused, nothing resolved, written or sent; the verify folder is gone.
    const f = forge(cases[0]![1]);
    const r = await runner(tileArgs({ '--tiles': f, '--gate': gateFor(f) }));
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[tile-recut-differs\]/);
    nothingHappened(calls, lines);
    assert.deepEqual(readdirSync(OUT).filter((x) => x.startsWith('.verify-')), []);
  });

  test('[owner gate, review M1, M4, n6] no gate, an uncommitted gate, a gate for another list, overlay or figures, a draft overlay, an ineligible run: refused before the key and the ledger', async () => {
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    let r = await runner(tileArgs({ '--gate': join(GATES, 'no-such-gate.json') }));
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[no-owner-gate\]/);
    r = await runner(tileArgs({ '--gate': gateFor(LIST, {}, false) }));
    assert.match(r.stderr, /refused \[gate-not-committed\]/);
    const copy = join(SCRATCH, 'gate-copy.json');
    copyFileSync(GATE, copy);
    r = await runner(tileArgs({ '--gate': copy }));
    assert.match(r.stderr, /refused \[gate-not-committed\]/, 'a byte copy outside the checkout is not the committed gate');
    r = await runner(tileArgs({ '--gate': gateFor(LIST, { tile_list_sha256: 'f'.repeat(64) }) }));
    assert.match(r.stderr, /refused \[gate-other-list\]/);
    r = await runner(tileArgs({ '--gate': gateFor(LIST, { overlay_sha256: 'f'.repeat(64) }) }));
    assert.match(r.stderr, /refused \[gate-other-overlay\]/);
    r = await runner(tileArgs({ '--gate': gateFor(LIST, { max_beyond_projection_usd: 50 }) }));
    assert.match(r.stderr, /refused \[gate-other-figures\]/);
    writeFileSync(OVERLAY, OVERLAY_TEXT('draft'));
    commit('draft overlay');
    r = await runner(tileArgs());
    assert.match(r.stderr, /refused \[overlay-draft\]/);
    writeFileSync(OVERLAY, OVERLAY_TEXT('confirmed'));
    r = await runner(tileArgs());
    assert.match(r.stderr, /refused \[overlay-not-committed\]/, 'an overlay changed since HEAD');
    commit('confirmed overlay');
    // A run whose snapshot no longer names the pin (the tile list's word is not taken).
    const { list: l } = readTileList(LIST);
    const g = join(l.runs[0]!.dir, 'graph.json');
    const good = readFileSync(g, 'utf8');
    const doc = JSON.parse(good) as { snapshot: Record<string, unknown> };
    delete doc.snapshot.signIn;
    writeFileSync(g, JSON.stringify(doc));
    try {
      r = await runner(tileArgs());
      assert.match(r.stderr, /refused \[not-signed-in\]/);
    } finally {
      writeFileSync(g, good);
    }
    // A judge flag that differs from judge-settings.yaml.
    r = await runner(tileArgs({}, ['--asks', '3']));
    assert.match(r.stderr, /refused \[settings-differ\]/);
    nothingHappened(calls, lines);
  });

  test('[review m1] a reservation that does not fit is refused before the key, naming the rule and checkpoint C2', async () => {
    // [ledger-reservation-rule] 12 images now reserve USD 1.00: a ledger at USD 99.50 leaves too little.
    const ninety = ledgerAt(99.5);
    const calls = resolverCalls();
    clearProbes();
    const r = await runner(tileArgs({ '--gate': gateFor(LIST) }), ninety);
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[reservation-does-not-fit\]: this run must reserve up front: USD 1\.00 for 12 invocations \(12 images x 1\.5 x USD 0\.055717, the measured cost per image at 5 asks; planner decision 32/);
    assert.equal(ledgerOf(ninety).length, 1);
    assert.equal(resolverCalls(), calls);
    assert.deepEqual(probes(), []);
    // The flayr-judge.ts session command stops before it (exit 13), at USD 1.00 per image and USD 84 (see withCost).
    const lines: string[] = [];
    const code = await withCost(1, () => flayrMain(['session', '--tile-list', LIST, '--triage', TRIAGE, '--gate', GATE, '--simman', WT, '--key-ref', 'stand-in', '--session', 'x', '--out', OUT], fdeps(ledgerAt(84), lines)));
    assert.equal(code, EXIT_RESERVATION);
    assert.match(lines.join('\n'), /stopped before any call: the session must reserve up front images x 1\.5 x the measured cost per image/);
  });

  test('a tile session: the set first, then every tile as its member\'s persona; no route or URL reaches the child; kind tiles; one reservation; the gate marked used', async () => {
    clearProbes();
    setControl({ scores: CAUGHT });
    const gate = gateFor(LIST);
    const { r, dir, added } = await session(tileArgs({ '--gate': gate }));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled'], 'no failure: no worst-case part');
    assert.ok(added.every((l) => l.kind === 'judge' && l.story === FLAYR_STORY));
    assert.equal(added[0]?.calls, (ENTRIES.length + 5) * 5 * 4, 'the reservation is the worst case of every image, as walk mode reserves');
    assert.equal(added[1]?.estimated, false);
    const ps = probes();
    assert.deepEqual(ps.map((p) => p.argv[1]), [...ENTRIES.map((e) => `images/${e.id}.png`), ...TILE_IDS.map((t) => `${t.split('-')[0]}/${t}.png`)]);
    for (const p of ps.slice(ENTRIES.length)) {
      const v = (f: string) => p.argv[p.argv.indexOf(f) + 1];
      assert.deepEqual([v('--view'), v('--page-state')], ['flayr', 'signed-in']);
      const ctx = JSON.parse(v('--context') ?? '{}') as Record<string, unknown>;
      assert.deepEqual(Object.keys(ctx).sort(), ['scroll_stop', 'size']);
      const sent = JSON.stringify([p.argv, p.files]);
      for (const leak of ['/home', '/studio', 'tab=', 'prompt=', PIN_URL, 'vercel', 'clerk', EMAIL]) assert.ok(!sent.replace(/"--[a-z-]+"/g, '').includes(leak), `${leak} reached the child`);
      const persona = JSON.parse(p.files['--persona'] ?? '{}') as { id: string; size: string };
      assert.equal(persona.size, ctx.size);
      assert.equal(p.envNames.includes('GEMINI_API_KEY'), true);
      const rubric = JSON.parse(p.files['--rubric'] ?? '{}') as { applicability: Record<string, unknown> };
      assert.deepEqual(Object.keys(rubric.applicability), ['flayr']);
    }
    for (const p of ps.slice(0, ENTRIES.length)) assert.match(p.files['--rubric'] ?? '', /^# The rubric \(contract C2\)/, 'the set is judged with the committed rubric.yaml, as calibrated');
    const rec = record(dir);
    assert.deepEqual([rec.mode, rec.kind, rec.exit], ['tiles', 'tiles', 0]);
    assert.equal(rec.tiles.list_sha256, LIST_SHA);
    assert.equal(rec.tiles.gate.option, 'all');
    assert.deepEqual([rec.tiles.failure_allowance_images, rec.tiles.projection_usd, rec.tiles.max_beyond_projection_usd, rec.tiles.chain_root], [1, 1.87, 1.2, rec.session_id]);
    assert.deepEqual(rec.calibration_set.entries, ENTRIES.map((e) => e.id));
    assert.equal(rec.drift_precheck.inside_tolerance, true);
    assert.deepEqual(rec.reports.filter((x: string) => x.startsWith('tile-')).sort(), TILE_IDS.map((t) => `tile-${t}.json`).sort());
    // The journal holds what session.json holds.
    const j = JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')) as Record<string, any>;
    assert.deepEqual([j.session_id, j.in_flight, j.report_sha256], [rec.session_id, null, rec.report_sha256]);
    // [review M2] The gate is marked used by this run.
    const mark = JSON.parse(readFileSync(`${gate}.used.json`, 'utf8')) as Record<string, unknown>;
    assert.deepEqual([mark.session_id, mark.chain_root], [rec.session_id, rec.session_id]);
    // The drift guard on the finished folder (calibration-table.ts --recal) exits 0.
    assert.equal(recalMain(dir, { set: SET, root: R }, () => {}, () => {}), RECAL_EXIT.inside);
    // [kind tiles] the scorecard refuses it.
    assert.throws(() => readGradedSession(dir, readJudgeSettings(SETTINGS), join(R, REFERENCE_REL)), (e: Error) => e instanceof InputError && /kind string "tiles" in mode string "tiles", not a grade/.test(e.reason));
    assert.equal(j.in_flight_child, null, 'no judge child is in flight once the run has ended');
    assert.match(String(rec.tiles.image_tool_now), /ImageMagick/, '[R2-m4] the image tool the tiles were re-cut with');
    // [R2-M1] A second fresh session is refused before the key and the ledger: the ledger holds this story's session.
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    const again = await runner(tileArgs({ '--gate': gate }));
    assert.equal(again.status, EXIT.refused, again.stderr);
    assert.match(again.stderr, /refused \[tile-session-exists\]: the spend ledger already holds/);
    assert.match(again.stderr, /one-run rule of planner decision 23 \(the owner's "judge once"\).*Reopening the story is the owner's decision, recorded by the planner, and needs a change to this code; a new gate does not reopen it/);
    // A finished run has nothing left: resuming it judges nothing.
    const done = await runner(tileArgs({ '--gate': gate }, ['--resume', dir]));
    assert.match(done.stderr, /refused \[published-already\]/);
    nothingHappened(calls, lines);
  });

  test('the model-version stop: a report from another model stops the session (exit 8), keeps nothing, and is not judged again', async () => {
    for (const [versions, rule] of [[['v2'], 'model-not-calibrated'], [['fake-model-1', 'fake-model-1', 'v2'], 'model-changed']] as const) {
      newLedger();
      clearProbes();
      setControl({ scores: CAUGHT, versions });
      const { r, dir, added } = await session(tileArgs({ '--gate': gateFor(LIST) }));
      assert.equal(r.status, EXIT.modelChanged, r.stderr);
      assert.match(r.stderr, new RegExp(`refused \\[${rule}\\]`));
      assert.deepEqual(added.filter((l) => !isWorst(l)).map((l) => l.phase), ['reserved', 'settled'], 'no automatic re-judge');
      assert.deepEqual(readdirSync(dir).filter((f) => /^(judge-|tile-).*\.json$/.test(f)), [], 'no report is kept');
      assert.ok(probes().every((p) => (p.argv[1] ?? '').startsWith('images/')), 'the stop comes before any tile');
    }
    setControl({ scores: CAUGHT });
  });

  test('the drift guard before the first tile: a re-judged set outside the tolerance stops the session (exit 11) before any tile is sent', async () => {
    clearProbes();
    setControl({});
    const { r, dir } = await session(tileArgs({ '--gate': gateFor(LIST) }));
    assert.equal(r.status, EXIT_DRIFT, r.stderr);
    assert.match(r.stderr, /refused \[drift-before-tiles\]: the re-judged calibration set is outside recal_tolerance \(5 status changes, at most 3\)/);
    assert.ok(probes().every((p) => (p.argv[1] ?? '').startsWith('images/')), 'no tile was sent');
    assert.equal(record(dir).stop_rule, 'drift-before-tiles');
    setControl({ scores: CAUGHT });
  });

  test('[review m3] a set entry with no report is not drift: exit 4, resumable; judged again with a reason', async () => {
    // tileDriftCheck itself: a missing set report is set-incomplete (exit 4), never drift-before-tiles (exit 11).
    await assert.rejects(tileDriftCheck(parseJudgeArgs(tileArgs()), { repoRoot: R }, 'sid', new Map(), new Map(), [], ['cal-01']),
      (e: Error) => e instanceof Refusal && e.code === EXIT.failed && /\[set-incomplete\]: 1 calibration set entry has no report \(cal-01\)/.test(e.message));
    clearProbes();
    setControl({ scores: CAUGHT, fail: 'images/cal-03.png' });
    const gate = gateFor(LIST);
    const a = await session(tileArgs({ '--gate': gate }));
    assert.equal(a.r.status, EXIT.failed, a.r.stderr);
    assert.notEqual(a.r.status, EXIT_DRIFT);
    assert.equal(sentTiles().length, 0, 'no tile is sent');
    assert.match(String(record(a.dir).stop_rule), /^(failure-stop|set-incomplete)$/);
    setControl({ scores: CAUGHT });
    clearProbes();
    const b = await session(tileArgs({ '--gate': gate }, ['--resume', a.dir, '--rejudge-reason', 'judge failure: cal-03 exited 3 with no report']));
    assert.equal(b.r.status, 0, b.r.stderr);
    assert.deepEqual(probes().map((p) => p.argv[1]), [...ENTRIES.slice(2).map((e) => `images/${e.id}.png`), ...TILE_IDS.map((t) => `${t.split('-')[0]}/${t}.png`)], 'cal-01 and cal-02 are carried; cal-03 is judged again');
    assert.deepEqual(record(b.dir).tiles.rejudge.labels, ['judge-cal-03']);
  });

  test('[review M2] resumable after SIGTERM: judged tiles are carried, the tile in flight needs a reason, and only the latest run of a chain resumes', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, delay_ms: 300 });
    const gate = gateFor(LIST);
    const before = ledger().length;
    const run = runner(tileArgs({ '--gate': gate }));
    for (let i = 0; i < 600 && probes().length < ENTRIES.length + 3; i++) await sleep(50);
    run.child.kill('SIGTERM');
    const r1 = await run;
    assert.equal(r1.status, 128 + 15, r1.stderr);
    const id1 = ledger().slice(before).find((l) => l.phase === 'reserved' && !isWorst(l))?.session_id;
    const first = join(OUT, 'sessions', String(id1));
    const rec1 = record(first);
    assert.equal(rec1.interrupted, 'SIGTERM');
    assert.equal(rec1.in_flight, 'tile-desktop-s1-2', 'the tile being judged when the run was stopped');
    // [R2-m2] SIGTERM ends the judge child it recorded (its process group), not by a pattern.
    const ch = (JSON.parse(readFileSync(join(first, 'progress.json'), 'utf8')) as Record<string, any>).in_flight_child as { pid: number; start: string } | null;
    assert.ok(ch !== null && Number.isSafeInteger(ch.pid), 'the journal named the child in flight');
    for (let i = 0; i < 40 && procStart(ch.pid) === ch.start; i++) await sleep(50);
    assert.notEqual(procStart(ch.pid), ch.start, 'the child was ended with the session');
    const done = (rec1.reports as string[]).filter((x) => x.startsWith('tile-'));
    assert.deepEqual(done.sort(), ['tile-desktop-s1-0.json', 'tile-desktop-s1-1.json']);
    // Resumed without a reason: the tile in flight was paid for and is not judged again; nothing judged is sent again.
    clearProbes();
    setControl({ scores: CAUGHT });
    const b = await session(tileArgs({ '--gate': gate }, ['--resume', first]));
    assert.equal(b.r.status, EXIT.failed, b.r.stderr);
    assert.deepEqual(sentTiles(), ['desktop/desktop-s2-0.png', 'mobile/mobile-m1-0.png']);
    const recB = record(b.dir);
    assert.deepEqual([recB.tiles.resumed_from, recB.tiles.left_failed, recB.tiles.rejudge], [first, ['tile-desktop-s1-2'], null]);
    for (const d of done) assert.equal(sha(readFileSync(join(b.dir, d))), rec1.report_sha256[d], `${d} is carried byte for byte`);
    // The first run has a successor: it cannot be resumed again (no judged tile is paid twice).
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    const again = await runner(tileArgs({ '--gate': gate }, ['--resume', first, '--rejudge-reason', 'judge failure: stopped mid-invocation']));
    assert.equal(again.status, EXIT.refused, again.stderr);
    assert.match(again.stderr, /refused \[resume-not-latest\]/);
    nothingHappened(calls, lines);
    // The latest run, with a reason: only the tile left is judged, recorded as a re-judge with its own spend.
    const c = await session(tileArgs({ '--gate': gate }, ['--resume', b.dir, '--rejudge-reason', 'judge failure: the run was stopped (SIGTERM) while it judged this tile']));
    assert.equal(c.r.status, 0, c.r.stderr);
    assert.deepEqual(sentTiles(), ['desktop/desktop-s1-2.png']);
    const rec = record(c.dir);
    assert.deepEqual(rec.reports.filter((x: string) => x.startsWith('tile-')).sort(), TILE_IDS.map((t) => `tile-${t}.json`).sort());
    assert.deepEqual([rec.tiles.rejudge.reason, rec.tiles.rejudge.labels], ['judge failure: the run was stopped (SIGTERM) while it judged this tile', ['tile-desktop-s1-2']]);
    assert.ok(rec.tiles.rejudge.usd > 0 && rec.tiles.rejudge.usd === rec.settled.usd, 'the re-judge\'s spend is its own');
    assert.equal(rec.tiles.chain_root, rec1.session_id);
    assert.equal(recalMain(c.dir, { set: SET, root: R }, () => {}, () => {}), RECAL_EXIT.inside);
  });

  test('[review M3, R2-m2] a run killed with SIGKILL while its judge child sleeps: settle-dead and resume wait for the child; settle-dead settles from the folder; resume waits for it', async () => {
    clearProbes();
    const SLEEPS = 'desktop/desktop-s1-2.png';
    setControl({ scores: CAUGHT, delay_ms: 30, delay_for: { [SLEEPS]: 6000 } });
    const gate = gateFor(LIST);
    const run = runner(tileArgs({ '--gate': gate }));
    for (let i = 0; i < 600 && !sentTiles().includes(SLEEPS); i++) await sleep(50);
    assert.ok(sentTiles().includes(SLEEPS), 'the child judging desktop-s1-2 has started');
    run.child.kill('SIGKILL');
    const r1 = await run;
    assert.equal(r1.status, -1, r1.stderr);
    const added = ledger();
    assert.deepEqual(added.map((l) => l.phase), ['reserved'], 'the dead run left its reservation open');
    const dir = join(OUT, 'sessions', String(added[0]!.session_id));
    assert.ok(!existsSync(join(dir, 'session.json')), 'a killed run writes no session.json');
    const j = JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')) as Record<string, any>;
    assert.equal(j.in_flight, 'tile-desktop-s1-2');
    assert.deepEqual((j.reports as string[]).filter((x) => x.startsWith('tile-')).sort(), ['tile-desktop-s1-0.json', 'tile-desktop-s1-1.json']);
    assert.equal(j.running.worst_calls, 20, 'the invocation in flight is held at its worst case');
    for (const name of j.reports as string[]) assert.equal(sha(readFileSync(join(dir, name))), j.report_sha256[name]);
    // [R2-m2] The journal named the judge child before it was sent anything; it outlives the session (its own group).
    const child = j.in_flight_child as { pid: number; start: string };
    assert.ok(Number.isSafeInteger(child.pid) && typeof child.start === 'string');
    assert.equal(procStart(child.pid), child.start, 'the orphaned judge child is still running');
    const calls = resolverCalls();
    let lines = ledger().length;
    setControl({ scores: CAUGHT });
    const reason = 'judge failure: the session process was killed (SIGKILL) while it judged this tile';
    assert.throws(() => settleDeadSession(dir, { host: LEDGER, repoRoot: R }), (e: Error) => /\[child-running\]: .*judge child \(process \d+, group -\d+\) is still running.*kill -TERM -- -\d+/.test(e.message));
    let r = await runner(tileArgs({ '--gate': gate }, ['--resume', dir, '--rejudge-reason', reason]));
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[child-running\]/);
    assert.equal(ledger().length, lines, 'nothing settled while the child runs');
    for (let i = 0; i < 300 && procStart(child.pid) !== null; i++) await sleep(50);
    assert.equal(procStart(child.pid), null, 'the child ended by itself');
    // Resume before the reservation is settled: refused before the key, naming settle-dead.
    clearProbes();
    r = await runner(tileArgs({ '--gate': gate }, ['--resume', dir, '--rejudge-reason', reason]));
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[resume-unsettled\].*flayr-judge\.ts settle-dead --session/);
    nothingHappened(calls, lines);
    // settle-dead: from the folder, the measured part at what the reports measured, the invocation in flight at its worst case.
    const out: string[] = [];
    assert.equal(await flayrMain(['settle-dead', '--session', dir], fdeps(LEDGER, out)), EXIT.ok, out.join('\n'));
    const settled = ledger().slice(lines);
    assert.deepEqual(settled.map((l) => [l.session_id, l.phase, l.estimated]), [[j.session_id, 'settled', false], [`${j.session_id}-worst`, 'reserved', true], [`${j.session_id}-worst`, 'settled', true]]);
    assert.deepEqual([settled[2]?.calls, settled[2]?.usd], [20, 1.2]);
    assert.ok(Math.abs(Number(settled[0]?.usd) - (j.running.usd - 1.2)) < 1e-6, 'the folder gives what the journal said');
    assert.equal(settled[0]?.calls, (ENTRIES.length + 2) * 5, 'nine reports kept (the set and two tiles), five calls each');
    assert.match(out.join('\n'), /from its folder: USD [\d.]+ .*its journal said USD [\d.]+.*its reservation is released and it can be resumed/);
    assert.equal(await flayrMain(['settle-dead', '--session', dir], fdeps(LEDGER, out)), EXIT.refused, 'settled once');
    assert.throws(() => settleDeadSession(dir, { host: LEDGER, repoRoot: R }), /\[settled-already\]/);
    // The resume carries the journal's reports byte for byte and judges the tile in flight again, with the reason.
    lines = ledger().length;
    const res = await session(tileArgs({ '--gate': gate }, ['--resume', dir, '--rejudge-reason', reason]));
    assert.equal(res.r.status, 0, res.r.stderr);
    assert.deepEqual(sentTiles(), ['desktop/desktop-s1-2.png', 'desktop/desktop-s2-0.png', 'mobile/mobile-m1-0.png']);
    const rec = record(res.dir);
    assert.equal(rec.tiles.resumed_from_journal, true);
    assert.deepEqual(rec.tiles.rejudge.labels, ['tile-desktop-s1-2']);
    assert.ok(rec.tiles.rejudge.usd > 0);
    for (const name of j.reports as string[]) assert.equal(sha(readFileSync(join(res.dir, name))), j.report_sha256[name], `${name} carried byte for byte`);
    assert.ok(Math.abs(rec.tiles.chain_usd_before - Number(settled.reduce((a, l) => a + (l.phase === 'settled' ? Number(l.usd) : 0), 0).toFixed(6))) < 1e-6);
    // The dead run now has a successor.
    r = await runner(tileArgs({ '--gate': gate }, ['--resume', dir, '--rejudge-reason', reason]));
    assert.match(r.stderr, /refused \[resume-not-latest\]/);
    // settle-dead refuses a run that ended by itself, and a folder with no journal.
    assert.throws(() => settleDeadSession(res.dir, { host: LEDGER, repoRoot: R }), /\[not-dead\]/);
    assert.throws(() => settleDeadSession(join(SCRATCH, 'no-such-run'), { host: LEDGER, repoRoot: R }), /\[no-journal\]/);
  });

  test('[R2-m1] a journal made by hand settles nothing: no process id, another folder, an unknown session, a live session, a journal that claims nothing ran', async () => {
    clearProbes();
    const SLEEPS = 'desktop/desktop-s1-1.png';
    setControl({ scores: CAUGHT, delay_ms: 30, delay_for: { [SLEEPS]: 8000 } });
    const gate = gateFor(LIST);
    const run = runner(tileArgs({ '--gate': gate }));
    for (let i = 0; i < 600 && !sentTiles().includes(SLEEPS); i++) await sleep(50);
    const id = String(ledger()[0]!.session_id);
    const live = join(OUT, 'sessions', id);
    const paths = { host: LEDGER, repoRoot: R };
    const j = JSON.parse(readFileSync(join(live, 'progress.json'), 'utf8')) as Record<string, any>;
    try {
      // A live run whose journal is replaced with one naming a dead process: its locks are held, so it is running.
      const forged = { ...j, pid: 999_999_999, pid_start: '1', in_flight_child: null };
      writeFileSync(join(live, 'progress.json'), JSON.stringify(forged));
      assert.throws(() => settleDeadSession(live, paths), /\[still-running\]: session .* is still running.*fuser -v /);
      // The same journal copied into another folder named for the session: the id lock names the live folder.
      const other = join(SCRATCH, `forge-${randomBytes(4).toString('hex')}`, 'sessions', id);
      mkdirSync(other, { recursive: true });
      writeFileSync(join(other, 'progress.json'), JSON.stringify(forged));
      writeFileSync(join(other, 'session.lock'), '');
      assert.throws(() => settleDeadSession(other, paths), /\[journal-other-folder\]: session .* ran in .*, not in/);
      // A folder whose name is not the session id.
      const named = join(dirname(other), 'not-the-id');
      mkdirSync(named);
      writeFileSync(join(named, 'progress.json'), JSON.stringify(forged));
      assert.throws(() => settleDeadSession(named, paths), /\[journal-other-folder\]: the journal names session/);
      // No process id, or no start time.
      for (const drop of ['pid', 'pid_start', 'session_id']) {
        const f = join(SCRATCH, `forge-${randomBytes(4).toString('hex')}`, 'sessions', id);
        mkdirSync(f, { recursive: true });
        const v = { ...forged };
        delete (v as Record<string, unknown>)[drop];
        writeFileSync(join(f, 'progress.json'), JSON.stringify(v));
        assert.throws(() => settleDeadSession(f, paths), /\[bad-journal\]/, `without ${drop}`);
      }
      // A session the ledger does not know, with locks made by hand that no one holds.
      const ghost = `ghost-${randomBytes(4).toString('hex')}`;
      const gdir = join(SCRATCH, `forge-${randomBytes(4).toString('hex')}`, 'sessions', ghost);
      mkdirSync(gdir, { recursive: true });
      writeFileSync(join(gdir, 'progress.json'), JSON.stringify({ ...forged, session_id: ghost }));
      writeFileSync(join(gdir, 'session.lock'), '');
      writeFileSync(join(`${LEDGER}.sessions`, `${ghost}.lock`), JSON.stringify({ session_id: ghost, dir: realpathSync(gdir) }));
      const inode = (f: string): string => { const st = statSync(f); return `${st.dev}:${st.ino}`; };
      writeFileSync(join(gdir, 'progress.json'), JSON.stringify({ ...forged, session_id: ghost, locks: { folder: inode(join(gdir, 'session.lock')), id: inode(join(`${LEDGER}.sessions`, `${ghost}.lock`)) } }));
      assert.throws(() => settleDeadSession(gdir, paths), /\[unknown-session\]: the spend ledger holds no reservation of session/);
    } finally {
      run.child.kill('SIGKILL');
      await run;
    }
    // The run is dead now; its judge child sleeps on and holds the folder lock it was handed. A journal that no longer
    // names the child is still refused (the lock), and the real journal names it.
    const child = j.in_flight_child as { pid: number; start: string };
    assert.equal(procStart(child.pid), child.start, 'the judge child outlives the session');
    assert.throws(() => settleDeadSession(live, paths), /\[still-running\]: session .*\(it, or a judge child it started, holds its lock/);
    assert.throws(() => jobsFor({ '--gate': gate }, ['--resume', live]), refusedWith('still-running'), 'nor resumed while the child holds the lock');
    writeFileSync(join(live, 'progress.json'), JSON.stringify(j));
    assert.throws(() => settleDeadSession(live, paths), /\[child-running\]/);
    for (let i = 0; i < 300 && procStart(child.pid) === child.start; i++) await sleep(50);
    assert.equal(procStart(child.pid), null);
    // A journal that claims nothing ran, a stderr file gone too: every invocation the folder or the journal shows is charged.
    const stderrs = readdirSync(live).filter((f) => f.endsWith('.stderr'));
    assert.equal(stderrs.length, ENTRIES.length + 2, 'the set and two tiles were started');
    writeFileSync(join(live, 'progress.json'), JSON.stringify({ ...j, report_sha256: {}, running: { ...j.running, usd: 0 } }));
    rmSync(join(live, stderrs[0]!));
    const settled = settleDeadSession(live, paths);
    assert.equal(settled.journal_usd, 0);
    assert.ok(Math.abs(settled.usd - stderrs.length * 1.2) < 1e-6, `every started invocation at its worst case (${stderrs.length} x USD 1.2), not USD 0: got ${settled.usd}`);
    setControl({ scores: CAUGHT });
  });

  test('[review M4] the stop rules: the failure allowance and three in a row; the spend bound the owner agreed to', () => {
    assert.match(failureStopReason({ failedTotal: 1, consecutive: 1, allowance: 1 }) ?? '', /1 failed invocations in the chain reach the failure allowance of 1/);
    assert.equal(failureStopReason({ failedTotal: 2, consecutive: 2, allowance: 5 }), null);
    assert.match(failureStopReason({ failedTotal: 3, consecutive: 3, allowance: 10 }) ?? '', /3 invocations in a row failed/);
    assert.equal(failureStopReason({ failedTotal: 3, consecutive: 1, allowance: 10 }), null);
    const bound = { projection: 1.87, maxBeyond: 1.2, nextWorst: 1.2 };
    assert.equal(spendStopReason({ chainBefore: 1.5, runUsd: 0.3, ...bound }), null);
    assert.match(spendStopReason({ chainBefore: 1.5, runUsd: 0.4, ...bound }) ?? '', /could take it to USD 3\.100000, past the USD 3\.07 the owner agreed to/);
  });

  test('[review M4] a failed tile stops the run at the failure allowance (exit 4, resumable); it is judged again only with a recorded reason, its spend apart', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, fail: 'desktop/desktop-s2-0.png', counted: { 'desktop-s1-1.png': 'major' } });
    const gate = gateFor(LIST);
    const a = await session(tileArgs({ '--gate': gate }));
    assert.equal(a.r.status, EXIT.failed, a.r.stderr);
    assert.match(a.r.stderr, /refused \[failure-stop\]: 1 failed invocations in the chain reach the failure allowance of 1 the owner agreed to; stopped, resumable/);
    assert.deepEqual(sentTiles(), ['desktop/desktop-s1-0.png', 'desktop/desktop-s1-1.png', 'desktop/desktop-s1-2.png', 'desktop/desktop-s2-0.png'], 'nothing after the stop');
    const recA = record(a.dir);
    assert.deepEqual([recA.stop_rule, recA.tiles.failed_total], ['failure-stop', 1]);
    // The ledger: the measured part as measured, the failed invocation apart at its worst case (C14: estimated = calls x max).
    assert.deepEqual(a.added.map((l) => [isWorst(l), l.phase, l.estimated]), [[false, 'reserved', true], [false, 'settled', false], [true, 'reserved', true], [true, 'settled', true]]);
    const measured = (recA.invocations as Record<string, any>[]).filter((i) => i.applied === 'measured').reduce((s, i) => s + i.usd, 0);
    assert.ok(Math.abs(Number(a.added[1]?.usd) - measured) < 1e-5);
    assert.deepEqual([a.added[3]?.calls, a.added[3]?.usd], [20, 1.2]);
    assert.ok(Math.abs(recA.settled.usd - (measured + 1.2)) < 1e-5);
    // Without a reason the failed tile stays failed; the tile never sent is judged.
    setControl({ scores: CAUGHT, counted: { 'desktop-s1-1.png': 'major' } });
    clearProbes();
    const b = await session(tileArgs({ '--gate': gate }, ['--resume', a.dir]));
    assert.equal(b.r.status, EXIT.failed, b.r.stderr);
    assert.deepEqual(sentTiles(), ['mobile/mobile-m1-0.png']);
    assert.deepEqual(record(b.dir).tiles.left_failed, ['tile-desktop-s2-0']);
    clearProbes();
    const nothing = await runner(tileArgs({ '--gate': gate }, ['--resume', b.dir]));
    assert.match(nothing.stderr, /refused \[nothing-to-judge\]/);
    assert.deepEqual(probes(), []);
    const c = await session(tileArgs({ '--gate': gate }, ['--resume', b.dir, '--rejudge-reason', 'judge failure: the child exited 3 with no report']));
    assert.equal(c.r.status, 0, c.r.stderr);
    assert.deepEqual(sentTiles(), ['desktop/desktop-s2-0.png']);
    const rec = record(c.dir);
    assert.deepEqual([rec.tiles.rejudge.reason, rec.tiles.rejudge.labels], ['judge failure: the child exited 3 with no report', ['tile-desktop-s2-0']]);
    assert.ok(rec.tiles.rejudge.usd > 0);
    assert.equal(rec.tiles.failed_before, 1);
    assert.deepEqual(c.added.filter((l) => !isWorst(l)).map((l) => l.phase), ['reserved', 'settled'], 'the re-judge has its own reservation and settlement');
    // The report names the re-judge and its spend apart.
    const prep = join(BASE, 'prep-chain.md');
    writeFileSync(prep, 'Seeded stand-in backend.\n');
    const w = writeReport({ session: c.dir, tileList: LIST, fullList: null, prep, docs: join(BASE, 'docs-chain'), date: '2026-12-04' }, fdeps(LEDGER));
    const doc = JSON.parse(readFileSync(w.record, 'utf8')) as Record<string, any>;
    assert.deepEqual(doc.spend.sessions.map((s: Record<string, unknown>) => s.stop_rule), ['failure-stop', null, null]);
    assert.equal(doc.spend.rejudges.length, 1);
    assert.equal(doc.spend.rejudge_usd, rec.tiles.rejudge.usd);
    assert.ok(Math.abs(doc.spend.total_usd - (recA.settled.usd + record(b.dir).settled.usd + rec.settled.usd)) < 1e-5);
    assert.deepEqual(doc.metric, { name: 'ui_quality.flayr.images_judged', judged: 5, listed: 5, ratio: 1 });
    const md = readFileSync(w.report, 'utf8');
    assert.match(md, /Re-judged after a recorded judge failure: USD \d+\.\d{6}, apart from the rest/);
    assert.match(md, /1 invocation\(s\), USD \d+\.\d{6}; reason: "judge failure: the child exited 3 with no report"/);
  });
});

// ------------------------------------------------------------------------------------------ [R2-M1] the ledger is the authority

/** tileJobs in another checkout of the stand-in repo: its rubric, overlay, set, personas and gate. */
const jobsIn = (root: string, gate: string, flags: string[] = []) => {
  const at = (f: string): string => f.replace(R, root);
  return tileJobs(parseJudgeArgs(tileArgs({ '--gate': at(gate), '--rubric': at(RUBRIC), '--overlay': at(OVERLAY), '--set': at(SET), '--personas': `${at(PERSONA_D)},${at(PERSONA_P)}` }, flags)), jobsDeps(root));
};
const refusedWith = (rule: string) => (e: Error): boolean => e instanceof Refusal && e.message.includes(`[${rule}]`);

describe('flayr-judge-once: [R2-M1] the ledger is the authority; the markers are the readable record', { skip: NO_MAGICK }, () => {
  beforeEach(() => newLedger());

  test('a fresh session is refused once the ledger holds the story: marker deleted, git clean, git stash -u, a fresh clone, a second checkout', async () => {
    clearProbes();
    setControl({ scores: CAUGHT });
    const gate = gateFor(LIST);
    const a = await session(tileArgs({ '--gate': gate }));
    assert.equal(a.r.status, 0, a.r.stderr);
    const used = `${gate}.used.json`;
    const mark = readFileSync(used);
    const gone = (what: string, g = gate): void => assert.ok(!existsSync(`${g}.used.json`), `${what}: the marker is not there`);
    // The marker deleted: refused by the ledger, before the key and any ledger line (through the runner too).
    rmSync(used);
    gone('deleted');
    assert.throws(() => jobsFor({ '--gate': gate }), refusedWith('tile-session-exists'), 'marker deleted');
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    const r = await runner(tileArgs({ '--gate': gate }));
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[tile-session-exists\]/);
    nothingHappened(calls, lines);
    writeFileSync(used, mark);
    // git clean -fdx (the marker is not tracked).
    git(R, ['clean', '-fdxq', '--', 'docs/runs']);
    gone('git clean');
    assert.throws(() => jobsFor({ '--gate': gate }), refusedWith('tile-session-exists'), 'git clean');
    writeFileSync(used, mark);
    // git stash -u.
    git(R, ['stash', 'push', '--include-untracked', '--quiet', '--', 'docs/runs']);
    gone('git stash -u');
    try {
      assert.throws(() => jobsFor({ '--gate': gate }), refusedWith('tile-session-exists'), 'git stash -u');
    } finally {
      git(R, ['stash', 'pop', '--quiet']);
    }
    assert.ok(existsSync(used));
    // A fresh clone (the marker is not in it), and a second checkout of the same repository.
    const clone = join(BASE, `clone-${randomBytes(4).toString('hex')}`);
    git(BASE, ['clone', '--quiet', R, clone]);
    gone('a fresh clone', gate.replace(R, clone));
    assert.throws(() => jobsIn(clone, gate), refusedWith('tile-session-exists'), 'a fresh clone');
    const second = join(BASE, `checkout-${randomBytes(4).toString('hex')}`);
    git(R, ['worktree', 'add', '--quiet', '--detach', second, 'HEAD']);
    try {
      gone('a second checkout', gate.replace(R, second));
      assert.throws(() => jobsIn(second, gate), refusedWith('tile-session-exists'), 'a second checkout');
    } finally {
      git(R, ['worktree', 'remove', '--force', second]);
    }
    // A new gate (a new yes) does not reopen the story either: a second run is the owner's and the planner's call.
    assert.throws(() => jobsFor({ '--gate': gateFor(LIST) }), refusedWith('tile-session-exists'), 'a new gate');
  });

  test('a resume only of the session the ledger names as the latest; its spend must be the ledger\'s; a clone resumes the latest', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, fail: 'desktop/desktop-s2-0.png' });
    const gate = gateFor(LIST);
    const a = await session(tileArgs({ '--gate': gate }));
    assert.equal(a.r.status, EXIT.failed, a.r.stderr);
    setControl({ scores: CAUGHT });
    const b = await session(tileArgs({ '--gate': gate }, ['--resume', a.dir]));
    assert.equal(b.r.status, EXIT.failed, b.r.stderr);
    const reason = ['--rejudge-reason', 'judge failure: the child exited 3 with no report'];
    // resumed_by.json deleted: the ledger still names B as the latest.
    rmSync(join(a.dir, 'resumed_by.json'));
    assert.throws(() => jobsFor({ '--gate': gate }, ['--resume', a.dir, ...reason]), refusedWith('resume-not-latest'), 'resumed_by.json deleted');
    // The same in a fresh clone; there the latest run resumes (the marker is not needed).
    const clone = join(BASE, `clone-${randomBytes(4).toString('hex')}`);
    git(BASE, ['clone', '--quiet', R, clone]);
    assert.throws(() => jobsIn(clone, gate, ['--resume', a.dir, ...reason]), refusedWith('resume-not-latest'), 'a clone, not the latest');
    const ok = jobsIn(clone, gate, ['--resume', b.dir, ...reason]);
    assert.deepEqual(ok.tiles.rejudged, ['tile-desktop-s2-0']);
    // The run's own figure must be what the ledger settled for it.
    const sj = join(b.dir, 'session.json');
    const text = readFileSync(sj, 'utf8');
    const doc = JSON.parse(text) as Record<string, any>;
    writeFileSync(sj, JSON.stringify({ ...doc, settled: { ...doc.settled, usd: 0 } }));
    try {
      assert.throws(() => jobsFor({ '--gate': gate }, ['--resume', b.dir, ...reason]), refusedWith('resume-ledger-disagrees'));
    } finally {
      writeFileSync(sj, text);
    }
    // A session folder the ledger does not know (copied, renamed) is not the latest either.
    const copy = join(OUT, 'sessions', `copy-${randomBytes(4).toString('hex')}`);
    cpSync(b.dir, copy, { recursive: true });
    const cdoc = JSON.parse(readFileSync(join(copy, 'session.json'), 'utf8')) as Record<string, any>;
    writeFileSync(join(copy, 'session.json'), JSON.stringify({ ...cdoc, session_id: 'not-in-the-ledger' }));
    assert.throws(() => jobsFor({ '--gate': gate }, ['--resume', copy, ...reason]), refusedWith('resume-not-latest'));
  });

  test('the rule itself, and the reservation\'s guard under the ledger lock (the check a racing second session meets)', () => {
    const line = (id: string, phase: string, story = FLAYR_STORY) => ({ schema: 1, ts: '2026-12-04T00:00:00.000Z', session_id: id, phase, story, kind: 'judge', provider: 'google', model: 'gemini-4-hydrogen', calls: 1, input_tokens: 0, output_tokens: 0, usd: 0.06, estimated: true }) as never;
    assert.doesNotThrow(() => oneRunCheck([line('o', 'reserved', 'calibration-run')], FLAYR_STORY, null));
    assert.throws(() => oneRunCheck([line('a', 'reserved'), line('a', 'settled')], FLAYR_STORY, null), refusedWith('tile-session-exists'));
    assert.throws(() => oneRunCheck([line('a-worst', 'settled')], FLAYR_STORY, null), refusedWith('tile-session-exists'), 'any line of the story');
    const chain = [line('a', 'reserved'), line('a', 'settled'), line('a-worst', 'reserved'), line('b', 'reserved'), line('b', 'settled')];
    assert.doesNotThrow(() => oneRunCheck(chain, FLAYR_STORY, 'b'));
    assert.throws(() => oneRunCheck(chain, FLAYR_STORY, 'a'), refusedWith('resume-not-latest'));
    assert.throws(() => oneRunCheck([], FLAYR_STORY, 'a'), refusedWith('resume-not-latest'));
    // reserve() runs the guard on the lines it reads under the lock: refused, and no line written.
    const host = newLedger();
    writeFileSync(host, `${JSON.stringify({ ...(line('a', 'reserved') as object), usd: 0.06, calls: 1 })}\n`);
    const before = readFileSync(host, 'utf8');
    assert.throws(() => reserve({ host, repoRoot: R }, { story: FLAYR_STORY, kind: 'judge', provider: 'google', model: 'gemini-4-hydrogen', calls: 20 }, (ls) => oneRunCheck(ls, FLAYR_STORY, null)), refusedWith('tile-session-exists'));
    assert.equal(readFileSync(host, 'utf8'), before);
  });

  test('[n1] three in a row counts across a resume: a tile that fails again in the resumed run is the second in a row', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, fail: 'desktop/desktop-s1-0.png' });
    const gate = gateFor(LIST);
    const a = await session(tileArgs({ '--gate': gate }));
    assert.equal(a.r.status, EXIT.failed, a.r.stderr);
    assert.equal(record(a.dir).tiles.consecutive_failed, 1);
    // It fails again in the resumed run: two in a row, carried from the run before.
    clearProbes();
    const b = await session(tileArgs({ '--gate': gate }, ['--resume', a.dir, '--rejudge-reason', 'judge failure: the child exited 3 with no report']));
    assert.equal(b.r.status, EXIT.failed, b.r.stderr);
    assert.deepEqual(sentTiles(), ['desktop/desktop-s1-0.png']);
    assert.deepEqual([record(b.dir).tiles.consecutive_failed, record(b.dir).tiles.failed_total], [2, 2]);
    setControl({ scores: CAUGHT });
  });

  test('[n2] a report the run names but that is missing on disk: refused with the way out; judged again with a reason, its spend apart', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, fail: 'desktop/desktop-s2-0.png' });
    const gate = gateFor(LIST);
    const a = await session(tileArgs({ '--gate': gate }));
    assert.equal(a.r.status, EXIT.failed, a.r.stderr);
    setControl({ scores: CAUGHT });
    // B carries desktop-s1-1's report from A (B never invoked it) and judges the tile A never sent.
    const b = await session(tileArgs({ '--gate': gate }, ['--resume', a.dir]));
    assert.equal(b.r.status, EXIT.failed, b.r.stderr);
    assert.ok(!(record(b.dir).invocations as { label: string }[]).some((i) => i.label === 'tile-desktop-s1-1'), 'carried, not invoked, in B');
    rmSync(join(b.dir, 'tile-desktop-s1-1.json'));
    assert.throws(() => jobsFor({ '--gate': gate }, ['--resume', b.dir]), (e: Error) => refusedWith('resume-report-missing')(e) && /\(tile-desktop-s1-1\)\. They were paid for and are not judged: resume again with --rejudge-reason/.test(e.message));
    clearProbes();
    const d = await session(tileArgs({ '--gate': gate }, ['--resume', b.dir, '--rejudge-reason', 'judge failure: the report of desktop-s1-1 was lost from disk']));
    assert.equal(d.r.status, 0, d.r.stderr);
    assert.deepEqual(sentTiles(), ['desktop/desktop-s1-1.png', 'desktop/desktop-s2-0.png']);
    const rec = record(d.dir);
    assert.deepEqual(rec.tiles.rejudge.labels, ['tile-desktop-s1-1', 'tile-desktop-s2-0'], 'the lost report is judged again as a re-judge');
    assert.ok(rec.tiles.rejudge.usd > 0, 'its spend recorded apart');
  });

  test('[R2-m5] the spend stop: an invocation that could take the chain past projection + the most beyond it is never started', async () => {
    clearProbes();
    // About USD 0.536 per invocation: after four the next worst case (USD 1.20) would pass USD 1.87 + USD 1.20.
    setControl({ scores: CAUGHT, input_per_ask: 70_000 });
    const gate = gateFor(LIST);
    // [ledger-reservation-rule] A fresh run of 12 images reserves USD 1.00 and, at this price, stops itself after two
    // invocations (reservation-reached), before the spend stop can. The spend stop bounds the chain: the resume meets it.
    const first = await session(tileArgs({ '--gate': gate }));
    assert.equal(first.r.status, EXIT.failed, first.r.stderr);
    assert.equal(record(first.dir).stop_rule, 'reservation-reached');
    assert.equal(probes().length, 2);
    const a = await session(tileArgs({ '--gate': gate }, ['--resume', first.dir]));
    assert.equal(a.r.status, EXIT.failed, a.r.stderr);
    assert.match(a.r.stderr, /refused \[spend-stop\]: the chain has spent USD 2\.14\d+; the next invocation could take it to USD 3\.34\d+, past the USD 3\.07 the owner agreed to/);
    assert.equal(probes().length, 4, 'four invocations, then the stop');
    assert.equal(record(a.dir).stop_rule, 'spend-stop');
    setControl({ scores: CAUGHT });
  });
});

// ------------------------------------------------------------------------------------------ review round 3

describe('flayr-judge-once: review round 3 (the label, the reservation window, the race, the lock files)', { skip: NO_MAGICK }, () => {
  beforeEach(() => newLedger());

  test('[R3-M1] the story label outside tile mode is refused before any ledger line: set mode, list-models, the smoke script, reserve() and settle() without the guard', async () => {
    const calls = resolverCalls();
    clearProbes();
    const words = /refused \[one-run-story\]: story flayr-full is judged once \(planner decision 23, the owner's "judge once"\).*Reopening it is the owner's decision, recorded by the planner, and needs a change to this code/;
    const set = await runner(['--set', SET, '--personas', `${PERSONA_D},${PERSONA_P}`, '--simman', WT, '--rubric', RUBRIC, '--provider', 'google', '--key-ref', 'stand-in', '--story', FLAYR_STORY, '--session', 'cal', '--out', OUT]);
    assert.equal(set.status, EXIT.usage, set.stderr);
    assert.match(set.stderr, words);
    const list = await runner(['--list-models', '--provider', 'google', '--key-ref', 'stand-in', '--story', FLAYR_STORY, '--session', 'models', '--out', OUT]);
    assert.equal(list.status, EXIT.usage, list.stderr);
    assert.match(list.stderr, words);
    nothingHappened(calls, 0);
    assert.throws(() => parseSmokeArgs(['--story', FLAYR_STORY, '--mode', 'judge', '--scenario', SET, '--simman', WT, '--candidate', 'a'.repeat(40), '--out', OUT, '--device', 'desktop']), (e: Error) => refusedWith('one-run-story')(e) && /judged once/.test(e.message));
    // The ledger's own rule, for any other caller: no reservation of the story without its guard, no settlement of it
    // without its reservation. Nothing is written.
    const paths = { host: LEDGER, repoRoot: R };
    assert.throws(() => reserve(paths, { story: FLAYR_STORY, kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 1 }), (e: Error) => e instanceof LedgerError && e.rule === 'one-run-story' && /planner decision 23/.test(e.message));
    assert.throws(() => settle(paths, `${FLAYR_STORY}-x`, { story: FLAYR_STORY, kind: 'judge', provider: 'google', model: 'gemini-4-hydrogen', calls: 0, input_tokens: 0, output_tokens: 0, estimated: true }), (e: Error) => e instanceof LedgerError && e.rule === 'one-run-story');
    assert.equal(readFileSync(LEDGER, 'utf8'), '');
    // Other stories are untouched, and the story's one run is still there to be made.
    const other = reserve(paths, { story: 'calibration-run', kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 1 });
    settle(paths, other.session_id, { story: 'calibration-run', kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 0, input_tokens: 0, output_tokens: 0, estimated: true });
    setControl({ scores: CAUGHT });
    const t = await session(tileArgs({ '--gate': gateFor(LIST) }));
    assert.equal(t.r.status, 0, t.r.stderr);
    assert.match(t.r.stderr, /commit now, before the session ends: node --import tsx scripts\/ui-quality\/ledger\.ts copy, then git add docs\/ui-quality\/spend-ledger\.jsonl .*\.used\.json/);
  });

  test('[R3-m1] SIGKILL right after the reservation line: the folder, its locks and a first journal exist; settle-dead releases it at USD 0 (not with a call record); the chain resumes', async () => {
    clearProbes();
    setControl({ scores: CAUGHT });
    const gate = gateFor(LIST);
    const calls = resolverCalls();
    const flag = join(BASE, `paused-${randomBytes(4).toString('hex')}`);
    const run = runner(tileArgs({ '--gate': gate }), LEDGER, { pauseAfter: flag });
    for (let i = 0; i < 600 && !existsSync(flag); i++) await sleep(50);
    assert.ok(existsSync(flag), 'the session is paused right after its reservation line');
    run.child.kill('SIGKILL');
    const r1 = await run;
    assert.equal(r1.status, -1, r1.stderr);
    const lines = ledger();
    assert.deepEqual(lines.map((l) => l.phase), ['reserved']);
    const id = String(lines[0]!.session_id);
    const dir = join(OUT, 'sessions', id);
    assert.ok(existsSync(join(dir, 'progress.json')), 'a first journal was written before the reservation line');
    const j = JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')) as Record<string, any>;
    assert.deepEqual([j.phase, j.session_id, j.invocations, j.in_flight_child], ['reserving', id, [], null]);
    assert.ok(typeof j.locks?.folder === 'string' && typeof j.locks?.id === 'string');
    assert.equal(resolverCalls(), calls, 'no key was resolved');
    assert.deepEqual(probes(), [], 'nothing was sent');
    // The story is locked by the line: no fresh start; no resume until it is settled.
    assert.throws(() => jobsFor({ '--gate': gate }), refusedWith('tile-session-exists'));
    assert.throws(() => jobsFor({ '--gate': gate }, ['--resume', dir]), refusedWith('resume-unsettled'));
    // Not released at USD 0 when the folder shows a call.
    writeFileSync(join(dir, 'judge-cal-01.stderr'), '');
    assert.throws(() => settleDeadSession(dir, { host: LEDGER, repoRoot: R }), refusedWith('reserving-has-calls'));
    rmSync(join(dir, 'judge-cal-01.stderr'));
    const out: string[] = [];
    assert.equal(await flayrMain(['settle-dead', '--session', dir], fdeps(LEDGER, out)), EXIT.ok, out.join('\n'));
    assert.deepEqual(ledger().slice(1).map((l) => [l.session_id, l.phase, l.usd]), [[id, 'settled', 0]], 'released at USD 0');
    // The chain goes on from it: everything is judged, nothing needs a reason.
    clearProbes();
    const b = await session(tileArgs({ '--gate': gate }, ['--resume', dir]));
    assert.equal(b.r.status, 0, b.r.stderr);
    assert.equal(probes().length, ENTRIES.length + TILE_IDS.length);
    assert.equal(record(b.dir).tiles.rejudge, null);
    // [R4-n1] The killed first session wrote no marker and printed nothing; the resume wrote the marker and said so.
    const used = JSON.parse(readFileSync(`${gate}.used.json`, 'utf8')) as Record<string, unknown>;
    assert.deepEqual([used.session_id, used.chain_root, used.dir], [id, id, null]);
    assert.equal(typeof used.written_by_resume, 'string');
    assert.match(b.r.stderr, /commit now, before the session ends: .*\.used\.json/);
  });

  test('[R3-n2] the race: three fresh sessions reach the reservation together; exactly one reserves, the others leave no line and no folder', async () => {
    clearProbes();
    setControl({ scores: CAUGHT });
    const gate = gateFor(LIST);
    const calls = resolverCalls();
    const bar = join(BASE, `barrier-${randomBytes(4).toString('hex')}`);
    mkdirSync(bar);
    const before = existsSync(join(OUT, 'sessions')) ? readdirSync(join(OUT, 'sessions')) : [];
    const rs = await Promise.all([0, 1, 2].map(() => runner(tileArgs({ '--gate': gate }), LEDGER, { barrier: { dir: bar, n: 3 } })));
    assert.equal(readdirSync(bar).length, 3, 'all three passed the early check and reached the reservation');
    assert.equal(ledger().filter((l) => l.phase === 'reserved' && !isWorst(l)).length, 1, 'exactly one reservation line');
    assert.deepEqual(rs.map((r) => r.status).sort(), [0, 1, 1], rs.map((r) => r.stderr).join('\n---\n'));
    assert.equal(rs.filter((r) => /refused \[tile-session-exists\]/.test(r.stderr)).length, 2);
    assert.equal(resolverCalls(), calls + 1, 'one key');
    const added = readdirSync(join(OUT, 'sessions')).filter((d) => !before.includes(d));
    assert.equal(added.length, 1, 'the refused sessions left no folder');
    assert.deepEqual(readdirSync(`${LEDGER}.sessions`), [`${added[0]}.lock`], 'and no id lock');
  });

  test('[R3-m2] lock files made again at their paths (new inodes) and a journal naming a dead process: settle-dead refuses a live session', async () => {
    clearProbes();
    const SLEEPS = 'desktop/desktop-s1-0.png';
    setControl({ scores: CAUGHT, delay_ms: 30, delay_for: { [SLEEPS]: 8000 } });
    const run = runner(tileArgs({ '--gate': gateFor(LIST) }));
    let child: { pid: number; start: string } | null = null;
    try {
      for (let i = 0; i < 600 && !sentTiles().includes(SLEEPS); i++) await sleep(50);
      const id = String(ledger()[0]!.session_id);
      const live = join(OUT, 'sessions', id);
      const j = JSON.parse(readFileSync(join(live, 'progress.json'), 'utf8')) as Record<string, any>;
      child = j.in_flight_child;
      const idLock = join(`${LEDGER}.sessions`, `${id}.lock`);
      for (const f of [join(live, 'session.lock'), idLock]) {
        const keep = readFileSync(f);
        rmSync(f);
        writeFileSync(f, keep);
      }
      writeFileSync(join(live, 'progress.json'), JSON.stringify({ ...j, pid: 999_999_999, pid_start: '1', in_flight_child: null }));
      assert.throws(() => settleDeadSession(live, { host: LEDGER, repoRoot: R }), /\[lock-replaced\]: the folder lock .* is not the file session .* locked/);
      assert.equal(ledger().length, 1, 'nothing settled');
    } finally {
      run.child.kill('SIGKILL');
      await run;
      for (let i = 0; i < 300 && child !== null && procStart(child.pid) === child.start; i++) await sleep(50);
      setControl({ scores: CAUGHT });
    }
  });
});

// ------------------------------------------------------------------------------------------ findings, record, report

describe('flayr-judge-once: findings, the record and the report', { skip: NO_MAGICK }, () => {
  beforeEach(() => newLedger());
  test('the finding id: the findings.ts rule with a target; text, region and severity never change it; routes are paths', () => {
    const base = { target: 'flayr' as const, source: 'judge' as const, route: '/home', state_id: 's1', member: 'desktop', criterion: 'cleanliness', pin_commit: COMMIT, tile_sha256: 'a'.repeat(64) };
    const id = flayrFindingId(base);
    assert.match(id, /^f-[0-9a-f]{12}$/);
    assert.equal(flayrFindingId({ ...base }), id);
    assert.notEqual(flayrFindingId({ ...base, tile_sha256: 'b'.repeat(64) }), id);
    assert.notEqual(flayrFindingId({ ...base, member: 'mobile' }), id);
    assert.deepEqual([routePath('/studio?tab=:id'), routePath('/chat?prompt=hello#x'), routePath('/a/b'), routePath('?x=1')], ['/studio', '/chat', '/a/b', '/']);
    const { list: l } = readTileList(LIST);
    const t = l.tiles[0]!;
    const bad = { counted_findings: [{ criterion: 'cleanliness', severity: 'major', asks: [0, 1, 2] }], findings: [{ ask: 0, criterion: 'cleanliness', severity: 'major', region: 'top', text: 'a‮b' }] };
    assert.throws(() => tileFindings(t, bad, l.root, COMMIT), /\[finding-characters\]/);
    const minor = { counted_findings: [{ criterion: 'cleanliness', severity: 'minor', asks: [0, 1, 2] }], findings: [] };
    assert.deepEqual(tileFindings(t, minor, l.root, COMMIT), []);
  });

  test('the report: findings by route path and member, the calibration statement, what is not judged and why, states per path, no query text anywhere', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, counted: { 'desktop-s2-0.png': 'major', 'mobile-m1-0.png': 'blocker' } });
    const { r, dir } = await session(tileArgs({ '--gate': gateFor(LIST) }));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(recalMain(dir, { set: SET, root: R }, () => {}, () => {}), RECAL_EXIT.inside);
    const prep = join(BASE, 'prep.md');
    writeFileSync(prep, 'The pin runs on its own backend; the +clerk_test account was seeded with sample data on the stand-in tier.\n');
    const deps = fdeps(LEDGER);
    const args = (docs: string) => ({ session: dir, tileList: LIST, fullList: null, prep, docs, date: '2026-12-04' });
    assert.throws(() => writeReport(args(join(R, 'docs', 'ui-quality')), deps), /\[ariadne-record\]/);
    // [review n4] A link into docs/ui-quality is that folder.
    const link = join(BASE, 'docs-link');
    symlinkSync(join(R, 'docs', 'ui-quality'), link);
    assert.throws(() => writeReport(args(join(link, 'flayr')), deps), /\[ariadne-record\]/);
    assert.throws(() => writeReport(args(link), deps), /\[ariadne-record\]/);
    const w = writeReport(args(join(BASE, 'docs-runs')), deps);
    const findingsText = readFileSync(w.findings, 'utf8');
    const findings = JSON.parse(findingsText) as { target: string; findings: Record<string, any>[] };
    assert.equal(findings.target, 'flayr');
    assert.deepEqual(findings.findings.map((f) => [f.member, f.route, f.severity, f.tile_id]).sort(), [['desktop', '/studio', 'major', 'desktop-s2-0'], ['mobile', '/home', 'blocker', 'mobile-m1-0']]);
    const recText = readFileSync(w.record, 'utf8');
    const rec = JSON.parse(recText) as Record<string, any>;
    assert.deepEqual(rec.metric, { name: 'ui_quality.flayr.images_judged', judged: 5, listed: 5, ratio: 1 });
    assert.equal(rec.drift_guard.recal_exit, 0);
    assert.equal(rec.pin.deploymentId, '8269934091');
    assert.ok(rec.spend.total_usd > 0);
    assert.deepEqual(rec.states_per_path, { '/chat': { mobile: 1 }, '/home': { desktop: 1, mobile: 1 }, '/studio': { desktop: 1 } });
    assert.deepEqual(rec.criteria.asked, ['findability', 'cleanliness']);
    assert.ok(rec.criteria.not_judged.some((n: { criterion: string; why: string }) => n.criterion === 'touch-comfort' && /not calibrated on phone or tablet images/.test(n.why)));
    assert.deepEqual(rec.spend.rejudges, []);
    const md = readFileSync(w.report, 'utf8');
    assert.match(md, /\*\*detector of gross defects\*\*/);
    assert.match(md, /\*\*not a grader of moderate quality\*\*/);
    assert.match(md, /Routes are not ranked by score/);
    // [ruling 5] Next to the gross-defects statement.
    assert.match(md, /\*\*detector of gross defects\*\*[\s\S]{0,700}calibrated with Ariadne's own personas and views\*\* \(desktop-operator and phone-check-in on Ariadne's screens\), not\nwith flayr's/);
    // [ruling 4] Not judged, and why.
    assert.match(md, /## Not judged, and why\n\n[\s\S]*- `touch-comfort`: not calibrated on phone or tablet images/);
    assert.match(md, /- `clarity`: /);
    // [ruling 1] Tiles are never padded; the last is bottom-aligned.
    assert.match(md, /Tiles are never padded: the last one is cut aligned to the bottom of the page/);
    assert.match(md, /- 1 tiles are cut aligned to the bottom of their page \(the last scroll stop\), overlapping the tile before by 20 to 20 px\./);
    assert.match(md, /PR #4983/);
    assert.match(md, /seeded with sample data/);
    assert.match(md, /### `\/studio`/);
    assert.match(md, /### `\/home`/);
    assert.match(md, new RegExp(`tile \`${reEscape(HOST_SCRATCH)}/[^\`]+desktop-s2-0\\.png\`; source \`[^\`]+s2\\.webp\``));
    assert.match(md, /`mobile` `m2` `\/chat`: no image: the capture failed/);
    assert.match(md, /\| `\/home` \| 1 \| 1 \|/);
    assert.match(md, /> text: Overlapping controls; see www`\.`example\.invalid/, 'quoted data cannot form an autolink');
    assert.match(md, /> region: top \\\| left \\\*x\\\*/);
    assert.match(md, /Re-judged after a recorded judge failure: none/);
    // [n3] The dropped strips, per state: none on this list; on a list with both kinds, each listed apart with its px.
    assert.deepEqual(rec.tiling_uncovered, []);
    assert.match(md, /### Page below the cap \(tiles cut by the cap\)\n\nNone\.\n\n### Remainders dropped \(under min_last_fraction of a viewport\)\n\nNone\./);
    const r2 = makeRun('desktop', 40, 30, [{ id: 'a', route: '/a?x=1', h: 100 }, { id: 'b', route: '/b', h: 65 }], () => {}, makeLane());
    const md2 = renderReport({ record: rec, list: list([r2], 2, 0.25), findings: [], unscored: [], notJudged: [], notSelected: [], prep: 'x', models: [], recal: null });
    assert.match(md2, /- 2 states have page below their last listed tile that no tile covers: 1 cut by the cap, 1 with a remainder under min_last_fraction\./);
    assert.match(md2, /### Page below the cap \(tiles cut by the cap\)\n\n- `desktop` `a` `\/a`: 40 px not covered; 2 of 4 tiles listed\n/);
    assert.match(md2, /### Remainders dropped \(under min_last_fraction of a viewport\)\n\n- `desktop` `b` `\/b`: 5 px dropped strip; all 2 tiles listed\n/);
    // [review n5] Route paths only, in every file meant to be committed.
    for (const [name, text] of [['md', md], ['findings', findingsText], ['record', recText]] as const) {
      for (const q of ['tab=', 'prompt=', 'hello there', '?x=']) assert.ok(!text.includes(q), `${name} holds ${q}`);
      assert.ok(!text.includes(EMAIL), `${name} holds the address`);
    }
    assert.ok(!existsSync(join(R, 'docs', 'ui-quality', 'findings.json')), 'no Ariadne findings file was written');
    setControl({ scores: CAUGHT });
  });

  test('the session command prints the projection first and stops over the ceiling before any call', async () => {
    const lines: string[] = [];
    const big = ledgerAt(99.5);
    const calls = resolverCalls();
    const code = await flayrMain(['session', '--tile-list', LIST, '--triage', TRIAGE, '--gate', GATE, '--simman', WT, '--key-ref', 'stand-in', '--session', 'x', '--out', OUT], fdeps(big, lines));
    assert.equal(code, EXIT.ceiling);
    assert.match(lines.join('\n'), /ledger total now: +USD 99\.500000[\s\S]*stopped before any call/);
    assert.equal(resolverCalls(), calls);
    assert.equal(EXIT_RECAL, 12);
  });
});

// ------------------------------------------------------------------------------------------ ledger-reservation-rule
// Planner decision 32, rulings 4 and 6: tile mode reserves images x 1.5 x the measured cost per image and stops itself
// at its own reservation; a resume reserves anew; the one-run label is flayr-full. Fake provider, temp ledger, no key.

describe('ledger-reservation-rule: tile mode, the self-stop and its resume, the settlement bound, the label', { skip: NO_MAGICK }, () => {
  beforeEach(() => newLedger());
  const C = 0.055717;
  const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;
  const words = /refused \[reservation-reached\]: the session has spent USD [\d.]+ by the measured rate; one more image at the measured USD 0\.055717 would take it to USD [\d.]+, past its own reservation of USD /;

  test('[AC1, AC5] a tile session reserves round6(12 x 1.5 x 0.055717); the gate binds that figure, the projection and the most beyond it keep their meaning', async () => {
    const fig = gateFigures(readJudgeSettings(SETTINGS), 0.06, ENTRIES.length, 5);
    assert.deepEqual([fig.reservation_usd, fig.projection_usd, fig.max_beyond_projection_usd, fig.failure_allowance_images], [1, 1.87, 1.2, 1]);
    clearProbes();
    setControl({ scores: CAUGHT });
    const { r, added } = await session(tileArgs({ '--gate': gateFor(LIST) }));
    assert.equal(r.status, 0, r.stderr);
    const res = added.find((l) => l.phase === 'reserved' && !isWorst(l));
    assert.equal(res?.usd, round6(12 * 1.5 * C));
    assert.equal(res?.usd, 1.002906);
    assert.equal(res?.calls, 12 * 5 * 4, 'calls stay the worst-case calls');
    assert.equal(res?.story, 'flayr-full');
  });

  test('[AC1] tile mode with no positive cost_per_image_usd is refused before the key and before any ledger line', async () => {
    const gate = gateFor(LIST);
    const text = readFileSync(SETTINGS, 'utf8');
    try {
      writeFileSync(SETTINGS, text.replace('cost_per_image_usd: 0.055717', 'cost_per_image_usd: null'));
      commit('settings: no cost');
      const calls = resolverCalls();
      clearProbes();
      const r = await runner(tileArgs({ '--gate': gate }));
      assert.equal(r.status, EXIT.refused, r.stderr);
      assert.match(r.stderr, /ledger refused \[no-measured-cost\]/);
      nothingHappened(calls, 0);
    } finally {
      writeFileSync(SETTINGS, text);
      commit('settings: back');
    }
  });

  test('[AC3] a fake provider at 2x the measured cost: the run stops at reservation-reached and settles; each resume reserves anew for the images still to judge; no image is judged twice', async () => {
    clearProbes();
    // 13,400 input and 300 output tokens per ask: USD 0.11175 an image, 2.0 x 0.055717.
    setControl({ scores: CAUGHT, input_per_ask: 13_400 });
    const gate = gateFor(LIST);
    const a = await session(tileArgs({ '--gate': gate }));
    assert.equal(a.r.status, EXIT.failed, a.r.stderr);
    assert.match(a.r.stderr, words);
    assert.match(a.r.stderr, /past its own reservation of USD 1\.002906 .*resumable \(--resume reserves anew for the images still to judge\)/);
    assert.equal(probes().length, ENTRIES.length + 2, 'the set and two tiles, then the stop');
    const recA = record(a.dir);
    assert.equal(recA.stop_rule, 'reservation-reached');
    assert.deepEqual(a.added.map((l) => [isWorst(l), l.phase]), [[false, 'reserved'], [false, 'settled']], 'settled, never extended, nothing at the worst case');
    assert.equal(a.added[0]?.usd, 1.002906);
    assert.ok(Math.abs(Number(a.added[1]?.usd) - 9 * 0.11175) < 1e-6, 'it settles what it metered');
    assert.ok(Number(a.added[1]?.usd) - Number(a.added[0]?.usd) < 5 * 4 * 0.06, 'past its reservation by less than one invocation');
    // The resume: a new reservation by the same rule for the three tiles still to judge; it stops again after two.
    clearProbes();
    const b = await session(tileArgs({ '--gate': gate }, ['--resume', a.dir]));
    assert.equal(b.r.status, EXIT.failed, b.r.stderr);
    assert.match(b.r.stderr, words);
    assert.deepEqual(b.added.filter((l) => l.phase === 'reserved').map((l) => [l.usd, l.calls]), [[round6(3 * 1.5 * C), 3 * 5 * 4]]);
    assert.equal(record(b.dir).stop_rule, 'reservation-reached');
    const sentB = sentTiles();
    assert.equal(sentB.length, 2);
    // The last resume: one tile, reserved anew, judged; the chain is complete.
    clearProbes();
    const c = await session(tileArgs({ '--gate': gate }, ['--resume', b.dir]));
    assert.equal(c.r.status, 0, c.r.stderr);
    assert.deepEqual(c.added.filter((l) => l.phase === 'reserved').map((l) => l.usd), [round6(1 * 1.5 * C)]);
    const all = ['desktop/desktop-s1-0.png', 'desktop/desktop-s1-1.png', ...sentB, ...sentTiles()];
    assert.deepEqual([...all].sort(), TILE_IDS.map((t) => `${t.split('-')[0]}/${t}.png`).sort(), 'every tile judged exactly once across the chain');
    setControl({ scores: CAUGHT });
  });

  test('[AC3] the self-stop rule itself: metered spend plus one image at the measured rate against the reservation', () => {
    assert.equal(reservationStopReason({ runUsd: 0.8, nextUsd: C, reservation: 1.002906 }), null);
    assert.match(reservationStopReason({ runUsd: 0.95, nextUsd: C, reservation: 1.002906 }) ?? '', /would take it to USD 1\.005717, past its own reservation of USD 1\.002906/);
    // A failed invocation is metered at its worst case: it counts.
    assert.match(reservationStopReason({ runUsd: 1.2, nextUsd: C, reservation: 1.002906 }) ?? '', /past its own reservation/);
  });

  test('settleSplit: a measured-rule reservation may be passed up to the worst case of the calls it names, never more; a worst-case reservation by nothing', () => {
    const paths = { host: LEDGER, repoRoot: R };
    const guard = (ls: readonly unknown[]) => void ls;
    const m = (usd: number) => ({ story: 'lrr-split', kind: 'judge' as const, provider: 'google', model: 'gemini-4-hydrogen', calls: 10, input_tokens: 20_000, output_tokens: 3_000, estimated: false, usd });
    const perImage = { images: 12, asks: 5, settings: { cost_per_image_usd: C, asks: 5 } };
    const a = reserve(paths, { story: 'lrr-split', kind: 'judge', provider: 'google', model: 'gemini-4-hydrogen', calls: 240, perImage }, guard);
    assert.equal(a.line.usd, 1.002906);
    // 240 calls x USD 0.06: a settlement from the folder that charges every invocation at its worst case still settles.
    assert.throws(() => settleSplit(paths, a.session_id, m(14.41), 0), (e: Error) => e instanceof LedgerError && e.rule === 'over-reservation' && /the worst case USD 14\.400000 of the 240 calls its reservation names/.test(e.message));
    assert.equal(settleSplit(paths, a.session_id, m(0), 240).reduce((s, l) => s + (l.phase === 'settled' ? l.usd : 0), 0), 14.4);
    const b = reserve(paths, { story: 'lrr-split', kind: 'judge', provider: 'google', model: 'gemini-4-hydrogen', calls: 20 });
    assert.equal(b.line.usd, 1.2, 'without perImage the worst case, as before');
    assert.throws(() => settleSplit(paths, b.session_id, m(1.21), 0), (e: Error) => e instanceof LedgerError && e.rule === 'over-reservation');
    // A reservation above its own worst case is refused, and a reserved estimated line must lie in (0, calls x max].
    assert.throws(() => reserve(paths, { story: 'lrr-split', kind: 'judge', provider: 'google', model: 'gemini-4-hydrogen', calls: 1, perImage }), (e: Error) => e instanceof LedgerError && e.rule === 'bad-line');
    const line = (usd: number) => JSON.stringify({ schema: 1, ts: '2026-12-04T00:00:00.000Z', session_id: 'r', phase: 'reserved', story: 's', kind: 'judge', provider: 'google', model: 'm', calls: 20, input_tokens: 0, output_tokens: 0, usd, estimated: true });
    const limits = readLimits(R);
    for (const [usd, ok] of [[1.2, true], [0.0836, true], [0, false], [1.21, false]] as const) {
      const host = newLedger();
      writeFileSync(host, `${line(usd)}\n`);
      if (ok) assert.equal(readHost(host, limits).length, 1, `usd ${usd}`);
      else assert.throws(() => readHost(host, limits), (e: Error) => e instanceof LedgerError && e.rule === 'bad-line', `usd ${usd}`);
    }
  });

  test('[AC6] ONE_RUN_STORIES is [flayr-full]; flayr-judge-once is superseded and can reserve or settle nothing; flayr-full without the guard is refused', async () => {
    assert.deepEqual(ONE_RUN_STORIES, ['flayr-full']);
    assert.equal(FLAYR_STORY, 'flayr-full');
    const paths = { host: LEDGER, repoRoot: R };
    const old = /\[one-run-superseded\]: story flayr-judge-once is superseded by flayr-full \(planner decision 32\)/;
    const req = { story: 'flayr-judge-once', kind: 'judge' as const, provider: 'google', model: 'gemini-4-hydrogen', calls: 20 };
    assert.throws(() => reserve(paths, req), (e: Error) => e instanceof LedgerError && old.test(e.message));
    assert.throws(() => reserve(paths, req, (ls) => oneRunCheck(ls, 'flayr-judge-once', null)), (e: Error) => e instanceof LedgerError && old.test(e.message), 'with a guard too');
    assert.throws(() => reserve(paths, { ...req, perImage: { images: 1, asks: 5, settings: { cost_per_image_usd: C, asks: 5 } } }), (e: Error) => e instanceof LedgerError && old.test(e.message));
    assert.throws(() => settle(paths, 'flayr-judge-once-x', { ...req, calls: 0, input_tokens: 0, output_tokens: 0, estimated: true }), (e: Error) => e instanceof LedgerError && old.test(e.message));
    assert.throws(() => reserve(paths, { ...req, story: 'flayr-full' }), (e: Error) => e instanceof LedgerError && e.rule === 'one-run-story' && /story flayr-full is judged once/.test(e.message));
    assert.equal(readFileSync(LEDGER, 'utf8'), '', 'nothing was written');
    // judge-session.ts refuses the old label in every mode before anything else, tile mode included.
    const calls = resolverCalls();
    clearProbes();
    for (const args of [tileArgs({ '--story': 'flayr-judge-once' }), ['--set', SET, '--personas', `${PERSONA_D},${PERSONA_P}`, '--simman', WT, '--rubric', RUBRIC, '--provider', 'google', '--key-ref', 'stand-in', '--story', 'flayr-judge-once', '--session', 'cal', '--out', OUT]]) {
      const r = await runner(args);
      assert.equal(r.status, EXIT.usage, r.stderr);
      assert.match(r.stderr, old);
    }
    nothingHappened(calls, 0);
  });
});


// ------------------------------------------------------------------------------------------ triage-and-judge (AC5 - AC13)

describe('triage-and-judge [AC5-AC13]: triage tiler, 3-class eligibility, per-tile criteria, Q3, walk triage + scorecard, overlays, projection, SEC', { skip: NO_MAGICK }, () => {
  beforeEach(() => newLedger());

  test('[AC5] tiler with --triage cuts only listed tiles, re-derives via verifyTiles, and leaves run folders unchanged', () => {
    const laneRuns = makeLane();
    const runDir = makeRun('desktop', 40, 30, [
      { id: 's1', route: '/feed?tab=all', h: 90 }, // 3 tiles: 0, 1, 2
      { id: 's2', route: '/feed?tab=dup', h: 30 },
      { id: 's3', route: '/broken', h: null },
    ], () => {}, laneRuns);
    // Write a findings.json flagging s1 on tile 2 only (skipping tile 1)
    const g = JSON.parse(readFileSync(join(runDir, 'graph.json'), 'utf8'));
    writeFileSync(join(runDir, 'findings.json'), JSON.stringify({
      schema: 1,
      kind: 'ariadne-quality-findings',
      rules_version: '1.0.0',
      run: g.snapshot.id,
      target: 'flayr',
      member: { name: 'desktop', width: 40, height: 30 },
      signed_in: true,
      facts: 'stored',
      findings: [{
        id: 'q-000000000001',
        state: 's1',
        path: '/feed',
        check: 'overlap',
        class: 'judge-confirms',
        severity: 'major',
        boxes: [{ x: 2, y: 65, width: 10, height: 10 }],
        tiles: [2],
        controls: [],
        evidence: 'overlap on tile 2',
      }],
      undecided: {},
      excluded: [],
    }, null, 2));

    const beforeHashes = folderHashes(runDir);
    const triDir = join(SCRATCH, `tri-${randomBytes(4).toString('hex')}`);
    mkdirSync(triDir, { recursive: true });
    const cfg = readTriageConfig(REPO);
    const ovOpts = readOverlayTriageOptions(join(REPO, 'scenarios', 'ui-quality', 'flayr-rubric-overlay.yaml'));
    const { text: triText } = triageCrawl([runDir], { config: cfg, ...ovOpts });
    const triPath = writeTriageFile(triDir, triText);

    const outDir = join(SCRATCH, `tiles-tri-${randomBytes(4).toString('hex')}`);
    const { list, file } = makeTileList({
      runs: [runDir],
      minLast: 0.25,
      out: outDir,
      root: SCRATCH,
      triage: triPath,
    }, tileDeps(join(outDir, 'tmp')));

    // s1 should cut ONLY tile 0 and tile 2 (never tile 1), and s1 tile 2 asks only readability
    const s1Tiles = list.tiles.filter((t) => t.state_id === 's1');
    assert.deepEqual(s1Tiles.map((t) => t.tile_index), [0, 2]);
    assert.deepEqual(s1Tiles[1]!.asked, ['readability']);
    assert.equal(s1Tiles[0]!.route, '/feed', 'query string stripped from tile-list route');

    // Run folder completely untouched
    assert.deepEqual(folderHashes(runDir), beforeHashes);

    // verifyTiles re-derives each tile and passes, then refuses a tampered tile
    const { abs } = readTileList(file);
    const runs = checkRuns([runDir]);
    assert.ok(verifyTiles(list, abs, runs, tileDeps(join(outDir, 'tmp'))).image_tool);
    const firstTileFile = abs.get(list.tiles[0]!.id)!;
    writeFileSync(firstTileFile, Buffer.concat([readFileSync(firstTileFile), Buffer.from([0])]));
    assert.throws(() => verifyTiles(list, abs, runs, tileDeps(join(outDir, 'tmp'))), /tile-changed/i);
  });

  test('[AC6 SEC] eligibility accepts class (b) ariadne-ui and class (c) signed-out and refuses each missing field', () => {
    const seedId = readFileSync(join(REPO, 'scenarios', 'ui-quality', 'seed.id'), 'utf8').trim();
    const makeAriadneRun = (overGraph: Record<string, unknown> = {}, overInst: Record<string, unknown> | null = {}) => {
      const dir = makeRun('desktop', 40, 30, [{ id: 'a1', route: '/runs', h: 30 }], (s) => {
        s.target = 'ariadne-ui';
        s.startUrl = 'http://127.0.0.1:4173/runs';
        delete s.pin;
        delete s.role;
        delete s.signIn;
        delete s.clerk;
        Object.assign(s, overGraph);
      });
      if (overInst !== null) {
        writeFileSync(join(dir, 'instance.json'), JSON.stringify({
          schema: 1,
          data: 'fixture',
          mode: 'look',
          base_url: 'http://127.0.0.1:4173',
          port: 4173,
          build_sha: 'a'.repeat(40),
          seed_id: seedId,
          content_sha256: 'b'.repeat(64),
          ...overInst,
        }));
      }
      return dir;
    };

    // Valid class (b)
    const okB = checkRunEligibility(makeAriadneRun(), { repoRoot: REPO });
    assert.equal(okB.eligibility, 'ariadne-ui');
    assert.equal(okB.instance?.data, 'fixture');

    // Refusals for class (b)
    assert.throws(() => checkRunEligibility(makeAriadneRun({ startUrl: 'https://ariadne.example.com/runs' }), { repoRoot: REPO }), /\[not-loopback\]/);
    assert.throws(() => checkRunEligibility(makeAriadneRun({}, null), { repoRoot: REPO }), /\[no-instance-record\]/);
    assert.throws(() => checkRunEligibility(makeAriadneRun({}, { data: 'real' }), { repoRoot: REPO }), /\[instance-not-fixture\]/);
    assert.throws(() => checkRunEligibility(makeAriadneRun({}, { seed_id: '0'.repeat(64) }), { repoRoot: REPO }), /\[instance-seed-mismatch\]/);
    assert.throws(() => checkRunEligibility(makeAriadneRun({}, { content_sha256: 'not-hex' }), { repoRoot: REPO }), /\[bad-instance-record\]/);

    // Class (c) signed-out public target
    const pubFile = join(BASE, `public-targets-${randomBytes(4).toString('hex')}.yaml`);
    writeFileSync(pubFile, [
      'schema: 1',
      'targets:',
      '  - target: docs-demo',
      '    origin: https://docs.demo.example',
      '    approved_by: Mathew Dostal',
      '    approved_at: "2026-12-05"',
      '    wording: "Approved signed-out public docs crawl."',
      '',
    ].join('\n'));
    assert.equal(readPublicTargets(pubFile).length, 1);

    const makePublicRun = (overGraph: Record<string, unknown> = {}) => makeRun('desktop', 40, 30, [{ id: 'p1', route: '/', h: 30 }], (s) => {
      s.target = 'docs-demo';
      s.startUrl = 'https://docs.demo.example/';
      s.role = 'signed-out';
      s.usedStorageState = false;
      delete s.pin;
      delete s.signIn;
      delete s.clerk;
      Object.assign(s, overGraph);
    });

    for (const usedStorageState of [true, undefined]) {
      assert.throws(() => checkRunEligibility(makePublicRun({ role: 'signed-out', usedStorageState }), { publicTargetsFile: pubFile }), /public-signed-in/);
    }
    const okC = checkRunEligibility(makePublicRun(), { publicTargetsFile: pubFile });
    assert.equal(okC.eligibility, 'signed-out');
    assert.equal(okC.public_target?.target, 'docs-demo');

    // Refusals for class (c)
    assert.throws(() => checkRunEligibility(makePublicRun({ signIn: { email: 'a@b.com' } }), { publicTargetsFile: pubFile }), /\[public-signed-in\]/);
    assert.throws(() => checkRunEligibility(makePublicRun({ target: 'unlisted-site' }), { publicTargetsFile: pubFile }), /\[not-public-target\]/);
    assert.throws(() => checkRunEligibility(makePublicRun({ startUrl: 'https://other.example/' }), { publicTargetsFile: pubFile }), /\[not-on-approved-origin\]/);

    const badPubFile = join(BASE, `bad-pub-${randomBytes(4).toString('hex')}.yaml`);
    writeFileSync(badPubFile, [
      'schema: 1',
      'targets:',
      '  - target: docs-demo',
      '    origin: https://docs.demo.example',
      '    approved_by: Mathew Dostal',
      '    approved_at: "2026-12-05"',
      '',
    ].join('\n'));
    assert.throws(() => readPublicTargets(badPubFile), /wording/i);
  });

  test('[AC7, AC8, AC12, AC13] tile session asks exact per-tile criteria, writes Q3 judged.json without touching other run files, refuses unlisted criteria, and never touches docs/ui-quality/findings.json', async () => {
    // 1. Per-tile rubric narrowing + refusal of unlisted criteria
    const ov = readOverlay(join(REPO, 'scenarios', 'ui-quality', 'flayr-rubric-overlay.yaml'), rubricCriteria(join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml')));
    const narrow0 = JSON.parse(flayrRubricTextFor(join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml'), ov, 'desktop', ['hierarchy-density', 'cleanliness'], 0, [])) as any;
    assert.deepEqual(narrow0.applicability.flayr['signed-in']['flayr-desktop-creator'], ['hierarchy-density', 'cleanliness']);
    const narrow1 = JSON.parse(flayrRubricTextFor(join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml'), ov, 'desktop', ['readability'], 1, ['overlap'])) as any;
    assert.deepEqual(narrow1.applicability.flayr['signed-in']['flayr-desktop-creator'], ['readability']);
    assert.throws(
      () => flayrRubricTextFor(join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml'), ov, 'desktop', ['touch-comfort'], 0, []),
      /not allowed|overlay|criterion/i,
    );

    // 2. Non-flayr tile story label (e2e-self-grade) parses without --gate
    const parsedSelf = parseJudgeArgs(tileArgs({ '--story': 'e2e-self-grade', '--gate': null }));
    assert.equal(parsedSelf.story, 'e2e-self-grade');
    assert.equal(parsedSelf.gate, null);

    // 3. Full fake-provider tile session writes Q3 judged.json and leaves every other run file unchanged
    const findingsPath = join(R, 'docs', 'ui-quality', 'findings.json');
    const findingsBefore = existsSync(findingsPath) ? readFileSync(findingsPath, 'utf8') : null;
    const { list: l0 } = readTileList(LIST);
    const runDirs = l0.runs.map((x) => x.dir);
    const runHashesBefore = new Map(runDirs.map((d) => [d, folderHashes(d).filter((h) => !h.endsWith(' judged.json'))]));

    setControl({ scores: CAUGHT });
    const { r, dir: sessDir } = await session(tileArgs({ '--session': 'q3-check' }));
    assert.equal(r.status, EXIT.ok, r.stderr);

    // Every member run folder now has judged.json (Q3), and no other file in the run folder changed
    for (const rd of runDirs) {
      const jp = join(rd, 'judged.json');
      assert.ok(existsSync(jp), `expected Q3 judged.json in ${rd}`);
      const judged = JSON.parse(readFileSync(jp, 'utf8')) as Record<string, any>;
      assert.equal(judged.schema, 1);
      assert.equal(judged.kind, 'ariadne-judged-states');
      assert.ok(Array.isArray(judged.states) && judged.states.length > 0);
      assert.ok(Array.isArray(judged.not_judged));
      assert.ok(Array.isArray(judged.criteria_not_judged));
      const notJudgedCrit = new Map(judged.criteria_not_judged.map((c: any) => [c.criterion, c.reason]));
      assert.match(String(notJudgedCrit.get('touch-comfort')), /touch/i);
      assert.ok(notJudgedCrit.has('clarity'));
      assert.ok(notJudgedCrit.has('feedback-recovery'));
      assert.equal(judged.story, FLAYR_STORY);
      assert.ok(typeof judged.spend_usd === 'number');
      assert.ok(judged.images > 0);
      // No other run-folder file changed
      const afterOther = folderHashes(rd).filter((h) => !h.endsWith(' judged.json'));
      assert.deepEqual(afterOther, runHashesBefore.get(rd));
      // Clean up judged.json so later tests see original run folder state
      rmSync(jp);
    }

    // [AC13 SEC] docs/ui-quality/findings.json untouched & scorecard.ts refuses tiles session
    assert.equal(existsSync(findingsPath) ? readFileSync(findingsPath, 'utf8') : null, findingsBefore);
    assert.throws(() => readGradedSession(sessDir, readJudgeSettings(SETTINGS)), (e: Error) => e instanceof InputError);

    // [AC8, AC12 SEC] buildJudgedFile refuses secret text (sign-in address / email) before writing
    const firstRun = checkRuns([runDirs[0]!])[0]!;
    const badReport = new Map<string, Record<string, unknown>>([
      [`tile-${l0.tiles[0]!.id}.json`, {
        cells: [{ criterion: 'cleanliness', median: 4, range: [4, 4], status: 'scored' }],
        findings: [{ ask: 1, criterion: 'cleanliness', severity: 'minor', region: 'top', text: `leaked ${firstRun.sign_in_address}` }],
        counted_findings: [{ criterion: 'cleanliness', severity: 'minor', asks: [1] }],
      }],
    ]);
    assert.throws(() => buildJudgedFile({
      run: firstRun,
      runRecord: l0.runs[0]!,
      tiles: l0.tiles,
      unjudged: l0.unjudged,
      overlay: readOverlay(OVERLAY, rubricCriteria(RUBRIC)),
      rubricCriteria: rubricCriteria(RUBRIC),
      sessionId: 'sec-s',
      story: FLAYR_STORY,
      provider: 'google',
      model: 'gemini-4-hydrogen',
      reportedModel: 'gemini-4-hydrogen',
      settingsSha256: 'a'.repeat(64),
      overlaySha256: 'b'.repeat(64),
      simmanSha: 'c'.repeat(40),
      judgedAt: '2026-12-05T00:00:00Z',
      spendUsd: 0.05,
      reportsByName: badReport,
    }), /sec-refused|sign-in|email/i);
  });

  test('[AC9] walk-mode triage narrows rubric per image and parses --triage in walk mode', () => {
    const rubric = join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml');
    const narrowed = JSON.parse(walkRubricTextFor(rubric, 'app-graph', 'loaded', 'desktop-operator', ['hierarchy-density', 'cleanliness'])) as any;
    assert.deepEqual(narrowed.applicability['app-graph'].loaded['desktop-operator'], ['hierarchy-density', 'cleanliness']);
    assert.throws(
      () => walkRubricTextFor(rubric, 'app-graph', 'loaded', 'desktop-operator', ['unknown-criterion']),
      /unknown|criterion/i,
    );
    const triPath = join(SCRATCH, `walk-tri-${randomBytes(4).toString('hex')}.json`);
    writeFileSync(triPath, '{}');
    const p = parseJudgeArgs([
      '--index', LIST, '--triage', triPath, '--personas', `${PERSONA_D},${PERSONA_P}`, '--set', SET,
      '--simman', WT, '--rubric', RUBRIC, '--provider', 'google', '--key-ref', 'k',
      '--story', 'baseline-first-grade', '--session', 'walk-tri', '--out', OUT,
    ]);
    assert.equal(p.mode, 'walk');
    assert.equal(p.triage, triPath);
  });

  test('[AC10] all three committed overlays are confirmed by ui-designer and draft overlays are refused', () => {
    const rubric = join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml');
    const criteria = rubricCriteria(rubric);
    for (const rel of [
      'scenarios/ui-quality/flayr-rubric-overlay.yaml',
      'scenarios/ui-quality/overlays/ariadne-ui.yaml',
      'scenarios/ui-quality/overlays/public-template.yaml',
    ]) {
      const overlay = readOverlay(join(REPO, rel), criteria);
      assert.equal(overlay.status, 'confirmed', rel);
      assert.equal(overlay.confirmed_by, 'ui-designer', rel);
      assert.deepEqual(overlay.flagged_only, ['readability'], rel);
      assert.equal(overlay.cleanliness_on_flagged_later_tiles, false, rel);
      assert.ok(overlay.cleanliness_later_tiles_note && overlay.cleanliness_later_tiles_note.length > 20, rel);
    }
    const selfOv = readOverlay(join(REPO, 'scenarios', 'ui-quality', 'overlays', 'ariadne-ui.yaml'), criteria);
    assert.equal(selfOv.personas.desktop?.id, 'desktop-operator');
    assert.equal(selfOv.personas.mobile?.id, 'phone-check-in');
    assert.deepEqual(selfOv.personas.desktop?.tasks, {});
    assert.deepEqual(selfOv.personas.mobile?.tasks, {});
    assert.equal(selfOv.not_judged_members.tablet, 'no calibrated persona at tablet');

    // Draft overlay is refused at session start
    const draftPath = join(BASE, `draft-ov-${randomBytes(4).toString('hex')}.yaml`);
    writeFileSync(draftPath, OVERLAY_TEXT('draft'));
    assert.throws(() => checkCommittedOverlay(R, draftPath, criteria), /overlay-not-committed/i);
    const committedDraft = join(R, 'scenarios', 'ui-quality', `draft-${randomBytes(4).toString('hex')}.yaml`);
    writeFileSync(committedDraft, OVERLAY_TEXT('draft'));
    commit('draft overlay');
    assert.throws(() => checkCommittedOverlay(R, committedDraft, criteria), /draft|confirmed/i);
  });

  test('[AC11] flayr-judge.ts project --triage --story computes size rates, calibration set, reservation, failure allowance, and decision 32 stop lines without any call', async () => {
    const triFile = join(SCRATCH, `proj-tri-${randomBytes(4).toString('hex')}.json`);
    writeFileSync(triFile, JSON.stringify({
      schema: 1,
      kind: 'ariadne-triage',
      form: 'capture-index',
      rule: { r: 0.1, min: 2, seed_sha256: 'a'.repeat(64) },
      members: [
        {
          run: 'b1',
          target: 'ariadne-ui',
          member: { name: 'desktop', width: 1440, height: 900 },
          findings_sha256: 'b'.repeat(64),
          judged: Array.from({ length: 22 }, (_, i) => ({
            view: `v${i}`, page_state: 'loaded', reason: 'representative', flags: [], image_sha256: 'c'.repeat(64),
            tiles: [{ index: 0, asked: ['hierarchy-density', 'cleanliness'] }],
          })),
          not_judged: [],
        },
        {
          run: 'b1',
          target: 'ariadne-ui',
          member: { name: 'phone', width: 390, height: 844 },
          findings_sha256: 'b'.repeat(64),
          judged: Array.from({ length: 22 }, (_, i) => ({
            view: `v${i}`, page_state: 'loaded', reason: 'representative', flags: [], image_sha256: 'c'.repeat(64),
            tiles: [{ index: 0, asked: ['hierarchy-density', 'cleanliness'] }],
          })),
          not_judged: [],
        },
      ],
    }, null, 2));

    assert.equal(SIZE_RATES_USD.desktop, 0.0515);
    assert.equal(SIZE_RATES_USD.phone, 0.0682);
    assert.equal(SIZE_RATES_USD.tablet, 0.0682);
    assert.equal(CALIBRATION_SET_RATE_USD, 0.055717);
    assert.equal(STORY_STOP_LINES_USD['baseline-first-grade'], 6.5);
    assert.equal(STORY_STOP_LINES_USD['flayr-full'], 35.0);

    const lines: string[] = [];
    const beforeLines = readFileSync(LEDGER, 'utf8');
    const code = await flayrMain(['project', '--triage', triFile, '--story', 'baseline-first-grade'], fdeps(LEDGER, lines));
    assert.equal(code, EXIT.ok, lines.join('\n'));
    const out = lines.join('\n');
    assert.match(out, /desktop \(1440x900\) \| 1440x900 \| 22 \| 0 \| 22 \| USD 0\.0515 \| USD 1\.13/);
    assert.match(out, /phone \(390x844\) \| 390x844 \| 22 \| 0 \| 22 \| USD 0\.0682 \| USD 1\.50/);
    assert.match(out, /7 images x USD 0\.055717 = USD 0\.39/);
    assert.match(out, /decision 32 stop line USD 6\.50: within stop line/);
    // Exact 55-image calibration projection matching baseline-first-grade
    const triObj = JSON.parse(readFileSync(triFile, 'utf8'));
    const r55 = rates(readJudgeSettings(join(REPO, 'scenarios', 'ui-quality', 'judge-settings.yaml')), readLimits(REPO), 55);
    const tp55 = projectTriage(triObj, '0'.repeat(64), 'baseline-first-grade', 5, r55, 11.476928, readLimits(REPO));
    const out55 = renderTriageProjection(tp55);
    assert.match(out55, /55 images x USD 0\.055717 = USD 3\.06/);
    assert.match(out55, /projected session \(expected\):USD 5\.70 \(decision 32 stop line USD 6\.50: within stop line\)/);
    assert.match(out55, /reservation \(images x 1\.5 x measured\): USD 8\.27/);
    assert.equal(readFileSync(LEDGER, 'utf8'), beforeLines, 'project writes no ledger line');
  });
});


// ------------------------------------------------------------------------------------------ review round 1 regressions

describe('triage-and-judge review round 1 regressions', { skip: NO_MAGICK }, () => {
  beforeEach(() => newLedger());

  test('[review F1] signed-in flayr tile list labelled e2e-self-grade (no gate) or paired with wrong overlay is refused before reservation and key', async () => {
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    // Reviewer probe: signed-in flayr list labelled e2e-self-grade with no --gate must be refused [story-class-mismatch].
    assert.throws(
      () => jobsFor({ '--story': 'e2e-self-grade', '--gate': null }),
      (e: Error) => e instanceof Refusal && /\[story-class-mismatch\]/.test(e.message),
    );
    const r = await runner(tileArgs({ '--story': 'e2e-self-grade', '--gate': null }));
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[story-class-mismatch\]/);
    nothingHappened(calls, lines);

    // flayr-judge.ts session also refuses class/story mismatch before calling judge-session.
    const outLines: string[] = [];
    const sc = await flayrMain(
      ['session', '--story', 'e2e-self-grade', '--tile-list', LIST, '--triage', TRIAGE, '--simman', WT, '--key-ref', 'stand-in', '--session', 'f1-sess', '--out', OUT],
      fdeps(LEDGER, outLines),
    );
    assert.equal(sc, EXIT.refused);
    assert.match(outLines.join('\n'), /\[story-class-mismatch\]/);
    nothingHappened(calls, lines);

    // Wrong overlay target for signed-in flayr list (e.g. ariadne-ui overlay) is refused [overlay-target-mismatch].
    const wrongOv = join(R, 'scenarios', 'ui-quality', `wrong-ov-${randomBytes(4).toString('hex')}.yaml`);
    writeFileSync(wrongOv, OVERLAY_TEXT('confirmed').replace('target: flayr', 'target: ariadne-ui'));
    commit('wrong target overlay');
    assert.throws(
      () => jobsFor({ '--overlay': wrongOv }),
      (e: Error) => e instanceof Refusal && /\[overlay-target-mismatch\]/.test(e.message),
    );
  });

  test('[review F2] run eligibility requires positive signed-out provenance and matches ariadne-ui origin and valid C6 mode', () => {
    const seedId = readFileSync(join(REPO, 'scenarios', 'ui-quality', 'seed.id'), 'utf8').trim();
    const pubFile = join(BASE, `f2-pub-${randomBytes(4).toString('hex')}.yaml`);
    writeFileSync(pubFile, [
      'schema: 1',
      'targets:',
      '  - target: docs-demo',
      '    origin: https://docs.demo.example',
      '    approved_by: Mathew Dostal',
      '    approved_at: "2026-12-05"',
      '    wording: "Approved signed-out public docs crawl."',
      '',
    ].join('\n'));

    // Public run with authenticated role (storageState without signIn) or missing role must be refused [public-signed-in].
    const authRoleRun = makeRun('desktop', 40, 30, [{ id: 'p1', route: '/', h: 30 }], (s) => {
      s.target = 'docs-demo';
      s.startUrl = 'https://docs.demo.example/';
      s.role = 'authenticated-admin';
      delete s.pin; delete s.signIn; delete s.clerk;
    });
    assert.throws(() => checkRunEligibility(authRoleRun, { publicTargetsFile: pubFile }), /\[public-signed-in\]/);

    const missingRoleRun = makeRun('desktop', 40, 30, [{ id: 'p1', route: '/', h: 30 }], (s) => {
      s.target = 'docs-demo';
      s.startUrl = 'https://docs.demo.example/';
      delete s.role; delete s.pin; delete s.signIn; delete s.clerk;
    });
    assert.throws(() => checkRunEligibility(missingRoleRun, { publicTargetsFile: pubFile }), /\[public-signed-in\]/);

    // Self-crawl run with invalid C6 mode or mismatched loopback port must be refused.
    const makeSelf = (startUrl: string, inst: Record<string, unknown>) => {
      const dir = makeRun('desktop', 40, 30, [{ id: 'a1', route: '/runs', h: 30 }], (s) => {
        s.target = 'ariadne-ui';
        s.startUrl = startUrl;
        s.role = 'signed-out';
        delete s.pin; delete s.signIn; delete s.clerk;
      });
      writeFileSync(join(dir, 'instance.json'), JSON.stringify({
        schema: 1, data: 'fixture', mode: 'look', base_url: 'http://127.0.0.1:3310', port: 3310,
        build_sha: 'a'.repeat(40), seed_id: seedId, content_sha256: 'b'.repeat(64),
        ...inst,
      }));
      return dir;
    };
    assert.throws(() => checkRunEligibility(makeSelf('http://127.0.0.1:3310/runs', { mode: 'bogus-mode' }), { repoRoot: REPO }), /\[bad-instance-mode\]/);
    assert.throws(() => checkRunEligibility(makeSelf('http://127.0.0.1:4173/runs', { base_url: 'http://127.0.0.1:3310', port: 3310 }), { repoRoot: REPO }), /\[instance-origin-mismatch\]/);
    assert.equal(checkRunEligibility(makeSelf('http://127.0.0.1:3310/runs', { mode: 'look', base_url: 'http://127.0.0.1:3310', port: 3310 }), { repoRoot: REPO }).eligibility, 'ariadne-ui');
  });

  test('[review F3] decision-32 no-call story labels (triage-and-judge etc.) are refused in every mode before reservation and key resolution', async () => {
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    assert.ok(NO_CALL_STORIES.includes('triage-and-judge'));

    // Reviewer probe: set mode with --story triage-and-judge must be refused in parseJudgeArgs.
    const setArgv = [
      '--set', SET, '--personas', `${PERSONA_D},${PERSONA_P}`, '--simman', WT, '--rubric', RUBRIC,
      '--provider', 'google', '--key-ref', 'stand-in', '--story', 'triage-and-judge', '--session', 'no-call-set', '--out', OUT,
    ];
    assert.throws(() => parseJudgeArgs(setArgv), (e: Error) => e instanceof Refusal && /\[no-call-story\]/.test(e.message));
    assert.throws(() => parseJudgeArgs(['--list-models', '--provider', 'google', '--key-ref', 'stand-in', '--story', 'triage-and-judge', '--session', 'x', '--out', OUT]), /\[no-call-story\]/);

    for (const story of NO_CALL_STORIES) {
      assert.throws(() => parseJudgeArgs(setArgv.map((arg) => arg === 'triage-and-judge' ? story : arg)), /no-call-story/);
      assert.throws(() => parseSmokeArgs(['--story', story, '--mode', 'look', '--scenario', SET, '--simman', WT, '--candidate', 'a'.repeat(40), '--out', OUT, '--device', 'desktop']), /no-call-story/);
    }

    // Direct programmatic runJudgeSession and runListModels also refuse BEFORE reservation or key resolution.
    const validSetParams = parseJudgeArgs(setArgv.map((x) => (x === 'triage-and-judge' ? 'calibration-run' : x)));
    const forcedNoCall = { ...validSetParams, story: 'triage-and-judge' };
    const rSess = await runJudgeSession(forcedNoCall, {
      repoRoot: R, ledger: { host: LEDGER, repoRoot: R }, sandboxRoot: join(BASE, 'sandbox'),
      simmanRoot: SIMMAN, scratchRoot: SCRATCH, resolver: () => ({ argv: [RESOLVER], env: { PATH: '/usr/bin:/bin' } }),
      childPath: '/usr/bin:/bin', playwrightBrowsers: undefined, say: () => {}, sandboxScript: '/bin/false', prlimit: '/usr/bin/prlimit',
    });
    assert.equal(rSess.code, EXIT.refused);
    assert.equal(rSess.record.stop_rule, 'no-call-story');
    nothingHappened(calls, lines);

    const listParams = {
      ...parseJudgeArgs(['--list-models', '--provider', 'google', '--key-ref', 'stand-in', '--story', 'calibration-run', '--session', 'x', '--out', OUT]),
      story: 'triage-and-judge',
    };
    const rList = await runListModels(listParams, {
      repoRoot: R, ledger: { host: LEDGER, repoRoot: R }, sandboxRoot: join(BASE, 'sandbox'),
      simmanRoot: SIMMAN, scratchRoot: SCRATCH, resolver: () => ({ argv: [RESOLVER], env: { PATH: '/usr/bin:/bin' } }),
      childPath: '/usr/bin:/bin', playwrightBrowsers: undefined, say: () => {}, sandboxScript: '/bin/false', prlimit: '/usr/bin/prlimit',
    });
    assert.equal(rList.code, EXIT.refused);
    nothingHappened(calls, lines);

    // Ledger defense in depth: reserve, settle, settleSplit all refuse no-call stories.
    assert.throws(
      () => reserve({ host: LEDGER, repoRoot: R }, { story: 'triage-and-judge', kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 1 }),
      (e: Error) => e instanceof LedgerError && e.rule === 'no-call-story',
    );
    assert.throws(
      () => settle({ host: LEDGER, repoRoot: R }, 's-nc', { story: 'triage-and-judge', kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 0, input_tokens: 0, output_tokens: 0, estimated: false, usd: 0 }),
      (e: Error) => e instanceof LedgerError && e.rule === 'no-call-story',
    );
    assert.throws(
      () => settleSplit({ host: LEDGER, repoRoot: R }, 's-nc', { story: 'triage-and-judge', kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 0, input_tokens: 0, output_tokens: 0, estimated: false, usd: 0 }, 0),
      (e: Error) => e instanceof LedgerError && e.rule === 'no-call-story',
    );
    nothingHappened(calls, lines);
  });

  test('[review F4] Q3 refuses synthetic Anthropic key in finding text and flayr-judge select refuses synthetic cookie header before writing', async () => {
    // 1. Q3 buildJudgedFile refuses synthetic Anthropic key
    const { list: l0 } = readTileList(LIST);
    const firstRun = checkRuns([l0.runs[0]!.dir])[0]!;
    const badReport = new Map<string, Record<string, unknown>>([
      [`tile-${l0.tiles[0]!.id}.json`, {
        cells: [{ criterion: 'cleanliness', median: 4, range: [4, 4], status: 'scored' }],
        findings: [{ ask: 1, criterion: 'cleanliness', severity: 'major', region: 'top', text: 'leaked sk-ant-api03-FakeSynthAnthropicKey1234567890' }],
        counted_findings: [{ criterion: 'cleanliness', severity: 'major', asks: [1] }],
      }],
    ]);
    assert.throws(() => buildJudgedFile({
      run: firstRun, runRecord: l0.runs[0]!, tiles: l0.tiles, unjudged: l0.unjudged,
      overlay: readOverlay(OVERLAY, rubricCriteria(RUBRIC)), rubricCriteria: rubricCriteria(RUBRIC),
      sessionId: 'f4-sec', story: FLAYR_STORY, provider: 'google', model: 'gemini-4-hydrogen',
      reportedModel: 'gemini-4-hydrogen', settingsSha256: 'a'.repeat(64), overlaySha256: 'b'.repeat(64),
      simmanSha: 'c'.repeat(40), judgedAt: '2026-12-05T00:00:00Z', spendUsd: 0.05, reportsByName: badReport,
    }), /sec-refused|Anthropic/i);

    // 2. flayr-judge select refuses a tile list holding a synthetic Cookie header and writes nothing
    const dirtyList = forge((l) => { l.tiles[0]!.note = 'Cookie: session=synthetic_cookie_val'; });
    const outSel = join(dirname(dirtyList), 'tile-list.first-tile.json');
    const outLines: string[] = [];
    const code = await flayrMain(['select', '--tile-list', dirtyList, '--option', 'first-tile'], fdeps(LEDGER, outLines));
    assert.equal(code, EXIT.refused);
    assert.match(outLines.join('\n'), /\[sec-refused\]/);
    assert.equal(existsSync(outSel), false, 'select must not write a tile list that fails secret scanning');
  });

  test('[review F5] Q4 triage is required in tile mode and every tile must match exact asked criteria and flags (no full-rubric fallback)', () => {
    // Missing --triage refused in parseJudgeArgs and tileJobs
    assert.throws(() => parseJudgeArgs(tileArgs({ '--triage': null })), /--triage is required in tiles mode/);
    const pNoTri = { ...parseJudgeArgs(tileArgs()), triage: null };
    assert.throws(() => tileJobs(pNoTri, jobsDeps()), /\[triage-required\]/);

    // Tile list without triage_sha256 refused
    const noSha = forge((l) => { delete l.triage_sha256; });
    assert.throws(() => jobsFor({ '--tiles': noSha, '--gate': gateFor(noSha) }), /\[triage-required\]/);

    // Tile missing asked criteria refused (never falls back to full overlay rubric)
    const noAsked = forge((l) => { delete l.tiles[0]!.asked; });
    assert.throws(() => jobsFor({ '--tiles': noAsked, '--gate': gateFor(noAsked) }), /\[missing-tile-criteria\]/);

    // Tile with extra criterion not listed in Q4 (e.g. readability on unflagged tile) refused
    const extraCrit = forge((l) => { l.tiles[0]!.asked = ['findability', 'cleanliness', 'readability']; });
    assert.throws(() => jobsFor({ '--tiles': extraCrit, '--gate': gateFor(extraCrit) }), /\[criterion-not-in-triage\]/);

    const fewerCriteria = forge((l) => { l.tiles[0]!.asked = ['cleanliness']; });
    assert.throws(() => jobsFor({ '--tiles': fewerCriteria, '--gate': gateFor(fewerCriteria) }), /criterion-not-in-triage/);
    const missingTile = forge((l) => { l.tiles.pop(); });
    assert.throws(() => jobsFor({ '--tiles': missingTile, '--gate': gateFor(missingTile) }), /omits a tile/);
    const reduced = forge((l) => {
      l.selected = { option: 'first-tile', from_sha256: LIST_SHA };
      l.tiles = selectTiles(l.tiles, l.selected.option);
    });
    assert.equal(jobsFor({ '--tiles': reduced, '--gate': gateFor(reduced) }).tiles.listObj.tiles.length, 3);

    // Tile with spoofed triage_flags refused
    const badFlags = forge((l) => { l.tiles[0]!.triage_flags = ['overlap']; });
    assert.throws(() => jobsFor({ '--tiles': badFlags, '--gate': gateFor(badFlags) }), /\[criterion-not-in-triage\]/);
  });

  test('[review F6] confirmed overlays map real crawler viewport names and every persona passes pinned SimMan parsePersona', async () => {
    const rubric = join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml');
    const criteria = rubricCriteria(rubric);
    const ariadneOv = readOverlay(join(REPO, 'scenarios', 'ui-quality', 'overlays', 'ariadne-ui.yaml'), criteria);
    // Crawl viewports from src/config.ts DEFAULT_VIEWPORTS: desktop, tablet, mobile
    const crawlNames = Object.keys(DEFAULT_VIEWPORTS);
    assert.ok(crawlNames.includes('desktop') && crawlNames.includes('mobile') && crawlNames.includes('tablet'));
    assert.ok(ariadneOv.personas.desktop, 'ariadne-ui.yaml must map desktop');
    assert.ok(ariadneOv.personas.mobile, 'ariadne-ui.yaml must map mobile (emitted by DEFAULT_VIEWPORTS)');
    assert.equal(ariadneOv.not_judged_members.tablet, 'no calibrated persona at tablet');

    // readOverlay rejects invalid SimMan knowledge value ("first-visit") and bad device string
    const badKnowledge = join(BASE, `f6-bad-know-${randomBytes(4).toString('hex')}.yaml`);
    writeFileSync(badKnowledge, OVERLAY_TEXT('confirmed').replace('knowledge: returning', 'knowledge: first-visit'));
    assert.throws(() => readOverlay(badKnowledge, criteria), /knowledge must be new or returning/);

    // Validate EVERY persona in ALL THREE committed overlays directly against pinned SimMan parsePersona (when pinned worktree exists)
    const simmanJudge = join(HOST_ROOT, 'code/worktrees/simman/integration-judge/engine/judge.mjs');
    if (existsSync(simmanJudge)) {
      assert.equal(git(dirname(simmanJudge), ['rev-parse', 'HEAD']), readFileSync(join(REPO, 'scenarios/ui-quality/simman.pin'), 'utf8').trim());
      const { parsePersona } = await import(pathToFileURL(simmanJudge).href);
      for (const rel of [
        'scenarios/ui-quality/flayr-rubric-overlay.yaml',
        'scenarios/ui-quality/overlays/ariadne-ui.yaml',
        'scenarios/ui-quality/overlays/public-template.yaml',
      ]) {
        const ov = readOverlay(join(REPO, rel), criteria);
        for (const [member, persona] of Object.entries(ov.personas)) {
          const parsed = parsePersona(JSON.parse(personaText(persona)));
          assert.equal(parsed.id, persona.id, `${rel} persona ${member} valid in SimMan`);
          assert.ok(parsed.knowledge === 'new' || parsed.knowledge === 'returning', `${rel} persona ${member} knowledge`);
        }
      }
    }
  });

  test('[review F7] Q3 SEC refusal, multi-member write failure, and recal failure never leave exit 0 session.json or partial judged.json', async () => {
    const { list: l0 } = readTileList(LIST);
    const runDirs = l0.runs.map((x) => x.dir);
    for (const rd of runDirs) rmSync(join(rd, 'judged.json'), { force: true });

    // (a) Q3 SEC refusal (synthetic Anthropic key emitted by fake judge): session exits non-zero, session.json records non-zero exit, ZERO judged.json written.
    clearProbes();
    setControl({
      scores: CAUGHT,
      counted: { 'desktop-s1-0.png': 'major' },
      finding_text: { 'desktop-s1-0.png': 'leaked sk-ant-api03-FakeSynthAnthropicKey9876543210' },
    });
    const rSec = await session(tileArgs({ '--gate': gateFor(LIST), '--session': 'f7-sec-fail' }));
    assert.equal(rSec.r.status, EXIT.failed, rSec.r.stderr);
    const recSec = record(rSec.dir);
    assert.equal(recSec.exit, EXIT.failed, 'session.json must record non-zero exit on Q3 SEC refusal');
    assert.equal(recSec.stop_rule, 'sec-refused');
    assert.ok(recSec.stopped, 'session.json must record stopped on Q3 SEC refusal');
    assert.equal(existsSync(join(rSec.dir, 'recal.json')), false);
    for (const rd of runDirs) assert.equal(existsSync(join(rd, 'judged.json')), false, `no judged.json in ${rd}`);

    // A later member cannot receive Q3. Even a privileged test process cannot replace a directory with a file.
    newLedger();
    clearProbes();
    setControl({ scores: CAUGHT });
    const obstruction = join(runDirs[1]!, 'judged.json');
    mkdirSync(obstruction);
    try {
      const failed = await session(tileArgs({ '--gate': gateFor(LIST), '--session': 'f7-write-fail' }));
      assert.notEqual(failed.r.status, EXIT.ok);
      assert.equal(record(failed.dir).stop_rule, 'invalid-judged-file');
      assert.notEqual(record(failed.dir).exit, EXIT.ok);
      assert.equal(existsSync(join(runDirs[0]!, 'judged.json')), false);
      assert.deepEqual(readdirSync(obstruction), []);
    } finally {
      rmSync(obstruction, { recursive: true });
    }

    // Fail the final publication after the member renames. Restore an old Q3 and remove the newly added one.
    newLedger();
    clearProbes();
    const oldQ3 = join(runDirs[0]!, 'judged.json');
    writeFileSync(oldQ3, 'previous judgment');
    setControl({ scores: CAUGHT, block_recal_publish: 'mobile-m1-0.png' });
    const blocked = await session(tileArgs({ '--gate': gateFor(LIST), '--session': 'f7-publish-fail' }));
    assert.notEqual(blocked.r.status, EXIT.ok);
    assert.notEqual(record(blocked.dir).exit, EXIT.ok);
    assert.equal(readFileSync(oldQ3, 'utf8'), 'previous judgment');
    assert.equal(existsSync(join(runDirs[1]!, 'judged.json')), false);
    rmSync(oldQ3);

    // (c) Recal failure before Q3 publication: reference.json becomes invalid after tileDriftCheck so recalMain exits non-zero.
    // Session must exit EXIT_RECAL (12), rewrite session.json atomically with exit 12 + stopped, leave no recal.json, and publish ZERO judged.json.
    newLedger();
    clearProbes();
    const refPath = join(R, REFERENCE_REL);
    const refOrig = readFileSync(refPath, 'utf8');
    try {
      setControl({ scores: CAUGHT, corrupt_on: 'mobile-m1-0.png', corrupt_file: refPath });
      const rRecal = await session(tileArgs({ '--gate': gateFor(LIST), '--session': 'f7-recal-fail' }));
      assert.equal(rRecal.r.status, EXIT_RECAL, rRecal.r.stderr);
      const recRecal = record(rRecal.dir);
      assert.equal(recRecal.exit, EXIT_RECAL, 'session.json must record EXIT_RECAL after recal failure');
      assert.match(rRecal.r.stderr, /calibration-table --recal: [^\n]+no result written/, 'the reason of the failed recal is printed');
      assert.ok(recRecal.stopped, 'session.json must record stopped after recal failure');
      assert.equal(existsSync(join(rRecal.dir, 'recal.json')), false, 'recal.json must not remain on recal failure');
      for (const rd of runDirs) assert.equal(existsSync(join(rd, 'judged.json')), false, `no judged.json in ${rd} when recal fails`);
    } finally {
      writeFileSync(refPath, refOrig);
    }
  });

  test('[review F9] flayr-judge report refuses non-flayr / signed-out / ariadne-ui tile sessions and writes nothing', () => {
    const pubList = forge((l) => {
      l.eligibility = 'signed-out';
      l.target = 'docs-demo';
      l.pin = null;
      l.pin_record = null;
      for (const r of l.runs) {
        r.eligibility = 'signed-out';
        r.target = 'docs-demo';
      }
    });
    const fakeSessDir = join(SCRATCH, `f9-pub-sess-${randomBytes(4).toString('hex')}`);
    mkdirSync(fakeSessDir, { recursive: true });
    writeFileSync(join(fakeSessDir, 'session.json'), JSON.stringify({
      schema: 1, session_id: 'pub-s1', story: 'e2e-public-sample', mode: 'tiles', kind: 'tiles', exit: 0,
      reports: [], report_sha256: {},
      tiles: { list_sha256: sha(readFileSync(pubList)), overlay_sha256: sha(readFileSync(OVERLAY)), resumed_from: null },
    }));
    const prep = join(BASE, 'f9-prep.md');
    writeFileSync(prep, 'prep note\n');
    const docsOut = join(SCRATCH, `f9-docs-${randomBytes(4).toString('hex')}`);
    assert.throws(
      () => writeReport({ session: fakeSessDir, tileList: pubList, fullList: null, prep, docs: docsOut, date: '2026-12-05' }, fdeps(LEDGER)),
      (e: Error) => e instanceof Refusal && /\[wrong-target\]/.test(e.message),
    );
    assert.equal(existsSync(docsOut), false, 'writeReport must not create docs output for non-flayr session');
  });

  test('[review F10] makeTileList refuses overlapping input run and output/temp folders BEFORE creating any file or directory', () => {
    const dir = makeRun('desktop', 40, 30, [{ id: 'a1', route: '/home', h: 30 }]);
    const before = folderHashes(dir);
    // Reviewer probe: --out nested beneath input run dir must refuse [out-overlaps-run] before mkdirSync.
    const nestedOut = join(dir, 'nested-tiles');
    assert.throws(
      () => makeTileList({ runs: [dir], cap: 3, minLast: 0.25, out: nestedOut, root: BASE }, tileDeps(join(SCRATCH, 'f10-tmp'))),
      (e: Error) => e instanceof Refusal && /\[out-overlaps-run\]/.test(e.message),
    );
    assert.equal(existsSync(nestedOut), false, 'nested output folder must never be created inside run dir');
    assert.deepEqual(folderHashes(dir), before, 'input run folder must remain byte-for-byte untouched');

    // Same for temp dir overlapping input run dir.
    const alias = join(SCRATCH, 'f10-run-alias');
    symlinkSync(dir, alias);
    const viaAlias = join(alias, 'absent', 'nested');
    assert.throws(() => makeTileList({ runs: [dir], cap: 3, minLast: 0.25, out: viaAlias, root: SCRATCH }, tileDeps(join(SCRATCH, 'f10-tmp'))), /out-overlaps-run/);
    assert.equal(existsSync(join(dir, 'absent')), false);

    const nestedTmp = join(dir, 'nested-tmp');
    assert.throws(
      () => makeTileList({ runs: [dir], cap: 3, minLast: 0.25, out: join(SCRATCH, `f10-out-${randomBytes(4).toString('hex')}`) }, tileDeps(nestedTmp)),
      (e: Error) => e instanceof Refusal && /\[tmp-overlaps-run\]/.test(e.message),
    );
    assert.equal(existsSync(nestedTmp), false, 'nested temp folder must never be created inside run dir');
    assert.deepEqual(folderHashes(dir), before, 'input run folder must remain byte-for-byte untouched');

    // `ariadne check --triage` writes through writeTriageFile: the same refusal, directly and through a link.
    for (const out of [join(dir, 'triage-out'), join(alias, 'triage-out')]) {
      assert.throws(() => writeTriageFile(out, '{}\n', { root: BASE, inputs: [dir] }), /overlaps the input folder/);
    }
    assert.deepEqual(folderHashes(dir), before, 'the triage writer creates nothing in the run folder');

    // Tile mode: a session --out inside one of the list's runs is refused before verifyTiles makes anything there.
    const runDir = readTileList(LIST).list.runs[0]!.dir;
    const runBefore = readdirSync(runDir).sort();
    assert.throws(
      () => tileJobs(parseJudgeArgs(tileArgs({ '--out': join(runDir, 'session-out') })), { ...jobsDeps(), scratchRoot: BASE }),
      /\[out-overlaps-run\]/,
    );
    assert.deepEqual(readdirSync(runDir).sort(), runBefore);
  });
});

// ------------------------------------------------------------------------------------------ review round 2 regressions

describe('triage-and-judge review round 2 regressions', { skip: NO_MAGICK }, () => {
  beforeEach(() => newLedger());

  const listedRuns = (): string[] => readTileList(LIST).list.runs.map((x) => x.dir);
  const leftovers = (dir: string): string[] => readdirSync(dir).filter((n) => /^(\.judged-|\.completion-|judged\.pending|publication\.json)/.test(n)).sort();
  async function dyingSession(name: string, exitAt: string): Promise<{ r: Run; dir: string }> {
    clearProbes();
    setControl({ scores: CAUGHT });
    const before = ledger().length;
    const r = await runner(tileArgs({ '--gate': gateFor(LIST), '--session': name }), LEDGER, { exitAt });
    const id = ledger().slice(before).find((l) => l.phase === 'reserved' && !isWorst(l))?.session_id;
    return { r, dir: join(OUT, 'sessions', String(id)) };
  }

  test('[review 2, 1] a process that dies while publishing judged.json leaves nothing a reader accepts, and recovery finishes or undoes it', async () => {
    const [first, second] = listedRuns() as [string, string];
    const reset = (): void => {
      for (const rd of [first, second]) {
        for (const n of [...leftovers(rd), 'judged.json']) rmSync(join(rd, n), { recursive: true, force: true });
      }
      writeFileSync(join(first, 'judged.json'), 'previous judgment');
      newLedger();
    };
    const status = (): string[] => [first, second].map((rd) => readPublishedJudged(rd).status);

    // The reviewer's probe: the publisher exits right after its first member rename.
    reset();
    const died = await dyingSession('r2-1-renamed', 'renamed:0');
    assert.equal(died.r.status, 86, died.r.stderr);
    assert.notEqual(readFileSync(join(first, 'judged.json'), 'utf8'), 'previous judgment', 'one new Q3');
    assert.equal(existsSync(join(second, 'judged.json')), false, 'one missing Q3');
    assert.deepEqual(status(), ['pending', 'pending'], 'no reader accepts either');
    assert.equal(existsSync(join(died.dir, 'session.json')), false, 'no success is recorded');
    assert.throws(() => settleDeadSession(died.dir, { host: LEDGER, repoRoot: R }), /\[publication-pending\]/);

    // Not while another process holds a member folder.
    const held = takeLock(second, fsc.O_RDONLY | fsc.O_DIRECTORY);
    assert.notEqual(held, null);
    try {
      assert.throws(() => recoverJudgedPublication(first), /\[run-locked\]/);
    } finally {
      closeSync(held!);
    }
    const out: string[] = [];
    assert.equal(await flayrMain(['recover', '--run', first], fdeps(LEDGER, out)), EXIT.ok, out.join('\n'));
    assert.match(out.join('\n'), /the unfinished publication was completed/);
    assert.deepEqual(status(), ['ok', 'ok']);
    const done = record(died.dir);
    assert.equal(done.exit, EXIT.ok);
    assert.ok(existsSync(join(died.dir, 'recal.json')));
    for (const rd of [first, second]) assert.equal(JSON.parse(readFileSync(join(rd, 'judged.json'), 'utf8')).session_id, done.session_id);
    for (const dir of [first, second, died.dir]) assert.deepEqual(leftovers(dir), [], dir);

    // Before the decision is written nothing is replaced: recovery drops what was staged.
    reset();
    const early = await dyingSession('r2-1-pointer', 'pointer:0');
    assert.equal(early.r.status, 86, early.r.stderr);
    assert.equal(readPublishedJudged(first).status, 'pending');
    assert.equal(recoverJudgedPublication(first), 'discarded');
    assert.equal(readFileSync(join(first, 'judged.json'), 'utf8'), 'previous judgment');
    assert.equal(existsSync(join(second, 'judged.json')), false);
    assert.equal(existsSync(join(early.dir, 'session.json')), false);
    for (const rd of [first, second]) assert.deepEqual(leftovers(rd), [], rd);

    // A death while still staging leaves a folder no pointer names; the next recovery of that run drops it.
    reset();
    mkdirSync(join(second, '.judged-orphan1'));
    assert.equal(recoverJudgedPublication(second), 'discarded');
    assert.deepEqual(leftovers(second), []);

    // Between the pointers' removal: the run still pointed at recovers the rest.
    reset();
    const late = await dyingSession('r2-1-cleared', 'cleared:0');
    assert.equal(late.r.status, 86, late.r.stderr);
    assert.deepEqual(status(), ['ok', 'pending']);
    assert.equal(recoverJudgedPublication(second), 'completed');
    assert.deepEqual(status(), ['ok', 'ok']);
    for (const dir of [first, second, late.dir]) assert.deepEqual(leftovers(dir), [], dir);

    // After the last pointer only the record is left: nothing is pending, and the session is not stuck behind it.
    reset();
    const last = await dyingSession('r2-1-last', 'cleared:1');
    assert.equal(last.r.status, 86, last.r.stderr);
    assert.deepEqual(status(), ['ok', 'ok']);
    assert.ok(existsSync(join(last.dir, 'publication.json')));
    assert.throws(() => settleDeadSession(last.dir, { host: LEDGER, repoRoot: R }), /\[not-dead\]/);
    assert.deepEqual(leftovers(last.dir), []);

    // The next tile session on these runs recovers before it reserves.
    reset();
    const again = await dyingSession('r2-1-decided', 'decided');
    assert.equal(again.r.status, 86, again.r.stderr);
    newLedger();
    jobsFor({ '--gate': gateFor(LIST) });
    assert.deepEqual(status(), ['ok', 'ok']);
    assert.equal(record(again.dir).exit, EXIT.ok);
    for (const rd of [first, second]) rmSync(join(rd, 'judged.json'));
  });

  test('[review 2, 2] a symlink followed by a parent component is refused before anything is created', () => {
    const run = makeRun('desktop', 40, 30, [{ id: 's1', route: '/home', h: 30 }]);
    mkdirSync(join(run, 'sub'));
    const base = join(SCRATCH, `r2-2-${randomBytes(4).toString('hex')}`);
    mkdirSync(base);
    symlinkSync(join(run, 'sub'), join(base, 'link'));
    // Not join(): it would collapse the `..` that the file system applies after the link.
    const probe = `${base}/link/../out`;
    const files = folderHashes(run);
    assert.equal(pathsOverlap(probe, run), true);
    assert.throws(() => makeTileList({ runs: [run], cap: 3, minLast: 0.25, out: probe }, tileDeps(join(BASE, 'r2-2-tmp'))), /\[ambiguous-path\]/);
    assert.throws(() => makeTileList({ runs: [run], cap: 3, minLast: 0.25, out: newOut() }, tileDeps(probe)), /\[ambiguous-path\]/);
    assert.throws(() => parseJudgeArgs(tileArgs({ '--out': probe })), /\[ambiguous-path\]/);
    assert.throws(() => tileJobs({ ...parseJudgeArgs(tileArgs()), out: probe }, jobsDeps()), /\[ambiguous-path\]/);
    const cli = spawnSync(process.execPath, ['--import', TSX, join(REPO, 'scripts', 'ui-quality', 'flayr-tiles.ts'), '--run', run, '--cap', '3', '--out', probe], { encoding: 'utf8' });
    assert.equal(cli.status, EXIT.usage, cli.stderr);
    assert.match(cli.stderr + cli.stdout, /ambiguous-path/);
    assert.equal(existsSync(join(run, 'out')), false);
    assert.equal(existsSync(join(base, 'out')), false);
    assert.deepEqual(folderHashes(run), files);
  });

  /** Two approved public sites in the stand-in checkout, each with its own confirmed overlay; the same state id and route on both. */
  function publicSites(): { overlays: string[] } {
    writeFileSync(join(R, 'scenarios', 'ui-quality', 'public-targets.yaml'), ['schema: 1', 'targets:', ...['docs-a', 'docs-b'].flatMap((t) => [
      `  - target: ${t}`, `    origin: https://${t}.example`, '    approved_by: stand-in owner', '    approved_at: "2026-12-05"', '    wording: "Approved signed-out crawl."',
    ]), ''].join('\n'));
    const overlays = ['docs-a', 'docs-b'].map((t) => {
      const file = join(R, 'scenarios', 'ui-quality', `overlay-${t}.yaml`);
      let text = OVERLAY_TEXT('confirmed').replace('target: flayr', `target: ${t}`).replace('"A stand-in creator",', `"A reader of ${t}",`);
      if (t === 'docs-b') text = text.replace('flayr-desk: [findability, cleanliness]', 'flayr-desk: [cleanliness]');
      writeFileSync(file, text);
      return file;
    });
    commit('public sites');
    return { overlays };
  }
  function publicList(sites: { target: string; member: string; w: number; h: number; pageHeight: number; tiles: number; asked: string[] }[]): { file: string; triage: string; runs: string[] } {
    const runs = sites.map((x) => makeRun(x.member, x.w, x.h, [{ id: 's1', route: '/', h: x.pageHeight }], (s) => {
      s.target = x.target;
      s.startUrl = `https://${x.target}.example/`;
      s.role = 'signed-out';
      s.usedStorageState = false;
      delete s.pin; delete s.signIn; delete s.clerk;
    }));
    const triage = join(SCRATCH, `public-triage-${randomBytes(4).toString('hex')}.json`);
    writeFileSync(triage, JSON.stringify({
      schema: 1, kind: 'ariadne-triage', form: 'crawl', rule: { r: 0.1, min: 2, seed_sha256: sha('stand-in-seed') },
      members: sites.map((x, i) => {
        const g = JSON.parse(readFileSync(join(runs[i]!, 'graph.json'), 'utf8')) as any;
        return {
          run: g.snapshot.id, target: x.target, member: { name: x.member, width: x.w, height: x.h }, findings_sha256: 'a'.repeat(64),
          judged: [{
            state: 's1', path: '/', reason: 'representative', flags: [], image_sha256: sha(readFileSync(join(runs[i]!, g.states[0].screenshot.path))),
            tiles: Array.from({ length: x.tiles }, (_, index) => ({ index, asked: index === 0 ? x.asked : x.asked.filter((c) => c !== 'cleanliness') })),
          }],
          not_judged: [],
        };
      }),
    }));
    const out = newOut();
    const made = makeTileList({ runs, minLast: 0.25, out, triage, eligibility: { repoRoot: R } }, tileDeps(join(out, 'tmp')));
    return { file: made.file, triage, runs };
  }
  const publicArgs = (l: { file: string; triage: string }, overlays: string[], session: string): string[] =>
    tileArgs({ '--tiles': l.file, '--triage': l.triage, '--gate': null, '--story': 'e2e-public-sample', '--overlay': overlays.join(','), '--session': session });

  test('[review 2, 3] two public sites, each with its own confirmed overlay, are judged in one session', async () => {
    const { overlays } = publicSites();
    const l = publicList([
      { target: 'docs-a', member: 'desktop', w: 40, h: 30, pageHeight: 30, tiles: 1, asked: ['findability', 'cleanliness'] },
      { target: 'docs-b', member: 'desktop', w: 40, h: 30, pageHeight: 30, tiles: 1, asked: ['cleanliness'] },
    ]);
    const [a, b] = overlays as [string, string];
    const refused = (args: string[]): void => assert.throws(() => tileJobs(parseJudgeArgs(args), jobsDeps()), /\[overlay-target-mismatch\]/);
    refused(publicArgs(l, [a], 'r2-3-one'));
    refused(publicArgs(l, [a, a], 'r2-3-twice'));
    refused(tileArgs({ '--overlay': `${OVERLAY},${OVERLAY}` }));
    const { jobs } = tileJobs(parseJudgeArgs(publicArgs(l, [a, b], 'r2-3-jobs')), jobsDeps());
    const tiles = jobs.filter((j) => j.entry === null);
    assert.deepEqual(tiles.map((j) => j.persona), ['overlay:docs-a:flayr-desk', 'overlay:docs-b:flayr-desk']);
    assert.match(tiles[0]!.personaText!, /A reader of docs-a/);
    assert.match(tiles[1]!.personaText!, /A reader of docs-b/);

    clearProbes();
    setControl({ scores: CAUGHT });
    const done = await session(publicArgs(l, [a, b], 'r2-3-run'));
    assert.equal(done.r.status, EXIT.ok, done.r.stderr);
    assert.equal(sentTiles().length, 2);
    const rec = record(done.dir);
    assert.equal(Object.keys(rec.persona_hashes).length >= 2, true);
    assert.deepEqual(rec.tiles.overlays, [{ target: 'docs-a', sha256: sha(readFileSync(a)) }, { target: 'docs-b', sha256: sha(readFileSync(b)) }]);
    for (const [i, rd] of l.runs.entries()) {
      const q3 = JSON.parse(readFileSync(join(rd, 'judged.json'), 'utf8')) as any;
      assert.equal(q3.overlay_sha256, sha(readFileSync(overlays[i]!)), 'each run cites its own overlay');
      assert.deepEqual(q3.states.map((s: any) => [s.state, s.tiles.length]), [['s1', 1]]);
      assert.deepEqual(q3.states[0].tiles[0].asked, i === 0 ? ['findability', 'cleanliness'] : ['cleanliness']);
      assert.equal(q3.criteria_not_judged.some((c: any) => c.criterion === 'findability'), i === 1);
    }
  });

  test('[review 2, 4] a report over a session that Q3 refused writes nothing: the rendered output is scanned first', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, counted: { 'desktop-s1-0.png': 'major' }, finding_text: { 'desktop-s1-0.png': 'leaked sk-ant-api03-FakeSynthAnthropicKey9876543210' } });
    const { r, dir } = await session(tileArgs({ '--gate': gateFor(LIST), '--session': 'r2-4-sec' }));
    assert.equal(r.status, EXIT.failed, r.stderr);
    assert.equal(record(dir).stop_rule, 'sec-refused');
    const prep = join(BASE, 'r2-4-prep.md');
    writeFileSync(prep, 'A stand-in prep note.\n');
    const docs = join(BASE, 'docs-r2-4');
    assert.throws(() => writeReport({ session: dir, tileList: LIST, fullList: null, prep, docs, date: '2026-12-04' }, fdeps(LEDGER)), /\[sec-refused\]/);
    assert.equal(existsSync(docs), false, 'no folder and no file');
  });

  test('[review 2, 5] a session whose dry projection is over its story stop line is refused before the reservation and the key', async () => {
    // The reviewer's probe: 70 mobile tiles and the 55 calibration images against the self-grade line.
    const probe = [...Array(55).fill({ calibration: true, size: 'desktop' }), ...Array(70).fill({ calibration: false, size: 'mobile', width: 390 })];
    assert.equal(dryProjectionUsd(probe, 5), 7.84);
    assert.match(stopLineWords('e2e-self-grade', 7.84) ?? '', /7\.84.*7\.50/);
    assert.equal(stopLineWords('e2e-self-grade', 7.5), null);
    assert.equal(stopLineWords('calibration-run', 99), null);

    const { overlays } = publicSites();
    // 270 desktop tiles at 0.0515 and the stand-in set at 0.055717, against the public sample's USD 14.00.
    const l = publicList([{ target: 'docs-a', member: 'desktop', w: 40, h: 30, pageHeight: 30 * 270, tiles: 270, asked: ['findability', 'cleanliness'] }]);
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    const r = await runner(publicArgs(l, [overlays[0]!], 'r2-5-over'));
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[story-stop-line\].*14\.30.*14\.00/);
    nothingHappened(calls, lines);
  });

  test('[review 2, 6] a state the owner\'s selection leaves out is recorded in Q3 as not judged, with the reason', async () => {
    const run = makeRun('desktop', 40, 30, [{ id: 's1', route: '/home', h: 30 }, { id: 's3', route: '/home', h: 30 }]);
    const g = JSON.parse(readFileSync(join(run, 'graph.json'), 'utf8')) as any;
    const triage = join(SCRATCH, `r2-6-triage-${randomBytes(4).toString('hex')}.json`);
    writeFileSync(triage, JSON.stringify({
      schema: 1, kind: 'ariadne-triage', form: 'crawl', rule: { r: 0.1, min: 2, seed_sha256: sha('stand-in-seed') },
      members: [{
        run: g.snapshot.id, target: 'flayr', member: { name: 'desktop', width: 40, height: 30 }, findings_sha256: 'a'.repeat(64),
        judged: g.states.map((st: any) => ({ state: st.id, path: '/home', reason: 'representative', flags: [], image_sha256: sha(readFileSync(join(run, st.screenshot.path))), tiles: [{ index: 0, asked: ['cleanliness'] }] })),
        not_judged: [],
      }],
    }));
    const out = newOut();
    const full = makeTileList({ runs: [run], minLast: 0.25, out, triage }, tileDeps(join(out, 'tmp'))).file;
    const said: string[] = [];
    assert.equal(await flayrMain(['select', '--tile-list', full, '--option', 'one-state-per-route'], fdeps(LEDGER, said)), EXIT.ok, said.join('\n'));
    const selected = join(dirname(full), 'tile-list.one-state-per-route.json');
    clearProbes();
    setControl({ scores: CAUGHT });
    const done = await session(tileArgs({ '--tiles': selected, '--triage': triage, '--gate': gateFor(selected, { option: 'one-state-per-route' }), '--session': 'r2-6-run' }));
    assert.equal(done.r.status, EXIT.ok, done.r.stderr);
    const q3 = JSON.parse(readFileSync(join(run, 'judged.json'), 'utf8')) as any;
    assert.deepEqual(q3.states.map((s: any) => s.state), ['s1']);
    assert.deepEqual(q3.not_judged, [{ state: 's3', reason: 'owner-excluded', detail: 'left out by the owner-approved selection one-state-per-route' }]);
  });

  // ---------------------------------------------------------------------------------------- review round 3

  /** The two listed flayr runs, cleared of any earlier publication, with a prior judged.json in the first when asked. */
  function clearRuns(prior: boolean): [string, string] {
    const [first, second] = listedRuns() as [string, string];
    for (const rd of [first, second]) {
      for (const n of [...leftovers(rd), 'judged.json']) rmSync(join(rd, n), { recursive: true, force: true });
    }
    if (prior) writeFileSync(join(first, 'judged.json'), 'previous judgment');
    newLedger();
    clearProbes();
    setControl({ scores: CAUGHT });
    return [first, second];
  }
  async function dies(name: string, exitAt: string): Promise<{ dir: string; gate: string }> {
    const gate = gateFor(LIST);
    const before = ledger().length;
    const r = await runner(tileArgs({ '--gate': gate, '--session': name }), LEDGER, { exitAt });
    assert.equal(r.status, 86, r.stderr);
    const id = ledger().slice(before).find((l) => l.phase === 'reserved' && !isWorst(l))?.session_id;
    return { dir: join(OUT, 'sessions', String(id)), gate };
  }
  async function publish(dir: string): Promise<{ code: number; said: string }> {
    const said: string[] = [];
    const code = await flayrMain(['publish', '--session', dir], { ...fdeps(LEDGER, said), scratchRoot: SCRATCH });
    return { code, said: said.join('\n') };
  }
  /** Publishing makes no call: no key, no probe, and the ledger file byte for byte as it was. */
  async function publishesWithoutACall(dir: string, runs: string[]): Promise<void> {
    clearProbes();
    const calls = resolverCalls();
    const bytes = readFileSync(LEDGER, 'utf8');
    const done = await publish(dir);
    assert.equal(done.code, EXIT.ok, done.said);
    assert.equal(resolverCalls(), calls, 'no key was resolved');
    assert.deepEqual(probes(), [], 'nothing was sent');
    assert.equal(readFileSync(LEDGER, 'utf8'), bytes, 'no reservation and no ledger line');
    const rec = record(dir);
    assert.equal(rec.exit, EXIT.ok);
    assert.ok(rec.published_without_call);
    assert.ok(existsSync(join(dir, 'recal.json')));
    for (const rd of runs) {
      const q3 = readPublishedJudged(rd);
      assert.equal(q3.status, 'ok');
      assert.equal(JSON.parse((q3 as { text: string }).text).session_id, rec.session_id);
      assert.deepEqual(leftovers(rd), []);
    }
    assert.deepEqual(leftovers(dir), []);
    const again = await publish(dir);
    assert.equal(again.code, EXIT.refused);
    assert.match(again.said, /\[published-already\]/);
  }

  test('[review 3, a] a resume is refused when the overlay or the rubric is not byte for byte what the session started under', async () => {
    const { overlays } = publicSites();
    const [a, b] = overlays as [string, string];
    const l = publicList([
      { target: 'docs-a', member: 'desktop', w: 40, h: 30, pageHeight: 30, tiles: 1, asked: ['cleanliness'] },
      { target: 'docs-b', member: 'desktop', w: 40, h: 30, pageHeight: 30, tiles: 1, asked: ['cleanliness'] },
    ]);
    const failing = readTileList(l.file).list.tiles[1]!.path;
    const refusedResume = async (args: string[], rule: string): Promise<void> => {
      clearProbes();
      const calls = resolverCalls();
      const lines = ledger().length;
      const r = await runner(args);
      assert.equal(r.status, EXIT.refused, r.stderr);
      assert.match(r.stderr, new RegExp(`refused \\[${rule}\\]`));
      nothingHappened(calls, lines);
    };
    const edited = async (file: string, edit: (text: string) => string, check: () => Promise<void>): Promise<void> => {
      const was = readFileSync(file, 'utf8');
      writeFileSync(file, edit(was));
      commit('edit between a session and its resume');
      try {
        await check();
      } finally {
        writeFileSync(file, was);
        commit('restore');
      }
    };

    // The reviewer's probe: a two-site public session, no owner gate, fails on site B's tile; site A's persona changes.
    setControl({ scores: CAUGHT, fail: failing });
    const first = await session(publicArgs(l, overlays, 'r3-a-first'));
    assert.equal(first.r.status, EXIT.failed, first.r.stderr);
    assert.equal(record(first.dir).tiles.rubric_sha256, sha(readFileSync(RUBRIC)));
    setControl({ scores: CAUGHT });
    const resume = [...publicArgs(l, overlays, 'r3-a-resume'), '--resume', first.dir, '--rejudge-reason', 'the stand-in failure passed'];
    await edited(a, (x) => x.replace('A reader of docs-a', 'Another reader of docs-a'), () => refusedResume(resume, 'resume-other-overlay'));
    await edited(b, (x) => `${x}# a comment\n`, () => refusedResume(resume, 'resume-other-overlay'));
    await edited(RUBRIC, (x) => `${x}\n# a comment-only edit\n`, () => refusedResume(resume, 'resume-other-rubric'));
    for (const rd of l.runs) assert.equal(existsSync(join(rd, 'judged.json')), false);
    const done = await session(resume);
    assert.equal(done.r.status, EXIT.ok, done.r.stderr);

    // Under an owner gate too: the gate does not bind the rubric.
    const [, second] = clearRuns(false);
    const gate = gateFor(LIST);
    const mobileTile = readTileList(LIST).list.tiles.find((x) => x.id === 'mobile-m1-0')!.path;
    setControl({ scores: CAUGHT, fail: mobileTile });
    const gated = await session(tileArgs({ '--gate': gate, '--session': 'r3-a-gated' }));
    assert.equal(gated.r.status, EXIT.failed, gated.r.stderr);
    setControl({ scores: CAUGHT });
    await edited(RUBRIC, (x) => `${x}\n# a comment-only edit\n`, () => refusedResume(tileArgs({ '--gate': gate, '--session': 'r3-a-gated-resume', '--resume': gated.dir, '--rejudge-reason': 'passed' }), 'resume-other-rubric'));
    assert.equal(existsSync(join(second, 'judged.json')), false);
  });

  test('[review 3, b] a session that dies around its settlement is published from its kept reports without a call', async () => {
    // After the settlement and before the publication record: the reviewer's two points.
    for (const exitAt of ['settled', 'pointer:0']) {
      const runs = clearRuns(true);
      const died = await dies(`r3-b-${exitAt.replace(':', '-')}`, exitAt);
      assert.equal(existsSync(join(died.dir, 'session.json')), false);
      const lines = ledger().length;
      clearProbes();
      const resumed = await runner(tileArgs({ '--gate': died.gate, '--session': 'r3-b-resume', '--resume': died.dir }));
      assert.equal(resumed.status, EXIT.refused, resumed.stderr);
      assert.match(resumed.stderr, /refused \[nothing-to-judge\].*flayr-judge\.ts publish --session/);
      assert.throws(() => settleDeadSession(died.dir, { host: LEDGER, repoRoot: R }), /\[settled-already\].*publish --session/);
      assert.equal(ledger().length, lines);
      assert.deepEqual(probes(), []);
      await publishesWithoutACall(died.dir, runs);
    }

    // Before the settlement: settle-dead first, at the figure the completed record holds, then publish.
    for (const exitAt of ['completed', 'journaled']) {
      const runs = clearRuns(false);
      const died = await dies(`r3-b-${exitAt}`, exitAt);
      const early = await publish(died.dir);
      assert.equal(early.code, EXIT.refused);
      assert.match(early.said, /\[publish-unsettled\].*settle-dead/);
      const settledNow = settleDeadSession(died.dir, { host: LEDGER, repoRoot: R });
      assert.ok(Math.abs(settledNow.usd - JSON.parse(readFileSync(join(died.dir, 'completed.json'), 'utf8')).record.settled.usd) < 1e-5, 'every report, the last one too, is settled at its measured usage');
      await publishesWithoutACall(died.dir, runs);
    }

    // A publication that failed inside the process leaves a failed session.json: still publishable, and set aside.
    const runs = clearRuns(false);
    mkdirSync(join(runs[1], 'judged.json'));
    const gate = gateFor(LIST);
    const failed = await session(tileArgs({ '--gate': gate, '--session': 'r3-b-blocked' }));
    assert.notEqual(failed.r.status, EXIT.ok);
    assert.match(failed.r.stderr, /publish --session/);
    assert.equal(record(failed.dir).stop_rule, 'invalid-judged-file');
    const blocked = await publish(failed.dir);
    assert.equal(blocked.code, EXIT.refused);
    assert.match(blocked.said, /\[invalid-judged-file\]/);
    assert.equal(record(failed.dir).stop_rule, 'invalid-judged-file', 'the failed record is back');
    rmSync(join(runs[1], 'judged.json'), { recursive: true });
    writeFileSync(join(runs[1], 'judged.pending.json'), '{}');
    assert.match((await publish(failed.dir)).said, /\[publication-unreadable\]/, 'what may be a later result is not published over');
    rmSync(join(runs[1], 'judged.pending.json'));

    // Nothing is published over a changed report or a changed rubric.
    const report = join(failed.dir, 'tile-desktop-s1-0.json');
    const kept = readFileSync(report, 'utf8');
    writeFileSync(report, kept.replace('"median": 4', '"median": 1'));
    assert.match((await publish(failed.dir)).said, /\[report-changed\]/);
    writeFileSync(report, kept);
    const rubric = readFileSync(RUBRIC, 'utf8');
    writeFileSync(RUBRIC, `${rubric}\n# a comment-only edit\n`);
    commit('rubric comment');
    try {
      assert.match((await publish(failed.dir)).said, /\[publish-inputs-changed\].*rubric/);
    } finally {
      writeFileSync(RUBRIC, rubric);
      commit('rubric restored');
    }
    for (const rd of runs) assert.equal(existsSync(join(rd, 'judged.json')), false);
    await publishesWithoutACall(failed.dir, runs);
    assert.equal(readdirSync(failed.dir).filter((n) => n.startsWith('session.unpublished-')).length, 1);
  });

  test('[review 3, N1] a link whose target holds `..` is resolved as the file system resolves it, and refused before anything is created', () => {
    const run = makeRun('desktop', 40, 30, [{ id: 's1', route: '/home', h: 30 }]);
    mkdirSync(join(run, 'sub'));
    const base = join(SCRATCH, `r3-n1-${randomBytes(4).toString('hex')}`);
    mkdirSync(base);
    // a -> <run>/sub, b -> a/.. : the file system reads b as the run itself. Not join(): it would collapse the `..`.
    symlinkSync(join(run, 'sub'), join(base, 'a'));
    symlinkSync(`${join(base, 'a')}/..`, join(base, 'b'));
    const b = join(base, 'b');
    const files = readdirSync(run).sort();
    assert.equal(realpathSync.native(b), realpathSync.native(run));
    assert.equal(pathsOverlap(join(b, 'out'), run), true);
    assert.throws(() => makeTileList({ runs: [run], cap: 3, minLast: 0.25, out: join(b, 'out2') }, tileDeps(join(BASE, 'r3-n1-tmp'))), Refusal);
    assert.throws(() => tileJobs({ ...parseJudgeArgs(tileArgs()), out: b }, jobsDeps()), /\[out-/);
    assert.throws(() => writeTriageFile(join(b, 'out3'), '{}\n', { inputs: [run] }), /nothing created|must resolve/);
    assert.deepEqual(readdirSync(run).sort(), files, 'nothing was created in the run');

    // The same shape leading out of the scratch folder is refused by the tiler and by tile mode.
    const away = join(BASE, `r3-n1-away-${randomBytes(4).toString('hex')}`);
    mkdirSync(join(away, 'sub'), { recursive: true });
    symlinkSync(join(away, 'sub'), join(base, 'c'));
    symlinkSync(`${join(base, 'c')}/..`, join(base, 'd'));
    for (const out of [join(base, 'd'), join(base, 'd', 'new')]) {
      assert.throws(() => tileJobs({ ...parseJudgeArgs(tileArgs()), out }, jobsDeps()), /\[out-outside-scratch\]/);
    }
    assert.deepEqual(readdirSync(away), ['sub']);
  });

  test('[review 3, N2] with the record gone, no member\'s recovery accepts a publication that replaced anything', async () => {
    for (const prior of [true, false]) {
      const [first, second] = clearRuns(prior);
      const died = await dies(`r3-n2-${prior}`, 'renamed:0');
      rmSync(join(died.dir, 'publication.json'));
      const state = (): unknown => [first, second].map((rd) => [readdirSync(rd).sort(), leftovers(rd).filter((n) => n.startsWith('.judged-')).map((n) => readdirSync(join(rd, n)).sort())]);
      const was = state();
      // The reviewer's probe: recover on the member that was not renamed.
      assert.throws(() => recoverJudgedPublication(second), /\[publication-inconsistent\].*no record.*Nothing was removed/);
      assert.throws(() => recoverJudgedPublication(first), /\[publication-inconsistent\]/);
      assert.deepEqual(state(), was, 'every pointer, staging folder and prior file is still there');
      assert.deepEqual([first, second].map((rd) => readPublishedJudged(rd).status), ['pending', 'pending']);
      // A renamed member whose pointer is gone too is told by its staging folder.
      rmSync(join(first, 'judged.pending.json'));
      assert.throws(() => recoverJudgedPublication(first), /\[publication-inconsistent\].*Nothing was removed/);
      assert.equal(leftovers(first).length, 1);
    }
    clearRuns(false);
  });

  // ---------------------------------------------------------------------------------------- review round 4

  test('[review 4, F1] nothing is published while an image has no report: the resume exits non-zero, names it and says how to judge it', async () => {
    const [first, second] = clearRuns(false);
    const gate = gateFor(LIST);
    const nothingPublished = (dir: string): void => {
      assert.equal(existsSync(join(dir, 'completed.json')), false);
      for (const rd of [first, second]) {
        assert.equal(existsSync(join(rd, 'judged.json')), false);
        assert.deepEqual(leftovers(rd), []);
      }
    };
    // The reviewer's probe: the first tile fails and the failure stop fires.
    setControl({ scores: CAUGHT, fail: 'desktop/desktop-s1-0.png' });
    const a = await session(tileArgs({ '--gate': gate }));
    assert.equal(a.r.status, EXIT.failed, a.r.stderr);
    assert.equal(record(a.dir).stop_rule, 'failure-stop');
    // A plain resume judges the rest and leaves that tile.
    setControl({ scores: CAUGHT });
    const b = await session(tileArgs({ '--gate': gate }, ['--resume', a.dir]));
    assert.equal(b.r.status, EXIT.failed, b.r.stderr);
    assert.match(b.r.stderr, /have no report: tile-desktop-s1-0\. Nothing is published.*--resume \S+ --rejudge-reason/);
    assert.doesNotMatch(b.r.stderr, /publish --session/);
    assert.deepEqual([record(b.dir).exit, record(b.dir).tiles.left_failed], [EXIT.failed, ['tile-desktop-s1-0']]);
    nothingPublished(b.dir);
    const none = await publish(b.dir);
    assert.match(none.said, /\[nothing-to-publish\].*--rejudge-reason/);
    // Nothing else is left: a second plain resume says the same and sends nothing.
    clearProbes();
    const calls = resolverCalls();
    const lines = ledger().length;
    const idle = await runner(tileArgs({ '--gate': gate }, ['--resume', b.dir]));
    assert.equal(idle.status, EXIT.refused, idle.stderr);
    assert.match(idle.stderr, /refused \[nothing-to-judge\].*tile-desktop-s1-0.*--rejudge-reason/);
    assert.doesNotMatch(idle.stderr, /publish --session/);
    nothingHappened(calls, lines);
    // With a reason the tile is judged and the whole result is published.
    const reason = ['--rejudge-reason', 'judge failure: the child exited 3 with no report'];
    const c = await session(tileArgs({ '--gate': gate }, ['--resume', b.dir, ...reason]));
    assert.equal(c.r.status, EXIT.ok, c.r.stderr);
    assert.deepEqual(sentTiles(), ['desktop/desktop-s1-0.png']);
    for (const rd of [first, second]) assert.equal(readPublishedJudged(rd).status, 'ok');
    assert.equal(existsSync(join(c.dir, 'completed.json')), true);
    // Published: a resume says so, with or without a reason, and no longer points to publish.
    for (const extra of [[], reason]) {
      clearProbes();
      const before = [resolverCalls(), ledger().length] as const;
      const again = await runner(tileArgs({ '--gate': gate }, ['--resume', c.dir, ...extra]));
      assert.equal(again.status, EXIT.refused, again.stderr);
      assert.match(again.stderr, /refused \[published-already\]/);
      assert.doesNotMatch(again.stderr, /publish --session/);
      nothingHappened(...before);
    }

    // A completed record that lacks the report of an image is not published either.
    const runs = clearRuns(false);
    const died = await dies('r4-f1-gap', 'settled');
    const file = join(died.dir, 'completed.json');
    const text = readFileSync(file, 'utf8');
    const gap = JSON.parse(text) as Record<string, any>;
    gap.record.reports = gap.record.reports.filter((n: string) => n !== 'tile-desktop-s1-0.json');
    writeFileSync(file, JSON.stringify(gap));
    assert.match((await publish(died.dir)).said, /\[publish-incomplete\].*tile-desktop-s1-0.*--rejudge-reason/);
    for (const rd of runs) assert.equal(existsSync(join(rd, 'judged.json')), false);
    writeFileSync(file, text);
    await publishesWithoutACall(died.dir, runs);
  });

  test('[review 4, F2] a publisher that dies while it stages leaves nothing that blocks recovery, and the next run removes it', async () => {
    for (const exitAt of ['staging:0', 'written:0', 'staging:1', 'written:1']) {
      const runs = clearRuns(true);
      const [first] = runs;
      const died = await dies(`r4-f2-${exitAt.replace(':', '-')}`, exitAt);
      const dying = runs[Number(exitAt.slice(-1))]!;
      const unready = leftovers(dying).filter((n) => n.startsWith('.judged-staging-'));
      assert.equal(unready.length, 1, exitAt);
      // The reviewer's state at staging:0: an empty folder beside a prior judged.json.
      if (exitAt.startsWith('staging')) assert.deepEqual(readdirSync(join(dying, unready[0]!)), []);
      assert.equal(readFileSync(join(first, 'judged.json'), 'utf8'), 'previous judgment');
      // The next run on these folders removes it without being asked.
      await publishesWithoutACall(died.dir, runs);
    }
    // And on request, with a prior judged.json and without one, whatever the folder holds.
    for (const prior of [true, false]) {
      const [first] = clearRuns(prior);
      mkdirSync(join(first, '.judged-staging-Ab12cd'));
      mkdirSync(join(first, '.judged-staging-Ef34gh'));
      writeFileSync(join(first, '.judged-staging-Ef34gh', 'new'), 'half a judg');
      assert.equal(recoverJudgedPublication(first), 'discarded');
      assert.deepEqual(leftovers(first), []);
      assert.equal(existsSync(join(first, 'judged.json')), prior);
    }
    clearRuns(false);
  });
});

// ------------------------------------------------------------------------------------------ what the viewer reads of a session

describe('viewer-findings: the viewer over what a tile session stored', { skip: NO_MAGICK }, () => {
  beforeEach(() => newLedger());

  const listed = (): string[] => readTileList(LIST).list.runs.map((x) => x.dir);
  const clear = (): void => {
    for (const rd of listed()) {
      for (const n of readdirSync(rd).filter((name) => /^(\.judged-|judged\.)/.test(name))) rmSync(join(rd, n), { recursive: true, force: true });
    }
  };
  const members = (dirs: string[] = listed()) => dirs.map((rd) => ({
    id: basename(rd), name: basename(rd),
    quality: createReadApi({ runsRoot: dirname(rd), home: join(BASE, 'viewer-home'), curvesRepo: null }).loadRunQuality(basename(rd)),
  }));

  // The stand-in graphs name their states 's1'; the viewer takes only real signatures (16 hex). These are the
  // session's own judged.json files with the state ids lengthened and nothing else changed.
  const withSignatures = (): string[] => {
    const root = mkdtempSync(join(BASE, 'viewer-runs-'));
    return listed().map((rd) => {
      const dir = join(root, basename(rd));
      mkdirSync(dir);
      copyFileSync(join(rd, 'graph.json'), join(dir, 'graph.json'));
      const doc = JSON.parse(readFileSync(join(rd, 'judged.json'), 'utf8')) as Record<'states' | 'not_judged', { state: string }[]>;
      for (const entry of [...doc.states, ...doc.not_judged]) entry.state = sha(Buffer.from(entry.state)).slice(0, 16);
      writeFileSync(join(dir, 'judged.json'), JSON.stringify(doc));
      return dir;
    });
  };

  test('a publication that died reads as pending until it is recovered; the set summary then adds the members\' shares to the session once', async () => {
    clear();
    clearProbes();
    setControl({ scores: CAUGHT });
    const before = ledger().length;
    const died = await runner(tileArgs({ '--gate': gateFor(LIST), '--session': 'viewer-shares' }), LEDGER, { exitAt: 'renamed:0' });
    assert.equal(died.status, 86, died.stderr);
    try {
      assert.deepEqual(members().map((m) => m.quality.judgement.status), ['pending', 'pending']);
      assert.equal(summarizeQuality(members()).pending, 2);
      recoverJudgedPublication(listed()[0]!);

      const read = members(withSignatures());
      const stored = read.map(({ quality: { judgement } }) => {
        assert.equal(judgement.status, 'available', JSON.stringify(judgement));
        return judgement.data;
      });
      const id = ledger().slice(before).find((l) => l.phase === 'reserved' && !isWorst(l))?.session_id;
      const spent = record(join(OUT, 'sessions', String(id))).settled.usd as number;
      const tiles = readTileList(LIST).list.tiles.length;
      // The writer stores shares: no member holds the session's spend or all of its images.
      assert.ok(spent > 0 && stored.every((j) => j.spend < spent && j.images < tiles), JSON.stringify(stored.map((j) => [j.spend, j.images])));
      const { sessions } = summarizeQuality(read);
      assert.equal(sessions.length, 1);
      assert.ok(Math.abs(sessions[0]!.spend - spent) < 1e-5, `${sessions[0]!.spend} against ${spent}`);
      assert.equal(sessions[0]!.images, tiles);
    } finally {
      clear();
    }
  });
});
