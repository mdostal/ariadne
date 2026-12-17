// The sandbox state file (contract C6) as ui/playwright.sandbox.config.ts and the manifest-driven specs
// read it (story mobile-projects-harness). Node built-ins only: test/ui-sandbox-config.test.ts loads it
// under `npm test` as well.
//
// The path reaches the config in one variable, ARIADNE_SANDBOX_STATE: the path that
// `scripts/ui-sandbox.sh start` prints (<instance>/state.json). The base URL comes from that file only.
//
// readSandboxState (when the config loads, before any test): refuses unless
//   - the variable is set and names a regular file called state.json whose folder is the file's
//     `instance` (after symbolic links);
//   - the file is C6 schema 1 with every key C6 names and no other (test_seed is the one optional key);
//   - `port` is 3310 to 3399 and base_url is exactly http://127.0.0.1:<port>: nothing here falls back to
//     3200 (`ariadne ui`) or to the browser suite's 3301 to 3309; viewer_url, guide_url and
//     guide_host_url are null or http://127.0.0.1:<another port of 3310 to 3399>;
//   - the instance holds no TEST-SEED or BUILD-OVERRIDE marker and test_seed is not true;
//   - for data: fixture, mode is look, act or perf and stub is the one that mode runs (deny-all for look and perf,
//     e2e for act), and build_sha is a 40-character SHA (an override build has none), as
//     scripts/ui-quality/instance.ts checkInstance requires (test/ui-quality-capture.test.ts feeds both the same
//     planted states and asserts they agree);
//   - for data: fixture, the consumer rule of sandbox-seed-freeze: seed_id equals the one line of
//     `git show HEAD:scenarios/ui-quality/seed.id` (never a sandbox root's own seed.id), no REAL-DATA
//     marker, the instance's seed-index.json is byte for byte the committed
//     scenarios/ui-quality/seed-index.json (schema 1, keys schema, seed_id and sets, that seed_id), and
//     content_sha256, recomputed over home/ and runs/, matches;
//   - for data: local-real, the perf exemption: mode perf, the REAL-DATA marker present, content_sha256
//     null, the deny-all stub and seed_id null. Such a state is returned with perfOnly: true, and the
//     config then builds the perf project alone, so no size project can drive real data. Any other data
//     value is refused.
// checkLiveness (the config's global setup, before the first test): the pid is alive and a GET of
// base_url returns 200. Each refusal is a SandboxStateError: "sandbox config: refused [<rule>]: <reason>".
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

export const STATE_VAR = "ARIADNE_SANDBOX_STATE";
export const REPO_ROOT = path.resolve(__dirname, "..", "..");
/** Sandbox instances' ports (C6); the browser suite keeps 3301 to 3309 and 3200 is never used. */
export const SANDBOX_PORT_MIN = 3310;
export const SANDBOX_PORT_MAX = 3399;
export const MARKERS = ["TEST-SEED", "BUILD-OVERRIDE", "REAL-DATA"] as const;

const C6_KEYS = [
  "schema", "instance", "base_url", "port", "pid", "pgid", "started_at", "mode", "stub", "data", "content_sha256", "build_sha",
  "build_dir", "seed_id", "home", "runs", "viewer_url", "guide_url", "guide_host_url",
] as const;
const C6_OPTIONAL = ["test_seed"] as const;

export interface SandboxState {
  schema: 1;
  instance: string;
  base_url: string;
  port: number;
  pid: number;
  pgid: number;
  started_at: string;
  mode: "look" | "act" | "perf";
  stub: string;
  data: "fixture" | "local-real";
  content_sha256: string | null;
  build_sha: string | null;
  build_dir: string | null;
  seed_id: string | null;
  home: string;
  runs: string;
  viewer_url: string | null;
  guide_url: string | null;
  guide_host_url: string | null;
  test_seed?: boolean;
  /** The resolved path of the state file this was read from (not a C6 key). */
  statePath: string;
  /** True for a perf instance of local-real data: the config then builds only the perf project (not a C6 key). */
  perfOnly: boolean;
}

export class SandboxStateError extends Error {
  constructor(readonly rule: string, reason: string) {
    super(`sandbox config: refused [${rule}]: ${reason}`);
    this.name = "SandboxStateError";
  }
}

