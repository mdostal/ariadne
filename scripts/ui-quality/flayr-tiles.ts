// Cuts a stored crawl's screenshots into viewport-sized PNG tiles for judging (planner decisions 29, 30, 31, 32).
//
// Eligibility [SEC, decisions 30 & 32]. Before any image is read, every run folder is checked from its graph.json
// against exactly three classes (everything else is refused):
//
//   (a) signed-in (decision 30 unchanged):
//       - snapshot.target is 'flayr', snapshot.schemaVersion is 2, snapshot.viewport is { name, width, height };
//       - snapshot.pin cites a recorded pin (pin.source is 'record' or 'env', with name, url, repo, pr, branch,
//         commit, deploymentId, recordedAt) matching the pin record of the run's own Ariadne home
//         (<lane base>/home/pins/<name>.json), regular file mode 0600 owned by this user in a user-writable pins dir,
//         pinVersion 1, Preview environment (PREVIEW_ENV_RE);
//       - snapshot.startUrl is on the pin's https origin;
//       - snapshot.signIn.email is one +clerk_test address (CLERK_TEST_EMAIL_RE);
//       - snapshot.clerk.frontendApi is a Clerk development instance (<slug>.clerk.accounts.dev).
//
//   (b) ariadne-ui (self-crawl):
//       - snapshot.target is 'ariadne-ui', snapshot.schemaVersion is 2, snapshot.viewport is valid, no snapshot.signIn;
//       - snapshot.startUrl is a loopback http:// URL (127.0.0.1, localhost, or [::1]);
//       - an instance record beside the run (<run>/instance.json or <run>/state.json, regular file, not a symlink)
//         matching C6 at crawl time: schema 1, data === 'fixture', mode, 40-hex build_sha, seed_id === committed
//         scenarios/ui-quality/seed.id at HEAD, 64-hex content_sha256, test_seed not true, no REAL-DATA/TEST-SEED/
//         BUILD-OVERRIDE markers.
//
//   (c) signed-out (public sample sites):
//       - no snapshot.signIn, no snapshot.pin, snapshot.target is a slug (neither flayr nor ariadne-ui);
//       - target and https origin are listed in scenarios/ui-quality/public-targets.yaml with owner approval
//         (approved_by, approved_at, wording);
//       - snapshot.startUrl is on that approved https origin.
//
// Tiling [decisions 31 & 32]. A state's screenshot is cut into tiles of exactly the member's viewport (width x height),
// never padded:
//   - tiles 0, 1, ... are cut top-aligned at y = k x viewport height while a whole viewport of page remains;
//   - a bottom remainder >= min_last_fraction * viewport height gives one bottom-aligned tile at y = H - vh;
//   - an image narrower/wider than the viewport or shorter than it is not cut (listed as unjudged with reason).
// When --triage <triage.json> (contract Q4, crawl form) is supplied, ONLY the states and tile indices listed in
// triage.json are cut, and each tile carries its triage `asked` criteria, `triage_reason`, and `triage_flags`.
// Tile records store route paths only (query and fragment stripped) and are scanned for secrets before writing.
//
// The run folders never change: every file in each run folder is hashed before and after, both lists are written
// beside the tile list, and a difference fails the run (exit 4).
//
// [review M1] verifyTiles re-derives every tile of a list from its source before a session may send it.
//
// Exit codes: 0 done · 1 a run refused (eligibility) · 2 usage · 4 a run folder changed, or an image could not be cut.
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { committedSeedAtHead, EXIT, headFile, Refusal, sha256, STUB_OF, under } from './instance.ts';
import { FORBIDDEN_CHAR } from './findings.ts';
import { hasParentComponent, pathsOverlap, writeTarget } from '../../src/paths.ts';
import { hostRoot } from '../../src/host-root.mjs';
import { readYaml } from './manifest.ts';
import { ATTEMPTS, judgeReservationUsd, ONE_RUN_STORIES } from './ledger.ts';
import {
  assertNoSecrets,
  parseTriageFile,
  TriageError,
  TriageSecError,
  type TriageCrawlFile,
  type TriageCrawlJudged,
  type TriageCrawlMember,
  type TriageCrawlNotJudged,
} from '../../src/quality/triage.ts';

export const FLAYR_TARGET = 'flayr';
export const ARIADNE_UI_TARGET = 'ariadne-ui';
/** The story (and its one-run rule, ledger.ts ONE_RUN_STORIES: planner decision 23; flayr-full since planner decision 32, ruling 6). */
export const FLAYR_STORY: string = ONE_RUN_STORIES[0]!;
/** All tile-mode story labels recognised by judge-session.ts and flayr-judge.ts (decision 32). */
export const TILE_STORIES = ['e2e-self-grade', 'e2e-public-sample', 'flayr-full'] as const;
export type TileStory = (typeof TILE_STORIES)[number];
/** Where tiles and tile lists may be written: a new file under /pantheon scratch (the story's criterion 2). */
export const TILE_ROOT = join(hostRoot(), 'scratch');
/** src/pin.ts PREVIEW_ENV_RE: Vercel names the GitHub deployment environment "Preview" (or "Preview – <project>"). */
export const PREVIEW_ENV_RE = /^Preview( [–-] [A-Za-z0-9._-]+)?$/;
/**
 * [review n2] One Clerk test address: src/clerk.ts SIGN_IN_DEFAULTS.emailPattern is `\+clerk_test@` (unanchored); this is
 * that pattern anchored to one address, so a list such as "a@b,c+clerk_test@d" is refused.
 */
export const CLERK_TEST_EMAIL_RE = /^[^@\s,;]+\+clerk_test@[^@\s,;]+$/;
/** A Clerk development instance's Frontend API host (src/clerk.ts frontendApiFromKey). */
export const CLERK_DEV_HOST_RE = /^[a-z0-9][a-z0-9-]*\.clerk\.accounts\.dev$/;
export const MAGICK = '/usr/bin/magick';
export const TILE_LIST_KIND = 'flayr-tile-list';
export const OVERLAY_REL = 'scenarios/ui-quality/flayr-rubric-overlay.yaml';
export const ARIADNE_UI_OVERLAY_REL = 'scenarios/ui-quality/overlays/ariadne-ui.yaml';
export const PUBLIC_TEMPLATE_OVERLAY_REL = 'scenarios/ui-quality/overlays/public-template.yaml';
export const PUBLIC_TARGETS_REL = 'scenarios/ui-quality/public-targets.yaml';
/** The fixed view and page-state ids every flayr tile is judged under: no route, URL or query string reaches the child. */
export const FLAYR_VIEW = 'flayr';
export const FLAYR_PAGE_STATE = 'signed-in';
/** [review M2] The marker the first session on a gate writes beside it (flag wx): a gate is used once. */
export const GATE_USED_SUFFIX = '.used.json';
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const isSha64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isSha40 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** State ids are [A-Za-z0-9_-]{1,64}; a tile id keeps the state id's case (review n7). */
export const TILE_ID_RE = /^[a-z0-9][a-z0-9-]{0,128}-[A-Za-z0-9_-]{1,64}-\d{1,4}$/;

function httpsOrigin(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.origin === v.replace(/\/$/, '') ? u.origin : null;
  } catch {
    return null;
  }
}

