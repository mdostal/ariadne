// The capture runner of plan ui-quality-passes (story capture-route-views; owner of the capture index, C5).
// It stores every route view of a sandbox instance as images, once, read-only and with no key:
//
//   node --import tsx scripts/ui-quality/capture.ts --state <instance state.json> --simman <SimMan worktree> \
//     [--view <view id>]...
//
// Run it through scripts/env.sh. Without --view every manifest entry is captured; with it, only those views
// (the counts then cover those views). Captures need no key and make no model call: capture.ts never resolves
// a key (its resolver throws), and every child starts from an allowlisted environment (judge-session.ts
// runChild: PATH, HOME and TMPDIR inside the session folder, PLAYWRIGHT_BROWSERS_PATH), so GEMINI_API_KEY,
// GOOGLE_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, OPENAI_API_KEY and ANTHROPIC_API_KEY never reach SimMan, even
// when the caller holds them. The spend ledger is not touched.
//
// Refusals, in this order, before SimMan starts, a scenario is written or an index is touched (exit 1):
//   1. the instance (state.json, C6): schema 1; mode `look` and stub `deny-all` (an act or perf instance is
//      refused); data `fixture`; no REAL-DATA, TEST-SEED or BUILD-OVERRIDE marker in the instance and no
//      test_seed: true; seed_id equal to `git show HEAD:scenarios/ui-quality/seed.id` (never a working-tree
//      or a sandbox root's own seed.id); build_sha a 40-character SHA; then judge-session.ts checkState: the
//      instance under the sandbox root, content_sha256 equal to a fresh hash of home/ and runs/, base_url
//      http://127.0.0.1:<port>, and liveness (the pid alive and GET base_url 200). Only then is a URL of the
//      state file read [C6, SEC MAJ-2, review of sandbox-seed-freeze];
//   2. the pin (C7): `git show HEAD:scenarios/ui-quality/simman.pin`, and judge-session.ts checkWorktree: the
//      SimMan worktree under /pantheon/code/worktrees/simman/, no simman.config.* or .simmanrc.* file, HEAD
//      equal to the pin, nothing untracked or ignored but node_modules/, and the recorded lock hash equal to
//      package-lock.json's [SEC MOD-3];
//   3. the manifest (manifest.ts loadManifest, with the instance's seed-index.json for the cross-references,
//      whose invalid ones are printed) and the seed index (gen-scenarios.ts readSeedIndex; its seed_id must be
//      the committed one);
//   4. the capture root /pantheon/scratch/ariadne/ui-quality/captures/<build_sha>/: when its index.json exists,
//      it must read as C5 (exact keys) with build_sha, seed_id, simman_sha and manifest_sha256 equal to this
//      run's, and every file it lists must still hash to its sha256; and no file this run would store may
//      exist unlisted. Any difference: exit 1 and nothing changes.
// Then the scenarios are generated (gen-scenarios.ts) for the chosen entries whose kind has a URL in the state
// file: `base_url` for kind route, `viewer_url` for viewer, `guide_host_url` for guide. An entry whose URL is
// null is listed as skipped ('no URL in the state file'). A page state whose seed-index entry is
// `clock: restamped` is listed as skipped and never captured. They are written under <root>/scenarios/.
//
// The runs. One session folder <root>/sessions/<session id>/ (0700). `simman --help` must list --read-only,
// --allow-origin, --report, --build-id and --skip-verify. Then, for each scenario not yet in the index, one
// `node <worktree>/bin/simman` child, from an empty working directory of its own under the session folder:
//   run <scenario> --base-url <the kind's URL> --device <WxH[@scale][,touch] of the size> --captures <dir>
//       --json --read-only --allow-origin <origin>... --report <work>/report.json --build-id <pin> --skip-verify
// with --allow-origin exactly once per origin of base_url and of the non-null viewer_url, guide_url and
// guide_host_url [SEC MAJ-1]. A run is kept only when:
//   - it exits 0 and its stdout report reads flowPassed true;
//   - its run report (C5, simman-smoke.ts checkRunReport) holds exactly C5's keys at the top level and in each
//     step, names the pin as simman_sha, reads result pass, read_only true and skip_verify true, has no usage
//     (no model call was made), names the device, has three steps, and every step image is
//     report.json.steps/NN.png;
//   - every step's page_origin is an instance origin [SEC MAJ-1];
//   - 0.png is exactly the device's viewport in pixels, and full.png at least that each way (a page wider than
//     the viewport gives a wider full-page image: the horizontal overflow is part of what full.png shows);
//   - the page's text (a GET of the same path on the instance, at any status, markup stripped) holds none of
//     /home/, the OS user name, the host name, /pantheon/shared/ or a line of
//     scenarios/ui-quality/page-text-deny.txt [SEC MOD-9]. On a hit nothing of that page is stored and it is
//     listed as skipped with the reason.
// A run that exits non-zero, fails, times out, misses an image or has an image of the wrong size is listed as
// failed and the next scenario runs. A run report that does not read as above, a step on a foreign origin, a
// sandbox process holding a key variable, or a key value in any output stops the whole capture: nothing of it
// is stored and no index entry is written. Console messages, page errors and URLs in a report are page text:
// capture.ts never prints them; it lists an image whose report holds a console error, a page error or a failed
// request by its report path and step index only (check 8's evidence), without failing the run.
//
// Storing. After the last run, the instance's content_sha256 is checked again against a fresh hash and the
// SimMan worktree is checked again; only then are the kept runs moved into the capture root, never over an
// existing file (link, then unlink):
//   <root>/<view>/<page_state>/<size>/light/0.png        the viewport image at scroll stop 0 (kind viewport)
//   <root>/<view>/<page_state>/<size>/light/full.png     the full-page image (kind full, scroll_stop null)
//   <root>/<view>/<page_state>/<size>/light/report.json  the run report that made them, with report.json.steps/
// Then index.json (C5) is written last, to a temporary name and renamed: schema 1, build_sha, seed_id,
// content_sha256, simman_sha, captured_at, manifest_sha256, mode look, data fixture, sizes (each size used,
// resolved to width, height, scale and touch) and images ({path, sha256, kind, view, page_state, size,
// condition, scroll_stop}, sorted by path). A rerun for the same build, seed, SimMan SHA and manifest hash adds
// the images not yet listed and keeps every listed entry and file as it is (the index's other fields keep their
// first values; a restamped job file is never captured, so a later instance of the same seed serves the same
// captured pages).
//
// The count. capture.ts prints the number of images the index lists for the covered views (each file present
// and matching its sha256) and the number the manifest gives: for each covered entry with a URL, each page state
// that is not clock: restamped, each capture size, two images. Exit 0 only when they are equal and no run
// failed; a page state with no seed-index entry or a denied page counts as expected and so fails the run.
//
// Files: umask 077, so the capture root and every folder in it are 0700 and every file 0600 [SEC MIN-1]. The
// scratch root is /pantheon/scratch/ariadne/ui-quality; images are never committed.
// Exit codes (judge-session.ts EXIT): 0 every image stored · 1 refused · 2 usage · 4 a run failed or the counts
// differ · 6 a key value in output · 7 a sandbox process held a key · 128+n on signal n.
import { spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  checkState, checkWorktree, closeSession, EXIT, installSignalHandlers, openSession, PIN_REL, productionDeps, readChildJson,
  Refusal, runChild, SEED_REL, sha256, type Deps, type InstanceState, type Session,
} from './judge-session.ts';
import { newSessionId } from './ledger.ts';
import {
  loadManifest, REPO_ROOT as MANIFEST_REPO_ROOT, SIZES_PATH, VIEW_IDS, VIEWS_DIR, type Manifest, type Size, type ViewEntry, type ViewKind,
} from './manifest.ts';
import {
  checkCaptureSize, checkPageOrigins, checkRunReport, deniedIn, denyStrings, deviceSize, instanceOrigins, pageText, pngSize,
} from './simman-smoke.ts';
import {
  checkScenario, CONDITION, FULL_CAPTURE, FULL_FILE, GenError, generateScenarios, readSeedIndex, SCROLL_STOP, VIEWPORT_CAPTURE,
  VIEWPORT_FILE, writeScenarios, type PlannedCapture, type Skipped,
} from './gen-scenarios.ts';

