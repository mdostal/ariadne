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
//   1. the instance, through the one instance check (instance.ts checkInstance, which judge-session.ts and
//      simman-smoke.ts use too): mode `look` and the deny-all stub (an act or perf instance is refused), data
//      `fixture`, no REAL-DATA, TEST-SEED or BUILD-OVERRIDE marker and no test_seed: true, seed_id equal to
//      `git show HEAD:scenarios/ui-quality/seed.id` (never a working-tree or a sandbox root's own seed.id), a
//      40-character build_sha, the instance's seed-index.json byte for byte the committed one, content_sha256
//      equal to a fresh hash of home/ and runs/, the instance under the sandbox root, base_url
//      http://127.0.0.1:<port>, and liveness (the pid alive and GET base_url 200). Only then is a URL of the
//      state file read [C6, SEC MAJ-2, review of sandbox-seed-freeze];
//   2. the pin (C7): `git show HEAD:scenarios/ui-quality/simman.pin`, and judge-session.ts checkWorktree: the
//      SimMan worktree under /pantheon/code/worktrees/simman/, no simman.config.* or .simmanrc.* file, HEAD
//      equal to the pin, nothing untracked or ignored but node_modules/, and the recorded lock hash equal to
//      package-lock.json's [SEC MOD-3];
//   3. the manifest (manifest.ts loadManifest, with the instance's seed-index.json for the cross-references,
//      whose invalid ones are printed) and the seed index (gen-scenarios.ts readSeedIndex);
//   4. the capture root /pantheon/scratch/ariadne/ui-quality/captures/<build_sha>/: when its index.json exists,
//      it must read as C5 (instance.ts readCaptureIndex) with build_sha, seed_id, simman_sha and manifest_sha256
//      equal to this run's; the instance must be the same data: its stable content hash (content_sha256 with the
//      restamped job files left out, the same on every instance of one seed) equal to the index's
//      stable_content_sha256, or, for an index made before that field, its content_sha256 equal to the index's;
//      the index's goto_queries (an index without them reads as {}) equal to gen-scenarios.ts DENSITY_QUERY; every file it lists must
//      still hash to its sha256; and no file this run would store may exist unlisted. Any difference: exit 1 and
//      nothing changes.
// Then the scenarios are generated (gen-scenarios.ts) for the chosen entries whose kind has a URL in the state
// file: `base_url` for kind route, `viewer_url` for viewer, `guide_host_url` for guide. An entry whose URL is
// null is listed as skipped ('no URL in the state file'). A page state whose seed-index entry is
// `clock: restamped` is listed as skipped and never captured. Every generated scenario is written under
// <root>/scenarios/, those of listed images too: a file there with other text (a changed query, say) refuses the
// run before anything runs.
//
// The runs. One session folder <scratch>/capture-sessions/<build_sha>/sessions/<session id>/ (0700), outside the
// capture root. `simman --help` must list --read-only, --allow-origin, --report, --build-id and --skip-verify.
// Then, for each scenario not yet in the index, one `node <worktree>/bin/simman` child, from an empty working
// directory of its own under the session folder:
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
//   - at a touch size, the look's images (full/0.png to full/11.png) are each exactly the device's viewport and
//     stitch.ts joins them into full.png with the scroll positions of the stdout report, every row of the page
//     covered (VQM-08: a full-page screenshot drops touch emulation in Chromium and shows the mouse layout; a
//     viewport screenshot keeps it). A stitched full.png is the viewport's width: horizontal overflow is not in it;
//   - 0.png is exactly the device's viewport in pixels, and full.png at least that each way (a page wider than
//     the viewport gives a wider full-page image at a mouse size: the horizontal overflow is part of what it shows);
//   - the page's text holds no deny string and no key shape (simman-smoke.ts pageDenyHits: the server's HTML of
//     the same path on the instance, at any status; scripts and comments dropped; tags removed as '' and as ' ';
//     shown attributes and style text read too, style text also with its CSS escapes decoded; entities decoded and
//     invisible characters removed; every data:image/svg+xml URL decoded and read as HTML by the same rule). The deny
//     strings are /home/, the OS user name, the host name, /pantheon/shared/ and the lines of
//     scenarios/ui-quality/page-text-deny.txt [SEC MOD-9]. Text a page fetches after it loads is not checked; the
//     index says so (page_text_check);
//   - the run report's console messages, page errors and request URLs hold no deny string or key shape
//     (simman-smoke.ts textDenyHits) [review finding 5].
// On a deny hit nothing of the page is kept and it is listed as skipped with the reason. A run that exits
// non-zero, fails, times out, misses an image or has an image of the wrong size is listed as failed and the next
// scenario runs. Either way the run's work folder (its captures, report and step images) is deleted at once; a
// denied run's logs go too. A run report that does not read as above, a step on a foreign origin, a sandbox process
// holding a key variable, or a key value in any output stops the whole capture: every run's work folder is
// deleted, nothing of it is stored and no index entry is written. capture.ts never prints a report's page text; it
// lists an image whose report holds a console error, a page error or a failed request by its report path and step
// index only (check 8's evidence), without failing the run. No run report is ever sent to a model.
//
// Storing. After the last run, the instance is checked again by the one instance check (without liveness), its
// content_sha256 must be the one it had before the first run, and the SimMan worktree is checked again; only then
// are the kept runs moved into the capture root, never over an existing file (link, then unlink):
//   <root>/<view>/<page_state>/<size>/light/0.png        the viewport image at scroll stop 0 (kind viewport)
//   <root>/<view>/<page_state>/<size>/light/full.png     the full-page image (kind full, scroll_stop null); at a
//                                                         touch size stitched from viewport images (see above)
//   <root>/<view>/<page_state>/<size>/light/report.json  the run report that made them, with report.json.steps/
// and every run work folder left in the session folder is deleted. Then index.json (C5) is written last, to a
// temporary name and renamed: schema 1, build_sha, seed_id, content_sha256, simman_sha, captured_at,
// manifest_sha256, mode look, data fixture, sizes (each size used, resolved to width, height, scale and touch),
// images ({path, sha256, kind, view, page_state, size, condition, scroll_stop}, sorted by path), and the optional
// stable_content_sha256, goto_queries and page_text_check. A rerun adds the images not yet listed and keeps every
// listed entry and file as it is; the index's other fields keep their first values (an optional field missing from
// an older index is filled in).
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
import {
  chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  checkWorktree, closeSession, installSignalHandlers, openSession, productionDeps, readChildJson, runChild, type Deps, type Session,
} from './judge-session.ts';
import {
  checkInstance, EXIT, IMAGE_KEYS, INDEX_KEYS, INDEX_OPTIONAL_KEYS, pinAtHead, readCaptureIndex, Refusal, sha256, verifiedImages,
  type CaptureIndex, type IndexImage, type IndexSize, type InstanceState,
} from './instance.ts';
import { newSessionId } from './ledger.ts';
import {
  loadManifest, REPO_ROOT as MANIFEST_REPO_ROOT, SIZES_PATH, VIEW_IDS, VIEWS_DIR, type Manifest, type ViewEntry, type ViewKind,
} from './manifest.ts';
import {
  checkCaptureSize, checkPageOrigins, checkRunReport, denyStrings, deviceSize, instanceOrigins, pageDenyHits, pngSize, textDenyHits,
} from './simman-smoke.ts';
import {
  checkScenario, CONDITION, DENSITY_QUERY, FULL_CAPTURE, FULL_FILE, FULL_LOOK_STOPS, fullIsLook, GenError, generateScenarios, readSeedIndex,
  SCROLL_STOP, VIEWPORT_CAPTURE, VIEWPORT_FILE, writeScenarios, type PlannedCapture, type Skipped,
} from './gen-scenarios.ts';
import { lookStops, StitchError, stitchFullPage } from './stitch.ts';

