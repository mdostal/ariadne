// The flayr tile list of plan ui-quality-passes (story flayr-judge-once, planner decisions 30 and 31). It reads the run
// folders of the signed-in crawl of the pinned flayr preview, READ ONLY, refuses any run that is not a pin run signed in
// as a +clerk_test user on a Clerk development instance, and cuts each state's stored screenshot into tiles of the
// member's viewport size: the tiles stand for the scroll stops and are what the tile mode of judge-session.ts sends. It
// also holds what the tile mode and flayr-judge.ts share: the tile list reader, the re-derivation of every tile from its
// source (verifyTiles), the flayr rubric overlay and the owner-gate record. No model is called and no key is held.
//
//   node --import tsx scripts/ui-quality/flayr-tiles.ts --run <member run folder> [--run ...] --cap <n>
//     --out <new folder under /pantheon/scratch/> [--min-last-fraction <0..1>]
//   node --import tsx scripts/ui-quality/flayr-tiles.ts --dry --run <folder> [--run ...] [--overlay <file>]
//     [--min-last-fraction <f>] [--usd-per-image <n>] [--estimate-states <n>] [--estimate-members <n>]
//
// Run eligibility [SEC, decision 30]. A run folder is read through its graph.json (the snapshot the crawler stores:
// { snapshot, states, edges }); these fields are read, and a run is refused unless every one holds:
//   snapshot.target            'flayr' (FLAYR_TARGET)
//   snapshot.schemaVersion     2
//   snapshot.viewport          { name, width, height }: the member and its tile size
//   snapshot.pin               the pin citation (src/pin.ts pinCitation on feat/signed-in-pinned-preview): name, url (an
//                              https origin), source record|env, repo, pr, branch, commit (40 hex), deploymentId,
//                              recordedAt; a snapshot with no pin is a signed-out or unpinned crawl and is refused
//   snapshot.startUrl          on the pin's origin
//   snapshot.signIn.email      one address of the form <local>+clerk_test@<domain> (anchored: a list of addresses or a
//                              look-alike is refused). The address is never copied into a tile list or a record
//   snapshot.clerk.frontendApi a development instance's Frontend API host, <slug>.clerk.accounts.dev
// [review m4] The citation does not carry the deployment's environment, so the pin record is read too, and only the
// one in the Ariadne home the run was made from: <lane base>/home/pins/<snapshot.pin.name>.json, where the lane base
// is the run folder's grandparent. That is the layout every lane wrapper sets (lane-env.sh exports
// ARIADNE_HOME="$base/home" and the crawler writes $base/runs/<run> or $base/live-runs/<run>), and pin.source
// 'record' says the crawl read its citation from that file. No path is taken from a flag, and a record beside the run
// is not read. The record must be a regular file (no link) of mode 0600 owned by this user, in a pins folder no one
// else can write; it must be pinVersion 1 with a Preview `environment` (PREVIEW_ENV_RE), and name, url, repo, pr,
// branch, commit, deploymentId and recordedAt equal to the citation's. Every run of one tile list must name the same
// record and be a different member.
//
// Tiling [decision 31]. A state's screenshot (State.screenshot: { path, kind, format webp|png, width, height } in CSS
// px) is cut into tiles of exactly the member's viewport (width x height), at most --cap per state, never padded:
//   - tiles 0, 1, ... are cut top-aligned at y = k x viewport height while a whole viewport of page remains;
//   - the part of the page left below them, when there is one and it is at least min_last_fraction of a viewport
//     (0.25 in the overlay, the designer's to confirm), gives one more tile cut aligned to the bottom of the page (y =
//     image height - viewport height): the real last scroll stop. It overlaps the tile before it; the tile records
//     aligned: bottom and the overlap in px. A smaller part gives no tile and is recorded as uncovered;
//   - an image narrower or wider than the viewport, or shorter than it, is not cut: the state is listed as unjudged
//     with the reason, and counted (no silent padding or cropping).
// The crawler's kind label is not trusted (its viewport-height fallback is still labelled 'full-page'): what a state
// holds is decided from the stored image's own measured size (captureOf). A state whose screenshot is null is listed
// as unjudged with its screenshotNote. Tiles are PNG (SimMan sends image/png), new files under --out, which must be a
// new or empty folder under /pantheon/scratch/. Images are read and cut with ImageMagick (/usr/bin/magick, one thread,
// one call per state, output stripped of metadata and time chunks so a re-cut gives the same bytes): no browser.
//
// The run folders never change: the SHA-256 of every file in each run folder is taken before and after, both lists are
// written beside the tile list, and a difference fails the run (exit 4).
//
// [review M1] verifyTiles re-derives every tile of a list from its source before a session may send it: the source is
// the stored screenshot of that state in an eligible run (path resolved inside the run folder, no link out), its
// SHA-256 is the recorded one, and cutting it again gives the tile's bytes. A list or tile made by hand is refused.
//
// Exit codes: 0 done · 1 a run refused (eligibility) · 2 usage · 4 a run folder changed, or an image could not be cut.
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { EXIT, headFile, Refusal, sha256, under } from './instance.ts';
import { FORBIDDEN_CHAR } from './findings.ts';
import { readYaml } from './manifest.ts';
import { ATTEMPTS, judgeReservationUsd, ONE_RUN_STORIES } from './ledger.ts';