function httpsUrlOrigin(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

function loopbackHttpOrigin(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' || u.username || u.password) return null;
    const h = u.hostname;
    if (h !== '127.0.0.1' && h !== 'localhost' && h !== '[::1]') return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** A route's path only: query and fragment dropped (decision 31, review n5). */
export const routePath = (route: string): string => route.split(/[?#]/, 1)[0] || '/';

// ------------------------------------------------------------------------------------------ run eligibility (3 classes)

export type EligibilityClass = 'signed-in' | 'ariadne-ui' | 'signed-out';

export interface PinInfo {
  name: string; repo: string; pr: number; branch: string; commit: string; deploymentId: string; url: string; environment: string; recordedAt: string;
}

export interface AriadneInstanceInfo {
  file: string;
  data: 'fixture';
  mode: string;
  base_url: string;
  build_sha: string;
  seed_id: string;
  content_sha256: string;
}

export interface PublicTargetEntry {
  target: string;
  origin: string;
  approved_by: string;
  approved_at: string;
  wording: string;
}

export interface RunState {
  id: string; route: string; screenshot: { path: string; format: string; width: number; height: number; label: string | null } | null; note: string | null;
}

/** What a stored state holds, from the image's own height (CSS px) and never from the crawler's `kind` label. */
export type Capture = 'full-page' | 'viewport-only' | 'none';
export const captureOf = (imageHeight: number | null, viewportHeight: number): Capture =>
  imageHeight === null ? 'none' : imageHeight > viewportHeight ? 'full-page' : 'viewport-only';

export interface EligibleRun {
  eligibility: EligibilityClass;
  target: string;
  dir: string;
  snapshot_id: string;
  member: string;
  viewport: { width: number; height: number };
  sign_in_address: string | null;
  pin: PinInfo | null;
  pin_record: string | null;
  clerk_instance: string | null;
  instance?: AriadneInstanceInfo;
  public_target?: PublicTargetEntry;
  states: RunState[];
}

export interface EligibilityOptions {
  repoRoot?: string;
  publicTargetsFile?: string;
  requireCommittedPublicTargets?: boolean;
}

const PUBLIC_TARGET_KEYS = ['target', 'origin', 'approved_by', 'approved_at', 'wording'];

/** Reads and validates scenarios/ui-quality/public-targets.yaml (class c allowlist). */
export function readPublicTargets(file: string): PublicTargetEntry[] {
  if (!existsSync(file) || !lstatSync(file).isFile()) {
    throw new Refusal('public-targets-missing', `public-targets file ${basename(file)} is missing or not a regular file`);
  }
  let doc: unknown;
  try {
    doc = readYaml(file);
  } catch (e) {
    throw new Refusal('bad-public-targets', `${basename(file)}: ${(e as Error).message}`);
  }
  const bad = (why: string): never => {
    throw new Refusal('bad-public-targets', `${basename(file)} ${why}`);
  };
  if (!isMap(doc) || doc.schema !== 1 || !Array.isArray(doc.targets)) bad('must be schema 1 with a targets list');
  const d = doc as Record<string, unknown>;
  const extraTop = Object.keys(d).filter((k) => k !== 'schema' && k !== 'targets');
  if (extraTop.length > 0) bad(`has unknown keys: ${extraTop.join(', ')}`);
  const out: PublicTargetEntry[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of (d.targets as unknown[]).entries()) {
    if (!isMap(raw)) bad(`targets[${i}] is not a mapping`);
    const e = raw as Record<string, unknown>;
    if (Object.keys(e).some((k) => !PUBLIC_TARGET_KEYS.includes(k)) || PUBLIC_TARGET_KEYS.some((k) => !Object.hasOwn(e, k))) {
      bad(`targets[${i}] must have exactly ${PUBLIC_TARGET_KEYS.join(', ')}`);
    }
    const target = typeof e.target === 'string' ? e.target : '';
    if (!SLUG_RE.test(target)) bad(`targets[${i}].target must be a slug`);
    if (target === FLAYR_TARGET || target === ARIADNE_UI_TARGET) {
      bad(`targets[${i}].target cannot be ${target} (reserved for its own eligibility class)`);
    }
    if (seen.has(target)) bad(`targets[${i}].target ${target} is listed twice`);
    const origin = httpsOrigin(e.origin);
    if (origin === null) bad(`targets[${i}].origin must be an https origin without path or credentials`);
    for (const k of ['approved_by', 'wording'] as const) {
      if (typeof e[k] !== 'string' || !(e[k] as string).trim() || FORBIDDEN_CHAR.test(e[k] as string) || (e[k] as string).length > 2000) {
        bad(`targets[${i}].${k} must be plain non-empty text`);
      }
    }
    const approvedAt = typeof e.approved_at === 'string' ? e.approved_at : '';
    if (!/^\d{4}-\d{2}-\d{2}/.test(approvedAt) || Number.isNaN(Date.parse(approvedAt))) {
      bad(`targets[${i}].approved_at must be an ISO date`);
    }
    seen.add(target);
    out.push({
      target,
      origin: origin as string,
      approved_by: (e.approved_by as string).trim(),
      approved_at: approvedAt,
      wording: (e.wording as string).trim(),
    });
  }
  return out;
}

/** Reads and checks a pin record's content: pinVersion 1, a Preview deployment, exact keys. */
export function readPinRecord(file: string): PinInfo {
  let r: unknown;
  try {
    r = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Refusal('pin-record', `the pin record ${basename(file)} is missing or not JSON`);
  }
  if (!isMap(r)) throw new Refusal('pin-record', 'the pin record is not an object');
  const keys = ['pinVersion', 'name', 'repo', 'pr', 'branch', 'commit', 'deploymentId', 'environment', 'url', 'branchUrl', 'recordedAt'];
  const extra = Object.keys(r).filter((k) => !keys.includes(k));
  if (extra.length > 0 || r.pinVersion !== 1) throw new Refusal('pin-record', 'the pin record is not pinVersion 1 with the keys of src/pin.ts');
  if (typeof r.environment !== 'string' || !PREVIEW_ENV_RE.test(r.environment)) {
    throw new Refusal('pin-not-preview', `the pin record's environment ${JSON.stringify(r.environment ?? null)} is not a Preview deployment's`);
  }
  const url = httpsOrigin(r.url);
  if (typeof r.name !== 'string' || !SLUG_RE.test(r.name) || typeof r.repo !== 'string' || !isInt(r.pr, 1) || typeof r.commit !== 'string' || !isSha40(r.commit)
    || typeof r.deploymentId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(r.deploymentId) || url === null
    || typeof r.branch !== 'string' || !r.branch || typeof r.recordedAt !== 'string' || Number.isNaN(Date.parse(r.recordedAt))) {
    throw new Refusal('pin-record', 'the pin record lacks a name, repo, pr, branch, 40-hex commit, deploymentId, https url or recordedAt');
  }
  return { name: r.name, repo: r.repo, pr: r.pr, branch: r.branch, commit: r.commit, deploymentId: r.deploymentId, url, environment: r.environment, recordedAt: r.recordedAt };
}

/** [review m4] The pin record of the Ariadne home a run was made from: <lane base>/home/pins/<name>.json. */
export function pinRecordPath(runDir: string, name: string): string {
  return join(dirname(dirname(realpathSync(runDir))), 'home', 'pins', `${name}.json`);
}

/** [review m4] The pin record file is the home's own: a regular file of mode 0600 owned by this user, in a pins folder only this user can write. */
export function checkPinFile(file: string): void {
  const uid = process.getuid?.() ?? -1;
  let st;
  let dir;
  try {
    st = lstatSync(file);
    dir = lstatSync(dirname(file));
  } catch {
    throw new Refusal('pin-record', `there is no pin record at ${file} (the Ariadne home the run was made from: <lane base>/home/pins/<name>.json)`);
  }
  if (!st.isFile()) throw new Refusal('pin-record', `${file} is not a regular file (a link is not read)`);
  if ((st.mode & 0o077) !== 0 || st.uid !== uid) throw new Refusal('pin-record', `${file} is not mode 0600 owned by this user, as ariadne pin record writes it`);
  if (!dir.isDirectory() || (dir.mode & 0o022) !== 0 || dir.uid !== uid) throw new Refusal('pin-record', `${dirname(file)} is not a pins folder only this user can write`);
  if (realpathSync(file) !== join(realpathSync(dirname(file)), basename(file))) throw new Refusal('pin-record', `${file} resolves elsewhere`);
}

function readAriadneInstanceBesideRun(runDir: string, repoRoot: string, expectedOrigin: string): AriadneInstanceInfo {
  const name = basename(runDir);
  for (const marker of ['REAL-DATA', 'TEST-SEED', 'BUILD-OVERRIDE']) {
    if (existsSync(join(runDir, marker))) {
      throw new Refusal('instance-marker', `${name}: forbidden ${marker} marker present in run folder`);
    }
  }
  const candidates = [join(runDir, 'instance.json'), join(runDir, 'state.json')];
  let recordFile: string | null = null;
  for (const cand of candidates) {
    const st = lstatSync(cand, { throwIfNoEntry: false });
    if (!st) continue;
    if (!st.isFile()) throw new Refusal('bad-instance-record', `${name}: ${basename(cand)} is not a regular file (symlinks are refused)`);
    recordFile = cand;
    break;
  }
  if (recordFile === null) {
    throw new Refusal('no-instance-record', `${name}: no C6 instance record (instance.json or state.json) beside the ariadne-ui run`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(recordFile, 'utf8'));
  } catch {
    throw new Refusal('bad-instance-record', `${name}: ${basename(recordFile)} is not valid JSON`);
  }
  if (!isMap(raw) || raw.schema !== 1) {
    throw new Refusal('bad-instance-record', `${name}: ${basename(recordFile)} must be a schema 1 instance record`);
  }
  if (raw.data !== 'fixture') {
    throw new Refusal('instance-not-fixture', `${name}: instance record data is ${JSON.stringify(raw.data ?? null)}, must be "fixture"`);
  }
  if (raw.test_seed === true) {
    throw new Refusal('instance-test-seed', `${name}: instance record has test_seed: true`);
  }
  if (typeof raw.mode !== 'string' || !Object.hasOwn(STUB_OF, raw.mode)) {
    throw new Refusal('bad-instance-mode', `${name}: instance record mode ${JSON.stringify(raw.mode ?? null)} is not a valid C6 mode (${Object.keys(STUB_OF).join(', ')})`);
  }
  if (raw.stub !== undefined && raw.stub !== STUB_OF[raw.mode]) {
    throw new Refusal('bad-instance-record', `${name}: instance record stub ${JSON.stringify(raw.stub)} does not match mode ${raw.mode} (${STUB_OF[raw.mode]})`);
  }
  const instOrigin = loopbackHttpOrigin(raw.base_url);
  if (instOrigin === null) {
    throw new Refusal('bad-instance-record', `${name}: instance record lacks a valid loopback http:// base_url`);
  }
  if (raw.port !== undefined) {
    if (!Number.isInteger(raw.port) || (new URL(instOrigin).port || '80') !== String(raw.port)) {
      throw new Refusal('bad-instance-record', `${name}: instance record port does not match base_url`);
    }
  }
  if (instOrigin !== expectedOrigin) {
    throw new Refusal('instance-origin-mismatch', `${name}: snapshot.startUrl origin (${expectedOrigin}) does not match instance record base_url (${instOrigin})`);
  }
  if (!isSha40(raw.build_sha)) {
    throw new Refusal('bad-instance-record', `${name}: instance record lacks a 40-hex build_sha`);
  }
  const expectedSeed = committedSeedAtHead(repoRoot);
  if (typeof raw.seed_id !== 'string' || raw.seed_id !== expectedSeed) {
    throw new Refusal('instance-seed-mismatch', `${name}: instance record seed_id does not match committed scenarios/ui-quality/seed.id`);
  }
  if (!isSha64(raw.content_sha256)) {
    throw new Refusal('bad-instance-record', `${name}: instance record lacks a 64-hex content_sha256`);
  }
  return {
    file: realpathSync(recordFile),
    data: 'fixture',
    mode: raw.mode,
    base_url: instOrigin,
    build_sha: raw.build_sha,
    seed_id: raw.seed_id,
    content_sha256: raw.content_sha256,
  };
}

function parseRunStates(rawStates: unknown[], name: string): RunState[] {
  const states: RunState[] = [];
  const ids = new Set<string>();
  for (const [i, st] of rawStates.entries()) {
    if (!isMap(st) || typeof st.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(st.id) || typeof st.route !== 'string' || ids.has(st.id)) {
      throw new Refusal('bad-state', `${name}: states[${i}] has no id or route, or its id is listed twice`);
    }
    ids.add(st.id);
    const note = typeof st.screenshotNote === 'string' ? st.screenshotNote : null;
    const sh = st.screenshot;
    if (sh === null || sh === undefined) {
      states.push({ id: st.id, route: st.route, screenshot: null, note: note ?? 'no screenshot stored' });
      continue;
    }
    if (!isMap(sh) || typeof sh.path !== 'string' || (sh.format !== 'webp' && sh.format !== 'png') || !isInt(sh.width, 1) || !isInt(sh.height, 1)) {
      throw new Refusal('bad-state', `${name}: states[${i}].screenshot is not { path, format webp|png, width, height }`);
    }
    states.push({
      id: st.id,
      route: st.route,
      screenshot: { path: sh.path, format: sh.format, width: sh.width, height: sh.height, label: typeof sh.kind === 'string' ? sh.kind : null },
      note,
    });
  }
  return states;
}

/**
 * [SEC, decisions 30 & 32] Checks a member run folder against the three eligibility classes:
 * (a) signed-in (flayr Preview pin + +clerk_test + Clerk dev instance, unchanged from decision 30),
 * (b) ariadne-ui (loopback http startUrl + C6 fixture instance record beside the run),
 * (c) signed-out (no signIn, target & origin in public-targets.yaml with owner approval).
 * Reads only; writes nothing.
 */
export function checkRunEligibility(dir: string, opts: EligibilityOptions = {}): EligibleRun {
  const repoRoot = opts.repoRoot ?? REPO;
  const file = join(dir, 'graph.json');
  let g: unknown;
  try {
    g = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Refusal('no-graph', `${basename(dir)}: graph.json is missing or not JSON`);
  }
  if (!isMap(g) || !isMap(g.snapshot) || !Array.isArray(g.states)) {
    throw new Refusal('no-graph', `${basename(dir)}: graph.json has no snapshot and states`);
  }
  const s = g.snapshot;
  const name = basename(dir);
  if (s.schemaVersion !== 2) throw new Refusal('snapshot-schema', `${name}: snapshot.schemaVersion is not 2`);
  const vp = s.viewport;
  if (!isMap(vp) || typeof vp.name !== 'string' || !SLUG_RE.test(vp.name) || !isInt(vp.width, 1) || !isInt(vp.height, 1)) {
    throw new Refusal('no-viewport', `${name}: snapshot.viewport is not { name, width, height }`);
  }
  const snapshotId = typeof s.id === 'string' ? s.id : name;
  const realDir = realpathSync.native(dir);

  // Class (b): Ariadne's own UI
  if (s.target === ARIADNE_UI_TARGET) {
    if (s.signIn !== undefined && s.signIn !== null) {
      throw new Refusal('ariadne-ui-signed-in', `${name}: ariadne-ui runs must not carry snapshot.signIn`);
    }
    if (s.clerk !== undefined && s.clerk !== null) {
      throw new Refusal('ariadne-ui-signed-in', `${name}: ariadne-ui runs must not carry snapshot.clerk`);
    }
    if (s.usedStorageState === true || (s.role !== undefined && s.role !== null && s.role !== 'signed-out')) {
      throw new Refusal('ariadne-ui-signed-in', `${name}: ariadne-ui runs must not carry an authenticated snapshot.role (${JSON.stringify(s.role)})`);
    }
    const loop = loopbackHttpOrigin(s.startUrl);
    if (loop === null) {
      throw new Refusal('not-loopback', `${name}: snapshot.startUrl is not a loopback http:// URL`);
    }
    const instance = readAriadneInstanceBesideRun(realDir, repoRoot, loop);
    const states = parseRunStates(g.states as unknown[], name);
    return {
      eligibility: 'ariadne-ui',
      target: ARIADNE_UI_TARGET,
      dir: realDir,
      snapshot_id: snapshotId,
      member: vp.name,
      viewport: { width: vp.width, height: vp.height },
      sign_in_address: null,
      pin: null,
      pin_record: null,
      clerk_instance: null,
      instance,
      states,
    };
  }

  // Class (a): signed-in (decision 30 unchanged; also handles pin runs whose target is not flayr)
  if (s.target === FLAYR_TARGET || (s.pin !== undefined && s.pin !== null)) {
    if (s.target !== FLAYR_TARGET) throw new Refusal('not-flayr', `${name}: snapshot.target is ${JSON.stringify(s.target ?? null)}, not ${FLAYR_TARGET}`);
    const p = s.pin;
    if (!isMap(p)) throw new Refusal('not-a-pin-run', `${name}: snapshot.pin is missing: not a crawl of a pinned deployment`);
    if (p.source !== 'record' && p.source !== 'env') throw new Refusal('not-a-pin-run', `${name}: snapshot.pin.source is not record or env`);
    if (typeof p.name !== 'string' || !SLUG_RE.test(p.name)) throw new Refusal('not-a-pin-run', `${name}: snapshot.pin.name is missing: the snapshot does not cite a recorded pin`);
    const recordFile = pinRecordPath(dir, p.name);
    checkPinFile(recordFile);
    const pin = readPinRecord(recordFile);
    const same: [string, unknown, unknown][] = [
      ['name', p.name, pin.name], ['url', httpsOrigin(p.url), pin.url], ['repo', p.repo, pin.repo], ['pr', p.pr, pin.pr], ['branch', p.branch, pin.branch],
      ['commit', p.commit, pin.commit], ['deploymentId', p.deploymentId, pin.deploymentId], ['recordedAt', p.recordedAt, pin.recordedAt],
    ];
    for (const [k, got, want] of same) {
      if (got === null || got === undefined) throw new Refusal('not-a-pin-run', `${name}: snapshot.pin.${k} is missing: the snapshot does not cite a recorded pin`);
      if (got !== want) throw new Refusal('pin-mismatch', `${name}: snapshot.pin.${k} is not the pin record's (${recordFile})`);
    }
    let start: string | null = null;
    try {
      start = new URL(String(s.startUrl)).origin;
    } catch {
      start = null;
    }
    if (start !== pin.url) throw new Refusal('not-on-pin', `${name}: snapshot.startUrl is not on the pin's origin`);
    if (!isMap(s.signIn) || typeof s.signIn.email !== 'string') throw new Refusal('not-signed-in', `${name}: snapshot.signIn is missing: not a signed-in crawl`);
    if (!CLERK_TEST_EMAIL_RE.test(s.signIn.email)) throw new Refusal('not-clerk-test-user', `${name}: snapshot.signIn.email is not one +clerk_test address`);
    if (!isMap(s.clerk) || typeof s.clerk.frontendApi !== 'string' || !CLERK_DEV_HOST_RE.test(s.clerk.frontendApi)) {
      throw new Refusal('not-clerk-dev-instance', `${name}: snapshot.clerk.frontendApi is not a Clerk development instance (<slug>.clerk.accounts.dev)`);
    }
    const states = parseRunStates(g.states as unknown[], name);
    return {
      eligibility: 'signed-in',
      target: FLAYR_TARGET,
      dir: realDir,
      snapshot_id: snapshotId,
      member: vp.name,
      viewport: { width: vp.width, height: vp.height },
      sign_in_address: s.signIn.email,
      pin,
      pin_record: realpathSync(recordFile),
      clerk_instance: s.clerk.frontendApi,
      states,
    };
  }

  // Class (c): signed-out public target listed in scenarios/ui-quality/public-targets.yaml
  if (s.signIn !== undefined && s.signIn !== null) {
    throw new Refusal('public-signed-in', `${name}: signed-out public run carries snapshot.signIn`);
  }
  if (s.clerk !== undefined && s.clerk !== null) {
    throw new Refusal('public-signed-in', `${name}: signed-out public run carries snapshot.clerk`);
  }
  if (s.role !== 'signed-out' || s.usedStorageState !== false) {
    throw new Refusal('public-signed-in', `${name}: public runs require a signed-out role and recorded absence of browser storage state`);
  }
  if (typeof s.target !== 'string' || !SLUG_RE.test(s.target)) {
    throw new Refusal('not-public-target', `${name}: snapshot.target is not a valid target slug`);
  }
  const targetsFile = opts.publicTargetsFile ?? join(repoRoot, PUBLIC_TARGETS_REL);
  if (opts.requireCommittedPublicTargets) {
    const c = committed(repoRoot, targetsFile);
    if (c === null) {
      throw new Refusal('public-targets-not-committed', `${PUBLIC_TARGETS_REL} must be committed and unchanged from HEAD`);
    }
  }
  const allowed = readPublicTargets(targetsFile);
  const entry = allowed.find((e) => e.target === s.target);
  if (!entry) {
    throw new Refusal('not-public-target', `${name}: target ${JSON.stringify(s.target)} is not approved in ${basename(targetsFile)}`);
  }
  const startOrigin = httpsUrlOrigin(s.startUrl);
  if (startOrigin === null || startOrigin !== entry.origin) {
    throw new Refusal('not-on-approved-origin', `${name}: snapshot.startUrl is not on approved https origin ${entry.origin}`);
  }
  const states = parseRunStates(g.states as unknown[], name);
  return {
    eligibility: 'signed-out',
    target: s.target,
    dir: realDir,
    snapshot_id: snapshotId,
    member: vp.name,
    viewport: { width: vp.width, height: vp.height },
    sign_in_address: null,
    pin: null,
    pin_record: null,
    clerk_instance: null,
    public_target: entry,
    states,
  };
}

/**
 * Checks a set of runs for one tile list: every run belongs to the same eligibility class;
 * signed-in runs share one pin record with unique members; ariadne-ui runs share build_sha & seed_id
 * with unique members; signed-out runs have unique (target, member) pairs.
 */
export function checkRuns(dirs: readonly string[], opts: EligibilityOptions = {}): EligibleRun[] {
  if (dirs.length === 0) throw new Refusal('usage', 'name at least one --run folder', EXIT.usage);
  const runs = dirs.map((d) => checkRunEligibility(d, opts));
  const classes = new Set(runs.map((r) => r.eligibility));
  if (classes.size !== 1) {
    throw new Refusal('class-mismatch', `cannot mix eligibility classes in one tile list (${[...classes].join(', ')})`);
  }
  const cls = runs[0]!.eligibility;
  if (cls === 'signed-in') {
    const records = new Set(runs.map((r) => r.pin_record));
    if (records.size !== 1) throw new Refusal('pin-mismatch', `the runs were made from different Ariadne homes or pins (${[...records].join(', ')})`);
    const members = runs.map((r) => r.member);
    if (new Set(members).size !== members.length) throw new Refusal('member-twice', `two runs are the same member (${members.join(', ')})`);
    return runs;
  }
  if (cls === 'ariadne-ui') {
    const builds = new Set(runs.map((r) => `${r.instance!.build_sha}:${r.instance!.seed_id}`));
    if (builds.size !== 1) throw new Refusal('instance-mismatch', 'ariadne-ui runs come from different build_sha or seed_id');
    const members = runs.map((r) => r.member);
    if (new Set(members).size !== members.length) throw new Refusal('member-twice', `two runs are the same member (${members.join(', ')})`);
    return runs;
  }
  // signed-out: allow multiple approved targets, unique (target, member)
  const keys = runs.map((r) => `${r.target}/${r.member}`);
  if (new Set(keys).size !== keys.length) throw new Refusal('member-twice', `two runs share the same target and member (${keys.join(', ')})`);
  return runs;
}

// ------------------------------------------------------------------------------------------ the run folders stay unchanged

/** "<sha256>  <path relative to dir>" for every regular file under dir (links are listed, never followed), sorted. */
export function folderHashes(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) out.push(`${sha256(readFileSync(p))}  ${relative(dir, p)}`);
      else out.push(`link  ${relative(dir, p)}`);
    }
  };
  walk(dir);
  return out.sort();
}

// ------------------------------------------------------------------------------------------ tiling

export interface PlannedTile { k: number; y: number; aligned: 'top' | 'bottom'; overlap: number }

/**
 * Every tile of an image H px high on a viewport vh px high (decision 31): top-aligned tiles while a whole viewport
 * remains, then one bottom-aligned tile for a remainder of at least minLast of a viewport. Empty when H < vh.
 */
export function allTiles(imageHeight: number, viewportHeight: number, minLast = 0): PlannedTile[] {
  if (imageHeight < viewportHeight) return [];
  const full = Math.floor(imageHeight / viewportHeight);
  const out: PlannedTile[] = [];
  for (let k = 0; k < full; k++) out.push({ k, y: k * viewportHeight, aligned: 'top', overlap: 0 });
  const rem = imageHeight - full * viewportHeight;
  if (rem > 0 && rem >= minLast * viewportHeight) out.push({ k: full, y: imageHeight - viewportHeight, aligned: 'bottom', overlap: viewportHeight - rem });
  return out;
}

/** How many tiles a state's image gives, uncapped (0 when it is shorter than the viewport). */
export function tilesOf(imageHeight: number, viewportHeight: number, minLast = 0): number {
  return allTiles(imageHeight, viewportHeight, minLast).length;
}

/** The tiles cut under a cap, and the page px below the last of them that no tile covers. */
export function plannedTiles(imageHeight: number, viewportHeight: number, cap: number, minLast = 0): { tiles: PlannedTile[]; total: number; uncovered: number } {
  const all = allTiles(imageHeight, viewportHeight, minLast);
  const tiles = all.slice(0, cap);
  const bottom = tiles.reduce((a, t) => Math.max(a, t.y + viewportHeight), 0);
  return { tiles, total: all.length, uncovered: Math.max(0, imageHeight - bottom) };
}

export interface Tile {
  id: string;
  target?: string;
  member: string;
  state_id: string;
  /** Route path only (query and fragment stripped). */
  route: string;
  tile_index: number;
  tiles_in_state: number;
  path: string;
  sha256: string;
  width: number;
  height: number;
  /** [R2-m4] The SHA-256 of the tile's decoded pixels (8-bit RGBA): what the re-cut is compared with. */
  pixels_sha256: string;
  /** Where the tile is cut from the source (px from its top), how, and how many rows it shares with the tile before it. */
  y: number;
  aligned: 'top' | 'bottom';
  overlap_px: number;
  /** Page px below the state's last listed tile that no tile covers (the cap, or a remainder under min_last_fraction). */
  uncovered_below_px: number;
  /** capture: measured (captureOf on the image's own height); stored_kind: the crawler's label, kept for audit only. */
  source: { path: string; sha256: string; width: number; height: number; capture: Exclude<Capture, 'none'>; stored_kind: string | null };
  note: string | null;
  /** Present when cut from a Q4 triage.json: criteria asked on this tile, state triage reason and flags. */
  asked?: string[];
  triage_reason?: TriageCrawlJudged['reason'];
  triage_flags?: string[];
}
export interface Unjudged { target?: string; member: string; state_id: string; route: string; note: string }
export interface RunRecord {
  dir: string;
  snapshot_id: string;
  target?: string;
  eligibility?: EligibilityClass;
  member: string;
  viewport: { width: number; height: number };
  clerk_instance: string | null;
  role: string;
  states: number;
  with_image: number;
  tiles: number;
  unjudged: number;
  hashes_before: string;
  hashes_after: string;
  files: number;
  files_sha256: string;
  unchanged: boolean;
  findings_sha256?: string;
  triage_not_judged?: TriageCrawlNotJudged[];
}
export interface TileList {
  schema: 1;
  kind: typeof TILE_LIST_KIND;
  made_at: string;
  tool: string;
  eligibility?: EligibilityClass;
  target?: string;
  cap: number;
  min_last_fraction: number;
  pin: PinInfo | null;
  pin_record: string | null;
  root: string;
  runs: RunRecord[];
  tiles: Tile[];
  unjudged: Unjudged[];
  /** [R2-m4] `magick -version` (version and delegates) when the list was cut, for the record. */
  image_tool: string;
  /** Set when cut from a Q4 triage.json (decision 32). */
  triage_sha256?: string;
  triage_rule?: { r: number; min: number; seed_sha256: string };
  /** Set when an owner's option chose a subset (flayr-judge.ts select): the option and the SHA-256 of the full list. */
  selected?: { option: string; from_sha256: string };
}

/** The tiles an option keeps. Ids: all, first-tile, one-state-per-route, members=<a,b>; joined with +. */
export function selectTiles<T extends Pick<Tile, 'target' | 'member' | 'route' | 'state_id' | 'tile_index'>>(tiles: readonly T[], option: string): T[] {
  if (option === 'all') return [...tiles];
  let out = [...tiles];
  for (const part of option.split('+')) {
    if (part === 'first-tile') out = out.filter((t) => t.tile_index === 0);
    else if (part === 'one-state-per-route') {
      // Per (target, member, route): two sites share route paths.
      const keyOf = (t: T): string => JSON.stringify([t.target ?? null, t.member, t.route]);
      const first = new Map<string, string>();
      for (const t of tiles) {
        if (!first.has(keyOf(t))) first.set(keyOf(t), t.state_id);
      }
      out = out.filter((t) => first.get(keyOf(t)) === t.state_id);
    } else if (part.startsWith('members=')) {
      const keep = new Set(part.slice('members='.length).split(',').filter(Boolean));
      const known = new Set(tiles.map((t) => t.member));
      if (keep.size === 0 || [...keep].some((m) => !known.has(m))) throw new Refusal('usage', `option ${part}: name members of the list (${[...known].join(', ')})`, EXIT.usage);
      out = out.filter((t) => keep.has(t.member));
    } else if (part === 'asks-3') {
      throw new Refusal('usage', 'fewer asks is a change to judge-settings.yaml (asks: 3; not calibrated at three asks), not a tile selection', EXIT.usage);
    } else {
      throw new Refusal('usage', `unknown option ${part} (all, first-tile, one-state-per-route, members=<a,b>, joined with +)`, EXIT.usage);
    }
  }
  return out;
}

export interface TileDeps { magick: string; tmp: string; now?: () => Date }
export const productionTileDeps = (tmp: string): TileDeps => ({ magick: MAGICK, tmp });

function magickRaw(deps: TileDeps, args: string[], input?: Buffer): { ok: boolean; out: Buffer; err: string } {
  const argv = args[0] === 'identify' ? ['identify', '-limit', 'thread', '1', ...args.slice(1)] : args[0] === '-version' ? args : ['-limit', 'thread', '1', ...args];
  const r = spawnSync(deps.magick, argv, {
    timeout: 120_000, maxBuffer: 256 * 1024 * 1024, ...(input ? { input } : { stdio: ['ignore', 'pipe', 'pipe'] }),
    env: { PATH: '/usr/bin:/bin', MAGICK_TEMPORARY_PATH: deps.tmp, TMPDIR: deps.tmp, OMP_NUM_THREADS: '1', MAGICK_THREAD_LIMIT: '1' },
  });
  return { ok: r.status === 0, out: r.stdout ?? Buffer.alloc(0), err: (r.stderr ?? Buffer.alloc(0)).toString('utf8').slice(0, 400) };
}
function magick(deps: TileDeps, args: string[], input?: Buffer): { ok: boolean; out: string; err: string } {
  const r = magickRaw(deps, args, input);
  return { ok: r.ok, out: r.out.toString('utf8'), err: r.err };
}

/** First two lines of `magick -version` (version and delegates), for audit in tile-list.json. */
export function imageToolVersion(deps: TileDeps): string {
  const r = magick(deps, ['-version']);
  return r.ok ? r.out.split('\n').slice(0, 2).join(' | ').trim() : 'unknown';
}

/** [R2-m4] SHA-256 of an image's decoded pixels (8-bit RGBA) — independent of PNG encoder version or zlib level. */
export function pixelHash(deps: TileDeps, bytes: Buffer, format: string): string | null {
  const r = magickRaw(deps, [`${format}:-`, '-depth', '8', 'rgba:-'], bytes);
  return r.ok && r.out.length > 0 ? sha256(r.out) : null;
}

/** Width and height in px of a stored image (path or already-read bytes, with format for bytes), or null. */
export function imageSize(deps: TileDeps, src: string | Buffer, format?: string): { width: number; height: number } | null {
  const r = typeof src === 'string'
    ? magick(deps, ['identify', '-format', '%w %h', `${src}[0]`])
    : magick(deps, ['identify', '-format', '%w %h', `${format ?? 'png'}:-[0]`], src);
  if (!r.ok) return null;
  const m = r.out.trim().match(/^(\d+)\s+(\d+)$/);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

/** Width and height from a PNG's IHDR (so a written tile is checked without spawning ImageMagick again). */
export function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** A tile id: <member>-<state id>-<k>; the state id keeps its case (review n7: no two states collide). */
export const tileId = (member: string, state: string, k: number): string => `${member}-${state}-${k}`;

/** Inside `root` after links: the stored screenshot path of a state, or null. */
function insideRun(root: string, rel: string): string | null {
  if (isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) return null;
  const abs = join(root, rel);
  if (!existsSync(abs) || !lstatSync(abs).isFile() || !under(root, abs)) return null;
  return realpathSync(abs);
}

/**
 * One ImageMagick call on the source's bytes (read once by the caller, so what is hashed is what is cut; review round 2,
 * n4): the planned windows, each written to its file as a PNG (stripped, no time chunks) or, with `raw`, as 8-bit RGBA.
 */
function cutWindows(deps: TileDeps, src: Buffer, format: string, vw: number, vh: number, plan: readonly PlannedTile[], files: readonly string[], raw = false): { ok: boolean; err: string } {
  const args = [`${format}:-`, '-strip', '-define', 'png:exclude-chunks=date,time'];
  plan.forEach((t, i) => args.push('(', '-clone', '0', '-crop', `${vw}x${vh}+0+${t.y}`, '+repage', ...(raw ? ['-depth', '8'] : []), '-write', raw ? `rgba:${files[i]}` : `png:${files[i]}`, '+delete', ')'));
  args.push('null:');
  const r = magick(deps, args, src);
  return { ok: r.ok, err: r.err };
}

/** Why a stored image of this size is not cut, or null when it is (decision 31: no padding, no cropping). */
export function notCutReason(size: { width: number; height: number }, vw: number, vh: number): string | null {
  if (size.width !== vw) return `the image is ${size.width} px wide and the viewport ${vw} px: it is not cut (no padding or cropping)`;
  if (size.height < vh) return `the image is ${size.height} px high, shorter than the viewport's ${vh} px: it is not cut (no padding)`;
  return null;
}

/**
 * Cuts one run's states into tiles under `outDir/<prefix>/`. When `triageMember` is provided, cuts ONLY
 * the states and tile indices listed in `triageMember.judged`, preserving each tile's `asked` criteria.
 * Route strings written to Tile / Unjudged are route paths only (query and fragment dropped).
 */
export function cutRun(
  run: EligibleRun,
  outDir: string,
  cap: number,
  minLast: number,
  deps: TileDeps,
  opts: { triageMember?: TriageCrawlMember; multiTarget?: boolean } = {},
): { tiles: Tile[]; unjudged: Unjudged[] } {
  const tiles: Tile[] = [];
  const unjudged: Unjudged[] = [];
  const prefix = opts.multiTarget ? `${run.target}-${run.member}` : run.member;
  const dir = join(outDir, prefix);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { width: vw, height: vh } = run.viewport;
  const skip = (st: RunState, note: string): void => {
    unjudged.push({ ...(opts.multiTarget ? { target: run.target } : {}), member: run.member, state_id: st.id, route: routePath(st.route), note });
  };

  if (opts.triageMember) {
    const tm = opts.triageMember;
    const stateById = new Map(run.states.map((s) => [s.id, s]));
    for (const nj of tm.not_judged) {
      if (nj.reason === 'unjudged') {
        const st = stateById.get(nj.state);
        unjudged.push({
          ...(opts.multiTarget ? { target: run.target } : {}),
          member: run.member,
          state_id: nj.state,
          route: st ? routePath(st.route) : '/',
          note: nj.detail,
        });
      }
    }
    for (const j of tm.judged) {
      const st = stateById.get(j.state);
      if (!st) throw new Refusal('triage-mismatch', `${run.member}: triaged state ${j.state} is not in ${basename(run.dir)}`);
      if (st.screenshot === null) {
        throw new Refusal('triage-mismatch', `${run.member} ${st.id}: triaged state has no stored screenshot`);
      }
      const src = insideRun(run.dir, st.screenshot.path);
      if (src === null) {
        throw new Refusal('triage-mismatch', `${run.member} ${st.id}: stored screenshot missing or outside run folder`);
      }
      const bytes = readFileSync(src);
      const before = sha256(bytes);
      if (before !== j.image_sha256) {
        throw new Refusal('triage-source-changed', `${run.member} ${st.id}: screenshot SHA-256 differs from triage.json`);
      }
      const size = imageSize(deps, bytes, st.screenshot.format);
      if (size === null || size.width !== st.screenshot.width || size.height !== st.screenshot.height) {
        throw new Refusal('triage-source-changed', `${run.member} ${st.id}: image size differs from graph.json`);
      }
      const why = notCutReason(size, vw, vh);
      if (why !== null) throw new Refusal('triage-source-changed', `${run.member} ${st.id}: ${why}`);
      const all = allTiles(size.height, vh, minLast);
      const selectedWindows: { plan: PlannedTile; asked: string[] }[] = [];
      for (const jt of j.tiles) {
        const w = all.find((x) => x.k === jt.index);
        if (!w) {
          throw new Refusal('triage-tile-invalid', `${run.member} ${st.id}: triage tile index ${jt.index} is out of range (valid 0..${all.length - 1})`);
        }
        if (jt.index >= cap) {
          throw new Refusal('triage-tile-invalid', `${run.member} ${st.id}: triage tile index ${jt.index} exceeds cap ${cap}`);
        }
        selectedWindows.push({ plan: w, asked: [...jt.asked] });
      }
      const planTiles = selectedWindows.map((x) => x.plan);
      const bottom = planTiles.reduce((a, t) => Math.max(a, t.y + vh), 0);
      const uncovered = Math.max(0, size.height - bottom);
      const tmpFiles = planTiles.map((t) => join(dir, `.${st.id}-${t.k}-${randomBytes(4).toString('hex')}.png`));
      const r = cutWindows(deps, bytes, st.screenshot.format, vw, vh, planTiles, tmpFiles);
      if (!r.ok) throw new Refusal('cut-failed', `${run.member} ${st.id}: the image could not be cut (${r.err.split('\n')[0] ?? ''})`, EXIT.failed);
      if (sha256(readFileSync(src)) !== before) throw new Refusal('run-changed', `${run.member} ${st.id}: the stored image changed while it was read`, EXIT.failed);
      const capture = captureOf(size.height, vh) as Exclude<Capture, 'none'>;
      for (const [i, sel] of selectedWindows.entries()) {
        const t = sel.plan;
        const id = tileId(prefix, st.id, t.k);
        const tmp = tmpFiles[i]!;
        const final = join(dir, `${id}.png`);
        if (!existsSync(tmp)) throw new Refusal('cut-failed', `${run.member} ${st.id}: tile ${t.k} was not written`, EXIT.failed);
        if (existsSync(final)) throw new Refusal('tile-exists', `${final} exists: every tile is a new file`, EXIT.failed);
        renameSync(tmp, final);
        const buf = readFileSync(final);
        const got = pngSize(buf);
        if (!got || got.width !== vw || got.height !== vh) throw new Refusal('cut-failed', `${id}: the tile is not a PNG of ${vw}x${vh}`, EXIT.failed);
        const pixels = pixelHash(deps, buf, 'png');
        if (pixels === null) throw new Refusal('cut-failed', `${id}: the tile's pixels could not be read back`, EXIT.failed);
        tiles.push({
          id,
          ...(opts.multiTarget ? { target: run.target } : {}),
          member: run.member,
          state_id: st.id,
          route: routePath(st.route),
          tile_index: t.k,
          tiles_in_state: all.length,
          path: `${prefix}/${id}.png`,
          sha256: sha256(buf),
          pixels_sha256: pixels,
          width: vw,
          height: vh,
          y: t.y,
          aligned: t.aligned,
          overlap_px: t.overlap,
          uncovered_below_px: uncovered,
          source: { path: src, sha256: before, width: size.width, height: size.height, capture, stored_kind: st.screenshot.label },
          note: st.note,
          asked: sel.asked,
          triage_reason: j.reason,
          triage_flags: [...j.flags],
        });
      }
    }
    return { tiles, unjudged };
  }

  for (const st of run.states) {
    if (st.screenshot === null) {
      skip(st, st.note ?? 'no screenshot stored');
      continue;
    }
    const src = insideRun(run.dir, st.screenshot.path);
    if (src === null) {
      skip(st, 'the stored screenshot file is missing or outside the run folder');
      continue;
    }
    const bytes = readFileSync(src);
    const before = sha256(bytes);
    const size = imageSize(deps, bytes, st.screenshot.format);
    if (size === null || size.width !== st.screenshot.width || size.height !== st.screenshot.height) {
      skip(st, `the stored image is ${size ? `${size.width}x${size.height}` : 'unreadable'}, the state records ${st.screenshot.width}x${st.screenshot.height}`);
      continue;
    }
    const why = notCutReason(size, vw, vh);
    if (why !== null) {
      skip(st, why);
      continue;
    }
    const plan = plannedTiles(size.height, vh, cap, minLast);
    const tmpFiles = plan.tiles.map((t) => join(dir, `.${st.id}-${t.k}-${randomBytes(4).toString('hex')}.png`));
    const r = cutWindows(deps, bytes, st.screenshot.format, vw, vh, plan.tiles, tmpFiles);
    if (!r.ok) throw new Refusal('cut-failed', `${run.member} ${st.id}: the image could not be cut (${r.err.split('\n')[0] ?? ''})`, EXIT.failed);
    if (sha256(readFileSync(src)) !== before) throw new Refusal('run-changed', `${run.member} ${st.id}: the stored image changed while it was read`, EXIT.failed);
    const capture = captureOf(size.height, vh) as Exclude<Capture, 'none'>;
    for (const [i, t] of plan.tiles.entries()) {
      const id = tileId(prefix, st.id, t.k);
      const tmp = tmpFiles[i]!;
      const final = join(dir, `${id}.png`);
      if (!existsSync(tmp)) throw new Refusal('cut-failed', `${run.member} ${st.id}: tile ${t.k} was not written`, EXIT.failed);
      if (existsSync(final)) throw new Refusal('tile-exists', `${final} exists: every tile is a new file`, EXIT.failed);
      renameSync(tmp, final);
      const buf = readFileSync(final);
      const got = pngSize(buf);
      if (!got || got.width !== vw || got.height !== vh) throw new Refusal('cut-failed', `${id}: the tile is not a PNG of ${vw}x${vh}`, EXIT.failed);
      const pixels = pixelHash(deps, buf, 'png');
      if (pixels === null) throw new Refusal('cut-failed', `${id}: the tile's pixels could not be read back`, EXIT.failed);
      tiles.push({
        id,
        ...(opts.multiTarget ? { target: run.target } : {}),
        member: run.member,
        state_id: st.id,
        route: routePath(st.route),
        tile_index: t.k,
        tiles_in_state: plan.total,
        path: `${prefix}/${id}.png`,
        sha256: sha256(buf),
        pixels_sha256: pixels,
        width: vw,
        height: vh,
        y: t.y,
        aligned: t.aligned,
        overlap_px: t.overlap,
        uncovered_below_px: plan.uncovered,
        source: { path: src, sha256: before, width: size.width, height: size.height, capture, stored_kind: st.screenshot.label },
        note: st.note,
      });
    }
  }
  return { tiles, unjudged };
}

/** Writes a new file (wx, 0600) holding JSON, after SEC scanning against secret/query/address patterns. */
export function writeTileList(file: string, v: TileList, addresses: readonly (string | null)[]): void {
  const text = `${JSON.stringify(v, null, 2)}\n`;
  try {
    if (addresses.length === 0) assertNoSecrets(text, null, basename(file));
    for (const addr of addresses) assertNoSecrets(text, addr, basename(file));
  } catch (e) {
    if (e instanceof TriageSecError) throw new Refusal('sec-refused', e.message);
    throw e;
  }
  writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
}

/** Resolves symlinks on the longest existing ancestor of p, then appends the remaining tail. */
export function realBeyond(p: string): string {
  const abs = resolve(p);
  const tail: string[] = [];
  let cur = abs;
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) return abs;
    tail.unshift(basename(cur));
    cur = parent;
  }
  return join(realpathSync.native(cur), ...tail);
}