// The C5 index reader lives in instance.ts (one reader for every consumer); its names are re-exported here.
export { IMAGE_KEYS, INDEX_KEYS, INDEX_OPTIONAL_KEYS, readCaptureIndex, verifiedImages, type CaptureIndex, type IndexImage };

export const STORY = 'capture-route-views';
/** The capture roots live here, under the scratch root: <scratch>/captures/<build_sha>/. */
export const CAPTURES_DIR = 'captures';
/** The run sessions live here, outside every capture root: <scratch>/capture-sessions/<build_sha>/sessions/<id>/. */
export const SESSIONS_DIR = 'capture-sessions';
/** What the deny rule read, recorded in the index (page_text_check). */
export const PAGE_TEXT_CHECK = 'the server HTML of each page at its goto path, at any status (simman-smoke.ts pageDenyHits), and the run report text; text a page fetches after it loads is not checked';
/** The flags every capture run carries; the pinned SimMan's usage text must list each. */
export const REQUIRED_FLAGS = ['--read-only', '--allow-origin', '--report', '--build-id', '--skip-verify'] as const;
/** The run report's file name in each run's work folder, and so beside the images. */
export const REPORT_NAME = 'report.json';
/** Longest a single simman run may take. */
export const RUN_TIMEOUT_MS = 300_000;
/** Largest page body read for the page-text check. */
const MAX_PAGE_BYTES = 16 * 1024 * 1024;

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