export const FLAYR_TARGET = 'flayr';
/** The story (and its one-run rule, ledger.ts ONE_RUN_STORIES: planner decision 23; flayr-full since planner decision 32, ruling 6). */
export const FLAYR_STORY: string = ONE_RUN_STORIES[0]!;
/** Where tiles and tile lists may be written: a new file under /pantheon scratch (the story's criterion 2). */
export const TILE_ROOT = '/pantheon/scratch';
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
/** The fixed view and page-state ids every tile is judged under: no route, URL or query string reaches the child. */
export const FLAYR_VIEW = 'flayr';
export const FLAYR_PAGE_STATE = 'signed-in';
/** [review M2] The marker the first session on a gate writes beside it (flag wx): a gate is used once. */
export const GATE_USED_SUFFIX = '.used.json';
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const isSha64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** State ids are [A-Za-z0-9_-]{1,64}; a tile id keeps the state id's case (review n7). */
export const TILE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}-[A-Za-z0-9_-]{1,64}-\d{1,4}$/;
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
/** A route's path only: query and fragment dropped (decision 31, review n5). */
export const routePath = (route: string): string => route.split(/[?#]/, 1)[0] || '/';

// ------------------------------------------------------------------------------------------ run eligibility

export interface PinInfo {
  name: string; repo: string; pr: number; branch: string; commit: string; deploymentId: string; url: string; environment: string; recordedAt: string;
}
export interface RunState {
  id: string; route: string; screenshot: { path: string; format: string; width: number; height: number; label: string | null } | null; note: string | null;
}

/** What a stored state holds, from the image's own height (CSS px) and never from the crawler's `kind` label. */
export type Capture = 'full-page' | 'viewport-only' | 'none';
export const captureOf = (imageHeight: number | null, viewportHeight: number): Capture =>
  imageHeight === null ? 'none' : imageHeight > viewportHeight ? 'full-page' : 'viewport-only';
export interface EligibleRun {
  dir: string; snapshot_id: string; member: string; viewport: { width: number; height: number };
  pin: PinInfo; pin_record: string; clerk_instance: string; states: RunState[];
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
  if (typeof r.name !== 'string' || !SLUG_RE.test(r.name) || typeof r.repo !== 'string' || !isInt(r.pr, 1) || typeof r.commit !== 'string' || !/^[0-9a-f]{40}$/.test(r.commit)
    || typeof r.deploymentId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(r.deploymentId) || url === null
    || typeof r.branch !== 'string' || !r.branch || typeof r.recordedAt !== 'string' || Number.isNaN(Date.parse(r.recordedAt))) {
    throw new Refusal('pin-record', 'the pin record lacks a name, repo, pr, branch, 40-hex commit, deploymentId, https url or recordedAt');
  }
  return { name: r.name, repo: r.repo, pr: r.pr, branch: r.branch, commit: r.commit, deploymentId: r.deploymentId, url, environment: r.environment, recordedAt: r.recordedAt };
}

/** [review m4] The pin record of the Ariadne home a run was made from (see the header): <lane base>/home/pins/<name>.json. */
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

/**
 * [SEC, decision 30] A member run folder of the signed-in pin crawl, or a Refusal naming the field that fails. Reads
 * graph.json and the pin record of the run's own Ariadne home. Nothing in the folder is written.
 */
export function checkRunEligibility(dir: string): EligibleRun {
  const file = join(dir, 'graph.json');
  let g: unknown;
  try {
    g = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Refusal('no-graph', `${basename(dir)}: graph.json is missing or not JSON`);
  }
  if (!isMap(g) || !isMap(g.snapshot) || !Array.isArray(g.states)) throw new Refusal('no-graph', `${basename(dir)}: graph.json has no snapshot and states`);
  const s = g.snapshot;
  const name = basename(dir);
  if (s.target !== FLAYR_TARGET) throw new Refusal('not-flayr', `${name}: snapshot.target is ${JSON.stringify(s.target ?? null)}, not ${FLAYR_TARGET}`);
  if (s.schemaVersion !== 2) throw new Refusal('snapshot-schema', `${name}: snapshot.schemaVersion is not 2`);
  const vp = s.viewport;
  if (!isMap(vp) || typeof vp.name !== 'string' || !SLUG_RE.test(vp.name) || !isInt(vp.width, 1) || !isInt(vp.height, 1)) {
    throw new Refusal('no-viewport', `${name}: snapshot.viewport is not { name, width, height }`);
  }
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
  const states: RunState[] = [];
  const ids = new Set<string>();
  for (const [i, st] of (g.states as unknown[]).entries()) {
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
    states.push({ id: st.id, route: st.route, screenshot: { path: sh.path, format: sh.format, width: sh.width, height: sh.height, label: typeof sh.kind === 'string' ? sh.kind : null }, note });
  }
  return {
    dir: realpathSync(dir), snapshot_id: typeof s.id === 'string' ? s.id : name, member: vp.name, viewport: { width: vp.width, height: vp.height },
    pin, pin_record: realpathSync(recordFile), clerk_instance: s.clerk.frontendApi, states,
  };
}

/** Every run of one tile list names the same pin record (one home, one pin) and is a different member. */
export function checkRuns(dirs: readonly string[]): EligibleRun[] {
  if (dirs.length === 0) throw new Refusal('usage', 'name at least one --run folder', EXIT.usage);
  const runs = dirs.map((d) => checkRunEligibility(d));
  const records = new Set(runs.map((r) => r.pin_record));
  if (records.size !== 1) throw new Refusal('pin-mismatch', `the runs were made from different Ariadne homes or pins (${[...records].join(', ')})`);
  const members = runs.map((r) => r.member);
  if (new Set(members).size !== members.length) throw new Refusal('member-twice', `two runs are the same member (${members.join(', ')})`);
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
  id: string; member: string; state_id: string; route: string; tile_index: number; tiles_in_state: number;
  path: string; sha256: string; width: number; height: number;
  /** [R2-m4] The SHA-256 of the tile's decoded pixels (8-bit RGBA): what the re-cut is compared with. */
  pixels_sha256: string;
  /** Where the tile is cut from the source (px from its top), how, and how many rows it shares with the tile before it. */
  y: number; aligned: 'top' | 'bottom'; overlap_px: number;
  /** Page px below the state's last listed tile that no tile covers (the cap, or a remainder under min_last_fraction). */
  uncovered_below_px: number;
  /** capture: measured (captureOf on the image's own height); stored_kind: the crawler's label, kept for audit only. */
  source: { path: string; sha256: string; width: number; height: number; capture: Exclude<Capture, 'none'>; stored_kind: string | null };
  note: string | null;
}
export interface Unjudged { member: string; state_id: string; route: string; note: string }
export interface RunRecord {
  dir: string; snapshot_id: string; member: string; viewport: { width: number; height: number }; clerk_instance: string;
  role: string; states: number; with_image: number; tiles: number; unjudged: number;
  hashes_before: string; hashes_after: string; files: number; files_sha256: string; unchanged: boolean;
}
export interface TileList {
  schema: 1; kind: typeof TILE_LIST_KIND; made_at: string; tool: string; cap: number; min_last_fraction: number;
  pin: PinInfo; pin_record: string; root: string; runs: RunRecord[]; tiles: Tile[]; unjudged: Unjudged[];
  /** [R2-m4] `magick -version` (version and delegates) when the list was cut, for the record. */
  image_tool: string;
  /** Set when an owner's option chose a subset (flayr-judge.ts select): the option and the SHA-256 of the full list. */
  selected?: { option: string; from_sha256: string };
}

export interface TileDeps { magick: string; tmp: string; now?: () => Date }
export const productionTileDeps = (tmp: string): TileDeps => ({ magick: MAGICK, tmp });

function magickRaw(deps: TileDeps, args: string[], input?: Buffer): { ok: boolean; out: Buffer; err: string } {
  // One thread; `identify` is a subcommand and must come first.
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

/**
 * [review round 2, R2-m4] The SHA-256 of an image's decoded pixels (8-bit RGBA, row by row), not of its encoded bytes:
 * the same pixels encoded again (another ImageMagick, libpng or zlib) give the same hash; one changed pixel does not.
 */
export function pixelHash(deps: TileDeps, input: Buffer, format: string): string | null {
  const r = magickRaw(deps, [`${format}:-`, '-depth', '8', 'rgba:-'], input);
  return r.ok && r.out.length > 0 ? sha256(r.out) : null;
}

/** The image tool's version and delegates, as `magick -version` prints them (recorded in the tile list). */
export function imageToolVersion(deps: TileDeps): string {
  const r = magick(deps, ['-version']);
  const lines = r.out.split('\n');
  return [lines.find((l) => l.startsWith('Version:')), lines.find((l) => l.startsWith('Delegates'))].filter(Boolean).join('; ').replace(/\s+/g, ' ').trim() || 'unknown';
}

/** The pixel size ImageMagick reads from a file (the coder named explicitly, never sniffed). */
export function imageSize(deps: TileDeps, file: string | Buffer, format: string): { width: number; height: number } | null {
  const r = typeof file === 'string' ? magick(deps, ['identify', '-ping', '-format', '%w %h', `${format}:${file}`]) : magick(deps, ['identify', '-ping', '-format', '%w %h', `${format}:-`], file);
  const m = r.out.trim().match(/^(\d+) (\d+)$/);
  return r.ok && m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

/** The PNG header's pixel size, or null. */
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
 * Cuts one run's states into tiles under `outDir/<member>/`. Returns the tiles and the unjudged states. The source of
 * each state is hashed before and after it is read (a change fails the run).
 */
export function cutRun(run: EligibleRun, outDir: string, cap: number, minLast: number, deps: TileDeps): { tiles: Tile[]; unjudged: Unjudged[] } {
  const tiles: Tile[] = [];
  const unjudged: Unjudged[] = [];
  const dir = join(outDir, run.member);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { width: vw, height: vh } = run.viewport;
  const skip = (st: RunState, note: string): void => {
    unjudged.push({ member: run.member, state_id: st.id, route: st.route, note });
  };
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
      const id = tileId(run.member, st.id, t.k);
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
        id, member: run.member, state_id: st.id, route: st.route, tile_index: t.k, tiles_in_state: plan.total,
        path: `${run.member}/${id}.png`, sha256: sha256(buf), pixels_sha256: pixels, width: vw, height: vh, y: t.y, aligned: t.aligned, overlap_px: t.overlap,
        uncovered_below_px: plan.uncovered,
        source: { path: src, sha256: before, width: size.width, height: size.height, capture, stored_kind: st.screenshot.label }, note: st.note,
      });
    }
  }
  return { tiles, unjudged };
}

