// One instance check and one capture-index reader for plan ui-quality-passes (story capture-route-views, review
// round 1, finding 2). Every consumer of a sandbox instance or a capture index in scripts/ui-quality/ calls these:
// capture.ts, judge-session.ts (checkState and checkIndex are thin wrappers) and simman-smoke.ts. Nothing here
// starts a process other than `git show`, writes a file or holds a key.
//
// The browser-side twin is ui/e2e/sandbox-state.ts (readSandboxState, the sandbox Playwright config of
// mobile-projects-harness). It is CommonJS for the Playwright config and cannot import this ES module, so it
// keeps its own copy of the same consumer rule; a change to the rule below is made there too.
//
// checkInstance (C6; SEC MAJ-2; the consumer rule of sandbox-seed-freeze), in this order, all reads:
//   1. state.json is a regular file, schema 1, in the folder it names as its instance;
//   2. mode is one of the caller's modes (capture and judging: look only; the smoke run: the mode it started),
//      and stub is the mode's stub (deny-all for look and perf, e2e for act);
//   3. data is fixture; no REAL-DATA marker; no TEST-SEED or BUILD-OVERRIDE marker and test_seed not true;
//   4. seed_id equals the one line of `git show HEAD:scenarios/ui-quality/seed.id` (fail closed: no committed
//      id refuses; never the working tree's or a sandbox root's own seed.id);
//   5. build_sha is a 40-character SHA (an override build has none);
//   6. <instance>/seed-index.json is a regular file byte for byte `git show HEAD:scenarios/ui-quality/seed-index.json`;
//   7. content_sha256 equals a fresh hash of home/ and runs/ (the sandbox header's definition);
//   8. the instance is <sandbox root>/i-33NN; base_url is http://127.0.0.1:<port>; viewer_url, guide_url and
//      guide_host_url are each null or http://127.0.0.1:<a port of 3310 to 3399> with no path, none on `port` and no
//      two the same (sandbox-viewer-guide; ui/e2e/sandbox-state.ts holds the same rule); pid and pgid are integers;
//   9. with `live`, the pid is alive and GET base_url returns 200. Only then may a caller read a URL of the file.
// It also returns the stable content hash: content_sha256's definition with the job file of every seed-index entry
// marked `clock: restamped` hashed with its heartbeatAt set to STABLE_HEARTBEAT (re-serialised as `start`'s restamp
// writes it: JSON, two-space indent, one newline). `start` rewrites those heartbeats, so content_sha256 differs on
// every instance of a seed, while the stable hash is the same on all of them, and any other change to a restamped
// job file still changes it (capture-route-views review round 2, finding 11; before it, those files were left out
// and the hash of seed 88105fd5... was 95a024a0...).
//
// readCaptureIndex (C5, owned by capture-route-views): exactly the required keys plus any of the optional ones,
// schema 1, mode look, data fixture, SHAs where C5 names one, sizes as {width, height, scale, touch}, and each
// image exactly {path, sha256, kind, view, page_state, size, condition, scroll_stop} with its path following
// <view>/<page_state>/<size>/<condition>/<stop>.png (full.png for kind full, scroll_stop null). checkCaptureIndex
// adds the consumer rule: seed_id is the committed id at HEAD, and every image path stays inside the index folder.
// Optional fields (added after the first index; the version rule allows them):
//   stable_content_sha256  the instance's stable content hash (above); a rerun on another instance must match it
//   goto_queries           the query each seed-index key's goto carries (gen-scenarios.ts DENSITY_QUERY)
//   page_text_check        what the deny rule read: the server HTML of each page; text a page fetches after load
//                          is not checked
// A capture index is a set of images and their hashes. The run reports beside the images are evidence for the
// deterministic checks; no report is ever sent to a model.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { request } from 'node:http';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';

export const SEED_REL = 'scenarios/ui-quality/seed.id';
export const SEED_INDEX_REL = 'scenarios/ui-quality/seed-index.json';
export const PIN_REL = 'scenarios/ui-quality/simman.pin';

export const EXIT = {
  ok: 0, refused: 1, usage: 2, noKey: 3, failed: 4, ceiling: 5, keyLeak: 6, sandboxKey: 7, modelChanged: 8, injection: 9, unscored: 10,
} as const;

export class Refusal extends Error {
  constructor(readonly rule: string, message: string, readonly code: number = EXIT.refused) {
    super(`refused [${rule}]: ${message}`);
  }
}

