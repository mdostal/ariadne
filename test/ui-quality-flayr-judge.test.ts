// Story flayr-judge-once: the flayr tile list (scripts/ui-quality/flayr-tiles.ts: run eligibility, tiling, the dry
// projection), the overlay, the projection, options, owner gate, record and report (flayr-judge.ts), and the tile mode of
// judge-session.ts. Stand-ins only: synthetic run folders and images made here with ImageMagick, a stand-in resolver that
// hands over a canary key, a stand-in `simman` that records what it was given and answers as control.json says. No key,
// no network, no image of a real crawl. Everything lives in a folder under TMPDIR (the lane wrapper puts it under
// /pantheon/scratch) and is removed in after().
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXIT, Refusal } from '../scripts/ui-quality/instance.ts';
import {
  captureOf, checkGate, checkRunEligibility, checkRuns, dryRow, flayrRubricText, makeTileList, plannedTiles, readOverlay, readPinRecord, readTileList,
  renderDry, rubricCriteria, tilesOf, type TileList,
} from '../scripts/ui-quality/flayr-tiles.ts';
import { EXIT_RECAL, flayrFindingId, main as flayrMain, makeGate, optionRows, project, rates, selectTiles, tileFindings, writeReport, type FlayrDeps } from '../scripts/ui-quality/flayr-judge.ts';
import { EXIT_DRIFT, parseJudgeArgs, tileCells } from '../scripts/ui-quality/judge-session.ts';
import { recalMain, RECAL_EXIT } from '../scripts/ui-quality/calibration-table.ts';
import { InputError, readGradedSession, readJudgeSettings, REFERENCE_REL } from '../scripts/ui-quality/scorecard.ts';
import { readYaml } from '../scripts/ui-quality/manifest.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(join(REPO, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const MAGICK = '/usr/bin/magick';
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-flayr-judge-'));
const R = join(BASE, 'repo');
const LEDGER = join(BASE, 'ledger', 'spend-ledger.jsonl');
const SIMMAN = join(BASE, 'simman');
const WT = join(SIMMAN, 'wt');
const SCRATCH = join(BASE, 'scratch');
const OUT = join(SCRATCH, 'flayr');
const CTRL = join(BASE, 'control.json');
const PROBES = join(BASE, 'probes');
const RESOLVER_LOG = join(BASE, 'resolver.log');
const IMAGES = join(BASE, 'images');
const RUNS = join(BASE, 'runs');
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
/** A synthetic image: a vertical gradient from `top` to `bottom` (so its bottom-left pixel is `bottom`), lossless. */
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

// ------------------------------------------------------------------------------------------ stand-in run folders