/** [SEC MOD-9] The deny hits of the page at `url` (read at any status; simman-smoke.ts pageDenyHits). */
export async function pageTextHits(url: string, deny: readonly string[]): Promise<string[]> {
  const r = await getPage(url);
  return pageDenyHits(r.body, deny);
}

/**
 * [review finding 5] The deny hits of a run report's page-controlled text: every step's console messages, page
 * errors, and failed and blocked request URLs and errors. The hits name a deny string or a key shape, never the text.
 */
export function reportTextHits(report: Record<string, unknown>, deny: readonly string[]): string[] {
  const texts: string[] = [];
  const steps = Array.isArray(report.steps) ? report.steps : [];
  for (const st of steps) {
    if (st === null || typeof st !== 'object') continue;
    const s = st as Record<string, unknown>;
    for (const k of ['console', 'page_errors']) if (Array.isArray(s[k])) for (const t of s[k] as unknown[]) texts.push(String(t));
    for (const k of ['failed_requests', 'blocked']) {
      if (!Array.isArray(s[k])) continue;
      for (const r of s[k] as unknown[]) if (r !== null && typeof r === 'object') for (const v of Object.values(r)) texts.push(String(v));
    }
  }
  const hits = new Set<string>();
  for (const t of texts) for (const h of textDenyHits(t, deny)) hits.add(h);
  return [...hits];
}