export const STORY = 'capture-route-views';
/** The capture roots live here, under the scratch root: <scratch>/captures/<build_sha>/. */
export const CAPTURES_DIR = 'captures';
/** [C5] The capture index: exactly these keys, these image keys and these size keys. */
export const INDEX_KEYS = ['schema', 'build_sha', 'seed_id', 'content_sha256', 'simman_sha', 'captured_at', 'manifest_sha256', 'mode', 'data', 'sizes', 'images'] as const;
export const IMAGE_KEYS = ['path', 'sha256', 'kind', 'view', 'page_state', 'size', 'condition', 'scroll_stop'] as const;
export const SIZE_KEYS = ['width', 'height', 'scale', 'touch'] as const;
/** The flags every capture run carries; the pinned SimMan's usage text must list each. */
export const REQUIRED_FLAGS = ['--read-only', '--allow-origin', '--report', '--build-id', '--skip-verify'] as const;
/** Markers that make an instance unacceptable (sandbox header: a consumer refuses each). */
export const MARKERS = ['REAL-DATA', 'TEST-SEED', 'BUILD-OVERRIDE'] as const;
/** The run report's file name in each run's work folder, and so beside the images. */
export const REPORT_NAME = 'report.json';
/** Longest a single simman run may take. */
export const RUN_TIMEOUT_MS = 300_000;
/** Largest page body read for the page-text check. */
const MAX_PAGE_BYTES = 16 * 1024 * 1024;

export interface IndexImage {
  path: string; sha256: string; kind: 'viewport' | 'full'; view: string; page_state: string; size: string;
  condition: 'light' | 'dark'; scroll_stop: number | null;
}
export interface CaptureIndex {
  schema: 1; build_sha: string; seed_id: string; content_sha256: string; simman_sha: string; captured_at: string;
  manifest_sha256: string; mode: 'look'; data: 'fixture'; sizes: Record<string, Size>; images: IndexImage[];
}