interface StateSpec { id: string; route: string; w?: number; h: number | null; note?: string; fmt?: 'webp' | 'png'; kind?: string; recordedH?: number }
const PIN_RECORD = {
  pinVersion: 1, name: 'flayr', repo: 'firefly-events/flayr', pr: 4983, branch: 'release/ariadne-pin-stand-in', commit: COMMIT, deploymentId: '8269934091',
  environment: 'Preview', url: PIN_URL, branchUrl: null, recordedAt: '2026-12-03T22:35:42.188Z',
};
function pinRecord(over: Record<string, unknown> = {}): string {
  const f = join(BASE, `pin-${randomBytes(4).toString('hex')}.json`);
  writeFileSync(f, JSON.stringify({ ...PIN_RECORD, ...over }));
  return f;
}
const PIN_FILE = join(BASE, 'pin-flayr.json');
function snapshot(name: string, member: string, vw: number, vh: number): Record<string, unknown> {
  return {
    id: name, schemaVersion: 2, target: 'flayr', startUrl: `${PIN_URL}/home`, appVersion: 'vercel:dpl_standin', role: 'trial',
    viewport: { name: member, width: vw, height: vh, class: member },
    pin: { name: 'flayr', url: PIN_URL, source: 'record', repo: 'firefly-events/flayr', pr: 4983, branch: 'release/ariadne-pin-stand-in', commit: COMMIT, deploymentId: '8269934091', recordedAt: '2026-12-03T22:35:42.188Z' },
    signIn: { email: EMAIL, storageStateAt: '2026-12-04T16:46:27.625Z' }, clerk: { frontendApi: 'stand-in-26.clerk.accounts.dev', keyUrl: `${PIN_URL}/sign-in` },
  };
}
/** A member run folder: graph.json { snapshot, states, edges } and screens/<id>.<fmt>. `edit` changes the snapshot. */
function makeRun(member: string, vw: number, vh: number, states: StateSpec[], edit: (s: Record<string, unknown>) => void = () => {}): string {
  const name = `flayr-${member}-${randomBytes(4).toString('hex')}`;
  const dir = join(RUNS, name);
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
const findings = counted.length ? [0, 1, 2].map((a) => ({ ask: a, criterion: "cleanliness", severity: c.counted[base], region: "top | left *x*", text: "Overlapping controls; see www.example.invalid" })) : [];
const versions = c.versions || ["fake-model-1"];
if (c.delay_ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, c.delay_ms);
if (c.fail && argv[1] === c.fail) { process.stderr.write("stand-in: this image fails\\n"); process.exit(3); }
const report = { schema: 1, session: at("--session"), judged_at: "2026-12-04T10:00:00Z", images: [{ role: "subject", path: argv[1], sha256: h(img) }],
  view: at("--view"), page_state: at("--page-state"), context: JSON.parse(at("--context")), persona, persona_hash: h(at("--persona")),
  simman_sha: at("--build-id"), prompt_hash: "ab".repeat(32), rubric_hash: h(at("--rubric")),
  model: { requested: "gemini-4-hydrogen", reported: versions[Math.min(n, versions.length - 1)] },
  request: { temperature: null, thinking: "low", max_output_tokens: 2048, structured_output: true },
  cells: [{ criterion: "cleanliness", scores, median: s, range: [s, s], valid_asks: asks, status: "scored" }],
  findings, counted_findings: counted, usage: { calls: asks, retries: 0, input_tokens: 2000 * asks, output_tokens: 300 * asks } };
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
function runner(args: string[]): Promise<Run> & { child: ReturnType<typeof spawn> } {
  const cfg = join(BASE, 'cfg.json');
  writeFileSync(cfg, JSON.stringify({ repoRoot: R, ledgerHost: LEDGER, sandboxRoot: join(BASE, 'sandbox'), simmanRoot: SIMMAN, scratchRoot: SCRATCH, resolver: RESOLVER, childPath: `${dirname(process.execPath)}:/usr/bin:/bin` }));
  const child = spawn(process.execPath, ['--import', TSX, ENTRY, cfg, '--', ...args], { cwd: R, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '' }, stdio: ['ignore', 'ignore', 'pipe'] });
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

const PERSONA_D = join(R, 'scenarios', 'ui-quality', 'personas', 'desk.yaml');
const PERSONA_P = join(R, 'scenarios', 'ui-quality', 'personas', 'phone.yaml');
const RUBRIC = join(R, 'scenarios', 'ui-quality', 'rubric.yaml');
const SET = join(R, 'scenarios', 'ui-quality', 'calibration', 'set.yaml');
const SETTINGS = join(R, 'scenarios', 'ui-quality', 'judge-settings.yaml');
const OVERLAY = join(R, 'scenarios', 'ui-quality', 'flayr-rubric-overlay.yaml');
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
const OVERLAY_TEXT = (status: 'draft' | 'confirmed', cap = 3): string => [
  'schema: 1', `status: ${status}`, `confirmed_by: ${status === 'confirmed' ? '"stand-in designer"' : 'null'}`, `confirmed_at: ${status === 'confirmed' ? '"2026-12-04"' : 'null'}`,
  'target: flayr', 'view: flayr', 'page_state: signed-in', `tiling: { cap_per_state: ${cap}, min_last_fraction: 0 }`, 'personas:',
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

/** The tile list the session tests judge: desktop 40x30 (two states, 3 tiles), mobile 20x40 (one state, 1 tile; one unjudged). */
let LIST = '';
let LIST_SHA = '';
let GATE = '';
function gateFor(list: string, over: Record<string, unknown> = {}): string {
  const { list: l, sha256: s } = readTileList(list);
  const f = join(SCRATCH, `gate-${randomBytes(4).toString('hex')}.json`);
  writeFileSync(f, JSON.stringify({
    schema: 1, kind: 'flayr-owner-gate', owner: 'stand-in owner', said_at: '2026-12-04', wording: 'Yes, send the signed-in tiles (seeded data) to the hosted model.',
    option: 'all', tile_list_sha256: s, tiles: l.tiles.length, projection_usd: 1.5, recorded_by: 'stand-in orchestrator', recorded_at: '2026-12-04T20:00:00Z', ...over,
  }));
  return f;
}
const tileArgs = (over: Record<string, string | null> = {}, flags: string[] = []): string[] => {
  const base: Record<string, string | null> = {
    '--tiles': LIST, '--gate': GATE, '--overlay': OVERLAY, '--set': SET, '--personas': `${PERSONA_D},${PERSONA_P}`, '--simman': WT, '--rubric': RUBRIC,
    '--provider': 'google', '--key-ref': 'stand-in', '--story': 'flayr-judge-once', '--session': 'flayr-test', '--out': OUT, ...over,
  };
  return [...Object.entries(base).flatMap(([k, v]) => (v === null ? [] : [k, v])), ...flags];
};
const sessionDir = (l: Record<string, unknown> | undefined): string => join(OUT, 'sessions', String(l?.session_id));
const record = (dir: string): Record<string, any> => JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')) as Record<string, any>;
async function session(args: string[]): Promise<{ r: Run; dir: string; added: Record<string, unknown>[] }> {
  const before = ledger().length;
  const r = await runner(args);
  const added = ledger().slice(before);
  return { r, dir: sessionDir(added.filter((l) => l.phase === 'settled').pop()), added };
}
const TILE_IDS = ['desktop-s1-0', 'desktop-s1-1', 'desktop-s1-2', 'desktop-s2-0', 'mobile-m1-0'];

before(() => {
  for (const d of [join(R, 'scenarios', 'ui-quality', 'personas'), join(R, 'scenarios', 'ui-quality', 'calibration'), join(R, 'docs', 'ui-quality'), dirname(LEDGER), SIMMAN, OUT, join(IMAGES, 'images'), RUNS]) mkdirSync(d, { recursive: true });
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
  writeFileSync(PIN_FILE, JSON.stringify(PIN_RECORD));
  setControl({ scores: CAUGHT });
  const desk = makeRun('desktop', 40, 30, [{ id: 's1', route: '/home', h: 70 }, { id: 's2', route: '/studio?tab=:id', h: 30 }]);
  const mob = makeRun('mobile', 20, 40, [{ id: 'm1', route: '/home', h: 40 }, { id: 'm2', route: '/chat', h: null, note: 'no image: the capture failed' }]);
  const made = makeTileList({ runs: [desk, mob], pinRecord: PIN_FILE, cap: 3, minLast: 0, out: join(SCRATCH, 'list') }, tileDeps(join(SCRATCH, 'list-tmp')));
  LIST = made.file;
  LIST_SHA = sha(readFileSync(LIST));
  GATE = gateFor(LIST);
});

after(() => rmSync(BASE, { recursive: true, force: true }));

// ------------------------------------------------------------------------------------------ eligibility

describe('flayr-judge-once: run eligibility [SEC]', () => {
  test('a signed-in pin run is eligible; its member is the snapshot viewport; the address is never copied', () => {
    const dir = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }]);
    const run = checkRunEligibility(dir, readPinRecord(PIN_FILE));
    assert.equal(run.member, 'desktop');
    assert.deepEqual(run.viewport, { width: 40, height: 30 });
    assert.equal(run.clerk_instance, 'stand-in-26.clerk.accounts.dev');
    const text = readFileSync(LIST, 'utf8');
    assert.ok(!text.includes(EMAIL) && !text.includes('clerk_test@'), 'the tile list holds no account address');
    assert.match(text, /\+clerk_test user on a Clerk development instance/);
  });

  test('any other run is refused, naming the field, before a tile is cut', () => {
    const pin = readPinRecord(PIN_FILE);
    const cases: [(s: Record<string, unknown>) => void, RegExp][] = [
      [(s) => { delete s.pin; }, /\[not-a-pin-run\].*snapshot\.pin is missing/],
      [(s) => { (s.pin as Record<string, unknown>).deploymentId = '1'; }, /\[pin-mismatch\].*snapshot\.pin\.deploymentId/],
      [(s) => { (s.pin as Record<string, unknown>).commit = null; }, /\[not-a-pin-run\].*snapshot\.pin\.commit is missing/],
      [(s) => { delete s.signIn; }, /\[not-signed-in\]/],
      [(s) => { s.signIn = { email: 'someone@example.invalid', storageStateAt: null }; }, /\[not-clerk-test-user\]/],
      [(s) => { s.clerk = { frontendApi: 'clerk.flayr.social', keyUrl: '' }; }, /\[not-clerk-dev-instance\]/],
      [(s) => { s.target = 'ariadne'; }, /\[not-flayr\]/],
      [(s) => { s.startUrl = 'https://flayr.social/home'; }, /\[not-on-pin\]/],
    ];
    for (const [edit, why] of cases) {
      const dir = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }], edit);
      assert.throws(() => checkRunEligibility(dir, pin), (e: Error) => e instanceof Refusal && why.test(e.message), String(why));
      const out = newOut();
      assert.throws(() => makeTileList({ runs: [dir], pinRecord: PIN_FILE, cap: 3, minLast: 0, out }, tileDeps(join(out, 'tmp'))), Refusal);
      assert.ok(!existsSync(join(out, 'tiles')), 'no tile written');
    }
  });

  test('the pin record must be a Preview deployment and agree with the citation', () => {
    const dir = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }]);
    assert.throws(() => checkRuns([dir], pinRecord({ environment: 'Production' })), /\[pin-not-preview\]/);
    assert.throws(() => checkRuns([dir], pinRecord({ deploymentId: '999' })), /\[pin-mismatch\]/);
    assert.throws(() => checkRuns([dir], pinRecord({ extra: 1 })), /\[pin-record\]/);
    assert.ok(checkRuns([dir], pinRecord({ environment: 'Preview – social-engine' })));
    const twin = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }]);
    assert.throws(() => checkRuns([dir, twin], PIN_FILE), /\[member-twice\]/);
  });
});