export { pathsOverlap };

/** [review 2, finding 2] A path that is written is refused when it holds `..`: nothing is created. */
export function refuseParentComponent(p: string, what: string): void {
  if (hasParentComponent(p)) {
    throw new Refusal('ambiguous-path', `${what} must not hold a \`..\` component (after a link it names another folder than it reads as); nothing created`, EXIT.usage);
  }
}

/** The output folder: absolute, under TILE_ROOT, new or empty. */
export function checkOut(out: string, root = TILE_ROOT): string {
  refuseParentComponent(out, '--out');
  if (!isAbsolute(out) || !(resolve(out).startsWith(`${root}${sep}`))) throw new Refusal('out-outside-scratch', `--out must be a folder under ${root}/`, EXIT.usage);
  // [review 3, N1] Checked and made at one path, every existing component resolved as the file system resolves it.
  const target = writeTarget(out);
  const realRoot = writeTarget(root);
  if (target === null || realRoot === null || !target.startsWith(`${realRoot}${sep}`)) throw new Refusal('out-outside-scratch', `--out must resolve under ${root}/`, EXIT.usage);
  if (existsSync(target) && readdirSync(target).length > 0) throw new Refusal('out-not-empty', '--out must be a new or empty folder: every tile is a new file', EXIT.usage);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  if (!realpathSync.native(target).startsWith(`${realpathSync.native(root)}${sep}`)) throw new Refusal('out-outside-scratch', `--out must resolve under ${root}/`, EXIT.usage);
  return realpathSync.native(target);
}