/** The capture root of a build, and the folder its run sessions go to (outside the root). */
export function rootsOf(scratchRoot: string, buildSha: string): { root: string; sessions: string } {
  return { root: join(scratchRoot, CAPTURES_DIR, buildSha), sessions: join(scratchRoot, SESSIONS_DIR, buildSha) };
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

/** Deletes a run's work folder (captures, report, step images) and, with `logs`, its stdout and stderr too. */
function dropRun(s: Session, label: string, logs: boolean): void {
  rmSync(join(s.dir, label), { recursive: true, force: true });
  if (logs) for (const f of [`${label}.stdout`, `${label}.stderr`]) rmSync(join(s.dir, f), { force: true });
}

/** Deletes every run work folder of a session (its images); logs, cwd folders and capture.json stay. */
function dropAllRuns(s: Session): void {
  for (const n of readdirSync(s.dir)) if (/^run-\d+$/.test(n)) rmSync(join(s.dir, n), { recursive: true, force: true });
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

/**
 * [VQM-08] At a touch size the scenario's third step is a look: <captures>/full/0.png to <n - 1>.png, one viewport
 * image per FULL_LOOK_STOPS stop, with the scroll positions in the stdout report's third step. Each must be a
 * file of exactly the device's viewport; they are stitched (stitch.ts) into <captures>/full.png, which must not
 * exist yet. Any problem fails the run only.
 */
export function stitchLook(captures: string, out: Record<string, unknown> | null, device: string): void {
  const d = deviceSize(device);
  if (d === null) throw new RunFailed('the device size cannot be read');
  const steps = out !== null && Array.isArray(out.steps) ? (out.steps as unknown[]) : [];
  const shots: Buffer[] = [];
  try {
    const stops = lookStops(steps[2], FULL_LOOK_STOPS.length);
    for (let k = 0; k < FULL_LOOK_STOPS.length; k++) {
      const f = join(captures, FULL_CAPTURE, `${k}.png`);
      let ok = false;
      try {
        ok = lstatSync(f).isFile();
      } catch {
        // missing
      }
      if (!ok) throw new RunFailed(`the look image ${FULL_CAPTURE}/${k}.png was not written`);
      const buf = readFileSync(f);
      checkCaptureSize(buf, 'viewport', device, `${FULL_CAPTURE}/${k}`);
      shots.push(buf);
    }
    writeFileSync(join(captures, FULL_FILE), stitchFullPage(shots, stops, d.scale), { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if (e instanceof RunFailed) throw e;
    if (e instanceof StitchError || e instanceof Refusal) throw new RunFailed(`the full page could not be stitched: ${(e as Error).message.replace(/^refused \[[^\]]*\]: /, '')}`);
    throw new RunFailed(`the full page could not be stitched (${(e as NodeJS.ErrnoException).code ?? 'error'})`);
  }
}

async function runOne(
  s: Session, c: PlannedCapture, label: string,
  o: { wt: string; root: string; pin: string; st: InstanceState; origins: string[]; deny: string[]; baseUrl: string },
): Promise<KeptRun | { skip: string }> {
  const work = join(s.dir, label);
  mkdirSync(work, { mode: 0o700 });
  const captures = join(work, 'captures');
  const report = join(work, REPORT_NAME);
  const args = captureArgs({ scenario: join(o.root, c.scenario_file), baseUrl: o.baseUrl, device: c.device, captures, report, pin: o.pin, origins: o.origins });
  let run;
  try {
    run = await runChild(s, { label, worktree: o.wt, args, provider: null, keyRef: null, instance: o.st, timeoutMs: RUN_TIMEOUT_MS });
  } catch (e) {
    if (e instanceof Refusal && e.rule === 'child-timeout') throw new RunFailed(`simman run took longer than ${RUN_TIMEOUT_MS / 1000} s`);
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
    if (e instanceof Refusal && e.rule === 'run-failed') throw new RunFailed('the field result of the run report is not pass');
    throw e;
  }
  checkCaptureReport(rep, c.device);
  checkPageOrigins(rep, o.origins, true);
  if (run.code !== 0 || out === null || out.flowPassed !== true) throw new RunFailed(`simman run exited ${run.code ?? run.signal}, or its report's flowPassed is not true`);
  const viewport = join(captures, `${VIEWPORT_CAPTURE}.png`);
  const full = join(captures, `${FULL_CAPTURE}.png`);
  if (fullIsLook(c.scenario)) stitchLook(captures, out, c.device);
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
  const reportHits = reportTextHits(rep, o.deny);
  if (reportHits.length > 0) return { skip: `the run report's evidence text holds ${reportHits.length} denied string(s) or key shape(s); nothing of it is stored` };
  let hits: string[];
  try {
    hits = await pageTextHits(new URL(c.path, o.baseUrl).href, o.deny);
  } catch (e) {
    throw new RunFailed(`the page text could not be read (${(e as Error).message})`);
  }
  if (hits.length > 0) return { skip: `the page text holds ${hits.length} denied string(s) or key shape(s) (SEC MOD-9); nothing of it is stored` };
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
    // 1. the instance (the one instance check); only after its liveness check is a URL of the state file read
    const ci = await checkInstance(p.state, deps, { modes: ['look'] });
    const { st, buildSha, seedId } = ci;
    record.instance = { build_sha: buildSha, seed_id: seedId, content_sha256: st.content_sha256, stable_content_sha256: ci.stableContentSha256, base_url: st.base_url, mode: 'look', data: 'fixture' };
    // 2. the pin and the SimMan worktree
    const pin = pinAtHead(deps.repoRoot);
    const wt = checkWorktree(p.simman, pin, deps, { lockHash: true });
    record.simman_sha = pin;
    // 3. the manifest and the seed index
    const manifest: Manifest = loadManifest({
      // The loader's own paths, moved under deps.repoRoot (manifest.ts stays the only file that names them).
      viewsDir: join(deps.repoRoot, relative(MANIFEST_REPO_ROOT, VIEWS_DIR)),
      sizesPath: join(deps.repoRoot, relative(MANIFEST_REPO_ROOT, SIZES_PATH)),
      seedIndexPath: ci.seedIndexPath,
    });
    const seedIndex = readSeedIndex(ci.seedIndexPath);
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

    // 4. the capture root: an existing index must be this run's, of the same data, and its files unchanged
    const { root, sessions } = rootsOf(deps.scratchRoot, buildSha);
    const indexFile = join(root, 'index.json');
    let existing: CaptureIndex | null = null;
    if (existsSync(indexFile)) {
      existing = readCaptureIndex(indexFile);
      const want = { build_sha: buildSha, seed_id: seedId, simman_sha: pin, manifest_sha256: manifest.sha256 };
      const differs = (['build_sha', 'seed_id', 'simman_sha', 'manifest_sha256'] as const).filter((k) => existing?.[k] !== want[k]);
      if (differs.length > 0) throw new Refusal('index-mismatch', `the capture index at ${root} was made with another ${differs.join(', ')}; a capture root is add-only and is not changed`);
      // [review finding 3] the same data: the stable hash when the index has one, else the same instance's full hash
      if (existing.stable_content_sha256 !== undefined ? existing.stable_content_sha256 !== ci.stableContentSha256 : existing.content_sha256 !== st.content_sha256) {
        throw new Refusal('index-mismatch', `the capture index at ${root} was made from other instance data (stable_content_sha256, or content_sha256 for an index without it)`);
      }
      // [review finding 6] the same goto queries; an index without the field reads as {} (review round 2, finding 10)
      if (JSON.stringify(sortedMap(existing.goto_queries ?? {})) !== JSON.stringify(sortedMap(DENSITY_QUERY))) {
        throw new Refusal('index-mismatch', `the capture index at ${root} was made with other goto_queries`);
      }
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
    deps.say(`instance ${st.base_url} (build ${buildSha.slice(0, 12)}, seed ${seedId.slice(0, 12)}, content ${st.content_sha256.slice(0, 12)}, stable ${ci.stableContentSha256.slice(0, 12)}); SimMan ${pin.slice(0, 12)}`);
    deps.say(`${gen.captures.length} scenario(s) for ${withUrl.length} view(s); ${gen.captures.length - todo.length} already listed; ${todo.length} to run`);

    // the scenarios, under the root: every one, so a listed image's scenario that would now differ refuses the run
    for (const c of gen.captures) checkScenario(c.scenario);
    if (existsSync(root)) writeScenarios(root, gen.captures.filter((c) => existsSync(join(root, c.scenario_file))));
    mkdirSync(root, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
    writeScenarios(root, gen.captures);

    if (todo.length > 0) {
      mkdirSync(sessions, { recursive: true, mode: 0o700 });
      s = openSession(deps, sessions, 'capture', p.story, newSessionId(p.story));
      record.session = s.dir;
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
        const label = `run-${String(n).padStart(3, '0')}`;
        const baseUrl = kindUrl(st, c.kind) as string;
        try {
          const r = await runOne(s, c, label, { wt, root, pin, st, origins, deny, baseUrl });
          if ('skip' in r) {
            // [review finding 1] a refused page leaves nothing: its captures, report, step images and logs go
            dropRun(s, label, true);
            skipped.push({ view: c.view, page_state: c.page_state, size: c.size, reason: r.skip, counted: true });
          } else {
            kept.push(r);
          }
        } catch (e) {
          if (!(e instanceof RunFailed)) throw e;
          dropRun(s, label, false);
          failed.push({ view: c.view, page_state: c.page_state, size: c.size, reason: e.message });
          deps.say(`run ${n}/${todo.length} ${c.dir} failed: ${e.message}`);
          continue;
        }
        if (n % 10 === 0 || n === todo.length) deps.say(`run ${n}/${todo.length} done (${kept.length} kept, ${failed.length} failed)`);
      }

      // after the last run: the one instance check again (no liveness), the same content, the worktree unchanged
      const after = await checkInstance(p.state, deps, { modes: ['look'], live: false });
      if (after.st.content_sha256 !== st.content_sha256) throw new Refusal('content-hash-changed', 'the instance\'s content_sha256 changed during the capture');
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
      dropAllRuns(s);
      record.full_taller_than_viewport = kept.filter((k) => k.fullTaller).length;
      record.kept = kept.length;

      // the index, last
      if (added.length > 0) {
        const sizes: Record<string, IndexSize> = { ...(existing?.sizes ?? {}) };
        for (const im of added) sizes[im.size] = { ...(manifest.sizes[im.size] as IndexSize) };
        const index: CaptureIndex = {
          schema: 1, build_sha: buildSha, seed_id: seedId, content_sha256: existing?.content_sha256 ?? st.content_sha256, simman_sha: pin,
          captured_at: existing?.captured_at ?? new Date().toISOString(), manifest_sha256: manifest.sha256, mode: 'look', data: 'fixture',
          sizes: sortedMap(sizes),
          images: [...(existing?.images ?? []), ...added].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
          stable_content_sha256: existing?.stable_content_sha256 ?? ci.stableContentSha256,
          goto_queries: existing?.goto_queries ?? sortedMap(DENSITY_QUERY),
          page_text_check: existing?.page_text_check ?? PAGE_TEXT_CHECK,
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
    // [review finding 1] a stopped capture keeps no image: every run work folder of the session goes
    if (s) {
      try {
        dropAllRuns(s);
      } catch {
        // the session folder is gone already
      }
    }
    return result(code);
  } finally {
    if (s) closeSession(s);
  }
}

/** A map with its keys sorted (so a recorded map compares by content). */
function sortedMap<T>(m: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Writes the index last: to a temporary name (0600, never over a file), then renamed over index.json. */
export function writeCaptureIndex(root: string, index: CaptureIndex): string {
  const file = join(root, 'index.json');
  const tmp = join(root, `.index.json.tmp-${process.pid}`);
  writeFileSync(tmp, `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file);
  return file;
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
