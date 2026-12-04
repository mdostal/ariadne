// The flayr tile list of plan ui-quality-passes (story flayr-judge-once, planner decision 30). It reads the run folders
// of the signed-in crawl of the pinned flayr preview, READ ONLY, refuses any run that is not a pin run signed in as a
// +clerk_test user on a Clerk development instance, and cuts each state's stored screenshot into tiles of the member's
// viewport size: the tiles stand for the scroll stops and are what the tile mode of judge-session.ts sends. It also
// holds the readers the tile mode and flayr-judge.ts share: the tile list, the flayr rubric overlay and the owner-gate
// record. No model is called and no key is held; nothing is sent anywhere.
//
//   node --import tsx scripts/ui-quality/flayr-tiles.ts --run <member run folder> [--run ...] --pin-record <pins/<name>.json>
//     --cap <n> --out <new folder under /pantheon/scratch/> [--min-last-fraction <0..1>]
//   node --import tsx scripts/ui-quality/flayr-tiles.ts --dry --run <folder> [--run ...] --pin-record <file>
//     [--estimate-states <n>] [--estimate-members <n>]
//
// Run eligibility [SEC, decision 30]. A run folder is read through its graph.json (the snapshot the crawler stores:
// { snapshot, states, edges }); these fields are read, and a run is refused unless every one holds:
//   snapshot.target            'flayr' (FLAYR_TARGET)
//   snapshot.schemaVersion     2
//   snapshot.viewport          { name, width, height }: the member and its tile size
//   snapshot.pin               the pin citation (src/pin.ts pinCitation): name, url (an https origin), source record|env,
//                              repo, pr, commit (40 hex), deploymentId; a snapshot with no pin is a signed-out or
//                              unpinned crawl and is refused
//   snapshot.startUrl          on the pin's origin
//   snapshot.signIn.email      matches \+clerk_test@ (a Clerk test address; src/clerk.ts emailPattern). The address is
//                              never copied into a tile list or a record: they say "+clerk_test user" only
//   snapshot.clerk.frontendApi a development instance's Frontend API host, <slug>.clerk.accounts.dev (src/clerk.ts
//                              frontendApiFromKey accepts no other)
// The citation does not carry the deployment's environment, so the pin record (--pin-record, ARIADNE_HOME/pins/<name>.json,
// written by `ariadne pin record`) is read too: pinVersion 1, `environment` a Preview one (PREVIEW_ENV_RE of src/pin.ts),
// and repo, pr, commit, deploymentId and url equal to the citation's. Every run of one tile list must cite the same pin and
// be a different member.
//
// Tiling. A state's screenshot (State.screenshot: { path, kind, format webp|png, width, height } in CSS px) is cut top to
// bottom into tiles of exactly the member's viewport (width x height), at most --cap per state; a last partial tile is
// padded with the source image's bottom-left pixel (the page background in practice), recorded per tile with the padded
// rows. --min-last-fraction drops a last tile holding less than that fraction of a viewport of page (default 0: every
// partial tile is kept). The crawler's label is not trusted: its viewport-height fallback after a full-page timeout is
// still stored as kind 'full-page'. What a state holds is decided from the stored image's own measured height against
// the member's viewport height (captureOf): taller is 'full-page', one viewport high or less is 'viewport-only' (one
// tile), and a null screenshot is 'none' (unjudged). The tile records the measured capture and the stored label apart. A page wider than the viewport gives the left viewport-wide
// window, and the tile says so. A state whose screenshot is null is listed as unjudged with its screenshotNote and
// counted. Tiles are PNG (SimMan sends images as image/png), new files (flag wx, mode 0600) under --out, which must be
// a new or empty folder under /pantheon/scratch/. Images are read and cut with ImageMagick (/usr/bin/magick, one thread,
// one call per state): no browser.
//
// The run folders never change: the SHA-256 of every file in each run folder is taken before and after, both lists are
// written beside the tile list, and a difference fails the run (exit 4).
//
// Exit codes: 0 done · 1 a run refused (eligibility) · 2 usage · 4 a run folder changed, or an image could not be cut.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { EXIT, headFile, Refusal, sha256, under } from './instance.ts';
import { FORBIDDEN_CHAR } from './findings.ts';
import { readYaml } from './manifest.ts';