export const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const isSha40 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const isSha64 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sameKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const got = Object.keys(o).sort();
  const want = [...keys].sort();
  return got.length === want.length && got.every((k, i) => k === want[i]);
};
function realOr(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return resolve(p);
  }
}
/** `p` resolved (links followed) lies strictly under `root`. */
export function under(root: string, p: string): boolean {
  return realOr(p).startsWith(`${realOr(root)}${sep}`);
}
function isFile(p: string): boolean {
  try {
    return lstatSync(p).isFile();
  } catch {
    return false;
  }
}
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
function get200(url: string): Promise<boolean> {
  return new Promise((res) => {
    const req = request(url, { method: 'GET', timeout: 10_000 }, (r) => {
      r.resume();
      res(r.statusCode === 200);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => res(false));
    req.end();
  });
}

// ------------------------------------------------------------------------------------------ committed files at HEAD

/** A file of the repository as HEAD commits it, or null (never the working tree's copy). */
export function headFile(repoRoot: string, rel: string): string | null {
  const r = spawnSync('git', ['-C', repoRoot, 'show', `HEAD:${rel}`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' }, stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? r.stdout : null;
}

/** The committed seed id: the one line of `git show HEAD:scenarios/ui-quality/seed.id`. Fails closed. */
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

// ------------------------------------------------------------------------------------------ the instance

/**
 * content_sha256 of an instance, as scripts/ui-sandbox.sh defines it (header, "content_sha256"). `exclude`
 * lists instance-relative paths left out (simman-smoke.ts's running-job file, SEC MAJ-2; the restamped job files
 * for the stable hash); empty by default.
 */
export function instanceHash(inst: string, exclude: readonly string[] = [], transform: Readonly<Record<string, (b: Buffer) => Buffer>> = {}): string {
  const files: string[] = [];
  const walk = (rel: string): void => {
    for (const name of readdirSync(join(inst, rel))) {
      const r = `${rel}/${name}`;
      const st = lstatSync(join(inst, r));
      if (st.isDirectory()) walk(r);
      else if (st.isFile()) files.push(r);
      else throw new Refusal('non-regular-entry', `${r} in the instance is neither a file nor a folder`);
    }
  };
  walk('home');
  walk('runs');
  const kept = files.filter((r) => !exclude.includes(r));
  kept.sort((x, y) => Buffer.compare(Buffer.from(x, 'utf8'), Buffer.from(y, 'utf8')));
  return sha256(kept.map((r) => {
    const b = readFileSync(join(inst, r));
    return `${r} ${sha256(Object.hasOwn(transform, r) ? (transform[r] as (x: Buffer) => Buffer)(b) : b)}\n`;
  }).join(''));
}

/** The instance-relative job files `start` restamps: home/jobs/<id>.json of each `clock: restamped` entry. */
export function restampedJobFiles(seedIndexText: string): string[] {
  let doc: unknown;
  try {
    doc = JSON.parse(seedIndexText);
  } catch {
    throw new Refusal('seed-index-invalid', 'the instance\'s seed-index.json is not JSON');
  }
  const out = new Set<string>();
  const sets = isMap(doc) && isMap(doc.sets) ? doc.sets : {};
  for (const keys of Object.values(sets)) {
    if (!isMap(keys)) continue;
    for (const e of Object.values(keys)) {
      if (!isMap(e) || e.clock !== 'restamped') continue;
      const id = isMap(e.params) ? e.params.id : undefined;
      if (typeof id !== 'string' || !/^[A-Za-z0-9._-]+$/.test(id)) throw new Refusal('seed-index-invalid', 'a restamped seed-index entry names no job id');
      out.add(`home/jobs/${id}.json`);
    }
  }
  return [...out].sort();
}

/** The heartbeat a restamped job file is hashed with in the stable content hash. */
export const STABLE_HEARTBEAT = '1970-01-01T00:00:00.000Z';

/** A restamped job file's bytes with heartbeatAt set to STABLE_HEARTBEAT, written as `start`'s restamp writes a job. */
export function stableJobBytes(b: Buffer, rel = 'a restamped job file'): Buffer {
  let job: unknown;
  try {
    job = JSON.parse(b.toString('utf8'));
  } catch {
    throw new Refusal('restamped-job-invalid', `${rel} is not JSON`);
  }
  if (!isMap(job)) throw new Refusal('restamped-job-invalid', `${rel} is not a job`);
  return Buffer.from(`${JSON.stringify({ ...job, heartbeatAt: STABLE_HEARTBEAT }, null, 2)}\n`, 'utf8');
}

/** content_sha256 with each restamped job file's heartbeatAt set to a constant: the same on every instance of one seed. */
export function stableContentHash(inst: string): string {
  const files = restampedJobFiles(readFileSync(join(inst, 'seed-index.json'), 'utf8'));
  return instanceHash(inst, [], Object.fromEntries(files.map((r) => [r, (b: Buffer) => stableJobBytes(b, r)])));
}

export interface InstanceState {
  file: string; instance: string; base_url: string; port: number; pid: number; pgid: number; mode: string;
  data: string; content_sha256: string; seed_id: string | null; viewer_url: string | null;
  guide_url: string | null; guide_host_url: string | null;
}
export interface CheckedInstance {
  st: InstanceState; buildSha: string; seedId: string; stableContentSha256: string; seedIndexPath: string;
}
export interface InstanceOptions {
  /** The modes the caller accepts (default look only). */
  modes?: readonly string[];
  /** Check the pid and GET base_url (default true); false for the re-check after a run. */
  live?: boolean;
}
/** The ports sandbox instances and the servers they add take (C6). */
export const SANDBOX_PORT_MIN = 3310;
export const SANDBOX_PORT_MAX = 3399;
/** The URLs of the viewer, the guide and its host page (C6; scripts/ui-sandbox.sh start --with-viewer-guide). */
export const URL_KEYS = ['viewer_url', 'guide_url', 'guide_host_url'] as const;
/** The port of `http://127.0.0.1:<port>` (no path) when it is one of 3310 to 3399, else null. */
export function sandboxUrlPort(v: unknown): number | null {
  const m = typeof v === 'string' ? v.match(/^http:\/\/127\.0\.0\.1:(\d{4})$/) : null;
  const p = m ? Number(m[1]) : NaN;
  return p >= SANDBOX_PORT_MIN && p <= SANDBOX_PORT_MAX ? p : null;
}
/** The stub each mode runs (scripts/ui-sandbox.sh start). */
export const STUB_OF: Readonly<Record<string, string>> = { look: 'deny-all', perf: 'deny-all', act: 'e2e' };
export const MARKERS = ['REAL-DATA', 'TEST-SEED', 'BUILD-OVERRIDE'] as const;

/** [C6, SEC MAJ-2] The one instance check (see the header for the order). Reads only. */
export async function checkInstance(stateFile: string, deps: { repoRoot: string; sandboxRoot: string }, o: InstanceOptions = {}): Promise<CheckedInstance> {
  const modes = o.modes ?? ['look'];
  let s: unknown;
  try {
    if (!isFile(stateFile)) throw new Error('not a file');
    s = JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    throw new Refusal('bad-state', `${stateFile} is not a readable state file`);
  }
  if (!isMap(s) || s.schema !== 1) throw new Refusal('bad-state', 'state.json is not schema 1');
  const inst = typeof s.instance === 'string' ? s.instance : '';
  if (!isAbsolute(inst) || resolve(dirname(stateFile)) !== resolve(inst)) throw new Refusal('bad-state', 'state.json is not in the folder it names as its instance');
  if (typeof s.mode !== 'string' || !modes.includes(s.mode)) throw new Refusal(`mode-not-${modes.join('-or-')}`, `the instance's mode is ${JSON.stringify(s.mode)}, not ${modes.join(' or ')}`);
  if (s.stub !== STUB_OF[s.mode]) throw new Refusal('stub-not-mode', `the instance does not run the ${STUB_OF[s.mode] ?? 'known'} stub its mode calls for`);
  if (s.data !== 'fixture') throw new Refusal('data-not-fixture', `the instance's data is ${JSON.stringify(s.data)}, not "fixture"`);
  if (existsSync(join(inst, 'REAL-DATA'))) throw new Refusal('real-data-marker', `${inst}/REAL-DATA exists: this instance holds real data`);
  for (const m of ['TEST-SEED', 'BUILD-OVERRIDE']) {
    if (existsSync(join(inst, m))) throw new Refusal('instance-marker', `${inst}/${m} exists; only a seeded fixture instance of a real build is accepted`);
  }
  if (Object.hasOwn(s, 'test_seed') && s.test_seed !== false) throw new Refusal('instance-marker', 'state.json reads test_seed');
  const seedId = committedSeedAtHead(deps.repoRoot);
  if (s.seed_id !== seedId) throw new Refusal('seed-id-mismatch', `the instance's seed_id is not the one line of git show HEAD:${SEED_REL}`);
  if (!isSha40(s.build_sha)) throw new Refusal('no-build-sha', 'state.json names no 40-character build_sha');
  const seedIndexPath = join(inst, 'seed-index.json');
  const committedIndex = headFile(deps.repoRoot, SEED_INDEX_REL);
  if (committedIndex === null) throw new Refusal('seed-index-not-committed', `HEAD commits no ${SEED_INDEX_REL}`);
  if (!isFile(seedIndexPath) || !readFileSync(seedIndexPath).equals(Buffer.from(committedIndex, 'utf8'))) {
    throw new Refusal('seed-index-mismatch', `the instance's seed-index.json is not byte for byte git show HEAD:${SEED_INDEX_REL}`);
  }
  if (!isSha64(s.content_sha256)) throw new Refusal('no-content-hash', 'state.json carries no content_sha256');
  if (instanceHash(inst) !== s.content_sha256) throw new Refusal('content-hash-mismatch', 'the instance\'s home/ and runs/ do not match content_sha256');
  if (!under(deps.sandboxRoot, inst) || !/^i-33\d\d$/.test(basename(inst))) {
    throw new Refusal('instance-outside-root', `only instances under ${deps.sandboxRoot}/ are accepted`);
  }
  const port = s.port;
  if (!Number.isInteger(port) || s.base_url !== `http://127.0.0.1:${String(port)}`) throw new Refusal('bad-base-url', 'base_url is not http://127.0.0.1:<port>');
  const seenPorts = new Set<number>([port as number]);
  for (const k of URL_KEYS) {
    if (s[k] === null) continue;
    const p = sandboxUrlPort(s[k]);
    if (p === null || seenPorts.has(p)) {
      throw new Refusal('url-out-of-range', `${k} is not null or http://127.0.0.1:<a port of ${SANDBOX_PORT_MIN} to ${SANDBOX_PORT_MAX}> on a port of its own`);
    }
    seenPorts.add(p);
  }
  if (!Number.isInteger(s.pid) || !Number.isInteger(s.pgid)) throw new Refusal('bad-state', 'state.json has no pid and pgid');
  const st: InstanceState = {
    file: stateFile, instance: inst, base_url: s.base_url as string, port: port as number, pid: s.pid as number,
    pgid: s.pgid as number, mode: s.mode, data: 'fixture', content_sha256: s.content_sha256, seed_id: seedId,
    viewer_url: typeof s.viewer_url === 'string' ? s.viewer_url : null,
    guide_url: typeof s.guide_url === 'string' ? s.guide_url : null,
    guide_host_url: typeof s.guide_host_url === 'string' ? s.guide_host_url : null,
  };
  const stableContentSha256 = stableContentHash(inst);
  if (o.live !== false && (!pidAlive(st.pid) || !(await get200(st.base_url)))) {
    throw new Refusal('instance-not-live', 'the instance\'s pid is not alive or GET base_url is not 200');
  }
  return { st, buildSha: s.build_sha, seedId, stableContentSha256, seedIndexPath };
}

// ------------------------------------------------------------------------------------------ the capture index (C5)

export const INDEX_KEYS = ['schema', 'build_sha', 'seed_id', 'content_sha256', 'simman_sha', 'captured_at', 'manifest_sha256', 'mode', 'data', 'sizes', 'images'] as const;
export const INDEX_OPTIONAL_KEYS = ['stable_content_sha256', 'goto_queries', 'page_text_check'] as const;
export const IMAGE_KEYS = ['path', 'sha256', 'kind', 'view', 'page_state', 'size', 'condition', 'scroll_stop'] as const;
export const SIZE_KEYS = ['width', 'height', 'scale', 'touch'] as const;

export interface IndexSize { width: number; height: number; scale: number; touch: boolean }
export interface IndexImage {
  path: string; sha256: string; kind: 'viewport' | 'full'; view: string; page_state: string; size: string;
  condition: 'light' | 'dark'; scroll_stop: number | null;
}
export interface CaptureIndex {
  schema: 1; build_sha: string; seed_id: string; content_sha256: string; simman_sha: string; captured_at: string;
  manifest_sha256: string; mode: 'look'; data: 'fixture'; sizes: Record<string, IndexSize>; images: IndexImage[];
  stable_content_sha256?: string; goto_queries?: Record<string, string>; page_text_check?: string;
}

/** [C5] Reads a capture index strictly (see the header); a Refusal names the field, never a value it holds. */
export function readCaptureIndex(file: string): CaptureIndex {
  const bad = (what: string, rule = 'bad-index'): Refusal => new Refusal(rule, `${file}: ${what}`);
  let x: unknown;
  try {
    if (!isFile(file)) throw new Error('not a file');
    x = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw bad('not a readable capture index');
  }
  if (!isMap(x)) throw bad('not an object');
  if (x.schema !== 1) throw bad('unknown schema; this reader knows schema 1');
  if (x.data !== 'fixture') throw bad('data is not fixture', 'data-not-fixture');
  const missing = INDEX_KEYS.filter((k) => !Object.hasOwn(x as object, k));
  if (missing.length > 0) throw bad(`lacks ${missing.join(', ')}`, 'index-incomplete');
  const unknown = Object.keys(x).filter((k) => !(INDEX_KEYS as readonly string[]).includes(k) && !(INDEX_OPTIONAL_KEYS as readonly string[]).includes(k));
  if (unknown.length > 0) throw bad(`holds ${unknown.length} key(s) C5 does not name`);
  if (!isSha40(x.build_sha) || !isSha40(x.simman_sha) || !isSha64(x.seed_id) || !isSha64(x.content_sha256) || !isSha64(x.manifest_sha256)) {
    throw bad('build_sha, simman_sha, seed_id, content_sha256 or manifest_sha256 is not a SHA');
  }
  if (x.mode !== 'look') throw bad('mode is not look');
  if (typeof x.captured_at !== 'string' || Number.isNaN(Date.parse(x.captured_at))) throw bad('captured_at is not a time');
  if (Object.hasOwn(x, 'stable_content_sha256') && !isSha64(x.stable_content_sha256)) throw bad('stable_content_sha256 is not a SHA');
  if (Object.hasOwn(x, 'goto_queries') && !(isMap(x.goto_queries) && Object.values(x.goto_queries).every((v) => typeof v === 'string'))) throw bad('goto_queries is not a map of strings');
  if (Object.hasOwn(x, 'page_text_check') && typeof x.page_text_check !== 'string') throw bad('page_text_check is not text');
  if (!isMap(x.sizes)) throw bad('sizes is not a map');
  const sizes: Record<string, IndexSize> = {};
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
    const want = `${view}/${ps}/${size}/${condition}/${kind === 'viewport' ? `${stop as number}.png` : 'full.png'}`;
    if (path !== want || !/^[a-z0-9][a-z0-9-]*$/.test(view) || !/^[a-z0-9][a-z0-9-]*$/.test(ps) || !/^[a-z0-9][a-z0-9-]*$/.test(size)) {
      throw bad(`images[${i}].path does not follow <view>/<page_state>/<size>/<condition>/<stop>.png`);
    }
    if (seen.has(path)) throw bad(`images[${i}].path is listed twice`);
    seen.add(path);
    return { path, sha256: im.sha256 as string, kind, view, page_state: ps, size, condition, scroll_stop: stop as number | null };
  });
  const out: CaptureIndex = {
    schema: 1, build_sha: x.build_sha, seed_id: x.seed_id, content_sha256: x.content_sha256, simman_sha: x.simman_sha,
    captured_at: x.captured_at, manifest_sha256: x.manifest_sha256, mode: 'look', data: 'fixture', sizes, images,
  };
  if (isSha64(x.stable_content_sha256)) out.stable_content_sha256 = x.stable_content_sha256;
  if (isMap(x.goto_queries)) out.goto_queries = { ...(x.goto_queries as Record<string, string>) };
  if (typeof x.page_text_check === 'string') out.page_text_check = x.page_text_check;
  return out;
}

export interface CheckedIndex { file: string; root: string; index: CaptureIndex; images: (IndexImage & { abs: string })[] }

/** [SEC MAJ-2] A capture index for a consumer: read strictly, its seed_id the committed one, every path inside its folder. */
export function checkCaptureIndex(file: string, deps: { repoRoot: string }): CheckedIndex {
  const index = readCaptureIndex(file);
  if (index.seed_id !== committedSeedAtHead(deps.repoRoot)) throw new Refusal('seed-id-mismatch', `the capture index's seed_id is not the one line of git show HEAD:${SEED_REL}`);
  const root = dirname(resolve(file));
  const images = index.images.map((im) => {
    const abs = join(root, im.path);
    if (!under(root, abs)) throw new Refusal('bad-index', `${im.path} resolves outside the capture root`);
    return { ...im, abs };
  });
  return { file, root, index, images };
}

/** Index images whose file exists under `root` and hashes to its sha256. */
export function verifiedImages<T extends IndexImage>(root: string, images: readonly T[]): T[] {
  return images.filter((im) => {
    const f = join(root, im.path);
    return isFile(f) && sha256(readFileSync(f)) === im.sha256;
  });
}