export function readCrawlTriage(file: string): { triage: TriageCrawlFile; sha256: string } {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    throw new Refusal('bad-triage', `triage file ${basename(file)} is missing or unreadable`);
  }
  let parsed;
  try {
    parsed = parseTriageFile(raw);
  } catch (e) {
    throw new Refusal('bad-triage', e instanceof TriageError ? e.message : (e as Error).message);
  }
  if (parsed.form !== 'crawl') {
    throw new Refusal('bad-triage', `triage file ${basename(file)} has form ${JSON.stringify(parsed.form)}, expected "crawl"`);
  }
  return { triage: parsed, sha256: sha256(raw) };
}

function roleDescription(run: EligibleRun): string {
  if (run.eligibility === 'signed-in') return '+clerk_test user on a Clerk development instance';
  if (run.eligibility === 'ariadne-ui') return `ariadne-ui fixture instance (${run.instance!.mode})`;
  return `signed-out public visitor (${run.public_target!.origin})`;
}

/**
 * Makes the tile list: checks every run, hashes every run folder, cuts the tiles (only listed tiles when `triage`
 * is provided), hashes again, SEC-scans and writes tile-list.json and the hash lists under `out`.
 */
export function makeTileList(
  o: {
    runs: string[];
    cap?: number;
    minLast: number;
    out: string;
    root?: string;
    triage?: string;
    eligibility?: EligibilityOptions;
  },
  deps: TileDeps,
): { list: TileList; file: string } {
  if (!(o.minLast >= 0 && o.minLast < 1)) throw new Refusal('usage', '--min-last-fraction is from 0 to under 1', EXIT.usage);
  const triageLoaded = o.triage ? readCrawlTriage(o.triage) : null;
  let cap: number;
  if (o.cap !== undefined) {
    if (!isInt(o.cap, 1)) throw new Refusal('usage', '--cap is a whole number from 1', EXIT.usage);
    cap = o.cap;
  } else if (triageLoaded) {
    let maxIdx = 0;
    for (const m of triageLoaded.triage.members) {
      for (const j of m.judged) for (const t of j.tiles) if (t.index > maxIdx) maxIdx = t.index;
    }
    cap = maxIdx + 1;
  } else {
    throw new Refusal('usage', '--cap is required when --triage is not given', EXIT.usage);
  }
  const runs = checkRuns(o.runs, o.eligibility);
  const multiTarget = new Set(runs.map((r) => r.target)).size > 1;
  const triageByRun = new Map<EligibleRun, TriageCrawlMember>();
  if (triageLoaded) {
    for (const run of runs) {
      const m = triageLoaded.triage.members.find((x) => x.run === run.snapshot_id && x.target === run.target && x.member.name === run.member);
      if (!m) {
        throw new Refusal('triage-mismatch', `triage.json has no member entry for ${run.snapshot_id} (${run.member})`);
      }
      triageByRun.set(run, m);
    }
  }
  // [triage-and-judge review F10] Refuse any overlap between output/temp folders and input run folders BEFORE creating anything.
  refuseParentComponent(o.out, '--out');
  refuseParentComponent(deps.tmp, 'the temp folder');
  for (const run of runs) {
    if (pathsOverlap(o.out, run.dir)) {
      throw new Refusal('out-overlaps-run', `--out (${o.out}) overlaps input run folder ${run.dir}; nothing created`, EXIT.usage);
    }
    if (pathsOverlap(deps.tmp, run.dir)) {
      throw new Refusal('tmp-overlaps-run', `temp folder (${deps.tmp}) overlaps input run folder ${run.dir}; nothing created`, EXIT.usage);
    }
  }
  const out = checkOut(o.out, o.root ?? TILE_ROOT);
  mkdirSync(deps.tmp, { recursive: true, mode: 0o700 });
  const tilesDir = join(out, 'tiles');
  mkdirSync(join(out, 'hashes'), { mode: 0o700 });
  const tiles: Tile[] = [];
  const unjudged: Unjudged[] = [];
  const records: RunRecord[] = [];
  for (const run of runs) {
    const hashKey = multiTarget ? `${run.target}-${run.member}` : run.member;
    const before = folderHashes(run.dir);
    const hb = join(out, 'hashes', `${hashKey}-before.sha256`);
    writeFileSync(hb, `${before.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
    const tm = triageByRun.get(run);
    const cut = cutRun(run, tilesDir, cap, o.minLast, deps, { triageMember: tm, multiTarget });
    const after = folderHashes(run.dir);
    const ha = join(out, 'hashes', `${hashKey}-after.sha256`);
    writeFileSync(ha, `${after.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
    const unchanged = before.join('\n') === after.join('\n');
    if (!unchanged) throw new Refusal('run-changed', `${basename(run.dir)}: a file of the run folder changed while the tiles were cut (${hb}, ${ha})`, EXIT.failed);
    tiles.push(...cut.tiles);
    unjudged.push(...cut.unjudged);
    records.push({
      dir: run.dir,
      snapshot_id: run.snapshot_id,
      target: run.target,
      eligibility: run.eligibility,
      member: run.member,
      viewport: run.viewport,
      clerk_instance: run.clerk_instance,
      role: roleDescription(run),
      states: run.states.length,
      with_image: tm ? tm.judged.length : run.states.length - cut.unjudged.length,
      tiles: cut.tiles.length,
      unjudged: cut.unjudged.length,
      hashes_before: hb,
      hashes_after: ha,
      files: before.length,
      files_sha256: sha256(before.join('\n')),
      unchanged,
      ...(tm ? { findings_sha256: tm.findings_sha256, triage_not_judged: tm.not_judged } : {}),
    });
  }
  const list: TileList = {
    schema: 1,
    kind: TILE_LIST_KIND,
    made_at: (deps.now?.() ?? new Date()).toISOString(),
    tool: 'scripts/ui-quality/flayr-tiles.ts',
    eligibility: runs[0]!.eligibility,
    ...(multiTarget ? {} : { target: runs[0]!.target }),
    cap,
    min_last_fraction: o.minLast,
    pin: runs[0]!.pin,
    pin_record: runs[0]!.pin_record,
    root: realpathSync(tilesDir),
    runs: records,
    tiles,
    unjudged,
    image_tool: imageToolVersion(deps),
    ...(triageLoaded ? { triage_sha256: triageLoaded.sha256, triage_rule: triageLoaded.triage.rule } : {}),
  };
  const file = join(out, 'tile-list.json');
  writeTileList(file, list, runs.map((r) => r.sign_in_address));
  return { list, file };
}

// ------------------------------------------------------------------------------------------ the tile list, read back

/**
 * The tile list as a session reads it: schema 1, kind flayr-tile-list, every tile a PNG inside `root` whose SHA-256 is
 * recorded, ids unique, every tile of its run's viewport size. Returns the list, its bytes' SHA-256 and the tiles with
 * absolute paths. Throws a Refusal. Where the tiles came from is checked by verifyTiles.
 */
export function readTileList(file: string): { list: TileList; sha256: string; abs: Map<string, string> } {
  let bytes: Buffer;
  let v: unknown;
  try {
    bytes = readFileSync(file);
    v = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Refusal('bad-tile-list', 'the tile list is missing or not JSON');
  }
  const bad = (why: string): never => {
    throw new Refusal('bad-tile-list', `the tile list ${why}`);
  };
  if (!isMap(v) || v.schema !== 1 || v.kind !== TILE_LIST_KIND) bad('is not schema 1 of kind flayr-tile-list');
  const l = v as unknown as TileList;
  const elig = l.eligibility ?? 'signed-in';
  if (elig !== 'signed-in' && elig !== 'ariadne-ui' && elig !== 'signed-out') bad(`has unknown eligibility ${JSON.stringify(elig)}`);
  const pinOk = elig === 'signed-in' ? isMap(l.pin) : l.pin === null || l.pin === undefined;
  if (!isInt(l.cap, 1) || typeof l.min_last_fraction !== 'number' || typeof l.image_tool !== 'string' || !Array.isArray(l.tiles) || !Array.isArray(l.runs) || !Array.isArray(l.unjudged) || typeof l.root !== 'string' || !pinOk) {
    bad('lacks cap, min_last_fraction, image_tool, root, pin, runs, tiles or unjudged');
  }
  if (!realpathSync(file).startsWith(`${TILE_ROOT}${sep}`) || !existsSync(l.root) || !realpathSync(l.root).startsWith(`${TILE_ROOT}${sep}`)) bad(`or its tiles are not under ${TILE_ROOT}/`);
  const multiTarget = new Set(l.runs.map((r) => r.target ?? l.target ?? FLAYR_TARGET)).size > 1;
  const vps = new Map(l.runs.map((r) => [multiTarget ? `${r.target ?? ''}/${r.member}` : r.member, r.viewport]));
  const abs = new Map<string, string>();
  for (const [i, t] of l.tiles.entries()) {
    if (!isMap(t) || typeof t.id !== 'string' || !TILE_ID_RE.test(t.id) || abs.has(t.id)) bad(`tiles[${i}] has no id, or one listed twice`);
    if (!isSha64(t.sha256) || !isSha64(t.pixels_sha256) || typeof t.path !== 'string' || !isInt(t.tile_index) || t.tile_index >= l.cap || typeof t.member !== 'string') bad(`tiles[${i}] lacks sha256, pixels_sha256, path, member or a tile_index under the cap`);
    if (!isInt(t.y) || (t.aligned !== 'top' && t.aligned !== 'bottom') || !isInt(t.overlap_px) || !isMap(t.source) || typeof t.source.path !== 'string' || !isSha64(t.source.sha256)) bad(`tiles[${i}] lacks y, aligned, overlap_px or its source`);
    if (t.asked !== undefined && (!Array.isArray(t.asked) || t.asked.length === 0 || !t.asked.every((c) => typeof c === 'string'))) {
      bad(`tiles[${i}].asked must be a non-empty list of criterion ids`);
    }
    const vp = vps.get(multiTarget ? `${t.target ?? ''}/${t.member}` : t.member);
    if (!vp || t.width !== vp.width || t.height !== vp.height) bad(`tiles[${i}] is not its member's viewport size`);
    if (isAbsolute(t.path) || t.path.split('/').includes('..')) bad(`tiles[${i}] path is not relative to the root`);
    const p = join(l.root, t.path);
    if (!existsSync(p) || !under(l.root, p)) bad(`tiles[${i}] file is missing or outside the root`);
    abs.set(t.id, p);
  }
  return { list: l, sha256: sha256(bytes!), abs };
}

/**
 * [review M1, m2] Every tile of a list re-derived from its source, before a session sends one: the tile's member is a
 * run of `runs` (re-checked by the caller) whose folder is the list's; its state is a state of that run whose stored
 * screenshot resolves (inside the run folder, no link out) to the tile's source path; the source's SHA-256 is the
 * recorded one and its measured size the recorded one; the tile's window is the one the list's cap and
 * min_last_fraction give; cutting the source again gives exactly the tile's pixels; and the tile file holds them.
 * Throws a Refusal naming the first tile that fails. `deps.tmp` is a new folder, removed afterwards.
 */
export function verifyTiles(list: TileList, abs: ReadonlyMap<string, string>, runs: readonly EligibleRun[], deps: TileDeps): { image_tool: string } {
  const refuse = (t: Tile, rule: string, why: string): never => {
    throw new Refusal(rule, `tile ${t.id}: ${why}; a tile is sent only when it is re-derived from an eligible run's stored screenshot`);
  };
  const matchRun = (t: Tile): { run: EligibleRun | undefined; rec: RunRecord | undefined } => {
    const run = runs.find((r) => r.member === t.member && (t.target === undefined || r.target === t.target));
    const rec = list.runs.find((r) => r.member === t.member && (t.target === undefined || (r.target ?? list.target) === t.target));
    return { run, rec };
  };
  const byState = new Map<string, Tile[]>();
  for (const t of list.tiles) {
    const { run, rec } = matchRun(t);
    if (!run || !rec || realpathSync(rec.dir) !== run.dir) refuse(t, 'tile-not-from-run', `member ${t.member} is not a run of the list`);
    const k = `${t.target ?? ''}\u0000${t.member}\u0000${t.state_id}`;
    byState.set(k, [...(byState.get(k) ?? []), t]);
  }
  mkdirSync(deps.tmp, { recursive: true, mode: 0o700 });
  try {
    for (const tiles of byState.values()) {
      const t0 = tiles[0]!;
      const { run } = matchRun(t0);
      const st = run!.states.find((x) => x.id === t0.state_id);
      if (!st || st.screenshot === null) refuse(t0, 'tile-not-from-run', `state ${t0.state_id} has no stored screenshot in run ${basename(run!.dir)}`);
      const src = insideRun(run!.dir, st!.screenshot!.path);
      if (src === null) refuse(t0, 'tile-not-from-run', 'the state\'s stored screenshot is missing or resolves outside its run folder');
      const bytes = readFileSync(src!);
      const srcSha = sha256(bytes);
      const size = imageSize(deps, bytes, st!.screenshot!.format);
      const { width: vw, height: vh } = run!.viewport;
      const validWindows = size === null || notCutReason(size, vw, vh) !== null
        ? null
        : list.triage_sha256
          ? allTiles(size.height, vh, list.min_last_fraction)
          : plannedTiles(size.height, vh, list.cap, list.min_last_fraction).tiles;
      for (const t of tiles) {
        if (routePath(st!.route) !== t.route && st!.route !== t.route) refuse(t, 'tile-not-from-run', 'its route is not its state\'s');
        if (!existsSync(t.source.path) || realpathSync(t.source.path) !== src) refuse(t, 'tile-not-from-run', 'its source path is not its state\'s stored screenshot');
        if (srcSha !== t.source.sha256) refuse(t, 'tile-source-changed', 'its source image\'s SHA-256 is not the recorded one');
        if (size === null || size.width !== t.source.width || size.height !== t.source.height) refuse(t, 'tile-source-changed', 'its source image\'s measured size is not the recorded one');
        const w = validWindows?.find((x) => x.k === t.tile_index);
        if (!w || w.y !== t.y || w.aligned !== t.aligned || w.overlap !== t.overlap_px) refuse(t, 'tile-window-differs', `its window (y ${t.y}, ${t.aligned}) is not one the list's cap and min_last_fraction give`);
      }
      const files = tiles.map((t) => join(deps.tmp, `${t.id}.rgba`));
      const r = cutWindows(deps, bytes, st!.screenshot!.format, vw, vh, tiles.map((t) => ({ k: t.tile_index, y: t.y, aligned: t.aligned, overlap: t.overlap_px })), files, true);
      if (!r.ok) refuse(t0, 'tile-recut-failed', `its source could not be cut again (${r.err.split('\n')[0] ?? ''})`);
      for (const [i, t] of tiles.entries()) {
        const recut = sha256(readFileSync(files[i]!));
        rmSync(files[i]!, { force: true });
        const f = abs.get(t.id);
        const tileBytes = f === undefined ? null : readFileSync(f);
        const tilePixels = tileBytes === null ? null : pixelHash(deps, tileBytes, 'png');
        if (tileBytes === null || sha256(tileBytes) !== t.sha256) refuse(t, 'tile-changed', 'the tile file\'s SHA-256 is not the recorded one');
        if (recut !== t.pixels_sha256 || tilePixels !== recut) refuse(t, 'tile-recut-differs', 'cutting its source again does not give its pixels');
      }
    }
  } finally {
    rmSync(deps.tmp, { recursive: true, force: true });
  }
  return { image_tool: imageToolVersion(deps) };
}

// ------------------------------------------------------------------------------------------ rubric overlays

export interface Persona { schema: 1; id: string; who: string; knowledge: string; goal: string; tasks: Record<string, string>; size: string; device: string; point_of_view: string; storage_state: null }
export interface Overlay {
  schema: 1;
  status: 'draft' | 'confirmed';
  confirmed_by: string | null;
  confirmed_at: string | null;
  target: string;
  view: string;
  page_state: string;
  tiling: { cap_per_state: number; min_last_fraction: number };
  /** Criteria asked on tile 0 only, beyond rubric.yaml's own `stops: first` (decision 31: cleanliness). */
  stops_first: string[];
  /** Criteria asked on flagged tiles only (decision 32: readability). */
  flagged_only: string[];
  /** Whether cleanliness may be asked on flagged later tiles (k > 0); requires designer's recorded reading. */
  cleanliness_on_flagged_later_tiles: boolean;
  cleanliness_later_tiles_note: string | null;
  /** Crawl members intentionally not judged by this overlay (e.g. tablet on ariadne-ui). */
  not_judged_members: Record<string, string>;
  personas: Record<string, Persona>;
  applicability: Record<string, string[]>;
}
const OVERLAY_KEYS = [
  'schema', 'status', 'confirmed_by', 'confirmed_at', 'target', 'view', 'page_state', 'tiling',
  'stops_first', 'flagged_only', 'cleanliness_on_flagged_later_tiles', 'cleanliness_later_tiles_note',
  'not_judged_members', 'personas', 'applicability',
];
const PERSONA_KEYS = ['schema', 'id', 'who', 'knowledge', 'goal', 'tasks', 'size', 'device', 'point_of_view', 'storage_state'];

/**
 * Reads a rubric overlay (flayr, ariadne-ui, or public-site overlay): per member a persona (C3), per persona
 * the criteria asked (ids of rubric.yaml), stops_first, flagged_only, cleanliness_on_flagged_later_tiles,
 * not_judged_members, and tiling. Throws a Refusal naming what is wrong.
 */
export function readOverlay(file: string, criteria: readonly string[]): Overlay {
  let d: unknown;
  try {
    d = readYaml(file);
  } catch (e) {
    throw new Refusal('bad-overlay', `${basename(file)}: ${(e as Error).message}`);
  }
  const bad = (why: string): never => {
    throw new Refusal('bad-overlay', `${basename(file)} ${why}`);
  };
  if (!isMap(d) || d.schema !== 1) bad('is not schema 1');
  const o = d as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !OVERLAY_KEYS.includes(k));
  if (extra.length > 0) bad(`has unknown keys: ${extra.join(', ')}`);
  if (o.status !== 'draft' && o.status !== 'confirmed') bad('status is draft or confirmed');
  if (typeof o.target !== 'string' || !SLUG_RE.test(o.target) || typeof o.view !== 'string' || !SLUG_RE.test(o.view) || typeof o.page_state !== 'string' || !SLUG_RE.test(o.page_state)) {
    bad('must name slug target, view and page_state');
  }
  const t = o.tiling;
  if (!isMap(t) || !isInt(t.cap_per_state, 1) || typeof t.min_last_fraction !== 'number' || !(t.min_last_fraction >= 0 && t.min_last_fraction < 1)) {
    bad('tiling is { cap_per_state >= 1, min_last_fraction 0 to under 1 }');
  }
  const sf = o.stops_first;
  if (!Array.isArray(sf) || !sf.every((c) => typeof c === 'string' && criteria.includes(c)) || new Set(sf).size !== sf.length) {
    bad('stops_first is not a list of rubric criteria');
  }
  let flaggedOnly: string[] = [];
  if (o.flagged_only !== undefined) {
    if (!Array.isArray(o.flagged_only) || !o.flagged_only.every((c) => typeof c === 'string' && criteria.includes(c)) || new Set(o.flagged_only).size !== o.flagged_only.length) {
      bad('flagged_only is not a list of rubric criteria');
    }
    flaggedOnly = [...(o.flagged_only as string[])];
  }
  let cleanlinessLater = false;
  if (o.cleanliness_on_flagged_later_tiles !== undefined) {
    if (typeof o.cleanliness_on_flagged_later_tiles !== 'boolean') {
      bad('cleanliness_on_flagged_later_tiles must be a boolean');
    }
    cleanlinessLater = o.cleanliness_on_flagged_later_tiles as boolean;
  }
  let cleanlinessNote: string | null = null;
  if (o.cleanliness_later_tiles_note !== undefined && o.cleanliness_later_tiles_note !== null) {
    if (typeof o.cleanliness_later_tiles_note !== 'string' || !o.cleanliness_later_tiles_note.trim() || FORBIDDEN_CHAR.test(o.cleanliness_later_tiles_note)) {
      bad('cleanliness_later_tiles_note must be plain non-empty text or null');
    }
    cleanlinessNote = (o.cleanliness_later_tiles_note as string).trim();
  }
  if (cleanlinessLater && o.status === 'confirmed' && cleanlinessNote === null) {
    bad('sets cleanliness_on_flagged_later_tiles: true without recording cleanliness_later_tiles_note');
  }
  const notJudgedMembers: Record<string, string> = {};
  if (o.not_judged_members !== undefined) {
    if (!isMap(o.not_judged_members)) bad('not_judged_members must be a mapping');
    for (const [m, why] of Object.entries(o.not_judged_members as Record<string, unknown>)) {
      if (!SLUG_RE.test(m) || typeof why !== 'string' || !why.trim() || FORBIDDEN_CHAR.test(why)) {
        bad(`not_judged_members.${m} must be plain non-empty text`);
      }
      notJudgedMembers[m] = (why as string).trim();
    }
  }
  if (!isMap(o.personas) || Object.keys(o.personas).length === 0) bad('has no personas');
  const ids = new Set<string>();
  for (const [member, p] of Object.entries(o.personas as Record<string, unknown>)) {
    if (Object.hasOwn(notJudgedMembers, member)) bad(`member ${member} cannot be in both personas and not_judged_members`);
    if (!isMap(p) || Object.keys(p).some((k) => !PERSONA_KEYS.includes(k)) || p.schema !== 1) bad(`personas.${member} is not a C3 persona (schema 1, its keys only)`);
    const q = p as Record<string, unknown>;
    for (const k of ['id', 'who', 'knowledge', 'goal', 'device', 'point_of_view']) if (typeof q[k] !== 'string' || !(q[k] as string).trim()) bad(`personas.${member}.${k} is required`);
    // [triage-and-judge review F6] Match pinned SimMan parsePersona rules (engine/judge.mjs).
    if (q.knowledge !== 'new' && q.knowledge !== 'returning') bad(`personas.${member}.knowledge must be new or returning (got ${JSON.stringify(q.knowledge)})`);
    const sentence = (value: unknown): boolean =>
      typeof value === 'string' && Boolean(value.trim()) && value.length <= 300 && !/[\r\n]/.test(value.trim());
    for (const field of ['who', 'goal']) {
      if (!sentence(q[field])) bad(`personas.${member}.${field} must be one sentence (<= 300 chars)`);
    }
    if ((q.point_of_view as string).length > 2000) bad(`personas.${member}.point_of_view exceeds 2000 chars`);
    const device = /^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?(?:,touch)?$/.exec(q.device as string);
    const dimensions = device && [Number(device[1]), Number(device[2]), Number(device[3] ?? 1)];
    if (!dimensions || dimensions.some((n) => !Number.isFinite(n) || n <= 0)) {
      bad(`personas.${member}.device must be WxH[@scale][,touch]`);
    }
    if (!SLUG_RE.test(member) || !SLUG_RE.test(q.id as string) || q.size !== member) bad(`personas.${member} needs an id and size ${member}`);
    if (q.storage_state !== null && q.storage_state !== undefined) bad(`personas.${member}.storage_state must be null: the judge reads stored images`);
    if (q.tasks !== undefined && q.tasks !== null) {
      if (!isMap(q.tasks)) bad(`personas.${member}.tasks is a mapping`);
      for (const [tv, tt] of Object.entries(q.tasks as Record<string, unknown>)) {
        if (!SLUG_RE.test(tv) || !sentence(tt)) {
          bad(`personas.${member}.tasks.${tv} must map a view slug to one sentence`);
        }
      }
    }
    if (ids.has(q.id as string)) bad(`persona id ${q.id as string} is used twice`);
    ids.add(q.id as string);
  }
  if (!isMap(o.applicability)) bad('has no applicability');
  for (const id of ids) {
    const row = (o.applicability as Record<string, unknown>)[id];
    if (!Array.isArray(row) || row.length === 0 || !row.every((c) => typeof c === 'string' && criteria.includes(c)) || new Set(row).size !== row.length) {
      bad(`applicability.${id} is not a list of rubric criteria`);
    }
  }
  for (const k of Object.keys(o.applicability as object)) if (!ids.has(k)) bad(`applicability.${k} names no persona of the overlay`);
  if (o.status === 'confirmed' && (typeof o.confirmed_by !== 'string' || !o.confirmed_by.trim() || typeof o.confirmed_at !== 'string' || Number.isNaN(Date.parse(o.confirmed_at)))) {
    bad('is confirmed without confirmed_by and a confirmed_at date');
  }
  const personas: Record<string, Persona> = {};
  for (const [m, p] of Object.entries(o.personas as Record<string, Record<string, unknown>>)) {
    personas[m] = { ...(p as unknown as Persona), tasks: isMap(p.tasks) ? (p.tasks as Record<string, string>) : {}, storage_state: null };
  }
  return {
    ...(o as unknown as Overlay),
    stops_first: [...(sf as string[])],
    flagged_only: flaggedOnly,
    cleanliness_on_flagged_later_tiles: cleanlinessLater,
    cleanliness_later_tiles_note: cleanlinessNote,
    not_judged_members: notJudgedMembers,
    personas,
  };
}

/**
 * The rubric every untriaged tile is judged with: rubric.yaml's scale, criteria, severity and conditions, and the
 * overlay's applicability under the one view and page state; a criterion the overlay lists in stops_first gets
 * `stops: first` (SimMan asks it on scroll stop 0 only). Questions, notes and anchors are rubric.yaml's, unchanged.
 */
export function flayrRubricText(rubricFile: string, overlay: Overlay): string {
  const r = readYaml(rubricFile);
  if (!isMap(r) || !Array.isArray(r.criteria)) throw new Refusal('bad-rubric', 'rubric.yaml is not a mapping with criteria');
  const rows: Record<string, string[]> = {};
  for (const p of Object.values(overlay.personas)) rows[p.id] = [...(overlay.applicability[p.id] ?? [])];
  const criteria = r.criteria.map((c) => (isMap(c) && overlay.stops_first.includes(String(c.id)) ? { ...c, stops: 'first' } : c));
  const out = { schema: 1, scale: r.scale, criteria, severity: r.severity, conditions: {}, applicability: { [overlay.view]: { [overlay.page_state]: rows } } };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/**
 * Per-tile rubric text for a triaged tile (decision 32): validates that every asked criterion is a subset of the
 * overlay's applicability for that member's persona, enforces `cleanliness_on_flagged_later_tiles` on k > 0, and
 * emits a rubric whose applicability contains ONLY `asked` for that persona. Refuses anything unlisted before any call.
 */
export function flayrRubricTextFor(
  rubricFile: string,
  overlay: Overlay,
  member: string,
  asked: readonly string[],
  tileIndex: number,
  triageFlags: readonly string[] = [],
): string {
  const persona = overlay.personas[member];
  if (!persona) {
    const why = overlay.not_judged_members[member];
    throw new Refusal('no-persona', why ? `member ${member} is not judged (${why})` : `overlay has no persona for member ${member}`);
  }
  const allowed = new Set(overlay.applicability[persona.id] ?? []);
  if (asked.length === 0) throw new Refusal('no-criteria', `tile on member ${member} has no criteria to ask`);
  const seen = new Set<string>();
  for (const c of asked) {
    if (seen.has(c)) throw new Refusal('criterion-duplicate', `criterion ${c} asked twice on one tile`);
    seen.add(c);
    if (!allowed.has(c)) {
      throw new Refusal('criterion-not-allowed', `criterion ${c} is not in overlay applicability for ${persona.id} (${[...allowed].join(', ')})`);
    }
    if (overlay.flagged_only.includes(c) && triageFlags.length === 0) {
      throw new Refusal('criterion-flagged-only', `criterion ${c} is flagged_only in the overlay but this tile has no flags`);
    }
    if (tileIndex > 0 && c === 'cleanliness' && !overlay.cleanliness_on_flagged_later_tiles) {
      throw new Refusal('cleanliness-on-later-tile', 'cleanliness is asked on tile 0 only (cleanliness_on_flagged_later_tiles is false)');
    }
  }
  const r = readYaml(rubricFile);
  if (!isMap(r) || !Array.isArray(r.criteria)) throw new Refusal('bad-rubric', 'rubric.yaml is not a mapping with criteria');
  // In tile mode SimMan always judges a single tile as scroll stop 0; we still preserve rubric.yaml's stops unless
  // explicitly asking a criterion on a later tile that the overlay allowed.
  const criteria = r.criteria.map((c) => {
    if (!isMap(c)) return c;
    const id = String(c.id);
    if (tileIndex > 0 && asked.includes(id)) {
      // Remove stops: 'first' only if the triage+overlay explicitly asked this criterion on k > 0
      const copy = { ...c };
      if (copy.stops === 'first') delete copy.stops;
      return copy;
    }
    return overlay.stops_first.includes(id) ? { ...c, stops: 'first' } : c;
  });
  const out = {
    schema: 1,
    scale: r.scale,
    criteria,
    severity: r.severity,
    conditions: {},
    applicability: { [overlay.view]: { [overlay.page_state]: { [persona.id]: [...asked] } } },
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** Narrowed rubric text for walk mode (capture-index triage): keeps rubric.yaml unchanged except narrowing applicability for one (view, page_state, persona) to `asked`. */
export function walkRubricTextFor(
  rubricFile: string,
  view: string,
  pageState: string,
  personaId: string,
  asked: readonly string[],
): string {
  if (asked.length === 0) throw new Refusal('no-criteria', `${view}/${pageState}/${personaId}: no criteria to ask`);
  const r = readYaml(rubricFile);
  if (!isMap(r) || !Array.isArray(r.criteria)) throw new Refusal('bad-rubric', 'rubric.yaml is not a mapping with criteria');
  const defined = new Set(r.criteria.filter(isMap).map((c) => String(c.id)));
  const seen = new Set<string>();
  for (const c of asked) {
    if (seen.has(c)) throw new Refusal('criterion-duplicate', `criterion ${c} asked twice`);
    seen.add(c);
    if (!defined.has(c)) throw new Refusal('criterion-unknown', `criterion ${c} is not in rubric.yaml`);
  }
  const out = {
    schema: 1,
    scale: r.scale,
    criteria: r.criteria,
    severity: r.severity,
    conditions: r.conditions ?? {},
    applicability: { [view]: { [pageState]: { [personaId]: [...asked] } } },
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** Each criterion's stops as the tile rubric has them (rubric.yaml's, with the overlay's stops_first). */
export function tileStops(rubricFile: string, overlay: Overlay): Map<string, string> {
  const r = readYaml(rubricFile);
  const out = new Map<string, string>();
  for (const c of isMap(r) && Array.isArray(r.criteria) ? r.criteria.filter(isMap) : []) {
    out.set(String(c.id), overlay.stops_first.includes(String(c.id)) ? 'first' : typeof c.stops === 'string' ? c.stops : 'all');
  }
  return out;
}

/** A persona of the overlay as the C3 file SimMan reads (JSON, which YAML reads). */
export const personaText = (p: Persona): string => `${JSON.stringify({ ...p, tasks: p.tasks, storage_state: null }, null, 2)}\n`;

/** The criterion ids of rubric.yaml. */
export function rubricCriteria(rubricFile: string): string[] {
  const r = readYaml(rubricFile);
  return isMap(r) && Array.isArray(r.criteria) ? r.criteria.filter(isMap).map((c) => String(c.id)) : [];
}

/** A file of this checkout, byte for byte as HEAD commits it: its real path and text, or null. */
function committed(repoRoot: string, file: string): { real: string; text: string } | null {
  if (!existsSync(file)) return null;
  const real = realpathSync(file);
  const rootReal = realpathSync(repoRoot);
  const rel = real.startsWith(`${rootReal}${sep}`) ? real.slice(rootReal.length + 1) : null;
  const text = readFileSync(real, 'utf8');
  return rel !== null && headFile(repoRoot, rel) === text ? { real, text } : null;
}

/** The overlay must be the committed file (byte for byte at HEAD) and confirmed for a session. */
export function checkCommittedOverlay(repoRoot: string, file: string, criteria: readonly string[]): { overlay: Overlay; sha256: string } {
  const c = committed(repoRoot, file);
  if (c === null) throw new Refusal('overlay-not-committed', 'the rubric overlay must be a file of this checkout, unchanged from HEAD');
  const overlay = readOverlay(c.real, criteria);
  if (overlay.status !== 'confirmed') throw new Refusal('overlay-draft', 'the rubric overlay is a draft: the ui-designer confirms it (status confirmed, confirmed_by, confirmed_at) before any tile is judged');
  return { overlay, sha256: sha256(c.text) };
}

// ------------------------------------------------------------------------------------------ the owner gate

export interface OwnerGate {
  schema: 1; kind: 'flayr-owner-gate'; owner: string; said_at: string; wording: string; option: string;
  tile_list_sha256: string; tiles: number; overlay_sha256: string;
  /** The projection the owner agreed to, the reservation it needs, and the stop rules that bound it (review M4). */
  projection_usd: number; reservation_usd: number; failure_allowance_images: number; max_beyond_projection_usd: number;
  recorded_by: string; recorded_at: string;
}
const GATE_KEYS = ['schema', 'kind', 'owner', 'said_at', 'wording', 'option', 'tile_list_sha256', 'tiles', 'overlay_sha256', 'projection_usd', 'reservation_usd',
  'failure_allowance_images', 'max_beyond_projection_usd', 'recorded_by', 'recorded_at'];
/** Control, format and separator characters: the C12 rule (findings.ts FORBIDDEN_CHAR). */
const FORBIDDEN = FORBIDDEN_CHAR;

/** Checks an owner-gate record's shape (it is written by flayr-judge.ts gate). */
export function checkGateShape(v: unknown): OwnerGate {
  const bad = (why: string): never => {
    throw new Refusal('no-owner-gate', `the owner-gate record ${why}: no tile is sent before the owner's yes (decision 30)`);
  };
  if (!isMap(v) || v.schema !== 1 || v.kind !== 'flayr-owner-gate') bad('is not schema 1 of kind flayr-owner-gate');
  const g = v as Record<string, unknown>;
  if (Object.keys(g).some((k) => !GATE_KEYS.includes(k)) || GATE_KEYS.some((k) => !Object.hasOwn(g, k))) bad(`does not hold exactly ${GATE_KEYS.join(', ')}`);
  for (const k of ['owner', 'wording', 'option', 'recorded_by']) {
    if (typeof g[k] !== 'string' || !(g[k] as string).trim() || FORBIDDEN.test(g[k] as string) || (g[k] as string).length > 2000) bad(`has no ${k} (plain text)`);
  }
  for (const k of ['said_at', 'recorded_at']) if (typeof g[k] !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(g[k] as string) || Number.isNaN(Date.parse(g[k] as string))) bad(`has no ${k} date`);
  if (!isSha64(g.tile_list_sha256) || !isInt(g.tiles, 1) || !isSha64(g.overlay_sha256)) bad('lacks the tile list SHA-256, its tile count or the overlay SHA-256');
  for (const k of ['projection_usd', 'reservation_usd', 'max_beyond_projection_usd']) if (typeof g[k] !== 'number' || !((g[k] as number) >= 0)) bad(`lacks ${k}`);
  if (!isInt(g.failure_allowance_images, 1)) bad('lacks failure_allowance_images');
  return g as unknown as OwnerGate;
}

/**
 * [review M1, n6] The gate for a tile list: a committed file of this checkout (unchanged at HEAD, so a yes cannot be
 * made up in scratch), well formed, naming this list's SHA-256 and tile count and the overlay's SHA-256.
 */
export function checkGate(file: string | null, want: { listSha: string; tiles: number; overlaySha: string; repoRoot: string }): { gate: OwnerGate; sha256: string; file: string } {
  if (file === null || !existsSync(file)) throw new Refusal('no-owner-gate', 'there is no owner-gate record: no tile is sent before the owner\'s yes (decision 30)');
  const c = committed(want.repoRoot, file);
  if (c === null) throw new Refusal('gate-not-committed', 'the owner-gate record must be a file of this checkout, committed and unchanged from HEAD (flayr-judge.ts gate writes it; the orchestrator commits it)');
  let v: unknown;
  try {
    v = JSON.parse(c.text);
  } catch {
    throw new Refusal('no-owner-gate', 'the owner-gate record is not JSON');
  }
  const gate = checkGateShape(v);
  if (gate.tile_list_sha256 !== want.listSha) throw new Refusal('gate-other-list', 'the owner-gate record names another tile list (its SHA-256 differs): the owner said yes to a different set of tiles');
  if (gate.tiles !== want.tiles) throw new Refusal('gate-other-list', `the owner-gate record names ${gate.tiles} tiles, the list holds ${want.tiles}`);
  if (gate.overlay_sha256 !== want.overlaySha) throw new Refusal('gate-other-overlay', 'the owner-gate record names another rubric overlay (its SHA-256 differs): the applicability changed after the yes');
  return { gate, sha256: sha256(c.text), file: c.real };
}

/**
 * [review M4] The figures a gate binds, from the committed settings and limits.
 */
export function gateFigures(s: { cost_per_image_usd: number | null; asks: number; rejudge_unscored_fraction: number }, maxCostPerCall: number, setImages: number, tiles: number, asks = s.asks):
  { projection_usd: number; reservation_usd: number; failure_allowance_images: number; max_beyond_projection_usd: number; worst_per_image_usd: number; per_image_usd: number } {
  const r2 = (n: number): number => Math.round(n * 100) / 100;
  const perImage = ((s.cost_per_image_usd ?? 0) / s.asks) * asks;
  const worst = asks * ATTEMPTS * maxCostPerCall;
  const images = tiles + setImages;
  const allowance = Math.max(1, Math.ceil(s.rejudge_unscored_fraction * images));
  return {
    projection_usd: r2(images * perImage + allowance * worst), reservation_usd: r2(judgeReservationUsd(images, asks, s)), failure_allowance_images: allowance,
    max_beyond_projection_usd: r2(worst), worst_per_image_usd: worst, per_image_usd: perImage,
  };
}

/** [review M2] The marker beside a gate that says a session has used it. */
export const gateUsedPath = (gateFile: string): string => `${gateFile}${GATE_USED_SUFFIX}`;


// ------------------------------------------------------------------------------------------ the dry projection

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
/** Nearest-rank percentile. */
const percentile = (xs: readonly number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
};

export const DRY_CAPS = ['1', '2', '3', 'uncapped'] as const;
export interface DryRow {
  member: string; states: number; images: number; unjudged: number; not_cut: number; full_page_images: number; viewport_only_images: number;
  tiles_per_image: { median: number; p90: number; max: number };
  tiles_at_cap: Record<string, number>;
  /** Bottom-aligned last tiles (uncapped), and remainders under min_last_fraction that give no tile. */
  bottom_tiles: number; dropped_remainders: number;
  /** Per criterion of the member's overlay row: the tiles it is asked on, by cap. */
  asked: Record<string, Record<string, number>>;
}
const capNum = (c: string): number => (c === 'uncapped' ? Number.MAX_SAFE_INTEGER : Number(c));

/**
 * One run's dry row. `measure` gives a state's stored image size as measured (null: unreadable); the CLI measures with
 * ImageMagick. Without it the state's recorded size is used. The crawler's kind label is never read. `criteria` is the
 * member's overlay row with each criterion's stops.
 */
export function dryRow(run: EligibleRun, minLast: number, measure?: (st: RunState) => { width: number; height: number } | null, criteria: { id: string; first: boolean }[] = []): DryRow {
  const { width: vw, height: vh } = run.viewport;
  const sizes = run.states.map((s) => (s.screenshot === null ? null : measure ? measure(s) : { width: s.screenshot.width, height: s.screenshot.height }));
  const cut = sizes.filter((x): x is { width: number; height: number } => x !== null && notCutReason(x, vw, vh) === null);
  const n = cut.map((x) => tilesOf(x.height, vh, minLast));
  const at = (cap: string): number => n.reduce((a, k) => a + Math.min(k, capNum(cap)), 0);
  const asked: Record<string, Record<string, number>> = {};
  for (const c of criteria) asked[c.id] = Object.fromEntries(DRY_CAPS.map((cap) => [cap, c.first ? cut.length : at(cap)]));
  return {
    member: run.member, states: run.states.length, images: cut.length, unjudged: run.states.length - cut.length,
    not_cut: sizes.filter((x) => x !== null && notCutReason(x, vw, vh) !== null).length,
    full_page_images: cut.filter((x) => captureOf(x.height, vh) === 'full-page').length, viewport_only_images: cut.filter((x) => captureOf(x.height, vh) === 'viewport-only').length,
    tiles_per_image: { median: median(n), p90: percentile(n, 90), max: n.length ? Math.max(...n) : 0 },
    tiles_at_cap: Object.fromEntries(DRY_CAPS.map((c) => [c, at(c)])),
    bottom_tiles: cut.filter((x) => allTiles(x.height, vh, minLast).some((t) => t.aligned === 'bottom')).length,
    dropped_remainders: cut.filter((x) => x.height % vh > 0 && !allTiles(x.height, vh, minLast).some((t) => t.aligned === 'bottom')).length,
    asked,
  };
}

/** The projection table as text: one row per run and a total, the cost of each cap at `usdPerImage`. */
export function renderDry(rows: readonly DryRow[], usdPerImage: number, setImages: number, estimate: { states: number; members: number } | null, minLast = 0): string {
  const usd = (n: number): string => (n * usdPerImage).toFixed(2);
  const lines = [
    `dry projection at USD ${usdPerImage} per image, min_last_fraction ${minLast} (no tile written, no call made)`,
    '| run (member) | states | images cut | unjudged (of which not cut for size) | full page / viewport only (measured) | tiles per image: median / p90 / max | last tile bottom-aligned / remainder dropped | cap 1 | cap 2 | cap 3 | uncapped |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  const cell = (n: number): string => `${n} (USD ${usd(n)})`;
  for (const r of rows) {
    lines.push(`| ${r.member} | ${r.states} | ${r.images} | ${r.unjudged} (${r.not_cut}) | ${r.full_page_images} / ${r.viewport_only_images} | ${r.tiles_per_image.median} / ${r.tiles_per_image.p90} / ${r.tiles_per_image.max} | ${r.bottom_tiles} / ${r.dropped_remainders} | ${DRY_CAPS.map((c) => cell(r.tiles_at_cap[c] ?? 0)).join(' | ')} |`);
  }
  if (rows.length > 1) {
    const sum = (f: (r: DryRow) => number): number => rows.reduce((a, r) => a + f(r), 0);
    lines.push(`| all | ${sum((r) => r.states)} | ${sum((r) => r.images)} | ${sum((r) => r.unjudged)} (${sum((r) => r.not_cut)}) | ${sum((r) => r.full_page_images)} / ${sum((r) => r.viewport_only_images)} | | ${sum((r) => r.bottom_tiles)} / ${sum((r) => r.dropped_remainders)} | ${DRY_CAPS.map((c) => cell(sum((r) => r.tiles_at_cap[c] ?? 0))).join(' | ')} |`);
  }
  lines.push(`plus the calibration set once: ${setImages} images, USD ${usd(setImages)}`);
  for (const r of rows) {
    const ids = Object.keys(r.asked);
    if (ids.length === 0) continue;
    lines.push('', `tiles on which each criterion is asked (${r.member}, the overlay's row; a stops: first criterion only on tile 0):`, '| criterion | cap 1 | cap 2 | cap 3 | uncapped |', '|---|---|---|---|---|');
    for (const id of ids) lines.push(`| ${id} | ${DRY_CAPS.map((c) => r.asked[id]?.[c] ?? 0).join(' | ')} |`);
  }
  if (estimate !== null && rows.length > 0) {
    const states = rows.reduce((a, r) => a + r.images, 0) / rows.length;
    lines.push('', `ESTIMATE (not measured): ${estimate.states} states with an image on each of ${estimate.members} members, assuming every member's pages split into tiles as the runs above do (the mean per state of the runs given; tablet and phone pages are taller, so their real counts lie toward the upper bound)`);
    lines.push('| cap | tiles per state (sample) | estimated tiles | estimated USD | upper bound (states x cap) | upper bound USD |', '|---|---|---|---|---|---|');
    for (const c of DRY_CAPS) {
      const per = rows.reduce((a, r) => a + (r.tiles_at_cap[c] ?? 0), 0) / rows.length / states;
      const est = Math.round(per * estimate.states * estimate.members);
      const ub = c === 'uncapped' ? null : Number(c) * estimate.states * estimate.members;
      lines.push(`| ${c} | ${per.toFixed(2)} | ${est} | ${usd(est)} | ${ub ?? 'none'} | ${ub === null ? 'none' : usd(ub)} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}


// ------------------------------------------------------------------------------------------ the layout check

export function checkRunReport(dir: string, opts: EligibilityOptions = {}): { eligible: boolean; text: string } {
  const L: string[] = [];
  const abs = resolve(dir);
  L.push(`run folder:        ${abs}`);
  if (!existsSync(join(abs, 'graph.json'))) {
    L.push('verdict:           NOT eligible [no-graph]: there is no graph.json in that folder (a run folder is <ARIADNE_RUNS>/<run>)');
    return { eligible: false, text: `${L.join('\n')}\n` };
  }
  let name = 'flayr';
  let source: unknown = null;
  let target: unknown = null;
  try {
    const g = JSON.parse(readFileSync(join(abs, 'graph.json'), 'utf8')) as { snapshot?: { target?: unknown; pin?: { name?: unknown; source?: unknown } } };
    target = g.snapshot?.target ?? null;
    if (typeof g.snapshot?.pin?.name === 'string' && SLUG_RE.test(g.snapshot.pin.name)) name = g.snapshot.pin.name;
    source = g.snapshot?.pin?.source ?? null;
  } catch {
    // reported by the eligibility check below
  }
  const base = dirname(dirname(realpathSync(abs)));
  const record = pinRecordPath(abs, name);
  L.push(`runs folder:       ${dirname(realpathSync(abs))} (ARIADNE_RUNS when the crawl ran)`);
  if (target === FLAYR_TARGET || source !== null) {
    L.push(`Ariadne home:      ${join(base, 'home')} (ARIADNE_HOME must have been this: a sibling of the runs folder)`);
    L.push(`pin record looked for: ${record} (${existsSync(record) ? 'present' : 'MISSING'})`);
    L.push(`snapshot pin:      name ${name}, source ${JSON.stringify(source)} (must be "record" or "env", with the record above present)`);
  }
  try {
    const run = checkRunEligibility(abs, opts);
    const detail = run.eligibility === 'signed-in'
      ? `pin ${run.pin!.repo} PR #${run.pin!.pr} deployment ${run.pin!.deploymentId}`
      : run.eligibility === 'ariadne-ui'
        ? `ariadne-ui fixture (${run.instance!.mode}) build ${run.instance!.build_sha.slice(0, 12)}`
        : `signed-out public ${run.public_target!.target} (${run.public_target!.origin})`;
    L.push(`eligibility class: ${run.eligibility}`);
    L.push(`verdict:           eligible: member ${run.member} (${run.viewport.width}x${run.viewport.height}), ${run.states.length} states, ${run.states.filter((x) => x.screenshot !== null).length} with a stored screenshot; ${detail}`);
    return { eligible: true, text: `${L.join('\n')}\n` };
  } catch (e) {
    L.push(`verdict:           NOT eligible ${e instanceof Refusal ? e.message.replace(/^refused /, '') : (e as Error).message}`);
    return { eligible: false, text: `${L.join('\n')}\n` };
  }
}

// ------------------------------------------------------------------------------------------ CLI

export const USAGE = `usage: flayr-tiles.ts --run <run folder> [--run ...] (--cap <n> | --triage <triage.json>) --out <new folder under ${TILE_ROOT}/> [--min-last-fraction <f>]
       flayr-tiles.ts --dry --run <run folder> [--run ...] [--overlay <file>] [--min-last-fraction <f>] [--usd-per-image <n>] [--estimate-states <n> --estimate-members <n>]
       flayr-tiles.ts --check-run <run folder> [--check-run ...]   (can it be judged, and exactly why not; exit 0 when every one can)
The pin record is read from the Ariadne home each run was made from (<lane base>/home/pins/<name>.json), never from a flag.`;

export function main(argv: readonly string[], deps?: TileDeps, out: (s: string) => void = (s) => process.stdout.write(s), err: (s: string) => void = (s) => process.stderr.write(s)): number {
  let v;
  try {
    v = parseArgs({
      args: [...argv], strict: true, allowPositionals: false,
      options: {
        run: { type: 'string', multiple: true }, cap: { type: 'string' }, triage: { type: 'string' },
        out: { type: 'string' }, overlay: { type: 'string' },
        'min-last-fraction': { type: 'string' }, dry: { type: 'boolean' }, 'usd-per-image': { type: 'string' },
        'estimate-states': { type: 'string' }, 'estimate-members': { type: 'string' }, 'set-images': { type: 'string' },
        'check-run': { type: 'string', multiple: true },
      },
    }).values;
  } catch (e) {
    err(`${(e as Error).message}\n${USAGE}\n`);
    return EXIT.usage;
  }
  try {
    if (v['check-run']?.length) {
      let all = true;
      for (const d of v['check-run']) {
        const r = checkRunReport(d);
        out(r.text);
        all &&= r.eligible;
      }
      return all ? EXIT.ok : EXIT.refused;
    }
    if (!v.run?.length) throw new Refusal('usage', `--run is required\n${USAGE}`, EXIT.usage);
    if (v.dry) {
      const runs = checkRuns(v.run.map((r) => resolve(r)));
      const before = runs.map((r) => folderHashes(r.dir).join('\n'));
      const dd = deps ?? productionTileDeps(process.env.TMPDIR ?? join(hostRoot(), 'scratch/tmp'));
      const rubric = join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml');
      const overlay = readOverlay(resolve(v.overlay ?? join(REPO, OVERLAY_REL)), rubricCriteria(rubric));
      const minLast = v['min-last-fraction'] === undefined ? overlay.tiling.min_last_fraction : Number(v['min-last-fraction']);
      const stops = tileStops(rubric, overlay);
      const rows = runs.map((r) => {
        const persona = overlay.personas[r.member];
        const crit = (persona ? overlay.applicability[persona.id] ?? [] : []).map((id) => ({ id, first: stops.get(id) === 'first' }));
        return dryRow(r, minLast, (st) => {
          const src = st.screenshot ? insideRun(r.dir, st.screenshot.path) : null;
          return src && st.screenshot ? imageSize(dd, src, st.screenshot.format) : null;
        }, crit);
      });
      const usdPerImage = v['usd-per-image'] === undefined ? 0.0557 : Number(v['usd-per-image']);
      const est = v['estimate-states'] === undefined ? null : { states: Number(v['estimate-states']), members: Number(v['estimate-members'] ?? runs.length) };
      out(renderDry(rows, usdPerImage, v['set-images'] === undefined ? 55 : Number(v['set-images']), est, minLast));
      const after = runs.map((r) => folderHashes(r.dir).join('\n'));
      if (after.some((h, i) => h !== before[i])) throw new Refusal('run-changed', 'a run folder changed during the dry projection', EXIT.failed);
      const trail = runs[0]!.pin_record ? `; pin record ${runs[0]!.pin_record}` : `; eligibility ${runs[0]!.eligibility}`;
      out(`run folders unchanged: ${runs.map((r, i) => `${basename(r.dir)} ${sha256(before[i] ?? '').slice(0, 12)}`).join(', ')}${trail}\n`);
      return EXIT.ok;
    }
    if ((v.cap === undefined && v.triage === undefined) || v.out === undefined) {
      throw new Refusal('usage', `(--cap or --triage) and --out are required\n${USAGE}`, EXIT.usage);
    }
    refuseParentComponent(v.out, '--out');
    const o = resolve(v.out);
    const { list, file } = makeTileList(
      {
        runs: v.run.map((r) => resolve(r)),
        cap: v.cap === undefined ? undefined : Number(v.cap),
        triage: v.triage === undefined ? undefined : resolve(v.triage),
        minLast: v['min-last-fraction'] === undefined ? 0.25 : Number(v['min-last-fraction']),
        out: o,
      },
      deps ?? productionTileDeps(join(o, 'tmp')),
    );
    out(`${file}: ${list.tiles.length} tiles of ${list.runs.reduce((a, r) => a + r.with_image, 0)} states with an image, ${list.unjudged.length} unjudged; sha256 ${createHash('sha256').update(readFileSync(file)).digest('hex')}\n`);
    return EXIT.ok;
  } catch (e) {
    if (e instanceof Refusal) {
      err(`flayr-tiles: ${e.message}\n`);
      return e.code;
    }
    err(`flayr-tiles: failed: ${(e as Error).message}\n`);
    return EXIT.failed;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