export const FLAYR_TARGET = 'flayr';
/** Where tiles and tile lists may be written: a new file under /pantheon scratch (the story's criterion 2). */
export const TILE_ROOT = '/pantheon/scratch';
/** src/pin.ts PREVIEW_ENV_RE: Vercel names the GitHub deployment environment "Preview" (or "Preview – <project>"). */
export const PREVIEW_ENV_RE = /^Preview( [–-] [A-Za-z0-9._-]+)?$/;
/** src/clerk.ts SIGN_IN_DEFAULTS.emailPattern: Clerk fixes the code only for +clerk_test addresses. */
export const CLERK_TEST_EMAIL_RE = /\+clerk_test@/;
/** A Clerk development instance's Frontend API host (src/clerk.ts frontendApiFromKey). */
export const CLERK_DEV_HOST_RE = /^[a-z0-9][a-z0-9-]*\.clerk\.accounts\.dev$/;
export const MAGICK = '/usr/bin/magick';
export const TILE_LIST_KIND = 'flayr-tile-list';
export const OVERLAY_REL = 'scenarios/ui-quality/flayr-rubric-overlay.yaml';
/** The fixed view and page-state ids every tile is judged under: no route, URL or query string reaches the child. */
export const FLAYR_VIEW = 'flayr';
export const FLAYR_PAGE_STATE = 'signed-in';

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const isSha64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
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

// ------------------------------------------------------------------------------------------ run eligibility

export interface PinInfo { name: string; repo: string; pr: number; commit: string; deploymentId: string; url: string; environment: string }
export interface RunState {
  id: string; route: string; screenshot: { path: string; format: string; width: number; height: number; label: string | null } | null; note: string | null;
}

/** What a stored state holds, from the image's own height (CSS px) and never from the crawler's `kind` label. */
export type Capture = 'full-page' | 'viewport-only' | 'none';
export const captureOf = (imageHeight: number | null, viewportHeight: number): Capture =>
  imageHeight === null ? 'none' : imageHeight > viewportHeight ? 'full-page' : 'viewport-only';
export interface EligibleRun {
  dir: string; snapshot_id: string; member: string; viewport: { width: number; height: number };
  pin: PinInfo; clerk_instance: string; states: RunState[];
}

/** Reads and checks the pin record (ARIADNE_HOME/pins/<name>.json): a Preview deployment, exact keys. */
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
    || typeof r.deploymentId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(r.deploymentId) || url === null) {
    throw new Refusal('pin-record', 'the pin record lacks a name, repo, pr, 40-hex commit, deploymentId or https url');
  }
  return { name: r.name, repo: r.repo, pr: r.pr, commit: r.commit, deploymentId: r.deploymentId, url, environment: r.environment };
}

/**
 * [SEC, decision 30] A member run folder of the signed-in pin crawl, or a Refusal naming the field that fails. Reads
 * graph.json only (see the header for the fields). Nothing in the folder is written.
 */
export function checkRunEligibility(dir: string, pin: PinInfo): EligibleRun {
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
  const same: [string, unknown, unknown][] = [
    ['name', p.name, pin.name], ['url', httpsOrigin(p.url), pin.url], ['repo', p.repo, pin.repo], ['pr', p.pr, pin.pr],
    ['commit', p.commit, pin.commit], ['deploymentId', p.deploymentId, pin.deploymentId],
  ];
  for (const [k, got, want] of same) {
    if (got === null || got === undefined) throw new Refusal('not-a-pin-run', `${name}: snapshot.pin.${k} is missing: the snapshot does not cite a recorded pin`);
    if (got !== want) throw new Refusal('pin-mismatch', `${name}: snapshot.pin.${k} is not the pin record's`);
  }
  let start: string | null = null;
  try {
    start = new URL(String(s.startUrl)).origin;
  } catch {
    start = null;
  }
  if (start !== pin.url) throw new Refusal('not-on-pin', `${name}: snapshot.startUrl is not on the pin's origin`);
  if (!isMap(s.signIn) || typeof s.signIn.email !== 'string') throw new Refusal('not-signed-in', `${name}: snapshot.signIn is missing: not a signed-in crawl`);
  if (!CLERK_TEST_EMAIL_RE.test(s.signIn.email)) throw new Refusal('not-clerk-test-user', `${name}: snapshot.signIn.email is not a +clerk_test address`);
  if (!isMap(s.clerk) || typeof s.clerk.frontendApi !== 'string' || !CLERK_DEV_HOST_RE.test(s.clerk.frontendApi)) {
    throw new Refusal('not-clerk-dev-instance', `${name}: snapshot.clerk.frontendApi is not a Clerk development instance (<slug>.clerk.accounts.dev)`);
  }
  const states: RunState[] = [];
  for (const [i, st] of (g.states as unknown[]).entries()) {
    if (!isMap(st) || typeof st.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(st.id) || typeof st.route !== 'string') {
      throw new Refusal('bad-state', `${name}: states[${i}] has no id or route`);
    }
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
    dir: resolve(dir), snapshot_id: typeof s.id === 'string' ? s.id : name, member: vp.name, viewport: { width: vp.width, height: vp.height },
    pin, clerk_instance: s.clerk.frontendApi, states,
  };
}