// ------------------------------------------------------------------------------------------ tiling

describe('flayr-judge-once: tiling', () => {
  test('plannedTiles: top to bottom, the cap, the last partial tile padded, and the optional sliver rule', () => {
    assert.equal(tilesOf(70, 30), 3);
    assert.equal(tilesOf(20, 30), 1);
    assert.deepEqual(plannedTiles(70, 30, 3), [{ k: 0, content: 30, padded: 0 }, { k: 1, content: 30, padded: 0 }, { k: 2, content: 10, padded: 20 }]);
    assert.deepEqual(plannedTiles(150, 30, 2).map((t) => t.k), [0, 1]);
    assert.deepEqual(plannedTiles(63, 30, 3, 0.25).map((t) => t.k), [0, 1], 'a 3 px last tile is dropped under 0.25');
    assert.deepEqual(plannedTiles(20, 30, 3, 0.9).map((t) => t.k), [0], 'the only tile is never dropped');
  });

  test('a full-page image is cut into viewport tiles: exact size, padding in the bottom-left colour, records', () => {
    const { list } = readTileList(LIST);
    const s1 = list.tiles.filter((t) => t.state_id === 's1');
    assert.deepEqual(s1.map((t) => t.tile_index), [0, 1, 2]);
    for (const t of s1) {
      assert.deepEqual([t.width, t.height, t.member, t.route, t.tiles_in_state], [40, 30, 'desktop', '/home', 3]);
      assert.match(t.source.path, /screens\/s1\.webp$/);
      assert.equal(t.source.sha256, sha(readFileSync(t.source.path)));
      const r = spawnSync(MAGICK, ['identify', '-format', '%w %h %m', join(list.root, t.path)], { encoding: 'utf8' });
      assert.equal(r.stdout, '40 30 PNG');
      assert.equal(t.sha256, sha(readFileSync(join(list.root, t.path))));
    }
    assert.deepEqual([s1[2]?.padded_px, s1[2]?.pad], [20, '#ff0000']);
    // The padded rows are the pad colour; the content rows are the page's.
    const pad = spawnSync(MAGICK, [join(list.root, s1[2]!.path), '-crop', '40x20+0+10', '+repage', '-format', '%[hex:p{0,0}] %[fx:standard_deviation]', 'info:'], { encoding: 'utf8' });
    assert.equal(pad.stdout, 'FF0000 0');
    assert.deepEqual([s1[0]?.padded_px, s1[0]?.pad], [0, null]);
  });

  test('the cap, a viewport-only fallback image, a wider page, a png source and a null screenshot', () => {
    const dir = makeRun('desktop', 40, 30, [
      { id: 'tall', route: '/a', h: 150 },
      { id: 'fallback', route: '/b', h: 30, note: 'the full-page shot did not finish within 30 s; a viewport-height shot in a fresh page' },
      { id: 'wide', route: '/c', w: 60, h: 30 },
      { id: 'pngsrc', route: '/d', h: 45, fmt: 'png' },
      { id: 'none', route: '/e?x=:id', h: null, note: 'no image: the capture failed' },
    ]);
    const out = newOut();
    const { list } = makeTileList({ runs: [dir], pinRecord: PIN_FILE, cap: 2, minLast: 0, out }, tileDeps(join(out, 'tmp')));
    const of = (id: string) => list.tiles.filter((t) => t.state_id === id);
    assert.deepEqual(of('tall').map((t) => t.tile_index), [0, 1]);
    assert.equal(of('tall')[0]?.tiles_in_state, 5, 'the state records all its tiles, the cap lists 2');
    assert.equal(of('fallback').length, 1);
    assert.deepEqual([of('fallback')[0]?.source.capture, of('fallback')[0]?.source.stored_kind], ['viewport-only', 'full-page'], 'the crawler\'s label is kept, not trusted');
    assert.match(of('fallback')[0]?.note ?? '', /viewport-height shot/);
    assert.equal(of('tall')[0]?.source.capture, 'full-page');
    assert.equal(of('wide')[0]?.wider_than_viewport, true);
    assert.equal(of('wide')[0]?.width, 40);
    assert.deepEqual(of('pngsrc').map((t) => t.padded_px), [0, 15]);
    assert.deepEqual(list.unjudged, [{ member: 'desktop', state_id: 'none', route: '/e?x=:id', note: 'no image: the capture failed' }]);
    assert.equal(list.runs[0]?.unjudged, 1);
    assert.equal(list.runs[0]?.with_image, 4);
  });

  test('the capture is decided from the stored image\'s own height, never from the kind label or the note', () => {
    assert.deepEqual([captureOf(null, 30), captureOf(29, 30), captureOf(30, 30), captureOf(31, 30)], ['none', 'viewport-only', 'viewport-only', 'full-page']);
    const dir = makeRun('desktop', 40, 30, [
      { id: 'fb', route: '/a', h: 30, kind: 'full-page' },                      // a fallback labelled full-page, with no note
      { id: 'short', route: '/b', h: 20, kind: 'full-page' },                   // a page shorter than the viewport
      { id: 'tall', route: '/c', h: 70, kind: 'viewport', note: 'mislabelled' }, // a tall image labelled viewport
      { id: 'liar', route: '/d', h: 30, recordedH: 90 },                        // the record says 90, the image is 30
      { id: 'none', route: '/e', h: null, note: 'no image' },
    ]);
    const out = newOut();
    const { list } = makeTileList({ runs: [dir], pinRecord: PIN_FILE, cap: 3, minLast: 0, out }, tileDeps(join(out, 'tmp')));
    const of = (id: string) => list.tiles.filter((t) => t.state_id === id);
    assert.deepEqual(of('fb').map((t) => [t.source.capture, t.source.stored_kind]), [['viewport-only', 'full-page']]);
    assert.deepEqual(of('short').map((t) => [t.source.capture, t.padded_px]), [['viewport-only', 10]]);
    assert.deepEqual(of('tall').map((t) => t.source.capture), ['full-page', 'full-page', 'full-page']);
    assert.deepEqual(of('liar'), [], 'an image whose measured size differs from its record is not cut');
    assert.deepEqual(list.unjudged.map((u) => u.state_id).sort(), ['liar', 'none']);
    assert.match(list.unjudged.find((u) => u.state_id === 'liar')?.note ?? '', /the stored image is 40x30, the state records 40x90/);
    // The dry projection measures the images too: the record's 90 px is not believed.
    const row = dryRow(checkRunEligibility(dir, readPinRecord(PIN_FILE)), (st) => (st.id === 'liar' ? 30 : st.screenshot?.height ?? null));
    assert.deepEqual([row.images, row.full_page_images, row.viewport_only_images, row.unjudged], [4, 1, 3, 1]);
  });

  test('the run folders do not change: hashes before and after are written and equal; tiles are new files under /pantheon/scratch', () => {
    const { list } = readTileList(LIST);
    for (const r of list.runs) {
      assert.equal(r.unchanged, true);
      const b = readFileSync(r.hashes_before, 'utf8');
      assert.equal(b, readFileSync(r.hashes_after, 'utf8'));
      assert.match(b, /graph\.json/);
      assert.ok(r.hashes_before.startsWith('/pantheon/scratch/'));
    }
    assert.ok(list.root.startsWith('/pantheon/scratch/'));
    // An --out outside /pantheon/scratch, or one that is not empty, is refused.
    const dir = makeRun('desktop', 40, 30, [{ id: 'a', route: '/home', h: 30 }]);
    assert.throws(() => makeTileList({ runs: [dir], pinRecord: PIN_FILE, cap: 3, minLast: 0, out: '/pantheon/code/not-here' }, tileDeps(join(SCRATCH, 'x'))), /\[out-outside-scratch\]/);
    assert.throws(() => makeTileList({ runs: [dir], pinRecord: PIN_FILE, cap: 3, minLast: 0, out: join(SCRATCH, 'list') }, tileDeps(join(SCRATCH, 'x'))), /\[out-not-empty\]/);
  });

  test('readTileList refuses a tile whose file is outside the root or of the wrong size', () => {
    const { list } = readTileList(LIST);
    const bad = (edit: (l: TileList) => void): string => {
      const l = JSON.parse(JSON.stringify(list)) as TileList;
      edit(l);
      const f = join(SCRATCH, `bad-${randomBytes(4).toString('hex')}.json`);
      writeFileSync(f, JSON.stringify(l));
      return f;
    };
    assert.throws(() => readTileList(bad((l) => { l.tiles[0]!.path = '../x.png'; })), /\[bad-tile-list\]/);
    assert.throws(() => readTileList(bad((l) => { l.tiles[0]!.width = 41; })), /viewport size/);
    assert.throws(() => readTileList(bad((l) => { l.tiles[1]!.id = l.tiles[0]!.id; })), /listed twice/);
    assert.throws(() => readTileList(bad((l) => { l.tiles[0]!.tile_index = 3; })), /under the cap/);
  });

  test('the dry projection: states, images, heights in tiles (median, p90, max), caps 1, 2, 3 and uncapped, and no tile', () => {
    const dir = makeRun('desktop', 40, 30, [{ id: 'a', route: '/a', h: 30 }, { id: 'b', route: '/b', h: 70 }, { id: 'c', route: '/c', h: 100 }, { id: 'd', route: '/d', h: null }]);
    const row = dryRow(checkRunEligibility(dir, readPinRecord(PIN_FILE)));
    assert.deepEqual([row.states, row.images, row.unjudged, row.full_page_images, row.viewport_only_images], [4, 3, 1, 2, 1]);
    assert.deepEqual(row.tiles_per_image, { median: 3, p90: 4, max: 4 });
    assert.deepEqual(row.tiles_at_cap, { '1': 3, '2': 5, '3': 7, uncapped: 8 });
    const text = renderDry([row], 0.0557, 55, { states: 700, members: 3 });
    assert.match(text, /\| desktop \| 4 \| 3 \| 1 \| 2 \/ 1 \| 3 \/ 4 \/ 4 \| 3 \(USD 0\.17\) \| 5 \(USD 0\.28\) \| 7 \(USD 0\.39\) \| 8 \(USD 0\.45\) \|/);
    assert.match(text, /ESTIMATE \(not measured\)/);
    assert.match(text, /\| 1 \| 1\.00 \| 2100 \| 116\.97 \| 2100 \| 116\.97 \|/);
    let out = '';
    const code = (() => {
      const before = readdirSync(dir, { recursive: true }).length;
      const c = Number(spawnSync(process.execPath, ['--import', TSX, join(REPO, 'scripts', 'ui-quality', 'flayr-tiles.ts'), '--dry', '--run', dir, '--pin-record', PIN_FILE], { encoding: 'utf8' }).status);
      assert.equal(readdirSync(dir, { recursive: true }).length, before);
      return c;
    })();
    out += code;
    assert.equal(out, '0');
  });
});