/** A skipped page state (or page), as the summary lists it. `counted`: it stays in the expected count. */
export interface SkipLine { view: string; page_state: string; size: string | null; reason: string; counted: boolean }
/** A run that failed (listed; the next scenario runs). */
export interface FailLine { view: string; page_state: string; size: string; reason: string }
/** An image pair whose run report holds console errors, page errors or failed requests (cited by path and step only). */
export interface FlagLine { dir: string; report: string; steps: number[]; console_errors: number; page_errors: number; failed_requests: number }

export interface CaptureParams { state: string; simman: string; views: string[]; story: string }
export interface CaptureResult {
  code: number; root: string | null; index: string | null; expected: number; stored: number; added: number;
  skipped: SkipLine[]; failed: FailLine[]; flagged: FlagLine[]; record: Record<string, unknown>;
}

// ------------------------------------------------------------------------------------------ deps

/** The production deps: judge-session.ts's, with a resolver that refuses (capture never holds a key). */
export function productionCaptureDeps(): Deps {
  return {
    ...productionDeps(),
    resolver: () => {
      throw new Refusal('no-key', 'capture.ts never resolves a key');
    },
    say: (l) => process.stderr.write(`capture: ${l}\n`),
  };
}

// ------------------------------------------------------------------------------------------ small helpers

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSha40 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const isSha64 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const sameKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const got = Object.keys(o).sort();
  const want = [...keys].sort();
  return got.length === want.length && got.every((k, i) => k === want[i]);
};