/** Every run of one tile list cites the same pin (checked against one record) and is a different member. */
export function checkRuns(dirs: readonly string[], pinRecord: string): EligibleRun[] {
  if (dirs.length === 0) throw new Refusal('usage', 'name at least one --run folder', EXIT.usage);
  const pin = readPinRecord(pinRecord);
  const runs = dirs.map((d) => checkRunEligibility(d, pin));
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

/** How many tiles a state's image gives: ceil(height / viewport height), at least 1; the last one partial or full. */
export function tilesOf(imageHeight: number, viewportHeight: number): number {
  return Math.max(1, Math.ceil(imageHeight / viewportHeight));
}

/**
 * The tiles a state gives under a cap and the last-tile rule: top to bottom, at most `cap`; a last partial tile with
 * less than `minLast` of a viewport of page is dropped (never the only one).
 */
export function plannedTiles(imageHeight: number, viewportHeight: number, cap: number, minLast = 0): { k: number; content: number; padded: number }[] {
  const all = tilesOf(imageHeight, viewportHeight);
  const out: { k: number; content: number; padded: number }[] = [];
  for (let k = 0; k < Math.min(all, cap); k++) {
    const content = Math.min(viewportHeight, Math.max(0, imageHeight - k * viewportHeight));
    if (k > 0 && content < viewportHeight && content / viewportHeight < minLast) break;
    out.push({ k, content, padded: viewportHeight - content });
  }
  return out;
}

export interface Tile {
  id: string; member: string; state_id: string; route: string; tile_index: number; tiles_in_state: number;
  path: string; sha256: string; width: number; height: number; padded_px: number; pad: string | null;
  /** capture: measured (captureOf on the image's own height); stored_kind: the crawler's label, kept for audit only. */
  source: { path: string; sha256: string; width: number; height: number; capture: Exclude<Capture, 'none'>; stored_kind: string | null };
  wider_than_viewport: boolean; note: string | null;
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
  /** Set when an owner's option chose a subset (flayr-judge.ts select): the option and the SHA-256 of the full list. */
  selected?: { option: string; from_sha256: string };
}

export interface TileDeps { magick: string; tmp: string; now?: () => Date }
export const productionTileDeps = (tmp: string): TileDeps => ({ magick: MAGICK, tmp });

function magick(deps: TileDeps, args: string[]): { ok: boolean; out: string; err: string } {
  // One thread; `identify` is a subcommand and must come first.
  const argv = args[0] === 'identify' ? ['identify', '-limit', 'thread', '1', ...args.slice(1)] : ['-limit', 'thread', '1', ...args];
  const r = spawnSync(deps.magick, argv, {
    encoding: 'utf8', timeout: 120_000, maxBuffer: 1024 * 1024,
    env: { PATH: '/usr/bin:/bin', MAGICK_TEMPORARY_PATH: deps.tmp, TMPDIR: deps.tmp, OMP_NUM_THREADS: '1', MAGICK_THREAD_LIMIT: '1' },
  });
  return { ok: r.status === 0, out: r.stdout ?? '', err: (r.stderr ?? '').slice(0, 400) };
}

/** The pixel size and format ImageMagick reads from a file (the coder named explicitly, never sniffed). */
export function imageSize(deps: TileDeps, file: string, format: string): { width: number; height: number } | null {
  const r = magick(deps, ['identify', '-ping', '-format', '%w %h', `${format}:${file}`]);
  const m = r.out.trim().match(/^(\d+) (\d+)$/);
  return r.ok && m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

/** The PNG header's pixel size, or null. */
export function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** A tile id: <member>-<state id>-<k>, lower case (C4 labels and file names take it as is). */
export const tileId = (member: string, state: string, k: number): string => `${member}-${state}-${k}`.toLowerCase();

/** Inside `root` after links: the stored screenshot path of a state, or null. */
function insideRun(root: string, rel: string): string | null {
  if (isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) return null;
  const abs = join(root, rel);
  if (!existsSync(abs) || !lstatSync(abs).isFile() || !under(root, abs)) return null;
  return realpathSync(abs);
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
  for (const st of run.states) {
    if (st.screenshot === null) {
      unjudged.push({ member: run.member, state_id: st.id, route: st.route, note: st.note ?? 'no screenshot stored' });
      continue;
    }
    const src = insideRun(run.dir, st.screenshot.path);
    if (src === null) {
      unjudged.push({ member: run.member, state_id: st.id, route: st.route, note: 'the stored screenshot file is missing or outside the run folder' });
      continue;
    }
    const before = sha256(readFileSync(src));
    const size = imageSize(deps, src, st.screenshot.format);
    if (size === null || size.width !== st.screenshot.width || size.height !== st.screenshot.height) {
      unjudged.push({ member: run.member, state_id: st.id, route: st.route, note: `the stored image is ${size ? `${size.width}x${size.height}` : 'unreadable'}, the state records ${st.screenshot.width}x${st.screenshot.height}` });
      continue;
    }
    const plan = plannedTiles(size.height, vh, cap, minLast);
    const last = plan[plan.length - 1];
    let pad: string | null = null;
    if (last && last.padded > 0) {
      const r = magick(deps, [`${st.screenshot.format}:${src}`, '-gravity', 'SouthWest', '-crop', '1x1+0+0', '+repage', '-format', '%[hex:p{0,0}]', 'info:']);
      const hex = r.out.trim().slice(0, 6);
      if (!r.ok || !/^[0-9A-Fa-f]{6}$/.test(hex)) throw new Refusal('cut-failed', `${run.member} ${st.id}: the padding colour could not be read`, EXIT.failed);
      pad = `#${hex.toLowerCase()}`;
    }
    const covered = Math.min(size.height, plan.length * vh);
    const stem = join(dir, `${st.id.toLowerCase()}-tmp`);
    const r = magick(deps, [
      `${st.screenshot.format}:${src}`, '-crop', `${vw}x${covered}+0+0`, '+repage', '-crop', `${vw}x${vh}`, '+repage',
      '-background', pad ?? '#ffffff', '-extent', `${vw}x${vh}`, '-strip', '-define', 'png:exclude-chunks=date,time', `png:${stem}-%d.png`,
    ]);
    if (!r.ok) throw new Refusal('cut-failed', `${run.member} ${st.id}: the image could not be cut (${r.err.split('\n')[0] ?? ''})`, EXIT.failed);
    if (sha256(readFileSync(src)) !== before) throw new Refusal('run-changed', `${run.member} ${st.id}: the stored image changed while it was read`, EXIT.failed);
    const capture = captureOf(size.height, vh) as Exclude<Capture, 'none'>;
    for (const t of plan) {
      const id = tileId(run.member, st.id, t.k);
      const tmp = `${stem}-${t.k}.png`;
      const final = join(dir, `${id}.png`);
      if (!existsSync(tmp)) throw new Refusal('cut-failed', `${run.member} ${st.id}: tile ${t.k} was not written`, EXIT.failed);
      if (existsSync(final)) throw new Refusal('tile-exists', `${final} exists: every tile is a new file`, EXIT.failed);
      renameSync(tmp, final);
      const buf = readFileSync(final);
      const got = pngSize(buf);
      if (!got || got.width !== vw || got.height !== vh) throw new Refusal('cut-failed', `${id}: the tile is not a PNG of ${vw}x${vh}`, EXIT.failed);
      tiles.push({
        id, member: run.member, state_id: st.id, route: st.route, tile_index: t.k, tiles_in_state: tilesOf(size.height, vh),
        path: `${run.member}/${id}.png`, sha256: sha256(buf), width: vw, height: vh, padded_px: t.padded, pad: t.padded > 0 ? pad : null,
        source: { path: src, sha256: before, width: size.width, height: size.height, capture, stored_kind: st.screenshot.label }, wider_than_viewport: size.width > vw, note: st.note,
      });
    }
    // Frames beyond the plan (none, since the crop covers the plan only) are never left behind.
    for (const n of readdirSync(dir).filter((f) => f.startsWith(`${basename(stem)}-`))) throw new Refusal('cut-failed', `${n}: an unplanned frame was written`, EXIT.failed);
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
export function makeTileList(o: { runs: string[]; pinRecord: string; cap: number; minLast: number; out: string; root?: string }, deps: TileDeps): { list: TileList; file: string } {
  if (!isInt(o.cap, 1)) throw new Refusal('usage', '--cap is a whole number from 1', EXIT.usage);
  if (!(o.minLast >= 0 && o.minLast < 1)) throw new Refusal('usage', '--min-last-fraction is from 0 to under 1', EXIT.usage);
  const runs = checkRuns(o.runs, o.pinRecord);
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
    cap: o.cap, min_last_fraction: o.minLast, pin: runs[0]!.pin, pin_record: resolve(o.pinRecord), root: realpathSync(tilesDir), runs: records, tiles, unjudged,
  };
  const file = join(out, 'tile-list.json');
  writeNewJson(file, list);
  return { list, file };
}

// ------------------------------------------------------------------------------------------ the tile list, read back

/**
 * The tile list as a session reads it: schema 1, kind flayr-tile-list, every tile a PNG inside `root` whose SHA-256 is
 * recorded, ids unique, every tile of its run's viewport size. Returns the list, its bytes' SHA-256 and the tiles with
 * absolute paths. Throws a Refusal.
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
  if (!isInt(l.cap, 1) || !Array.isArray(l.tiles) || !Array.isArray(l.runs) || !Array.isArray(l.unjudged) || typeof l.root !== 'string' || !isMap(l.pin)) bad('lacks cap, root, pin, runs, tiles or unjudged');
  if (!realpathSync(file).startsWith(`${TILE_ROOT}${sep}`) || !realpathSync(l.root).startsWith(`${TILE_ROOT}${sep}`)) bad(`or its tiles are not under ${TILE_ROOT}/`);
  const vps = new Map(l.runs.map((r) => [r.member, r.viewport]));
  const abs = new Map<string, string>();
  for (const [i, t] of l.tiles.entries()) {
    if (!isMap(t) || typeof t.id !== 'string' || !SLUG_RE.test(t.id) || abs.has(t.id)) bad(`tiles[${i}] has no id, or one listed twice`);
    if (!isSha64(t.sha256) || typeof t.path !== 'string' || !isInt(t.tile_index) || t.tile_index >= l.cap || typeof t.member !== 'string') bad(`tiles[${i}] lacks sha256, path, member or a tile_index under the cap`);
    const vp = vps.get(t.member);
    if (!vp || t.width !== vp.width || t.height !== vp.height) bad(`tiles[${i}] is not its member's viewport size`);
    if (isAbsolute(t.path) || t.path.split('/').includes('..')) bad(`tiles[${i}] path is not relative to the root`);
    const p = join(l.root, t.path);
    if (!existsSync(p) || !under(l.root, p)) bad(`tiles[${i}] file is missing or outside the root`);
    abs.set(t.id, p);
  }
  return { list: l, sha256: sha256(bytes!), abs };
}

// ------------------------------------------------------------------------------------------ the flayr rubric overlay

export interface Persona { schema: 1; id: string; who: string; knowledge: string; goal: string; tasks: Record<string, string>; size: string; device: string; point_of_view: string; storage_state: null }
export interface Overlay {
  schema: 1; status: 'draft' | 'confirmed'; confirmed_by: string | null; confirmed_at: string | null; target: string;
  view: string; page_state: string; tiling: { cap_per_state: number; min_last_fraction: number };
  personas: Record<string, Persona>; applicability: Record<string, string[]>;
}
const OVERLAY_KEYS = ['schema', 'status', 'confirmed_by', 'confirmed_at', 'target', 'view', 'page_state', 'tiling', 'personas', 'applicability'];
const PERSONA_KEYS = ['schema', 'id', 'who', 'knowledge', 'goal', 'tasks', 'size', 'device', 'point_of_view', 'storage_state'];

/**
 * The flayr rubric overlay (scenarios/ui-quality/flayr-rubric-overlay.yaml): per member a persona (C3), per persona the
 * criteria asked (ids of rubric.yaml). `criteria` are the rubric's ids. Throws a Refusal naming what is wrong.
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
  return { ...(o as unknown as Overlay), personas };
}

/**
 * The rubric every tile is judged with: rubric.yaml's scale, criteria, severity and conditions, and the overlay's
 * applicability under the one view and page state. Written as JSON (YAML reads it). The model never chooses a row.
 */
export function flayrRubricText(rubricFile: string, overlay: Overlay): string {
  const r = readYaml(rubricFile);
  if (!isMap(r)) throw new Refusal('bad-rubric', 'rubric.yaml is not a mapping');
  const rows: Record<string, string[]> = {};
  for (const p of Object.values(overlay.personas)) rows[p.id] = [...(overlay.applicability[p.id] ?? [])];
  const out = { schema: 1, scale: r.scale, criteria: r.criteria, severity: r.severity, conditions: {}, applicability: { [overlay.view]: { [overlay.page_state]: rows } } };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** A persona of the overlay as the C3 file SimMan reads (JSON, which YAML reads). */
export const personaText = (p: Persona): string => `${JSON.stringify({ ...p, tasks: p.tasks, storage_state: null }, null, 2)}\n`;

/** The criterion ids of rubric.yaml. */
export function rubricCriteria(rubricFile: string): string[] {
  const r = readYaml(rubricFile);
  return isMap(r) && Array.isArray(r.criteria) ? r.criteria.filter(isMap).map((c) => String(c.id)) : [];
}

/** The overlay must be the committed file (byte for byte at HEAD) and confirmed for a session. */
export function checkCommittedOverlay(repoRoot: string, file: string, criteria: readonly string[]): { overlay: Overlay; sha256: string } {
  const real = realpathSync(file);
  const rootReal = realpathSync(repoRoot);
  const rel = real.startsWith(`${rootReal}${sep}`) ? real.slice(rootReal.length + 1) : null;
  const text = readFileSync(real, 'utf8');
  if (rel === null || headFile(repoRoot, rel) !== text) throw new Refusal('overlay-not-committed', 'the flayr rubric overlay must be a file of this checkout, unchanged from HEAD');
  const overlay = readOverlay(real, criteria);
  if (overlay.status !== 'confirmed') throw new Refusal('overlay-draft', 'the flayr rubric overlay is a draft: the ui-designer confirms it (status confirmed, confirmed_by, confirmed_at) before any tile is judged');
  return { overlay, sha256: sha256(text) };
}

// ------------------------------------------------------------------------------------------ the owner gate

export interface OwnerGate {
  schema: 1; kind: 'flayr-owner-gate'; owner: string; said_at: string; wording: string; option: string;
  tile_list_sha256: string; tiles: number; projection_usd: number; recorded_by: string; recorded_at: string;
}
const GATE_KEYS = ['schema', 'kind', 'owner', 'said_at', 'wording', 'option', 'tile_list_sha256', 'tiles', 'projection_usd', 'recorded_by', 'recorded_at'];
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
  if (!isSha64(g.tile_list_sha256) || !isInt(g.tiles, 1) || typeof g.projection_usd !== 'number' || !(g.projection_usd >= 0)) bad('lacks the tile list SHA-256, its tile count or the projection');
  return g as unknown as OwnerGate;
}

/** The gate for a tile list: present, well formed, naming this list's SHA-256 and tile count. */
export function checkGate(file: string | null, tileListSha: string, tiles: number): { gate: OwnerGate; sha256: string } {
  if (file === null || !existsSync(file)) throw new Refusal('no-owner-gate', 'there is no owner-gate record: no tile is sent before the owner\'s yes (decision 30)');
  const bytes = readFileSync(file);
  let v: unknown;
  try {
    v = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Refusal('no-owner-gate', 'the owner-gate record is not JSON');
  }
  const gate = checkGateShape(v);
  if (gate.tile_list_sha256 !== tileListSha) throw new Refusal('gate-other-list', 'the owner-gate record names another tile list (its SHA-256 differs): the owner said yes to a different set of tiles');
  if (gate.tiles !== tiles) throw new Refusal('gate-other-list', `the owner-gate record names ${gate.tiles} tiles, the list holds ${tiles}`);
  return { gate, sha256: sha256(bytes) };
}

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

export interface DryRow {
  member: string; states: number; images: number; unjudged: number; full_page_images: number; viewport_only_images: number;
  tiles_per_image: { median: number; p90: number; max: number };
  tiles_at_cap: Record<string, number>;
}
/** The dry projection of one run, from the heights the states record (no image is decoded, no tile written). */
/**
 * One run's dry row. `measure` gives a state's stored image height as measured (null: none or unreadable); the CLI
 * measures with ImageMagick. Without it the state's recorded height is used. The crawler's kind label is never read.
 */
export function dryRow(run: EligibleRun, measure?: (st: RunState) => number | null): DryRow {
  const vh = run.viewport.height;
  const heights = run.states.map((s) => (s.screenshot === null ? null : measure ? measure(s) : s.screenshot.height));
  const h = heights.filter((x): x is number => x !== null);
  const n = h.map((x) => tilesOf(x, vh));
  const caps = heights.map((x) => captureOf(x, vh));
  const at = (cap: number): number => n.reduce((a, k) => a + Math.min(k, cap), 0);
  return {
    member: run.member, states: run.states.length, images: h.length, unjudged: run.states.length - h.length,
    full_page_images: caps.filter((c) => c === 'full-page').length, viewport_only_images: caps.filter((c) => c === 'viewport-only').length,
    tiles_per_image: { median: median(n), p90: percentile(n, 90), max: n.length ? Math.max(...n) : 0 },
    tiles_at_cap: { '1': at(1), '2': at(2), '3': at(3), uncapped: at(Number.MAX_SAFE_INTEGER) },
  };
}

/** The projection table as text: one row per run and a total, the cost of each cap at `usdPerImage`. */
export function renderDry(rows: readonly DryRow[], usdPerImage: number, setImages: number, estimate: { states: number; members: number } | null): string {
  const caps = ['1', '2', '3', 'uncapped'];
  const usd = (n: number): string => (n * usdPerImage).toFixed(2);
  const lines = [
    `dry projection at USD ${usdPerImage} per image (no tile written, no call made)`,
    '| run (member) | states | images | unjudged | full page / viewport only (measured) | tiles per image: median / p90 / max | cap 1 | cap 2 | cap 3 | uncapped |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    lines.push(`| ${r.member} | ${r.states} | ${r.images} | ${r.unjudged} | ${r.full_page_images} / ${r.viewport_only_images} | ${r.tiles_per_image.median} / ${r.tiles_per_image.p90} / ${r.tiles_per_image.max} | ${caps.map((c) => `${r.tiles_at_cap[c]} (USD ${usd(r.tiles_at_cap[c] ?? 0)})`).join(' | ')} |`);
  }
  if (rows.length > 1) {
    const sum = (c: string): number => rows.reduce((a, r) => a + (r.tiles_at_cap[c] ?? 0), 0);
    lines.push(`| all | ${rows.reduce((a, r) => a + r.states, 0)} | ${rows.reduce((a, r) => a + r.images, 0)} | ${rows.reduce((a, r) => a + r.unjudged, 0)} | ${rows.reduce((a, r) => a + r.full_page_images, 0)} / ${rows.reduce((a, r) => a + r.viewport_only_images, 0)} | | ${caps.map((c) => `${sum(c)} (USD ${usd(sum(c))})`).join(' | ')} |`);
  }
  lines.push(`plus the calibration set once: ${setImages} images, USD ${usd(setImages)}`);
  if (estimate !== null && rows.length > 0) {
    const states = rows.reduce((a, r) => a + r.images, 0) / rows.length;
    lines.push('', `ESTIMATE (not measured): ${estimate.states} states with an image on each of ${estimate.members} members, assuming every member's pages split into tiles as the runs above do (the mean per state of the runs given; tablet and phone pages are taller, so their real counts lie toward the upper bound)`);
    lines.push('| cap | tiles per state (sample) | estimated tiles | estimated USD | upper bound (states x cap) | upper bound USD |', '|---|---|---|---|---|---|');
    for (const c of caps) {
      const per = rows.reduce((a, r) => a + (r.tiles_at_cap[c] ?? 0), 0) / rows.length / states;
      const est = Math.round(per * estimate.states * estimate.members);
      const ub = c === 'uncapped' ? null : Number(c) * estimate.states * estimate.members;
      lines.push(`| ${c} | ${per.toFixed(2)} | ${est} | ${usd(est)} | ${ub ?? 'none'} | ${ub === null ? 'none' : usd(ub)} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}

// ------------------------------------------------------------------------------------------ CLI

export const USAGE = `usage: flayr-tiles.ts --run <run folder> [--run ...] --pin-record <file> --cap <n> --out <new folder under ${TILE_ROOT}/> [--min-last-fraction <f>]
       flayr-tiles.ts --dry --run <run folder> [--run ...] --pin-record <file> [--usd-per-image <n>] [--estimate-states <n> --estimate-members <n>]`;

export function main(argv: readonly string[], deps?: TileDeps, out: (s: string) => void = (s) => process.stdout.write(s), err: (s: string) => void = (s) => process.stderr.write(s)): number {
  let v;
  try {
    v = parseArgs({
      args: [...argv], strict: true, allowPositionals: false,
      options: {
        run: { type: 'string', multiple: true }, 'pin-record': { type: 'string' }, cap: { type: 'string' }, out: { type: 'string' },
        'min-last-fraction': { type: 'string' }, dry: { type: 'boolean' }, 'usd-per-image': { type: 'string' },
        'estimate-states': { type: 'string' }, 'estimate-members': { type: 'string' }, 'set-images': { type: 'string' },
      },
    }).values;
  } catch (e) {
    err(`${(e as Error).message}\n${USAGE}\n`);
    return EXIT.usage;
  }
  try {
    if (!v.run?.length || !v['pin-record']) throw new Refusal('usage', `--run and --pin-record are required\n${USAGE}`, EXIT.usage);
    if (v.dry) {
      const runs = checkRuns(v.run.map((r) => resolve(r)), resolve(v['pin-record']));
      const before = runs.map((r) => folderHashes(r.dir).join('\n'));
      const dd = deps ?? productionTileDeps(process.env.TMPDIR ?? '/pantheon/scratch/tmp');
      const rows = runs.map((r) => dryRow(r, (st) => {
        const src = st.screenshot ? insideRun(r.dir, st.screenshot.path) : null;
        const size = src && st.screenshot ? imageSize(dd, src, st.screenshot.format) : null;
        return size ? size.height : null;
      }));
      const usdPerImage = v['usd-per-image'] === undefined ? 0.0557 : Number(v['usd-per-image']);
      const est = v['estimate-states'] === undefined ? null : { states: Number(v['estimate-states']), members: Number(v['estimate-members'] ?? runs.length) };
      out(renderDry(rows, usdPerImage, v['set-images'] === undefined ? 55 : Number(v['set-images']), est));
      const after = runs.map((r) => folderHashes(r.dir).join('\n'));
      if (after.some((h, i) => h !== before[i])) throw new Refusal('run-changed', 'a run folder changed during the dry projection', EXIT.failed);
      out(`run folders unchanged: ${runs.map((r, i) => `${basename(r.dir)} ${sha256(before[i] ?? '').slice(0, 12)}`).join(', ')}\n`);
      return EXIT.ok;
    }
    if (v.cap === undefined || v.out === undefined) throw new Refusal('usage', `--cap and --out are required\n${USAGE}`, EXIT.usage);
    const o = resolve(v.out);
    const { list, file } = makeTileList({ runs: v.run.map((r) => resolve(r)), pinRecord: resolve(v['pin-record']), cap: Number(v.cap), minLast: v['min-last-fraction'] === undefined ? 0 : Number(v['min-last-fraction']), out: o }, deps ?? productionTileDeps(join(o, 'tmp')));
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