// ------------------------------------------------------------------------------------------ the overlay

describe('flayr-judge-once: the rubric overlay', () => {
  test('the committed draft overlay reads, names a persona per member and only rubric criteria, and is a draft', () => {
    const criteria = rubricCriteria(join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml'));
    const o = readOverlay(join(REPO, 'scenarios', 'ui-quality', 'flayr-rubric-overlay.yaml'), criteria);
    assert.equal(o.status, 'draft');
    assert.deepEqual(Object.keys(o.personas).sort(), ['desktop', 'mobile', 'tablet']);
    for (const [m, p] of Object.entries(o.personas)) assert.equal(p.size, m);
    for (const row of Object.values(o.applicability)) for (const c of row) assert.ok(criteria.includes(c), c);
    assert.ok(!o.applicability['flayr-desktop-creator']?.includes('touch-comfort'), 'no touch criterion on the mouse member');
  });

  test('the tile rubric keeps rubric.yaml\'s criteria and anchors and takes only the overlay\'s applicability', () => {
    const o = readOverlay(OVERLAY, rubricCriteria(RUBRIC));
    const r = JSON.parse(flayrRubricText(RUBRIC, o)) as Record<string, any>;
    assert.deepEqual(r.applicability, { flayr: { 'signed-in': { 'flayr-desk': ['findability', 'cleanliness'], 'flayr-phone': ['cleanliness'] } } });
    const doc = readYaml(RUBRIC) as Record<string, unknown>;
    assert.deepEqual([r.scale, r.criteria, r.severity], [doc.scale, doc.criteria, doc.severity]);
    // A stops:first criterion is asked on tile 0 only.
    const stops = new Map([['findability', 'first'], ['cleanliness', 'all']]);
    assert.equal(tileCells(['findability', 'cleanliness'], stops, 0), 2);
    assert.equal(tileCells(['findability', 'cleanliness'], stops, 1), 1);
  });

  test('an overlay with an unknown criterion, a missing persona row, or confirmed without a name is refused', () => {
    const write = (text: string): string => {
      const f = join(BASE, `ov-${randomBytes(4).toString('hex')}.yaml`);
      writeFileSync(f, text);
      return f;
    };
    const crit = rubricCriteria(RUBRIC);
    assert.throws(() => readOverlay(write(OVERLAY_TEXT('confirmed').replace('[cleanliness]\n', '[sparkle]\n')), crit), /applicability\.flayr-phone is not a list of rubric criteria/);
    assert.throws(() => readOverlay(write(OVERLAY_TEXT('confirmed').replace('  flayr-phone: [cleanliness]\n', '')), crit), /applicability\.flayr-phone/);
    assert.throws(() => readOverlay(write(OVERLAY_TEXT('confirmed').replace('confirmed_by: "stand-in designer"', 'confirmed_by: null')), crit), /confirmed without confirmed_by/);
  });
});

// ------------------------------------------------------------------------------------------ projection, options, gate

describe('flayr-judge-once: the projection and the stop for the owner', () => {
  const settings = () => readJudgeSettings(SETTINGS);
  const limits = { schema: 1 as const, ceiling_usd: 100, max_cost_per_call_usd: 0.06 };

  test('tiles x asks x cost per ask, plus the set once, plus failures at the worst case, against the ledger', () => {
    const r = rates(settings(), limits, 55);
    const p = project(1000, 5, r, 11.476928, limits);
    assert.equal(p.tiles_usd, 55.72);
    assert.equal(p.set_usd, 3.06);
    assert.equal(p.allowance_images, Math.ceil(0.05 * 1055));
    assert.equal(p.allowance_usd, 63.6);
    assert.equal(p.over, true);
    assert.equal(p.reservation_usd, 1266);
    assert.equal(p.reservation_fits, false);
    const small = project(10, 5, r, 11.476928, limits);
    assert.equal(small.over, false);
    assert.equal(small.reservation_fits, true, '65 images reserve USD 78, inside the headroom of USD 88.52');
    const three = project(1000, 3, r, 11.476928, limits);
    assert.equal(three.tiles_usd, Number((1000 * 3 * 0.055717 / 5).toFixed(2)));
  });

  test('the options carry real counts and costs: first tile, fewer asks, fewer members, one state per route', () => {
    const { list } = readTileList(LIST);
    const rows = optionRows(list, rates(settings(), limits, 55), 11.476928, limits);
    const by = (id: string) => rows.find((x) => x.option === id);
    assert.equal(by('all')?.tiles, 5);
    assert.equal(by('first-tile')?.tiles, 3);
    assert.equal(by('members=desktop')?.tiles, 4);
    assert.equal(by('members=mobile')?.tiles, 1);
    assert.equal(by('one-state-per-route')?.tiles, 5, '/home on desktop and on mobile are two members');
    assert.equal(by('first-tile+asks-3')?.asks, 3);
    assert.deepEqual(selectTiles(list.tiles, 'first-tile+members=desktop').map((t) => t.id), ['desktop-s1-0', 'desktop-s2-0']);
    assert.throws(() => selectTiles(list.tiles, 'asks-3'), /judge-settings\.yaml/);
    assert.throws(() => selectTiles(list.tiles, 'members=tablet'), /name members of the list/);
  });

  test('project prints the ledger total and the options and exits 5 over the ceiling; 0 within it', async () => {
    const lines: string[] = [];
    const big = join(BASE, 'ledger-big', 'spend-ledger.jsonl');
    mkdirSync(dirname(big), { recursive: true });
    // A ledger at USD 99: any session passes the ceiling.
    writeFileSync(big, `${JSON.stringify({ schema: 1, ts: '2026-12-04T00:00:00.000Z', session_id: 'x', phase: 'settled', story: 'calibration-run', kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 10, input_tokens: 2000, output_tokens: 300, usd: 99, estimated: false })}\n`, { mode: 0o600 });
    const deps = (host: string): FlayrDeps => ({ repoRoot: R, ledger: { host, repoRoot: R }, now: () => new Date('2026-12-04T20:00:00Z'), say: (l) => lines.push(l) });
    assert.equal(await flayrMain(['project', '--tile-list', LIST], deps(big)), EXIT.ceiling);
    const text = lines.join('\n');
    assert.match(text, /ledger total now: +USD 99\.000000/);
    assert.match(text, /OVER the ceiling/);
    assert.match(text, /\| first-tile \| first tile per state \| 3 \| 5 \|/);
    assert.match(text, /\| members=desktop \|/);
    assert.match(text, /\| one-state-per-route \|/);
    assert.match(text, /\+asks-3 \|/);
    assert.match(text, /stopped: the plan total would pass USD 100/);
    lines.length = 0;
    assert.equal(await flayrMain(['project', '--tile-list', LIST], deps(LEDGER)), EXIT.ok);
    assert.match(lines.join('\n'), /within the ceiling/);
    assert.equal(readFileSync(big, 'utf8').split('\n').filter(Boolean).length, 1, 'the projection writes no ledger line');
  });

  test('the owner-gate record: who, when, the wording, the option and the tile list hash; none over the ceiling', () => {
    const deps: FlayrDeps = { repoRoot: R, ledger: { host: LEDGER, repoRoot: R }, now: () => new Date('2026-12-04T20:00:00Z'), say: () => {} };
    const g = makeGate(LIST, { owner: 'the owner', saidAt: '2026-12-04', wording: 'Yes: send them.', option: 'all', recordedBy: 'orchestrator' }, deps);
    assert.deepEqual([g.owner, g.said_at, g.wording, g.option, g.tile_list_sha256, g.tiles], ['the owner', '2026-12-04', 'Yes: send them.', 'all', LIST_SHA, 5]);
    assert.throws(() => makeGate(LIST, { owner: 'o', saidAt: '2026-12-04', wording: 'yes', option: 'first-tile', recordedBy: 'x' }, deps), /\[gate-other-option\]/);
    assert.throws(() => makeGate(LIST, { owner: 'o', saidAt: 'today', wording: 'yes', option: 'all', recordedBy: 'x' }, deps), /said_at date/);
    assert.throws(() => makeGate(LIST, { owner: 'o', saidAt: '2026-12-04', wording: ' ', option: 'all', recordedBy: 'x' }, deps), /no wording/);
    assert.throws(() => checkGate(null, LIST_SHA, 5), /\[no-owner-gate\]/);
    assert.throws(() => checkGate(gateFor(LIST, { tile_list_sha256: 'e'.repeat(64) }), LIST_SHA, 5), /\[gate-other-list\]/);
    assert.ok(checkGate(GATE, LIST_SHA, 5));
  });
});

// ------------------------------------------------------------------------------------------ the tile mode of judge-session.ts

describe('flayr-judge-once: the tile mode of judge-session.ts', () => {
  test('parse: --tiles is tile mode; it needs the gate, the overlay, the set and its personas; tile flags are refused elsewhere', () => {
    const p = parseJudgeArgs(tileArgs());
    assert.equal(p.mode, 'tiles');
    assert.throws(() => parseJudgeArgs(tileArgs({ '--gate': null })), /--gate is required in tiles mode/);
    assert.throws(() => parseJudgeArgs(tileArgs({ '--index': LIST })), /--index is not taken in tiles mode/);
    assert.throws(() => parseJudgeArgs(['--set', SET, '--personas', PERSONA_D, '--simman', WT, '--rubric', RUBRIC, '--provider', 'google', '--key-ref', 'k', '--story', 's', '--session', 's', '--out', OUT, '--gate', GATE]), /--gate is not taken in set mode/);
    assert.throws(() => parseJudgeArgs(tileArgs({ '--rejudge-reason': 'x' })), /--rejudge-reason is taken with --resume/);
  });

  test('[owner gate] no gate, a gate for another list, a draft overlay, or an ineligible run: refused before the key and the ledger', async () => {
    const calls = resolverCalls();
    const lines = ledger().length;
    clearProbes();
    let r = await runner(tileArgs({ '--gate': join(SCRATCH, 'no-such-gate.json') }));
    assert.equal(r.status, EXIT.refused, r.stderr);
    assert.match(r.stderr, /refused \[no-owner-gate\]/);
    r = await runner(tileArgs({ '--gate': gateFor(LIST, { tile_list_sha256: 'f'.repeat(64) }) }));
    assert.match(r.stderr, /refused \[gate-other-list\]/);
    writeFileSync(OVERLAY, OVERLAY_TEXT('draft'));
    commit('draft overlay');
    r = await runner(tileArgs());
    assert.match(r.stderr, /refused \[overlay-draft\]/);
    writeFileSync(OVERLAY, OVERLAY_TEXT('confirmed'));
    r = await runner(tileArgs());
    assert.match(r.stderr, /refused \[overlay-not-committed\]/, 'an overlay changed since HEAD');
    commit('confirmed overlay');
    // A run whose snapshot no longer names the pin (the tile list's word is not taken).
    const { list } = readTileList(LIST);
    const g = join(list.runs[0]!.dir, 'graph.json');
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
    assert.equal(resolverCalls(), calls, 'no key was resolved');
    assert.equal(ledger().length, lines, 'no ledger line');
    assert.deepEqual(probes(), [], 'nothing was sent');
  });

  test('a tile session: the set first, then every tile as its member\'s persona; no route or URL reaches the child; kind tiles; one reservation', async () => {
    clearProbes();
    setControl({ scores: CAUGHT });
    const { r, dir, added } = await session(tileArgs());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled']);
    assert.ok(added.every((l) => l.kind === 'judge' && l.story === 'flayr-judge-once'));
    assert.equal(added[0]?.calls, (ENTRIES.length + 5) * 5 * 4, 'the reservation is the worst case of every image, as walk mode reserves');
    const ps = probes();
    assert.deepEqual(ps.map((p) => p.argv[1]), [...ENTRIES.map((e) => `images/${e.id}.png`), ...['desktop/desktop-s1-0.png', 'desktop/desktop-s1-1.png', 'desktop/desktop-s1-2.png', 'desktop/desktop-s2-0.png', 'mobile/mobile-m1-0.png']]);
    for (const p of ps.slice(ENTRIES.length)) {
      const v = (f: string) => p.argv[p.argv.indexOf(f) + 1];
      assert.deepEqual([v('--view'), v('--page-state')], ['flayr', 'signed-in']);
      const ctx = JSON.parse(v('--context') ?? '{}') as Record<string, unknown>;
      assert.deepEqual(Object.keys(ctx).sort(), ['scroll_stop', 'size']);
      const sent = JSON.stringify([p.argv, p.files]);
      for (const leak of ['/home', '/studio', 'tab=', PIN_URL, 'vercel', 'clerk', EMAIL, '?']) assert.ok(!sent.replace(/"--[a-z-]+"/g, '').includes(leak) || leak === '?' && !/\?[a-z]/.test(sent), `${leak} reached the child`);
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
    assert.deepEqual(rec.calibration_set.entries, ENTRIES.map((e) => e.id));
    assert.equal(rec.drift_precheck.inside_tolerance, true);
    assert.deepEqual(rec.reports.filter((x: string) => x.startsWith('tile-')).sort(), TILE_IDS.map((t) => `tile-${t}.json`).sort());
    // The drift guard on the finished folder (calibration-table.ts --recal) exits 0.
    const code = recalMain(dir, { set: SET, root: R }, () => {}, () => {});
    assert.equal(code, RECAL_EXIT.inside);
    // [kind tiles] the scorecard refuses it.
    assert.throws(() => readGradedSession(dir, readJudgeSettings(SETTINGS), join(R, REFERENCE_REL)), (e: Error) => e instanceof InputError && /kind string "tiles" in mode string "tiles", not a grade/.test(e.reason));
  });

  test('the model-version stop: a report from another model stops the session (exit 8), keeps nothing, and is not judged again', async () => {
    // Another model from the first report (not the calibrated one), and a change within the session.
    for (const [versions, rule] of [[['v2'], 'model-not-calibrated'], [['fake-model-1', 'fake-model-1', 'v2'], 'model-changed']] as const) {
      clearProbes();
      setControl({ scores: CAUGHT, versions });
      const { r, dir, added } = await session(tileArgs());
      assert.equal(r.status, EXIT.modelChanged, r.stderr);
      assert.match(r.stderr, new RegExp(`refused \\[${rule}\\]`));
      assert.deepEqual(added.map((l) => l.phase), ['reserved', 'settled'], 'no automatic re-judge');
      assert.deepEqual(readdirSync(dir).filter((f) => /^(judge-|tile-).*\.json$/.test(f)), [], 'no report is kept');
      assert.ok(probes().every((p) => (p.argv[1] ?? '').startsWith('images/')), 'the stop comes before any tile');
    }
    setControl({ scores: CAUGHT });
  });

  test('the drift guard before the first tile: a re-judged set outside the tolerance stops the session (exit 11) before any tile is sent', async () => {
    clearProbes();
    setControl({});
    const { r, dir } = await session(tileArgs());
    assert.equal(r.status, EXIT_DRIFT, r.stderr);
    assert.match(r.stderr, /refused \[drift-before-tiles\]: the re-judged calibration set is outside recal_tolerance \(5 status changes, at most 3\)/);
    assert.ok(probes().every((p) => (p.argv[1] ?? '').startsWith('images/')), 'no tile was sent');
    assert.equal(record(dir).stop_rule, 'drift-before-tiles');
    setControl({ scores: CAUGHT });
  });

  test('resumable: an interrupted session continues from the last judged tile without judging it again', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, delay_ms: 150 });
    const before = ledger().length;
    const run = runner(tileArgs());
    // Interrupt once the set and two tiles have been judged.
    for (let i = 0; i < 600 && probes().length < ENTRIES.length + 3; i++) await new Promise((res) => setTimeout(res, 50));
    run.child.kill('SIGTERM');
    const r1 = await run;
    assert.equal(r1.status, 128 + 15, r1.stderr);
    const first = sessionDir(ledger().slice(before).filter((l) => l.phase === 'settled').pop());
    const rec1 = record(first);
    assert.equal(rec1.interrupted, 'SIGTERM');
    const done = (rec1.reports as string[]).filter((x) => x.startsWith('tile-'));
    assert.ok(done.length >= 1 && done.length < 5, `some tiles judged (${done.length})`);
    clearProbes();
    setControl({ scores: CAUGHT });
    const { r, dir } = await session(tileArgs({}, ['--resume', first]));
    assert.equal(r.status, 0, r.stderr);
    const sent = probes().map((p) => p.argv[1] ?? '');
    assert.ok(sent.every((x) => !x.startsWith('images/')), 'the set is not judged again');
    for (const d of done) assert.ok(!sent.some((x) => x.endsWith(`${d.replace(/^tile-|\.json$/g, '')}.png`)), `${d} is not judged again`);
    const rec = record(dir);
    assert.equal(rec.tiles.resumed_from, first);
    assert.equal(rec.exit, 0);
    assert.deepEqual(rec.reports.filter((x: string) => x.startsWith('tile-')).sort(), TILE_IDS.map((t) => `tile-${t}.json`).sort());
    for (const d of done) assert.equal(sha(readFileSync(join(dir, d))), rec1.report_sha256[d], `${d} is carried byte for byte`);
    assert.equal(recalMain(dir, { set: SET, root: R }, () => {}, () => {}), RECAL_EXIT.inside);
  });

  test('a failed tile is judged again only with a recorded reason, and that run\'s spend is apart', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, fail: 'desktop/desktop-s2-0.png' });
    const a = await session(tileArgs());
    assert.equal(a.r.status, EXIT.failed, a.r.stderr);
    setControl({ scores: CAUGHT });
    clearProbes();
    // Without a reason nothing is left to judge: the failed tile stays failed.
    const b = await runner(tileArgs({}, ['--resume', a.dir]));
    assert.equal(b.status, EXIT.refused, b.stderr);
    assert.match(b.stderr, /refused \[nothing-to-judge\]/);
    assert.deepEqual(probes(), []);
    const c = await session(tileArgs({}, ['--resume', a.dir, '--rejudge-reason', 'judge failure: the child exited 3 with no report']));
    assert.equal(c.r.status, 0, c.r.stderr);
    assert.deepEqual(probes().map((p) => p.argv[1]), ['desktop/desktop-s2-0.png']);
    const rec = record(c.dir);
    assert.deepEqual(rec.tiles.rejudge, { reason: 'judge failure: the child exited 3 with no report', labels: ['tile-desktop-s2-0'] });
    assert.equal(c.added.length, 2, 'the re-judge has its own reservation and settlement');
  });
});