/** A file of the repository as HEAD commits it, or null (never the working tree's copy). */
export function headFile(repoRoot: string, rel: string): string | null {
  const r = spawnSync('git', ['-C', repoRoot, 'show', `HEAD:${rel}`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' }, stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? r.stdout : null;
}

/** The committed seed id: the one line of `git show HEAD:scenarios/ui-quality/seed.id`. */
export function committedSeedAtHead(repoRoot: string): string {
  const t = headFile(repoRoot, SEED_REL);
  if (t === null) throw new Refusal('seed-id-not-committed', `HEAD commits no ${SEED_REL}`);
  if (!/^[0-9a-f]{64}\n?$/.test(t)) throw new Refusal('seed-id-invalid', `${SEED_REL} at HEAD is not one line of 64 hex characters`);
  return t.trim();
}

/** The pin (C7): the one line of `git show HEAD:scenarios/ui-quality/simman.pin`. */
export function pinAtHead(repoRoot: string): string {
  const t = headFile(repoRoot, PIN_REL);
  if (t === null) throw new Refusal('no-pin', `HEAD commits no ${PIN_REL}`);
  if (!/^[0-9a-f]{40}\n?$/.test(t)) throw new Refusal('bad-pin', `${PIN_REL} at HEAD is not one line, a 40-character SHA`);
  return t.trim();
}

/** The URL a manifest entry's kind is served from, per the state file (C6), or null. */
export function kindUrl(st: Pick<InstanceState, 'base_url' | 'viewer_url' | 'guide_host_url'>, kind: ViewKind): string | null {
  return kind === 'route' ? st.base_url : kind === 'viewer' ? st.viewer_url : st.guide_host_url;
}

/** The argv of one capture run (after `node <worktree>/bin/simman`). */
export function captureArgs(o: { scenario: string; baseUrl: string; device: string; captures: string; report: string; pin: string; origins: readonly string[] }): string[] {
  const a = ['run', o.scenario, '--base-url', o.baseUrl, '--device', o.device, '--captures', o.captures, '--json', '--read-only'];
  for (const origin of o.origins) a.push('--allow-origin', origin);
  a.push('--report', o.report, '--build-id', o.pin, '--skip-verify');
  return a;
}

/** A GET at any status: the status and the body (at most MAX_PAGE_BYTES). */
function getPage(url: string): Promise<{ status: number; body: string }> {
  return new Promise((res, rej) => {
    const req = request(url, { method: 'GET', timeout: 30_000 }, (r) => {
      const chunks: Buffer[] = [];
      let size = 0;
      r.on('data', (d: Buffer) => {
        size += d.length;
        if (size > MAX_PAGE_BYTES) {
          req.destroy(new Error('page too large'));
          return;
        }
        chunks.push(d);
      });
      r.on('end', () => res({ status: r.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      r.on('error', rej);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', rej);
    req.end();
  });
}

/** [SEC MOD-9] The deny strings the text of the page at `url` holds (read at any status, markup stripped). */
export async function pageTextHits(url: string, deny: readonly string[]): Promise<string[]> {
  const r = await getPage(url);
  return deniedIn(pageText(r.body), deny);
}

// ------------------------------------------------------------------------------------------ the instance

/**
 * [C6, SEC MAJ-2] The instance: mode look, stub deny-all, data fixture, no marker, the committed seed id at
 * HEAD, a build SHA; then checkState (root, content hash, base URL, liveness). Reads only.
 */
export async function checkInstance(stateFile: string, deps: Pick<Deps, 'repoRoot' | 'sandboxRoot'>): Promise<{ st: InstanceState; buildSha: string; seedId: string }> {
  let s: unknown;
  try {
    if (!lstatSync(stateFile).isFile()) throw new Error('not a file');
    s = JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    throw new Refusal('bad-state', `${stateFile} is not a readable state file`);
  }
  if (!isMap(s) || s.schema !== 1) throw new Refusal('bad-state', 'state.json is not schema 1');
  if (s.mode !== 'look') throw new Refusal('mode-not-look', `the instance's mode is ${JSON.stringify(s.mode)}, not "look"`);
  if (s.stub !== 'deny-all') throw new Refusal('stub-not-deny-all', 'the instance does not run the deny-all stub');
  if (s.data !== 'fixture') throw new Refusal('data-not-fixture', `the instance's data is ${JSON.stringify(s.data)}, not "fixture"`);
  const inst = typeof s.instance === 'string' ? s.instance : '';
  if (!isAbsolute(inst) || resolve(dirname(stateFile)) !== resolve(inst)) throw new Refusal('bad-state', 'state.json is not in the folder it names as its instance');
  for (const m of MARKERS) {
    if (existsSync(join(inst, m))) throw new Refusal('instance-marker', `${inst}/${m} exists; only a seeded fixture instance of a real build is captured`);
  }
  if (Object.hasOwn(s, 'test_seed') && s.test_seed !== false) throw new Refusal('instance-marker', 'state.json reads test_seed');
  const seedId = committedSeedAtHead(deps.repoRoot);
  if (s.seed_id !== seedId) throw new Refusal('seed-id-mismatch', `the instance's seed_id is not the one line of git show HEAD:${SEED_REL}`);
  if (!isSha40(s.build_sha)) throw new Refusal('no-build-sha', 'state.json names no 40-character build_sha');
  const st = await checkState(stateFile, deps);
  return { st, buildSha: s.build_sha, seedId };
}

// ------------------------------------------------------------------------------------------ the capture index

/** [C5] Reads a capture index: exactly C5's keys, schema 1, each image and size entry exact; else a Refusal. */
export function readCaptureIndex(file: string): CaptureIndex {
  const bad = (what: string): Refusal => new Refusal('bad-index', `${file}: ${what}`);
  let x: unknown;
  try {
    if (!lstatSync(file).isFile()) throw new Error('not a file');
    x = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw bad('not a readable capture index');
  }
  if (!isMap(x) || !sameKeys(x, INDEX_KEYS)) throw bad('does not hold exactly the keys of C5');
  if (x.schema !== 1) throw bad('unknown schema; this reader knows schema 1');
  if (!isSha40(x.build_sha) || !isSha40(x.simman_sha) || !isSha64(x.seed_id) || !isSha64(x.content_sha256) || !isSha64(x.manifest_sha256)) {
    throw bad('build_sha, simman_sha, seed_id, content_sha256 or manifest_sha256 is not a SHA');
  }
  if (x.mode !== 'look' || x.data !== 'fixture') throw bad('mode is not look or data is not fixture');
  if (typeof x.captured_at !== 'string' || Number.isNaN(Date.parse(x.captured_at))) throw bad('captured_at is not a time');
  if (!isMap(x.sizes)) throw bad('sizes is not a map');
  const sizes: Record<string, Size> = {};
  for (const [id, v] of Object.entries(x.sizes)) {
    if (!isMap(v) || !sameKeys(v, SIZE_KEYS) || !Number.isInteger(v.width) || !Number.isInteger(v.height) || typeof v.scale !== 'number' || typeof v.touch !== 'boolean') {
      throw bad(`sizes.${id} is not {width, height, scale, touch}`);
    }
    sizes[id] = { width: v.width as number, height: v.height as number, scale: v.scale, touch: v.touch };
  }
  if (!Array.isArray(x.images)) throw bad('images is not a list');
  const seen = new Set<string>();
  const images = x.images.map((im: unknown, i): IndexImage => {
    if (!isMap(im) || !sameKeys(im, IMAGE_KEYS)) throw bad(`images[${i}] does not hold exactly the keys of C5`);
    const { path, kind, view, page_state: ps, size, condition, scroll_stop: stop } = im;
    if (typeof path !== 'string' || typeof view !== 'string' || typeof ps !== 'string' || typeof size !== 'string' || !isSha64(im.sha256)) throw bad(`images[${i}] has a field of the wrong type`);
    if (kind !== 'viewport' && kind !== 'full') throw bad(`images[${i}].kind is not viewport or full`);
    if (condition !== 'light' && condition !== 'dark') throw bad(`images[${i}].condition is not light or dark`);
    if (kind === 'viewport' ? !(Number.isInteger(stop) && (stop as number) >= 0) : stop !== null) throw bad(`images[${i}].scroll_stop does not fit its kind`);
    if (!(size in sizes)) throw bad(`images[${i}].size is not in sizes`);
    const want = `${view}/${ps}/${size}/${condition}/${kind === 'viewport' ? `${stop as number}.png` : FULL_FILE}`;
    if (path !== want || path.split('/').some((p) => p === '' || p === '.' || p === '..')) throw bad(`images[${i}].path does not follow <view>/<page_state>/<size>/<condition>/<stop>.png`);
    if (seen.has(path)) throw bad(`images[${i}].path is listed twice`);
    seen.add(path);
    return { path, sha256: im.sha256 as string, kind, view, page_state: ps, size, condition, scroll_stop: stop as number | null };
  });
  return {
    schema: 1, build_sha: x.build_sha, seed_id: x.seed_id, content_sha256: x.content_sha256, simman_sha: x.simman_sha,
    captured_at: x.captured_at, manifest_sha256: x.manifest_sha256, mode: 'look', data: 'fixture', sizes, images,
  };
}

/** Writes the index last: to a temporary name (0600, never over a file), then renamed over index.json. */
export function writeCaptureIndex(root: string, index: CaptureIndex): string {
  const file = join(root, 'index.json');
  const tmp = join(root, `.index.json.tmp-${process.pid}`);
  writeFileSync(tmp, `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file);
  return file;
}

/** Index images whose file exists under `root` and hashes to its sha256. */
export function verifiedImages(root: string, images: readonly IndexImage[]): IndexImage[] {
  return images.filter((im) => {
    const f = join(root, im.path);
    try {
      return lstatSync(f).isFile() && sha256(readFileSync(f)) === im.sha256;
    } catch {
      return false;
    }
  });
}

// ------------------------------------------------------------------------------------------ one run

interface KeptRun { c: PlannedCapture; work: string; viewport: string; full: string; report: string; fullTaller: boolean }

/** A failure that ends one run only (the capture goes on); every other Refusal ends the capture. */
class RunFailed extends Error {}

/** Moves a file to `dest` without replacing anything there (link, then unlink), mode 0600. */
function placeFile(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
  linkSync(src, dest);
  unlinkSync(src);
  chmodSync(dest, 0o600);
}

/** Moves a report's .steps folder beside its report; nothing is replaced. Folder 0700, files 0600. */
function placeSteps(src: string, dest: string): void {
  if (!existsSync(src)) return;
  if (existsSync(dest)) throw new Refusal('file-exists', `${dest} exists`);
  renameSync(src, dest);
  chmodSync(dest, 0o700);
  for (const n of readdirSync(dest)) chmodSync(join(dest, n), 0o600);
}

/**
 * [C5, check 8] The steps of a checked run report that hold a console error, a page error or a failed request,
 * with counts. Only SimMan's own "<type>: " prefix of a console entry is read; no page text is returned.
 */
export function evidenceFlags(report: Record<string, unknown>): { steps: number[]; console_errors: number; page_errors: number; failed_requests: number } {
  const steps = Array.isArray(report.steps) ? (report.steps as Record<string, unknown>[]) : [];
  const out = { steps: [] as number[], console_errors: 0, page_errors: 0, failed_requests: 0 };
  steps.forEach((st, i) => {
    const ce = Array.isArray(st.console) ? st.console.filter((c) => typeof c === 'string' && c.startsWith('error: ')).length : 0;
    const pe = Array.isArray(st.page_errors) ? st.page_errors.length : 0;
    const fr = Array.isArray(st.failed_requests) ? st.failed_requests.length : 0;
    if (ce + pe + fr > 0) out.steps.push(i);
    out.console_errors += ce;
    out.page_errors += pe;
    out.failed_requests += fr;
  });
  return out;
}

/**
 * [C5] What capture.ts requires of a run report beyond checkRunReport: read_only and skip_verify true, no usage,
 * the run's device, three steps. Refused (the capture stops) otherwise; messages name a field, never a value.
 */
export function checkCaptureReport(report: Record<string, unknown>, device: string): void {
  const bad = (what: string): Refusal => new Refusal('bad-run-report', what, EXIT.failed);
  if (report.read_only !== true) throw bad('the field read_only of the run report is not true');
  if (report.skip_verify !== true) throw bad('the field skip_verify of the run report is not true');
  if (Object.hasOwn(report, 'usage')) throw bad('the run report has a usage field: a capture makes no model call');
  if (report.device !== device) throw bad('the field device of the run report is not the run\'s device');
  if (!Array.isArray(report.steps) || report.steps.length !== 3) throw bad('the run report does not have the scenario\'s three steps');
}

/**
 * [C5] A full-page image is at least the device's viewport in pixels each way: a page wider than the viewport
 * (horizontal overflow, which the unfixed UI has on phone) makes Playwright's full-page image wider too, so the
 * width is not required to equal the device's (simman-smoke.ts checkCaptureSize does require it). Null when it fits.
 */
export function fullSizeProblem(png: Buffer, device: string): string | null {
  const d = deviceSize(device);
  const got = pngSize(png);
  if (d === null || got === null) return `the capture ${FULL_FILE} or the device size cannot be read`;
  const w = Math.round(d.width * d.scale);
  const h = Math.round(d.height * d.scale);
  return got.width >= w && got.height >= h ? null : `the full capture ${FULL_FILE} is ${got.width}x${got.height}, smaller than the ${w}x${h} viewport`;
}

async function runOne(
  s: Session, c: PlannedCapture, n: number,
  o: { wt: string; root: string; pin: string; st: InstanceState; origins: string[]; deny: string[]; baseUrl: string },
): Promise<KeptRun | { skip: string }> {
  const label = `run-${String(n).padStart(3, '0')}`;
  const work = join(s.dir, label);
  mkdirSync(work, { mode: 0o700 });
  const captures = join(work, 'captures');
  const report = join(work, REPORT_NAME);
  const args = captureArgs({ scenario: join(o.root, c.scenario_file), baseUrl: o.baseUrl, device: c.device, captures, report, pin: o.pin, origins: o.origins });
  let run;
  try {
    run = await runChild(s, { label, worktree: o.wt, args, provider: null, keyRef: null, instance: o.st, timeoutMs: RUN_TIMEOUT_MS });
  } catch (e) {
    if (e instanceof Refusal && e.message.includes('[child-timeout]')) throw new RunFailed(`simman run took longer than ${RUN_TIMEOUT_MS / 1000} s`);
    throw e;
  }
  const out = readChildJson(s, run.stdout);
  const rep = readChildJson(s, report);
  if (rep === null) {
    if (run.code === 0) throw new Refusal('bad-run-report', 'simman run exited 0 and wrote no run report', EXIT.failed);
    throw new RunFailed(`simman run exited ${run.code ?? run.signal} and wrote no run report`);
  }
  try {
    checkRunReport(rep, o.pin, REPORT_NAME);
  } catch (e) {
    if (e instanceof Refusal && e.message.includes('[run-failed]')) throw new RunFailed('the field result of the run report is not pass');
    throw e;
  }
  checkCaptureReport(rep, c.device);
  checkPageOrigins(rep, o.origins, true);
  if (run.code !== 0 || out === null || out.flowPassed !== true) throw new RunFailed(`simman run exited ${run.code ?? run.signal}, or its report's flowPassed is not true`);
  const viewport = join(captures, `${VIEWPORT_CAPTURE}.png`);
  const full = join(captures, `${FULL_CAPTURE}.png`);
  for (const f of [viewport, full]) {
    let ok = false;
    try {
      ok = lstatSync(f).isFile();
    } catch {
      // missing
    }
    if (!ok) throw new RunFailed(`the capture ${basename(f)} was not written`);
  }
  const vbuf = readFileSync(viewport);
  const fbuf = readFileSync(full);
  try {
    checkCaptureSize(vbuf, 'viewport', c.device, VIEWPORT_CAPTURE);
  } catch (e) {
    throw new RunFailed((e as Error).message.replace(/^refused \[[^\]]*\]: /, ''));
  }
  const fullProblem = fullSizeProblem(fbuf, c.device);
  if (fullProblem !== null) throw new RunFailed(fullProblem);
  let hits: string[];
  try {
    hits = await pageTextHits(new URL(c.path, o.baseUrl).href, o.deny);
  } catch (e) {
    throw new RunFailed(`the page text could not be read (${(e as Error).message})`);
  }
  if (hits.length > 0) return { skip: `the page text holds ${hits.length} denied string(s) (SEC MOD-9); nothing of it is stored` };
  const vs = pngSize(vbuf);
  const fs = pngSize(fbuf);
  return { c, work, viewport, full, report, fullTaller: vs !== null && fs !== null && fs.height > vs.height };
}

// ------------------------------------------------------------------------------------------ the capture

/** The capture (the CLI's body). Never throws: returns an exit code and the summary. */
export async function runCapture(p: CaptureParams, deps: Deps): Promise<CaptureResult> {
  process.umask(0o077);
  const record: Record<string, unknown> = { schema: 1, story: p.story, state: p.state, views: p.views.length > 0 ? p.views : 'all' };
  const skipped: SkipLine[] = [];
  const failed: FailLine[] = [];
  const flagged: FlagLine[] = [];
  const result = (code: number, extra: Partial<CaptureResult> = {}): CaptureResult => ({
    code, root: null, index: null, expected: 0, stored: 0, added: 0, skipped, failed, flagged, record, ...extra,
  });
  let s: Session | null = null;
  try {
    // 1. the instance; only after its liveness check is a URL of the state file read
    const { st, buildSha, seedId } = await checkInstance(p.state, deps);
    record.instance = { build_sha: buildSha, seed_id: seedId, content_sha256: st.content_sha256, mode: 'look', data: 'fixture' };
    // 2. the pin and the SimMan worktree
    const pin = pinAtHead(deps.repoRoot);
    const wt = checkWorktree(p.simman, pin, deps, { lockHash: true });
    record.simman_sha = pin;
    // 3. the manifest and the seed index
    const seedIndexPath = join(st.instance, 'seed-index.json');
    const manifest: Manifest = loadManifest({
      // The loader's own paths, moved under deps.repoRoot (manifest.ts stays the only file that names them).
      viewsDir: join(deps.repoRoot, relative(MANIFEST_REPO_ROOT, VIEWS_DIR)),
      sizesPath: join(deps.repoRoot, relative(MANIFEST_REPO_ROOT, SIZES_PATH)),
      seedIndexPath,
    });
    const seedIndex = readSeedIndex(seedIndexPath);
    if (seedIndex.seed_id !== seedId) throw new Refusal('seed-id-mismatch', 'the instance\'s seed-index.json does not name the committed seed id');
    for (const r of manifest.report.filter((x) => x.status === 'invalid')) deps.say(`manifest cross-reference: ${r.view} ${r.kind} ${r.ref} is invalid (${r.reason ?? ''})`);
    for (const v of p.views) {
      if (!(VIEW_IDS as readonly string[]).includes(v)) throw new Refusal('usage', `--view ${v} is not a manifest view id`, EXIT.usage);
    }
    const chosen: ViewEntry[] = manifest.entries.filter((e) => p.views.length === 0 || p.views.includes(e.id));
    const withUrl: ViewEntry[] = [];
    for (const e of chosen) {
      if (kindUrl(st, e.kind) === null) {
        for (const ps of Object.keys(e.page_states)) skipped.push({ view: e.id, page_state: ps, size: null, reason: 'no URL in the state file', counted: false });
      } else {
        withUrl.push(e);
      }
    }
    const gen = generateScenarios({ entries: withUrl, sizes: manifest.sizes, seedIndex });
    for (const k of gen.skipped as Skipped[]) skipped.push({ view: k.view, page_state: k.page_state, size: null, reason: k.reason, counted: k.counted });
    const expectedKeys = new Set<string>();
    for (const c of gen.captures) {
      expectedKeys.add(`${c.dir}/${VIEWPORT_FILE}`);
      expectedKeys.add(`${c.dir}/${FULL_FILE}`);
    }
    const expected = expectedKeys.size + gen.skipped.filter((k) => k.counted).reduce((n, k) => n + 2 * k.sizes.length, 0);
    record.expected = expected;

    // 4. the capture root: an existing index must be this run's, and its files unchanged
    const root = join(deps.scratchRoot, CAPTURES_DIR, buildSha);
    const indexFile = join(root, 'index.json');
    let existing: CaptureIndex | null = null;
    if (existsSync(indexFile)) {
      existing = readCaptureIndex(indexFile);
      const differs = (['build_sha', 'seed_id', 'simman_sha', 'manifest_sha256'] as const).filter((k) => existing?.[k] !== { build_sha: buildSha, seed_id: seedId, simman_sha: pin, manifest_sha256: manifest.sha256 }[k]);
      if (differs.length > 0) throw new Refusal('index-mismatch', `the capture index at ${root} was made with another ${differs.join(', ')}; a capture root is add-only and is not changed`);
      const ok = verifiedImages(root, existing.images);
      if (ok.length !== existing.images.length) throw new Refusal('index-file-changed', `${existing.images.length - ok.length} file(s) the capture index lists are missing or no longer match their sha256`);
    }
    const listed = new Set((existing?.images ?? []).map((im) => im.path));
    const todo = gen.captures.filter((c) => !listed.has(`${c.dir}/${VIEWPORT_FILE}`) || !listed.has(`${c.dir}/${FULL_FILE}`));
    for (const c of todo) {
      for (const f of [VIEWPORT_FILE, FULL_FILE]) {
        const rel = `${c.dir}/${f}`;
        if (!listed.has(rel) && existsSync(join(root, rel))) {
          throw new Refusal('unlisted-file', `${rel} exists in the capture root but the index does not list it; nothing is stored over it`);
        }
      }
    }
    record.root = root;
    record.planned = gen.captures.length;
    record.todo = todo.length;
    deps.say(`instance ${st.base_url} (build ${buildSha.slice(0, 12)}, seed ${seedId.slice(0, 12)}, content ${st.content_sha256.slice(0, 12)}); SimMan ${pin.slice(0, 12)}`);
    deps.say(`${gen.captures.length} scenario(s) for ${withUrl.length} view(s); ${gen.captures.length - todo.length} already listed; ${todo.length} to run`);

    // the scenarios, under the root
    mkdirSync(root, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
    for (const c of todo) checkScenario(c.scenario);
    writeScenarios(root, todo);

    if (todo.length > 0) {
      s = openSession(deps, root, 'capture', p.story, newSessionId(p.story));
      record.session = basename(s.dir);
      const help = await runChild(s, { label: 'usage', worktree: wt, args: ['--help'], provider: null, keyRef: null, instance: st, timeoutMs: 60_000 });
      const usage = readFileSync(help.stdout, 'utf8');
      const missing = REQUIRED_FLAGS.filter((f) => !new RegExp(`${f}\\b`).test(usage));
      if (missing.length > 0) throw new Refusal('simman-flags-missing', `the pinned SimMan's usage lacks ${missing.join(', ')}`);
      const origins = instanceOrigins(st);
      const deny = denyStrings(deps.repoRoot);
      record.origins = origins.length;
      const kept: KeptRun[] = [];
      let n = 0;
      for (const c of todo) {
        n++;
        const baseUrl = kindUrl(st, c.kind) as string;
        try {
          const r = await runOne(s, c, n, { wt, root, pin, st, origins, deny, baseUrl });
          if ('skip' in r) skipped.push({ view: c.view, page_state: c.page_state, size: c.size, reason: r.skip, counted: true });
          else kept.push(r);
        } catch (e) {
          if (!(e instanceof RunFailed)) throw e;
          failed.push({ view: c.view, page_state: c.page_state, size: c.size, reason: e.message });
          deps.say(`run ${n}/${todo.length} ${c.dir} failed: ${e.message}`);
          continue;
        }
        if (n % 10 === 0 || n === todo.length) deps.say(`run ${n}/${todo.length} done (${kept.length} kept, ${failed.length} failed)`);
      }

      // after the last run: the instance unchanged, the worktree unchanged
      await checkState(p.state, deps, false);
      checkWorktree(wt, pin, deps, { lockHash: true });

      // store, never over a file
      const added: IndexImage[] = [];
      for (const k of kept) {
        const rep = readChildJson(s, k.report) as Record<string, unknown>;
        const fl = evidenceFlags(rep);
        const vRel = `${k.c.dir}/${VIEWPORT_FILE}`;
        const fRel = `${k.c.dir}/${FULL_FILE}`;
        for (const [src, rel, kind] of [[k.viewport, vRel, 'viewport'], [k.full, fRel, 'full']] as const) {
          if (listed.has(rel)) continue;
          placeFile(src, join(root, rel));
          added.push({
            path: rel, sha256: sha256(readFileSync(join(root, rel))), kind, view: k.c.view, page_state: k.c.page_state, size: k.c.size,
            condition: CONDITION, scroll_stop: kind === 'viewport' ? SCROLL_STOP : null,
          });
        }
        const repDest = join(root, k.c.dir, REPORT_NAME);
        if (!existsSync(repDest) && !existsSync(`${repDest}.steps`)) {
          placeFile(k.report, repDest);
          placeSteps(`${k.report}.steps`, `${repDest}.steps`);
        }
        if (fl.steps.length > 0) flagged.push({ dir: k.c.dir, report: relative(root, repDest), ...fl });
      }
      record.full_taller_than_viewport = kept.filter((k) => k.fullTaller).length;
      record.kept = kept.length;

      // the index, last
      if (added.length > 0) {
        const sizes: Record<string, Size> = { ...(existing?.sizes ?? {}) };
        for (const im of added) sizes[im.size] = { ...(manifest.sizes[im.size] as Size) };
        const index: CaptureIndex = {
          schema: 1, build_sha: buildSha, seed_id: seedId, content_sha256: existing?.content_sha256 ?? st.content_sha256, simman_sha: pin,
          captured_at: existing?.captured_at ?? new Date().toISOString(), manifest_sha256: manifest.sha256, mode: 'look', data: 'fixture',
          sizes: Object.fromEntries(Object.entries(sizes).sort(([a], [b]) => (a < b ? -1 : 1))),
          images: [...(existing?.images ?? []), ...added].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
        };
        writeCaptureIndex(root, index);
      }
      record.added = added.length;
    }

    // the count
    const final = existsSync(indexFile) ? readCaptureIndex(indexFile) : null;
    const stored = final === null ? 0 : verifiedImages(root, final.images).filter((im) => expectedKeys.has(im.path)).length;
    record.stored = stored;
    record.skipped = skipped;
    record.failed = failed;
    record.flagged = flagged;
    deps.say(`images: ${stored} stored, ${expected} from the manifest${p.views.length > 0 ? ` (views ${p.views.join(', ')})` : ''}`);
    for (const k of skipped) deps.say(`skipped: ${k.view} ${k.page_state}${k.size ? ` ${k.size}` : ''}: ${k.reason}`);
    for (const f of failed) deps.say(`failed: ${f.view} ${f.page_state} ${f.size}: ${f.reason}`);
    for (const f of flagged) deps.say(`evidence: ${f.dir}: ${f.report} steps ${f.steps.join(',')} (console errors ${f.console_errors}, page errors ${f.page_errors}, failed requests ${f.failed_requests})`);
    if (s) writeFileSync(join(s.dir, 'capture.json'), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    const code = stored === expected && failed.length === 0 ? EXIT.ok : EXIT.failed;
    if (code !== EXIT.ok) deps.say(`the counts differ or a run failed: ${stored} stored of ${expected}`);
    return result(code, { root, index: final === null ? null : indexFile, expected, stored, added: Number(record.added ?? 0) });
  } catch (e) {
    const code = e instanceof Refusal ? e.code : e instanceof GenError ? EXIT.refused : EXIT.failed;
    const msg = e instanceof Refusal || e instanceof GenError ? e.message : `failed: ${(e as Error).message}`;
    deps.say(msg);
    record.failure = msg;
    return result(code);
  } finally {
    if (s) closeSession(s);
  }
}

// ------------------------------------------------------------------------------------------ CLI

export const USAGE = 'usage: capture.ts --state <instance state.json> --simman <SimMan worktree> [--view <view id>]...';

export function parseCaptureArgs(argv: readonly string[]): CaptureParams {
  const { values, positionals } = parseArgs({
    args: [...argv].filter((a) => a !== '--'),
    allowPositionals: true,
    options: { state: { type: 'string' }, simman: { type: 'string' }, view: { type: 'string', multiple: true } },
  });
  if (positionals.length > 0 || !values.state || !values.simman) throw new Error(USAGE);
  return { state: resolve(values.state), simman: resolve(values.simman), views: values.view ?? [], story: STORY };
}

export async function main(argv: readonly string[], deps: Deps = productionCaptureDeps()): Promise<number> {
  process.umask(0o077);
  installSignalHandlers();
  let p: CaptureParams;
  try {
    p = parseCaptureArgs(argv);
  } catch (e) {
    deps.say((e as Error).message);
    return EXIT.usage;
  }
  const r = await runCapture(p, deps);
  if (r.index !== null) process.stdout.write(`${r.index}\n`);
  return r.code;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), () => process.exit(EXIT.failed));
}