/** Writes a new file (wx, 0600) holding JSON. */
function writeNewJson(file: string, v: unknown): void {
  writeFileSync(file, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
}

/** The output folder: absolute, under TILE_ROOT, new or empty. */
export function checkOut(out: string, root = TILE_ROOT): string {
  if (!isAbsolute(out) || !(resolve(out).startsWith(`${root}${sep}`))) throw new Refusal('out-outside-scratch', `--out must be a folder under ${root}/`, EXIT.usage);
  if (existsSync(out) && readdirSync(out).length > 0) throw new Refusal('out-not-empty', '--out must be a new or empty folder: every tile is a new file', EXIT.usage);
  mkdirSync(out, { recursive: true, mode: 0o700 });
  if (!realpathSync(out).startsWith(`${realpathSync(root)}${sep}`)) throw new Refusal('out-outside-scratch', `--out must resolve under ${root}/`, EXIT.usage);
  return realpathSync(out);
}

/**
 * Makes the tile list: checks every run, hashes every run folder, cuts the tiles, hashes again, writes tile-list.json
 * and the hash lists under `out`. Returns the list and its file.
 */
export function makeTileList(o: { runs: string[]; cap: number; minLast: number; out: string; root?: string }, deps: TileDeps): { list: TileList; file: string } {
  if (!isInt(o.cap, 1)) throw new Refusal('usage', '--cap is a whole number from 1', EXIT.usage);
  if (!(o.minLast >= 0 && o.minLast < 1)) throw new Refusal('usage', '--min-last-fraction is from 0 to under 1', EXIT.usage);
  const runs = checkRuns(o.runs);
  const out = checkOut(o.out, o.root ?? TILE_ROOT);
  mkdirSync(deps.tmp, { recursive: true, mode: 0o700 });
  const tilesDir = join(out, 'tiles');
  mkdirSync(join(out, 'hashes'), { mode: 0o700 });
  const tiles: Tile[] = [];
  const unjudged: Unjudged[] = [];
  const records: RunRecord[] = [];
  for (const run of runs) {
    const before = folderHashes(run.dir);
    const hb = join(out, 'hashes', `${run.member}-before.sha256`);
    writeFileSync(hb, `${before.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
    const cut = cutRun(run, tilesDir, o.cap, o.minLast, deps);
    const after = folderHashes(run.dir);
    const ha = join(out, 'hashes', `${run.member}-after.sha256`);
    writeFileSync(ha, `${after.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
    const unchanged = before.join('\n') === after.join('\n');
    if (!unchanged) throw new Refusal('run-changed', `${basename(run.dir)}: a file of the run folder changed while the tiles were cut (${hb}, ${ha})`, EXIT.failed);
    tiles.push(...cut.tiles);
    unjudged.push(...cut.unjudged);
    records.push({
      dir: run.dir, snapshot_id: run.snapshot_id, member: run.member, viewport: run.viewport, clerk_instance: run.clerk_instance,
      role: '+clerk_test user on a Clerk development instance', states: run.states.length,
      with_image: run.states.length - cut.unjudged.length, tiles: cut.tiles.length, unjudged: cut.unjudged.length,
      hashes_before: hb, hashes_after: ha, files: before.length, files_sha256: sha256(before.join('\n')), unchanged,
    });
  }
  const list: TileList = {
    schema: 1, kind: TILE_LIST_KIND, made_at: (deps.now?.() ?? new Date()).toISOString(), tool: 'scripts/ui-quality/flayr-tiles.ts',
    cap: o.cap, min_last_fraction: o.minLast, pin: runs[0]!.pin, pin_record: runs[0]!.pin_record, root: realpathSync(tilesDir), runs: records, tiles, unjudged,
    image_tool: imageToolVersion(deps),
  };
  const file = join(out, 'tile-list.json');
  writeNewJson(file, list);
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
  if (!isInt(l.cap, 1) || typeof l.min_last_fraction !== 'number' || typeof l.image_tool !== 'string' || !Array.isArray(l.tiles) || !Array.isArray(l.runs) || !Array.isArray(l.unjudged) || typeof l.root !== 'string' || !isMap(l.pin)) {
    bad('lacks cap, min_last_fraction, image_tool, root, pin, runs, tiles or unjudged');
  }
  if (!realpathSync(file).startsWith(`${TILE_ROOT}${sep}`) || !existsSync(l.root) || !realpathSync(l.root).startsWith(`${TILE_ROOT}${sep}`)) bad(`or its tiles are not under ${TILE_ROOT}/`);
  const vps = new Map(l.runs.map((r) => [r.member, r.viewport]));
  const abs = new Map<string, string>();
  for (const [i, t] of l.tiles.entries()) {
    if (!isMap(t) || typeof t.id !== 'string' || !TILE_ID_RE.test(t.id) || abs.has(t.id)) bad(`tiles[${i}] has no id, or one listed twice`);
    if (!isSha64(t.sha256) || !isSha64(t.pixels_sha256) || typeof t.path !== 'string' || !isInt(t.tile_index) || t.tile_index >= l.cap || typeof t.member !== 'string') bad(`tiles[${i}] lacks sha256, pixels_sha256, path, member or a tile_index under the cap`);
    if (!isInt(t.y) || (t.aligned !== 'top' && t.aligned !== 'bottom') || !isInt(t.overlap_px) || !isMap(t.source) || typeof t.source.path !== 'string' || !isSha64(t.source.sha256)) bad(`tiles[${i}] lacks y, aligned, overlap_px or its source`);
    const vp = vps.get(t.member);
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
 * min_last_fraction give; cutting the source again gives exactly the tile's bytes; and the tile file holds them.
 * Throws a Refusal naming the first tile that fails. `deps.tmp` is a new folder, removed afterwards.
 */
export function verifyTiles(list: TileList, abs: ReadonlyMap<string, string>, runs: readonly EligibleRun[], deps: TileDeps): { image_tool: string } {
  const refuse = (t: Tile, rule: string, why: string): never => {
    throw new Refusal(rule, `tile ${t.id}: ${why}; a tile is sent only when it is re-derived from an eligible run's stored screenshot`);
  };
  const byState = new Map<string, Tile[]>();
  for (const t of list.tiles) {
    const run = runs.find((r) => r.member === t.member);
    const rec = list.runs.find((r) => r.member === t.member);
    if (!run || !rec || realpathSync(rec.dir) !== run.dir) refuse(t, 'tile-not-from-run', `member ${t.member} is not a run of the list`);
    const k = `${t.member}\u0000${t.state_id}`;
    byState.set(k, [...(byState.get(k) ?? []), t]);
  }
  mkdirSync(deps.tmp, { recursive: true, mode: 0o700 });
  try {
    for (const tiles of byState.values()) {
      const t0 = tiles[0]!;
      const run = runs.find((r) => r.member === t0.member)!;
      const st = run.states.find((x) => x.id === t0.state_id);
      if (!st || st.screenshot === null) refuse(t0, 'tile-not-from-run', `state ${t0.state_id} has no stored screenshot in run ${basename(run.dir)}`);
      const src = insideRun(run.dir, st!.screenshot!.path);
      if (src === null) refuse(t0, 'tile-not-from-run', 'the state\'s stored screenshot is missing or resolves outside its run folder');
      // [review round 2, n4] The source is read once: what is hashed is what is measured and cut.
      const bytes = readFileSync(src!);
      const srcSha = sha256(bytes);
      const size = imageSize(deps, bytes, st!.screenshot!.format);
      const { width: vw, height: vh } = run.viewport;
      const plan = size === null || notCutReason(size, vw, vh) !== null ? null : plannedTiles(size.height, vh, list.cap, list.min_last_fraction);
      for (const t of tiles) {
        if (st!.route !== t.route) refuse(t, 'tile-not-from-run', 'its route is not its state\'s');
        if (!existsSync(t.source.path) || realpathSync(t.source.path) !== src) refuse(t, 'tile-not-from-run', 'its source path is not its state\'s stored screenshot');
        if (srcSha !== t.source.sha256) refuse(t, 'tile-source-changed', 'its source image\'s SHA-256 is not the recorded one');
        if (size === null || size.width !== t.source.width || size.height !== t.source.height) refuse(t, 'tile-source-changed', 'its source image\'s measured size is not the recorded one');
        const w = plan?.tiles.find((x) => x.k === t.tile_index);
        if (!w || w.y !== t.y || w.aligned !== t.aligned || w.overlap !== t.overlap_px) refuse(t, 'tile-window-differs', `its window (y ${t.y}, ${t.aligned}) is not one the list's cap and min_last_fraction give`);
      }
      // [R2-m4] The re-cut is compared on decoded pixels (8-bit RGBA), so a newer encoder does not block the session.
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

// ------------------------------------------------------------------------------------------ the flayr rubric overlay

export interface Persona { schema: 1; id: string; who: string; knowledge: string; goal: string; tasks: Record<string, string>; size: string; device: string; point_of_view: string; storage_state: null }
export interface Overlay {
  schema: 1; status: 'draft' | 'confirmed'; confirmed_by: string | null; confirmed_at: string | null; target: string;
  view: string; page_state: string; tiling: { cap_per_state: number; min_last_fraction: number };
  /** Criteria asked on tile 0 only, beyond rubric.yaml's own `stops: first` (decision 31: cleanliness). */
  stops_first: string[];
  personas: Record<string, Persona>; applicability: Record<string, string[]>;
}
const OVERLAY_KEYS = ['schema', 'status', 'confirmed_by', 'confirmed_at', 'target', 'view', 'page_state', 'tiling', 'stops_first', 'personas', 'applicability'];
const PERSONA_KEYS = ['schema', 'id', 'who', 'knowledge', 'goal', 'tasks', 'size', 'device', 'point_of_view', 'storage_state'];

/**
 * The flayr rubric overlay (scenarios/ui-quality/flayr-rubric-overlay.yaml): per member a persona (C3), per persona the
 * criteria asked (ids of rubric.yaml), the criteria asked on tile 0 only, and the tiling. `criteria` are the rubric's
 * ids. Throws a Refusal naming what is wrong.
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
  if (o.target !== FLAYR_TARGET || o.view !== FLAYR_VIEW || o.page_state !== FLAYR_PAGE_STATE) bad(`must name target ${FLAYR_TARGET}, view ${FLAYR_VIEW} and page_state ${FLAYR_PAGE_STATE}`);
  const t = o.tiling;
  if (!isMap(t) || !isInt(t.cap_per_state, 1) || typeof t.min_last_fraction !== 'number' || !(t.min_last_fraction >= 0 && t.min_last_fraction < 1)) bad('tiling is { cap_per_state >= 1, min_last_fraction 0 to under 1 }');
  const sf = o.stops_first;
  if (!Array.isArray(sf) || !sf.every((c) => typeof c === 'string' && criteria.includes(c)) || new Set(sf).size !== sf.length) bad('stops_first is not a list of rubric criteria');
  if (!isMap(o.personas) || Object.keys(o.personas).length === 0) bad('has no personas');
  const ids = new Set<string>();
  for (const [member, p] of Object.entries(o.personas as Record<string, unknown>)) {
    if (!isMap(p) || Object.keys(p).some((k) => !PERSONA_KEYS.includes(k)) || p.schema !== 1) bad(`personas.${member} is not a C3 persona (schema 1, its keys only)`);
    const q = p as Record<string, unknown>;
    for (const k of ['id', 'who', 'knowledge', 'goal', 'device', 'point_of_view']) if (typeof q[k] !== 'string' || !(q[k] as string).trim()) bad(`personas.${member}.${k} is required`);
    if (!SLUG_RE.test(q.id as string) || q.size !== member) bad(`personas.${member} needs an id and size ${member}`);
    if (q.storage_state !== null && q.storage_state !== undefined) bad(`personas.${member}.storage_state must be null: the judge reads stored images`);
    if (q.tasks !== undefined && q.tasks !== null && !isMap(q.tasks)) bad(`personas.${member}.tasks is a mapping`);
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
  return { ...(o as unknown as Overlay), stops_first: [...(sf as string[])], personas };
}

/**
 * The rubric every tile is judged with: rubric.yaml's scale, criteria, severity and conditions, and the overlay's
 * applicability under the one view and page state; a criterion the overlay lists in stops_first gets `stops: first`
 * (SimMan asks it on scroll stop 0 only). Questions, notes and anchors are rubric.yaml's, unchanged. Written as JSON
 * (YAML reads it). The model never chooses a row.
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
  if (c === null) throw new Refusal('overlay-not-committed', 'the flayr rubric overlay must be a file of this checkout, unchanged from HEAD');
  const overlay = readOverlay(c.real, criteria);
  if (overlay.status !== 'confirmed') throw new Refusal('overlay-draft', 'the flayr rubric overlay is a draft: the ui-designer confirms it (status confirmed, confirmed_by, confirmed_at) before any tile is judged');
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
  if (gate.overlay_sha256 !== want.overlaySha) throw new Refusal('gate-other-overlay', 'the owner-gate record names another flayr rubric overlay (its SHA-256 differs): the applicability changed after the yes');
  return { gate, sha256: sha256(c.text), file: c.real };
}

/**
 * [review M4] The figures a gate binds, from the committed settings and limits (flayr-judge.ts project prints the same):
 * the projection (tiles and the set at the measured cost per image, plus the failure allowance at the worst case), the
 * reservation (ledger-reservation-rule: images x 1.5 x the measured cost per image, ledger.ts judgeReservationUsd, the
 * figure tile mode reserves), the failure allowance (the invocations that may fail: rejudge_unscored_fraction of the
 * session's images, rounded up; the session stops when the chain's failures reach it) and the most the chain may spend
 * beyond the projection (one invocation's worst case: the spend stop never starts an invocation that could pass it).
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

/**
 * [review round 2, R2-m3] Whether a run folder can be judged, and exactly why not: the run, the Ariadne home and pin
 * record it must have been made from (docs/ui-quality/flayr-crawl-layout.md), whether that record exists, and the
 * verdict of checkRunEligibility. Reads only; writes nothing.
 */
export function checkRunReport(dir: string): { eligible: boolean; text: string } {
  const L: string[] = [];
  const abs = resolve(dir);
  L.push(`run folder:        ${abs}`);
  if (!existsSync(join(abs, 'graph.json'))) {
    L.push('verdict:           NOT eligible [no-graph]: there is no graph.json in that folder (a run folder is <ARIADNE_RUNS>/<run>)');
    return { eligible: false, text: `${L.join('\n')}\n` };
  }
  let name = 'flayr';
  let source: unknown = null;
  try {
    const g = JSON.parse(readFileSync(join(abs, 'graph.json'), 'utf8')) as { snapshot?: { pin?: { name?: unknown; source?: unknown } } };
    if (typeof g.snapshot?.pin?.name === 'string' && SLUG_RE.test(g.snapshot.pin.name)) name = g.snapshot.pin.name;
    source = g.snapshot?.pin?.source ?? null;
  } catch {
    // reported by the eligibility check below
  }
  const base = dirname(dirname(realpathSync(abs)));
  const record = pinRecordPath(abs, name);
  L.push(`runs folder:       ${dirname(realpathSync(abs))} (ARIADNE_RUNS when the crawl ran)`);
  L.push(`Ariadne home:      ${join(base, 'home')} (ARIADNE_HOME must have been this: a sibling of the runs folder)`);
  L.push(`pin record looked for: ${record} (${existsSync(record) ? 'present' : 'MISSING'})`);
  L.push(`snapshot pin:      name ${name}, source ${JSON.stringify(source)} (must be "record" or "env", with the record above present)`);
  try {
    const run = checkRunEligibility(abs);
    L.push(`verdict:           eligible: member ${run.member} (${run.viewport.width}x${run.viewport.height}), ${run.states.length} states, ${run.states.filter((x) => x.screenshot !== null).length} with a stored screenshot; pin ${run.pin.repo} PR #${run.pin.pr} deployment ${run.pin.deploymentId}`);
    return { eligible: true, text: `${L.join('\n')}\n` };
  } catch (e) {
    L.push(`verdict:           NOT eligible ${e instanceof Refusal ? e.message.replace(/^refused /, '') : (e as Error).message}`);
    return { eligible: false, text: `${L.join('\n')}\n` };
  }
}

// ------------------------------------------------------------------------------------------ CLI

export const USAGE = `usage: flayr-tiles.ts --run <run folder> [--run ...] --cap <n> --out <new folder under ${TILE_ROOT}/> [--min-last-fraction <f>]
       flayr-tiles.ts --dry --run <run folder> [--run ...] [--overlay <file>] [--min-last-fraction <f>] [--usd-per-image <n>] [--estimate-states <n> --estimate-members <n>]
       flayr-tiles.ts --check-run <run folder> [--check-run ...]   (can it be judged, and exactly why not; exit 0 when every one can)
The pin record is read from the Ariadne home each run was made from (<lane base>/home/pins/<name>.json), never from a flag.`;

export function main(argv: readonly string[], deps?: TileDeps, out: (s: string) => void = (s) => process.stdout.write(s), err: (s: string) => void = (s) => process.stderr.write(s)): number {
  let v;
  try {
    v = parseArgs({
      args: [...argv], strict: true, allowPositionals: false,
      options: {
        run: { type: 'string', multiple: true }, cap: { type: 'string' }, out: { type: 'string' }, overlay: { type: 'string' },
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
      const dd = deps ?? productionTileDeps(process.env.TMPDIR ?? '/pantheon/scratch/tmp');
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
      out(`run folders unchanged: ${runs.map((r, i) => `${basename(r.dir)} ${sha256(before[i] ?? '').slice(0, 12)}`).join(', ')}; pin record ${runs[0]!.pin_record}\n`);
      return EXIT.ok;
    }
    if (v.cap === undefined || v.out === undefined) throw new Refusal('usage', `--cap and --out are required\n${USAGE}`, EXIT.usage);
    const o = resolve(v.out);
    const { list, file } = makeTileList({ runs: v.run.map((r) => resolve(r)), cap: Number(v.cap), minLast: v['min-last-fraction'] === undefined ? 0.25 : Number(v['min-last-fraction']), out: o }, deps ?? productionTileDeps(join(o, 'tmp')));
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