// ------------------------------------------------------------------------------------------ findings, record, report

describe('flayr-judge-once: findings, the record and the report', () => {
  test('the finding id: the findings.ts rule with a target; text, region and severity never change it', () => {
    const base = { target: 'flayr' as const, source: 'judge' as const, route: '/home', state_id: 's1', member: 'desktop', criterion: 'cleanliness', pin_commit: COMMIT, tile_sha256: 'a'.repeat(64) };
    const id = flayrFindingId(base);
    assert.match(id, /^f-[0-9a-f]{12}$/);
    assert.equal(flayrFindingId({ ...base }), id);
    assert.notEqual(flayrFindingId({ ...base, tile_sha256: 'b'.repeat(64) }), id);
    assert.notEqual(flayrFindingId({ ...base, member: 'mobile' }), id);
    const { list } = readTileList(LIST);
    const t = list.tiles[0]!;
    const bad = { counted_findings: [{ criterion: 'cleanliness', severity: 'major', asks: [0, 1, 2] }], findings: [{ ask: 0, criterion: 'cleanliness', severity: 'major', region: 'top', text: 'a‮b' }] };
    assert.throws(() => tileFindings(t, bad, list.root, COMMIT), /\[finding-characters\]/);
    const minor = { counted_findings: [{ criterion: 'cleanliness', severity: 'minor', asks: [0, 1, 2] }], findings: [] };
    assert.deepEqual(tileFindings(t, minor, list.root, COMMIT), []);
  });

  test('the report: findings by route and member with tile and source links, unjudged states, the pin, the spend and what the judge can tell', async () => {
    clearProbes();
    setControl({ scores: CAUGHT, counted: { 'desktop-s1-1.png': 'major', 'mobile-m1-0.png': 'blocker' } });
    const { r, dir } = await session(tileArgs());
    assert.equal(r.status, 0, r.stderr);
    assert.equal(recalMain(dir, { set: SET, root: R }, () => {}, () => {}), RECAL_EXIT.inside);
    const prep = join(BASE, 'prep.md');
    writeFileSync(prep, 'The pin runs on its own backend; the +clerk_test account was seeded with sample data on the stand-in tier.\n');
    const deps: FlayrDeps = { repoRoot: R, ledger: { host: LEDGER, repoRoot: R }, now: () => new Date('2026-12-04T21:00:00Z'), say: () => {} };
    assert.throws(() => writeReport({ session: dir, tileList: LIST, fullList: null, prep, docs: join(R, 'docs', 'ui-quality'), date: '2026-12-04' }, deps), /\[ariadne-record\]/);
    const docs = join(BASE, 'docs-runs');
    const w = writeReport({ session: dir, tileList: LIST, fullList: null, prep, docs, date: '2026-12-04' }, deps);
    const findings = (JSON.parse(readFileSync(w.findings, 'utf8')) as { target: string; findings: Record<string, any>[] });
    assert.equal(findings.target, 'flayr');
    assert.deepEqual(findings.findings.map((f) => [f.member, f.route, f.severity, f.tile_id]).sort(), [['desktop', '/home', 'major', 'desktop-s1-1'], ['mobile', '/home', 'blocker', 'mobile-m1-0']]);
    const rec = JSON.parse(readFileSync(w.record, 'utf8')) as Record<string, any>;
    assert.deepEqual(rec.metric, { name: 'ui_quality.flayr.images_judged', judged: 5, listed: 5, ratio: 1 });
    assert.equal(rec.drift_guard.recal_exit, 0);
    assert.equal(rec.pin.deploymentId, '8269934091');
    assert.ok(rec.spend.total_usd > 0);
    const md = readFileSync(w.report, 'utf8');
    assert.match(md, /\*\*detector of gross defects\*\*/);
    assert.match(md, /\*\*not a grader of moderate quality\*\*/);
    assert.match(md, /Routes are not ranked by score/);
    assert.match(md, /PR #4983/);
    assert.match(md, /seeded with sample data/);
    assert.match(md, /### `\/home`/);
    assert.match(md, /tile `\/pantheon\/scratch\/[^`]+desktop-s1-1\.png`; source `[^`]+s1\.webp`/);
    assert.match(md, /`mobile` `m2` `\/chat`: no image: the capture failed/);
    assert.match(md, /> text: Overlapping controls; see www`\.`example\.invalid/, 'quoted data cannot form an autolink');
    assert.match(md, /> region: top \\\| left \\\*x\\\*/);
    assert.ok(!md.includes(EMAIL));
    assert.ok(!existsSync(join(R, 'docs', 'ui-quality', 'findings.json')), 'no Ariadne findings file was written');
    setControl({ scores: CAUGHT });
  });

  test('the session command prints the projection first and stops over the ceiling before any call', async () => {
    const lines: string[] = [];
    const big = join(BASE, 'ledger-big2', 'spend-ledger.jsonl');
    mkdirSync(dirname(big), { recursive: true });
    writeFileSync(big, `${JSON.stringify({ schema: 1, ts: '2026-12-04T00:00:00.000Z', session_id: 'x', phase: 'settled', story: 'calibration-run', kind: 'calibration', provider: 'google', model: 'gemini-4-hydrogen', calls: 10, input_tokens: 2000, output_tokens: 300, usd: 99.5, estimated: false })}\n`, { mode: 0o600 });
    const calls = resolverCalls();
    const code = await flayrMain(['session', '--tile-list', LIST, '--gate', GATE, '--simman', WT, '--key-ref', 'stand-in', '--session', 'x', '--out', OUT], { repoRoot: R, ledger: { host: big, repoRoot: R }, now: () => new Date(), say: (l) => lines.push(l) });
    assert.equal(code, EXIT.ceiling);
    assert.match(lines.join('\n'), /ledger total now: +USD 99\.500000[\s\S]*stopped before any call/);
    assert.equal(resolverCalls(), calls);
    assert.equal(EXIT_RECAL, 12);
  });
});