const refuse = (rule: string, reason: string): never => { throw new SandboxStateError(rule, reason); };
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The committed seed id: the one line of scenarios/ui-quality/seed.id at HEAD. */
export function committedSeedId(repoRoot: string = REPO_ROOT): string {
  let text: string;
  try {
    text = execFileSync("git", ["-C", repoRoot, "show", "HEAD:scenarios/ui-quality/seed.id"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return refuse("seed-id-not-committed", `git show HEAD:scenarios/ui-quality/seed.id failed in ${repoRoot}`);
  }
  const lines = text.split("\n").filter((l, i, all) => !(l === "" && i === all.length - 1));
  if (lines.length !== 1 || !/^[0-9a-f]{64}$/.test(lines[0])) refuse("seed-id-invalid", "the committed seed.id is not one line of 64 hex characters");
  return lines[0];
}

function loopbackPort(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = v.match(/^http:\/\/127\.0\.0\.1:(\d{4})$/);
  return m ? Number(m[1]) : null;
}

const inSandboxRange = (p: number) => Number.isInteger(p) && p >= SANDBOX_PORT_MIN && p <= SANDBOX_PORT_MAX;

/**
 * Reads and validates the state file named by ARIADNE_SANDBOX_STATE in `env` (see the header). Throws a
 * SandboxStateError naming the rule and the reason; returns the state otherwise. It checks no process
 * and makes no request: that is checkLiveness.
 */
export function readSandboxState(env: NodeJS.ProcessEnv = process.env, repoRoot: string = REPO_ROOT): SandboxState {
  const raw = env[STATE_VAR];
  if (raw === undefined || raw === "") {
    return refuse("no-state-file", `${STATE_VAR} is not set. Start an instance with scripts/ui-sandbox.sh start and set ${STATE_VAR} to the state.json path it prints; this config starts no web server and has no default URL`);
  }
  const statePath = path.resolve(raw);
  let st: fs.Stats;
  try {
    st = fs.lstatSync(statePath);
  } catch {
    return refuse("state-file-missing", `${STATE_VAR}=${raw}: no such file (the instance was stopped, or never started)`);
  }
  if (!st.isFile()) refuse("state-file-not-regular", `${statePath} is not a regular file`);
  if (path.basename(statePath) !== "state.json") refuse("state-file-name", `${statePath} is not named state.json`);
  let doc: unknown;
  try {
    doc = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch (e) {
    return refuse("state-file-invalid", `${statePath} is not JSON (${(e as Error).message.slice(0, 120)})`);
  }
  if (!isMap(doc)) return refuse("state-file-invalid", `${statePath} is not a JSON object`);
  if (doc.schema !== 1) refuse("unknown-schema", `${statePath}: schema ${JSON.stringify(doc.schema)}; this reader knows C6 schema 1`);
  for (const k of Object.keys(doc)) {
    if (!(C6_KEYS as readonly string[]).includes(k) && !(C6_OPTIONAL as readonly string[]).includes(k)) refuse("unknown-key", `${statePath}: unknown key "${k}"`);
  }
  for (const k of C6_KEYS) if (!(k in doc)) refuse("missing-key", `${statePath}: missing key "${k}"`);

  const instanceDir = fs.realpathSync(path.dirname(statePath));
  if (typeof doc.instance !== "string" || !fs.existsSync(doc.instance) || fs.realpathSync(doc.instance) !== instanceDir) {
    refuse("instance-mismatch", `${statePath}: instance ${JSON.stringify(doc.instance)} is not the folder that holds the state file`);
  }
  if (!inSandboxRange(doc.port as number)) {
    refuse("port-out-of-range", `${statePath}: port ${JSON.stringify(doc.port)} is outside ${SANDBOX_PORT_MIN} to ${SANDBOX_PORT_MAX} (3200 and the browser suite's 3301 to 3309 are never used)`);
  }
  if (loopbackPort(doc.base_url) !== doc.port) {
    refuse("base-url-mismatch", `${statePath}: base_url ${JSON.stringify(doc.base_url)} is not http://127.0.0.1:${String(doc.port)}`);
  }
  for (const k of ["viewer_url", "guide_url", "guide_host_url"] as const) {
    if (doc[k] === null) continue;
    const p = loopbackPort(doc[k]);
    if (p === null || !inSandboxRange(p) || p === doc.port) refuse("url-out-of-range", `${statePath}: ${k} ${JSON.stringify(doc[k])} is not http://127.0.0.1:<another port of ${SANDBOX_PORT_MIN} to ${SANDBOX_PORT_MAX}>`);
  }
  if (!Number.isInteger(doc.pid) || (doc.pid as number) <= 1) refuse("bad-pid", `${statePath}: pid ${JSON.stringify(doc.pid)} is not a process id`);

  // Markers no instance this config drives may carry, whatever its data.
  for (const m of ["TEST-SEED", "BUILD-OVERRIDE"] as const) {
    if (fs.existsSync(path.join(instanceDir, m))) refuse(`marker-${m.toLowerCase()}`, `${instanceDir} holds a ${m} marker; only an instance served from the committed seed (or a perf instance of local-real data) is accepted`);
  }
  if (doc.test_seed === true) refuse("marker-test-seed", `${statePath}: test_seed is true; only an instance served from the committed seed is accepted`);
  if (doc.test_seed !== undefined && typeof doc.test_seed !== "boolean") refuse("state-file-invalid", `${statePath}: test_seed is not true or false`);
  const realData = fs.existsSync(path.join(instanceDir, "REAL-DATA"));

  if (doc.data === "local-real") {
    // The perf exemption (review of mobile-projects-harness): a perf instance that `start --mode perf
    // --data local-real --source <set>` made. The config then builds only the perf project.
    if (doc.mode !== "perf") refuse("local-real-not-perf", `${statePath}: data is local-real in mode ${JSON.stringify(doc.mode)}; local-real data is accepted only in mode perf`);
    if (!realData) refuse("local-real-no-marker", `${statePath}: data is local-real but ${instanceDir}/REAL-DATA does not exist`);
    if (doc.content_sha256 !== null) refuse("local-real-hash", `${statePath}: a local-real instance has content_sha256 null, not ${JSON.stringify(doc.content_sha256)}`);
    if (doc.stub !== "deny-all") refuse("local-real-stub", `${statePath}: a perf instance runs the deny-all stub, not ${JSON.stringify(doc.stub)}`);
    if (doc.seed_id !== null) refuse("local-real-seed", `${statePath}: a local-real instance is not served from a seed, so its seed_id is null, not ${JSON.stringify(doc.seed_id)}`);
    return { ...(doc as unknown as Omit<SandboxState, "statePath" | "perfOnly">), statePath, perfOnly: true };
  }

  // The consumer rule (review of sandbox-seed-freeze): data: fixture alone proves nothing.
  if (doc.data !== "fixture") refuse("data-not-fixture", `${statePath}: data is ${JSON.stringify(doc.data)}; only fixture data (or local-real in a perf instance) is accepted`);
  // The same mode, stub and build rule as scripts/ui-quality/instance.ts (capture-route-views review round 2, finding 12).
  const stubOf: Record<string, string> = { look: "deny-all", perf: "deny-all", act: "e2e" };
  if (typeof doc.mode !== "string" || !Object.hasOwn(stubOf, doc.mode)) refuse("bad-mode", `${statePath}: mode ${JSON.stringify(doc.mode)} is not look, act or perf`);
  if (doc.stub !== stubOf[doc.mode as string]) refuse("stub-not-mode", `${statePath}: mode ${String(doc.mode)} runs the ${stubOf[doc.mode as string]} stub, not ${JSON.stringify(doc.stub)}`);
  if (typeof doc.build_sha !== "string" || !/^[0-9a-f]{40}$/.test(doc.build_sha)) refuse("no-build-sha", `${statePath}: build_sha ${JSON.stringify(doc.build_sha)} is not a 40-character SHA`);
  if (realData) refuse("marker-real-data", `${instanceDir} holds a REAL-DATA marker but its data is fixture`);
  const committed = committedSeedId(repoRoot);
  if (doc.seed_id !== committed) {
    refuse("seed-mismatch", `${statePath}: seed_id ${JSON.stringify(doc.seed_id)} is not the committed id ${committed} (git show HEAD:scenarios/ui-quality/seed.id)`);
  }
  checkSeedIndex(path.join(instanceDir, "seed-index.json"), committed, repoRoot);
  if (typeof doc.content_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(doc.content_sha256)) {
    refuse("no-content-hash", `${statePath}: content_sha256 is ${JSON.stringify(doc.content_sha256)}, not 64 hex characters`);
  }
  const hash = instanceHash(instanceDir);
  if (hash !== doc.content_sha256) refuse("content-hash-mismatch", `${instanceDir}: home/ and runs/ hash to ${hash}, not the state file's content_sha256 ${String(doc.content_sha256)}`);
  return { ...(doc as unknown as Omit<SandboxState, "statePath" | "perfOnly">), statePath, perfOnly: false };
}

/**
 * The instance's copy of the seed index (C16), checked whole: schema 1 with exactly the keys schema,
 * seed_id and sets, seed_id the committed id, and its bytes equal to the committed copy,
 * `git show HEAD:scenarios/ui-quality/seed-index.json` (the frozen seed's own index).
 */
export function checkSeedIndex(indexPath: string, committed: string, repoRoot: string = REPO_ROOT): void {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(indexPath);
  } catch {
    return refuse("seed-index-missing", `${indexPath} does not exist`);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(bytes.toString("utf8"));
  } catch {
    return refuse("seed-index-invalid", `${indexPath} is not JSON`);
  }
  if (!isMap(doc) || doc.schema !== 1 || Object.keys(doc).sort().join(",") !== "schema,seed_id,sets" || !isMap(doc.sets)) {
    refuse("seed-index-invalid", `${indexPath} is not a schema 1 seed index with exactly schema, seed_id and sets`);
  }
  if ((doc as Record<string, unknown>).seed_id !== committed) refuse("seed-index-mismatch", `${indexPath} names another seed_id than ${committed}`);
  let head: Buffer;
  try {
    head = execFileSync("git", ["-C", repoRoot, "show", "HEAD:scenarios/ui-quality/seed-index.json"], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
  } catch {
    return refuse("seed-index-not-committed", `git show HEAD:scenarios/ui-quality/seed-index.json failed in ${repoRoot}`);
  }
  if (!bytes.equals(head)) refuse("seed-index-mismatch", `${indexPath} differs from the committed scenarios/ui-quality/seed-index.json`);
}

/**
 * content_sha256 (C6, the formula in scripts/ui-sandbox.sh's header; judge-session.ts instanceHash):
 * SHA-256 over the lines "<path> <file SHA-256 hex>\n" for every regular file under home/ and runs/,
 * <path> relative to the instance with "/" separators, sorted by its UTF-8 bytes. Anything that is not a
 * file or a folder is refused. The script's exclusion list is empty at this commit.
 */
export function instanceHash(inst: string): string {
  const files: string[] = [];
  const walk = (rel: string): void => {
    for (const name of fs.readdirSync(path.join(inst, rel))) {
      const r = `${rel}/${name}`;
      const st = fs.lstatSync(path.join(inst, r));
      if (st.isDirectory()) walk(r);
      else if (st.isFile()) files.push(r);
      else refuse("non-regular-entry", `${inst}/${r} is neither a file nor a folder`);
    }
  };
  walk("home");
  walk("runs");
  files.sort((x, y) => Buffer.compare(Buffer.from(x, "utf8"), Buffer.from(y, "utf8")));
  const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
  return sha(files.map((r) => `${r} ${sha(fs.readFileSync(path.join(inst, r)))}\n`).join(""));
}

/** The instance's copy of the seed index (C16). A local-real instance has none. */
export function seedIndexPath(s: SandboxState): string {
  if (s.perfOnly) throw new Error(`${s.statePath}: a local-real perf instance has no seed index; only the perf project runs against it`);
  return path.join(fs.realpathSync(path.dirname(s.statePath)), "seed-index.json");
}

/** The base URL a C1 entry of `kind` is served under: base_url for a route, viewer_url, guide_host_url. Null when the instance serves none. */
export function urlForKind(s: SandboxState, kind: string): { url: string | null; field: string } {
  if (kind === "viewer") return { url: s.viewer_url, field: "viewer_url" };
  if (kind === "guide") return { url: s.guide_host_url, field: "guide_host_url" };
  return { url: s.base_url, field: "base_url" };
}

function get(url: string, timeoutMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy(new Error(`no answer within ${timeoutMs} ms`)));
    req.on("error", reject);
  });
}

/** Liveness (C6): the state file's pid is alive and a GET of base_url returns 200. Throws a SandboxStateError. */
export async function checkLiveness(s: SandboxState, timeoutMs = 30_000): Promise<void> {
  try {
    process.kill(s.pid, 0);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    refuse("pid-not-alive", `${s.statePath}: pid ${s.pid} is ${code === "EPERM" ? "another user's process" : "not running"}; start a new instance`);
  }
  let status: number;
  try {
    status = await get(`${s.base_url}/`, timeoutMs);
  } catch (e) {
    return refuse("base-url-unreachable", `GET ${s.base_url}/ failed: ${(e as Error).message}`);
  }
  if (status !== 200) refuse("base-url-not-200", `GET ${s.base_url}/ returned ${status}, not 200`);
}

/** The sandbox config's global setup (the default export): liveness before the first test. */
export async function sandboxGlobalSetup(): Promise<void> {
  await checkLiveness(readSandboxState());
}
export default sandboxGlobalSetup;
