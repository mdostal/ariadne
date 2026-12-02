// The judging-session runner of plan ui-quality-passes (contract C17, first version; story proof-grade-home).
// It is the ONLY code that asks Portunus for a vision key or holds one, and it hands the key to exactly one
// place: the environment of the SimMan child it spawns. simman-smoke.ts reaches a key only through
// runChild() below.
//
//   node --import tsx scripts/ui-quality/judge-session.ts \
//     --index <capture index.json> --simman <SimMan worktree> --rubric <file> --persona <file> \
//     --provider google|anthropic|openai --key-ref <vault entry> --story <story id> --session <name> \
//     --view <view id> --page-state <key> --out <folder under /pantheon/scratch/ariadne/ui-quality/> \
//     [--state <instance state.json>] [--model <name>] [--temperature <n>] [--thinking <v>] [--asks <n>]
//
// Run it through scripts/env.sh. It judges every image of the index with one invocation of
// `simman judge` (C4's command line) at the pinned SHA and writes one C4 file per image and persona to
// <out>/sessions/<session_id>/judge-<n>.json. No option names a ledger path or a ceiling.
//
// Order. Every check below comes before the key is resolved, so a refused session never holds one:
//   1. usage; the owner's answer on the provider-side budget in docs/ui-quality/owner-decisions.md
//      (entry 'Provider-side budget', state `answered <date>: ...`; `open` refuses) [SEC MAJ-4];
//   2. the SimMan worktree: under /pantheon/code/worktrees/simman/, HEAD equal to
//      scenarios/ui-quality/simman.pin, no simman.config.* or .simmanrc.* file, `git status --porcelain
//      --ignored` listing nothing but `node_modules/`, and node_modules/.uiq-package-lock.sha256 equal to the
//      SHA-256 of package-lock.json [C7, SEC MOD-3];
//   3. the capture index: data `fixture`; seed_id present and equal to scenarios/ui-quality/seed.id (null only
//      for the session named proof-grade-home); content_sha256 present; image paths inside the index folder
//      [SEC MAJ-2];
//   4. with --state, the instance: data `fixture`; no <instance>/REAL-DATA; seed_id as in 3; content_sha256
//      equal to a fresh hash of home/ and runs/; the instance under /pantheon/scratch/ariadne/ui-sandbox/; the
//      pid alive and GET base_url 200; the index's content_sha256 equal to the state's [C6, SEC MAJ-2];
//   5. the ledger: host file present, committed copy a subset, sum plus the reservation (images x 1 persona x
//      asks x 4 attempts x max_cost_per_call_usd) within the ceiling; the `reserved` line is appended
//      [C14, SEC MAJ-4].
// Then the key is resolved (see the resolver below) and each image is judged:
//   - its SHA-256 is recomputed immediately before the child starts; a mismatch sends nothing for it (exit 4);
//   - before each invocation the runner stops if the ledger (other sessions) plus its running total plus the
//     invocation's worst case would pass the ceiling (exit 5);
//   - the child runs with an allowlisted environment (PATH, HOME and TMPDIR inside the session folder,
//     PLAYWRIGHT_BROWSERS_PATH, and the provider's one key variable), an empty working directory of its own,
//     core dumps off (`prlimit --core=0:0`, which adds nothing to the
//     environment), its own process group, and stdout and stderr in 0600 files; no argument
//     of any process started here holds the key [SEC MOD-1, MOD-3];
//   - while it runs, the instance's processes (--state) are read every 500 ms and none may hold a key
//     variable or the key value (exit 7);
//   - when it exits, every file the session folder holds is searched for the key value; on a hit each such file
//     is deleted, no C4 file is kept, and the runner prints 'key value found in output; rotate the key' and
//     exits 6 [SEC MAJ-3]; the runner never relays the child's output;
//   - the usage of each invocation (thinking tokens included) is costed from ledger.ts PRICES, or estimated;
//     the session stops if the model version the provider reports changes (exit 8).
// At the end (and on SIGINT, SIGTERM or a failure) the child's process group is ended, any process left with
// the session's HOME is killed, and the `settled` line of kind `judge` is appended.
//
// The runner's own core dumps. It holds the key in its memory, so `main` first runs `prlimit --pid <self>
// --core=0:0` and resolveKey refuses (exit 3, rule core-dumps-on) unless /proc/self/limits then reads 0.
//
// The resolver. Portunus's CLI has no form that hands a value to a child's environment without an argument
// vector (`resolve --exec`) or a temp file (`resolve` text mode, the file target of `inject`), so none is
// used. The runner starts the Portunus tool's own Python at its fixed install location
// (<passwd home>/.local/share/uv/tools/pantheon-portunus/bin/python; never looked up on PATH) with
// `-I -B -c <RESOLVER_PY>`, in its own session (no controlling terminal), core dumps off (prlimit), gcloud
// prompts and its GCE metadata probe off, USER and DOSTAL_TASK=<session id> set for Portunus's audit log,
// and the entry name on stdin; it calls Resolver.resolve_call and writes the value to its stdout, a pipe this
// process reads (it refuses a terminal). A prompt, a refusal, a missing entry or no answer within 90 s exits 3
// (`no unattended key`) before any child starts; the error text repeats no entry name, account or project.
// The entry name is a flag, never written to a committed file.
//
// Leaks in escaped form. The key search reads every session file as bytes and, for a file with \u escapes,
// as decoded JSON; every child JSON the runner parses is checked again after parsing, and the runner's own
// messages name a report field, never its value.
//
// Exit codes: 0 judged · 1 refused before the key · 2 usage · 3 no unattended key · 4 a judge invocation
// failed, or an image hash changed · 5 ceiling reached inside the session · 6 key value found in output ·
// 7 a sandbox process held a key · 8 the reported model version changed · 128+n on signal n.
// Files: umask 077, so the session folder is 0700 and every file in it 0600 [SEC MIN-1].
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync,
  rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  ATTEMPTS, LedgerError, ledgerSum, PRODUCTION as LEDGER_PRODUCTION, priceOf, readLimits, REPO_ROOT, reserve, usageProblem,
  settle, type Kind, type LedgerPaths, type Limits,
} from './ledger.ts';

export const DEFAULT_SANDBOX_ROOT = '/pantheon/scratch/ariadne/ui-sandbox';
export const SIMMAN_WORKTREES = '/pantheon/code/worktrees/simman';
export const SCRATCH_ROOT = '/pantheon/scratch/ariadne/ui-quality';
export const PIN_REL = 'scenarios/ui-quality/simman.pin';
export const SEED_REL = 'scenarios/ui-quality/seed.id';
export const OWNER_REL = 'docs/ui-quality/owner-decisions.md';
export const LOCK_HASH_REL = 'node_modules/.uiq-package-lock.sha256';
/** The session for which a capture index may carry seed_id null (before sandbox-seed-freeze). */
export const PROOF_SESSION = 'proof-grade-home';
/** Every key variable SimMan reads (cli/config.mjs); none may reach a sandbox process. */
export const KEY_VARS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'] as const;
/** The one key variable the child gets, per provider. */
export const PROVIDER_KEY_VAR: Readonly<Record<string, string>> = {
  google: 'GEMINI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
};
export const DEFAULT_MODEL: Readonly<Record<string, string>> = {
  google: 'gemini-2.5-flash',
  anthropic: 'claude-sonnet-4-6',
  openai: 'gpt-4o',
};
/** Config files SimMan discovers in its working directory (cli/config.mjs). */
export const SIMMAN_CONFIG_NAMES = ['simman.config.yaml', 'simman.config.yml', 'simman.config.json', '.simmanrc.yaml', '.simmanrc.yml', '.simmanrc.json'];

export const EXIT = {
  ok: 0, refused: 1, usage: 2, noKey: 3, failed: 4, ceiling: 5, keyLeak: 6, sandboxKey: 7, modelChanged: 8,
} as const;
export const LEAK_MESSAGE = 'key value found in output; rotate the key';
/** util-linux prlimit: sets the core-file limit to 0 and execs the command, adding nothing to its environment. */
export const PRLIMIT = '/usr/bin/prlimit';

export class Refusal extends Error {
  constructor(readonly rule: string, message: string, readonly code: number = EXIT.refused) {
    super(`refused [${rule}]: ${message}`);
  }
}

// ------------------------------------------------------------------------------------------ deps

/** How the key is resolved: a command that reads the entry name on stdin and writes the value to stdout. */
export interface ResolverCommand { argv: string[]; env: Record<string, string> }
export interface Deps {
  repoRoot: string;
  ledger: LedgerPaths;
  sandboxRoot: string;
  simmanRoot: string;
  scratchRoot: string;
  /** Built per session: the session's home and tmp are where a resolver's own HOME and TMPDIR point. */
  resolver: (session: Session) => ResolverCommand;
  /** PATH of every child (node's folder first, so npm scripts find node). */
  childPath: string;
  playwrightBrowsers: string | undefined;
  /** The runner's own messages (never the key, never a child's output). */
  say: (line: string) => void;
  /** The sandbox script, for stop (and for start, in simman-smoke.ts). */
  sandboxScript: string;
  /** util-linux prlimit (PRLIMIT); a test points it elsewhere to show the refusal when it fails. */
  prlimit: string;
}

/** Where the Portunus tool is installed (uv), relative to the account's passwd home. Never taken from PATH. */
export const PORTUNUS_TOOL_REL = '.local/share/uv/tools/pantheon-portunus';
/**
 * The Portunus tool's own interpreter, at its fixed location <home>/<PORTUNUS_TOOL_REL>/bin/python, or null
 * when it is not there. The caller's PATH is never consulted, so a `portunus` planted earlier on PATH changes
 * nothing. (The venv's python is a link to the system interpreter; -I and the venv's own folder make it load
 * the tool's site-packages.)
 */
export function portunusPython(home: string = userInfo().homedir): string | null {
  const tool = join(home, PORTUNUS_TOOL_REL);
  const py = join(tool, 'bin', 'python');
  try {
    if (!existsSync(join(tool, 'pyvenv.cfg')) || !lstatSync(join(tool, 'bin')).isDirectory()) return null;
    const st = lstatSync(py);
    if (!st.isFile() && !st.isSymbolicLink()) return null;
    return existsSync(py) ? py : null;
  } catch {
    return null;
  }
}

/**
 * The resolver program. It reads one entry name on stdin, resolves it with Portunus's own library and writes
 * the value to stdout, which must be a pipe. It prints nothing else there, and never the value elsewhere.
 */
export const RESOLVER_PY = `
import os, re, sys, resource
resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
if os.isatty(1):
    sys.stderr.write("resolver: stdout is a terminal; refused\\n"); sys.exit(3)
ref = sys.stdin.readline().strip()
try:
    fd = os.open(os.devnull, os.O_RDONLY); os.dup2(fd, 0)
except OSError:
    pass
if not re.fullmatch(r"[A-Za-z0-9._-]{1,200}", ref):
    sys.stderr.write("resolver: not a reference name\\n"); sys.exit(3)
try:
    from portunus.cli import _build
    _r, _a, _b, resolver = _build()
    def sink(value):
        v = value.strip()
        if not v:
            raise ValueError("empty value")
        os.write(1, v.encode())
    resolver.resolve_call("{{secret:%s}}" % ref, boundary=sink)
except BaseException as e:
    msg = str(e).replace("\\n", " ")[:300]
    sys.stderr.write("resolver: %s: %s\\n" % (type(e).__name__, msg)); sys.exit(3)
`;

export function productionDeps(): Deps {
  const home = userInfo().homedir;
  const node = process.execPath;
  const python = portunusPython(home);
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH;
  return {
    repoRoot: REPO_ROOT,
    ledger: LEDGER_PRODUCTION,
    sandboxRoot: DEFAULT_SANDBOX_ROOT,
    simmanRoot: SIMMAN_WORKTREES,
    scratchRoot: SCRATCH_ROOT,
    resolver: (s) => ({
      argv: python ? [python, '-I', '-B', '-c', RESOLVER_PY] : ['/nonexistent/portunus-python'],
      env: {
        PATH: '/usr/bin:/bin',
        HOME: s.home,
        TMPDIR: s.tmp,
        PORTUNUS_HOME: join(home, '.portunus'),
        CLOUDSDK_CONFIG: join(home, '.config', 'gcloud'),
        CLOUDSDK_CORE_DISABLE_PROMPTS: '1',
        CLOUDSDK_CORE_DISABLE_FILE_LOGGING: 'true',
        // No probe of the GCE metadata server (it rewrites ~/.config/gcloud/gce on every run).
        CLOUDSDK_CORE_CHECK_GCE_METADATA: 'false',
        // Portunus's audit log names the actor and the task.
        USER: userInfo().username,
        DOSTAL_TASK: basename(s.dir),
      },
    }),
    childPath: `${dirname(node)}:/usr/bin:/bin`,
    playwrightBrowsers: browsers && resolve(browsers).startsWith('/pantheon/') ? resolve(browsers) : undefined,
    say: (l) => process.stderr.write(`judge-session: ${l}\n`),
    sandboxScript: join(REPO_ROOT, 'scripts', 'ui-sandbox.sh'),
    prlimit: PRLIMIT,
  };
}

// ------------------------------------------------------------------------------------------ small helpers

export const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const isSha40 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const isSha64 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};
function realOr(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}
/** `p` resolved (links followed) lies strictly under `root`. */
export function under(root: string, p: string): boolean {
  return realOr(p).startsWith(`${realOr(root)}${sep}`);
}
function git(dir: string, args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' },
  });
}
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
function environOf(pid: number): string[] | null {
  try {
    return readFileSync(`/proc/${pid}/environ`).toString('latin1').split('\0');
  } catch {
    return null;
  }
}
function procStat(pid: number): { state: string; pgid: number } | null {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const r = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return { state: r[0] ?? '', pgid: Number(r[2]) };
  } catch {
    return null;
  }
}
const allPids = (): number[] => readdirSync('/proc').filter((n) => /^\d+$/.test(n)).map(Number);

// ------------------------------------------------------------------------------------------ the runner's own core dumps

/** True when this process's core-file limit is 0 (soft and hard), from /proc/self/limits. */
export function ownCoreDumpsOff(): boolean {
  try {
    const line = readFileSync('/proc/self/limits', 'utf8').split('\n').find((l) => l.startsWith('Max core file size')) ?? '';
    return /^Max core file size\s+0\s+0\s/.test(line);
  } catch {
    return false;
  }
}

/**
 * [review fix 2] The runner holds the key in its memory, so its own core dumps go off before any key is
 * resolved: `prlimit --pid <self> --core=0:0`. Returns whether it took effect; resolveKey refuses otherwise.
 */
export function disableOwnCoreDumps(deps: Pick<Deps, 'prlimit'>): boolean {
  spawnSync(deps.prlimit, ['--pid', String(process.pid), '--core=0:0'], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin' }, timeout: 10_000 });
  return ownCoreDumpsOff();
}

// ------------------------------------------------------------------------------------------ checks

/** [SEC MAJ-4] The owner's answer on the provider-side budget, with its date. */
export function checkOwnerDecision(repoRoot: string): { answer: string; date: string } {
  const file = join(repoRoot, OWNER_REL);
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Refusal('owner-decision-open', `${OWNER_REL} is missing; the first model call waits for the owner's answer on a provider-side budget`);
  }
  const start = text.search(/^## Provider-side budget\b/m);
  if (start < 0) throw new Refusal('owner-decision-open', `${OWNER_REL} has no 'Provider-side budget' entry`);
  const section = text.slice(start).split(/\n## /)[0] ?? '';
  // The State bullet and its continuation lines (indented, up to the next bullet or a blank line), joined.
  const lines = section.split('\n');
  const at = lines.findIndex((l) => /^- \*\*State:\*\*/.test(l));
  const parts: string[] = [];
  if (at >= 0) {
    parts.push((lines[at] ?? '').replace(/^- \*\*State:\*\*\s*/, ''));
    for (let i = at + 1; i < lines.length && /^\s+\S/.test(lines[i] ?? ''); i++) parts.push((lines[i] ?? '').trim());
  }
  const state = parts.join(' ').replace(/\s+/g, ' ').trim();
  const answered = state.match(/^answered (\d{4}-\d{2}-\d{2})\b[:.]?\s*(.*)$/);
  if (!answered || !answered[1] || !answered[2]) {
    throw new Refusal('owner-decision-open', `the 'Provider-side budget' entry of ${OWNER_REL} is not answered with a date (state: ${state || 'none'})`);
  }
  return { date: answered[1], answer: answered[2] };
}

/** The committed seed id, or null before sandbox-seed-freeze. */
export function committedSeedId(repoRoot: string): string | null {
  const f = join(repoRoot, SEED_REL);
  if (!existsSync(f)) return null;
  return readFileSync(f, 'utf8').trim();
}

/** The pinned SHA. */
export function readPin(repoRoot: string): string {
  let text = '';
  try {
    text = readFileSync(join(repoRoot, PIN_REL), 'utf8');
  } catch {
    throw new Refusal('no-pin', `${PIN_REL} is missing`);
  }
  if (!/^[0-9a-f]{40}\n?$/.test(text)) throw new Refusal('bad-pin', `${PIN_REL} must be one line, a 40-character SHA`);
  return text.trim();
}

export interface WorktreeOptions { lockHash: boolean }
/** [C7, SEC MOD-3] The SimMan worktree: where it is, its HEAD, nothing untracked or ignored but node_modules/. */
export function checkWorktree(wt: string, expectedSha: string, deps: Pick<Deps, 'simmanRoot'>, o: WorktreeOptions): string {
  if (!isAbsolute(wt) || !under(deps.simmanRoot, wt) || !existsSync(wt) || !statSync(wt).isDirectory()) {
    throw new Refusal('worktree-outside-root', `the SimMan worktree must be a folder under ${deps.simmanRoot}/`);
  }
  const real = realpathSync(wt);
  for (const name of SIMMAN_CONFIG_NAMES) {
    if (existsSync(join(real, name))) throw new Refusal('planted-config', `${name} in the SimMan worktree would be read by SimMan`);
  }
  let head = '';
  let status = '';
  try {
    head = git(real, ['rev-parse', 'HEAD']).trim();
    status = git(real, ['status', '--porcelain', '--ignored']);
  } catch {
    throw new Refusal('worktree-not-git', 'the SimMan worktree is not a git checkout');
  }
  if (!isSha40(expectedSha) || head !== expectedSha) {
    throw new Refusal('pin-mismatch', `the SimMan worktree's HEAD ${head.slice(0, 12)} is not ${String(expectedSha).slice(0, 12)}`);
  }
  const other = status.split('\n').filter((l) => l.length > 0 && l !== '!! node_modules/');
  if (other.length > 0) {
    throw new Refusal('worktree-dirty', `the SimMan worktree lists more than node_modules/: ${other.slice(0, 5).join('; ')}`);
  }
  if (o.lockHash) {
    const rec = join(real, LOCK_HASH_REL);
    const want = existsSync(rec) ? readFileSync(rec, 'utf8').trim() : '';
    const have = sha256(readFileSync(join(real, 'package-lock.json')));
    if (!isSha64(want) || want !== have) {
      throw new Refusal('lock-hash-mismatch', `package-lock.json does not match ${LOCK_HASH_REL} (run the smoke procedure's npm ci --ignore-scripts)`);
    }
  }
  return real;
}

/**
 * content_sha256 of an instance, as scripts/ui-sandbox.sh defines it (header, "content_sha256"). `exclude`
 * lists instance-relative paths left out (simman-smoke.ts's running-job file, SEC MAJ-2); empty by default.
 */
export function instanceHash(inst: string, exclude: readonly string[] = []): string {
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
  return sha256(kept.map((r) => `${r} ${sha256(readFileSync(join(inst, r)))}\n`).join(''));
}

export interface InstanceState {
  file: string; instance: string; base_url: string; port: number; pid: number; pgid: number; mode: string;
  data: string; content_sha256: string; seed_id: string | null; viewer_url: string | null;
  guide_url: string | null; guide_host_url: string | null;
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

/**
 * [C6, SEC MAJ-2] A sandbox state file: data, marker, seed, content hash, root, liveness, in that order. All
 * reads; nothing is written. `live: false` skips the liveness check (for the hash re-check after a run).
 */
export async function checkState(stateFile: string, deps: Pick<Deps, 'repoRoot' | 'sandboxRoot'>, live = true): Promise<InstanceState> {
  let s: Record<string, unknown>;
  try {
    s = JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, unknown>;
  } catch {
    throw new Refusal('bad-state', `${stateFile} is not a readable state file`);
  }
  if (s.data !== 'fixture') throw new Refusal('data-not-fixture', `the instance's data is ${JSON.stringify(s.data)}, not "fixture"`);
  const inst = typeof s.instance === 'string' ? s.instance : '';
  if (!isAbsolute(inst) || resolve(dirname(stateFile)) !== resolve(inst)) throw new Refusal('bad-state', 'state.json is not in the folder it names as its instance');
  if (existsSync(join(inst, 'REAL-DATA'))) throw new Refusal('real-data-marker', `${inst}/REAL-DATA exists: this instance holds real data`);
  const committed = committedSeedId(deps.repoRoot);
  if (committed !== null && s.seed_id !== committed) throw new Refusal('seed-id-mismatch', `the instance's seed_id is not the committed ${SEED_REL}`);
  if (!isSha64(s.content_sha256)) throw new Refusal('no-content-hash', 'state.json carries no content_sha256');
  if (instanceHash(inst) !== s.content_sha256) throw new Refusal('content-hash-mismatch', 'the instance\'s home/ and runs/ do not match content_sha256');
  if (!under(deps.sandboxRoot, inst) || !/^i-33\d\d$/.test(basename(inst))) {
    throw new Refusal('instance-outside-root', `only instances under ${deps.sandboxRoot}/ are accepted`);
  }
  const port = s.port;
  if (!Number.isInteger(port) || s.base_url !== `http://127.0.0.1:${String(port)}`) throw new Refusal('bad-base-url', 'base_url is not http://127.0.0.1:<port>');
  if (!Number.isInteger(s.pid) || !Number.isInteger(s.pgid)) throw new Refusal('bad-state', 'state.json has no pid and pgid');
  const out: InstanceState = {
    file: stateFile, instance: inst, base_url: s.base_url as string, port: port as number, pid: s.pid as number,
    pgid: s.pgid as number, mode: String(s.mode), data: 'fixture', content_sha256: s.content_sha256,
    seed_id: typeof s.seed_id === 'string' ? s.seed_id : null,
    viewer_url: typeof s.viewer_url === 'string' ? s.viewer_url : null,
    guide_url: typeof s.guide_url === 'string' ? s.guide_url : null,
    guide_host_url: typeof s.guide_host_url === 'string' ? s.guide_host_url : null,
  };
  if (live && (!pidAlive(out.pid) || !(await get200(out.base_url)))) {
    throw new Refusal('instance-not-live', 'the instance\'s pid is not alive or GET base_url is not 200');
  }
  return out;
}

export interface IndexImage { path: string; abs: string; sha256: string; [k: string]: unknown }
export interface CaptureIndex { file: string; root: string; seed_id: string | null; content_sha256: string; images: IndexImage[]; raw: Record<string, unknown> }

/** [SEC MAJ-2] A capture index (C5). */
export function checkIndex(indexFile: string, session: string, deps: Pick<Deps, 'repoRoot'>): CaptureIndex {
  let x: Record<string, unknown>;
  try {
    x = JSON.parse(readFileSync(indexFile, 'utf8')) as Record<string, unknown>;
  } catch {
    throw new Refusal('bad-index', `${indexFile} is not a readable capture index`);
  }
  if (x.data !== 'fixture') throw new Refusal('data-not-fixture', `the capture index's data is ${JSON.stringify(x.data)}, not "fixture"`);
  if (!Object.hasOwn(x, 'seed_id') || !isSha64(x.content_sha256)) throw new Refusal('index-incomplete', 'the capture index lacks seed_id or content_sha256');
  const committed = committedSeedId(deps.repoRoot);
  if (x.seed_id === null) {
    if (session !== PROOF_SESSION) throw new Refusal('seed-id-mismatch', `seed_id null is accepted only for the session ${PROOF_SESSION}`);
  } else if (committed === null || x.seed_id !== committed) {
    throw new Refusal('seed-id-mismatch', `the capture index's seed_id is not the committed ${SEED_REL}`);
  }
  const root = dirname(resolve(indexFile));
  if (!Array.isArray(x.images) || x.images.length === 0) throw new Refusal('bad-index', 'the capture index lists no image');
  const images = x.images.map((im: unknown) => {
    const i = (im ?? {}) as Record<string, unknown>;
    const p = i.path;
    if (typeof p !== 'string' || isAbsolute(p) || p.split('/').includes('..') || !isSha64(i.sha256)) {
      throw new Refusal('bad-index', 'an index image needs a relative path inside the capture root and a sha256');
    }
    const abs = join(root, p);
    if (!under(root, abs)) throw new Refusal('bad-index', `${p} resolves outside the capture root`);
    return { ...i, path: p, abs, sha256: i.sha256 } as IndexImage;
  });
  return { file: indexFile, root, seed_id: x.seed_id as string | null, content_sha256: x.content_sha256, images, raw: x };
}

/** [SEC MOD-4] A storage-state path must resolve inside the instance folder. */
export function checkStorageStatePath(p: string, instance: string): string {
  if (!under(instance, p) || !existsSync(p)) throw new Refusal('storage-state-outside-instance', 'a storage-state path must resolve to a file inside the instance folder');
  return realpathSync(p);
}

// ------------------------------------------------------------------------------------------ sessions

export interface Reservation {
  session_id: string; kind: Kind; provider: string; model: string; settled: boolean;
  calls: number; input: number; output: number; usd: number; estimated: boolean;
}
export interface Session {
  name: string; story: string; dir: string; home: string; tmp: string; deps: Deps;
  key: string | null; keyVar: string | null; keyRef: string | null;
  child: ChildProcess | null;
  reservation: Reservation | null;
  stopInstance: string | null;
  envChecks: { reads: number; processes: number; holders: string[] };
}
const active = new Set<Session>();

/** A session folder <out>/sessions/<id> (0700), with home/ and tmp/ for children. */
export function openSession(deps: Deps, out: string, name: string, story: string, id: string): Session {
  if (!isAbsolute(out) || !(under(deps.scratchRoot, out) || realOr(out) === realOr(deps.scratchRoot))) {
    throw new Refusal('out-outside-scratch', `--out must be a folder under ${deps.scratchRoot}/`);
  }
  const dir = join(out, 'sessions', id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const s: Session = {
    name, story, dir, home: join(dir, 'home'), tmp: join(dir, 'tmp'), deps, key: null, keyVar: null, keyRef: null,
    child: null, reservation: null, stopInstance: null, envChecks: { reads: 0, processes: 0, holders: [] },
  };
  mkdirSync(s.home, { mode: 0o700 });
  mkdirSync(s.tmp, { mode: 0o700 });
  active.add(s);
  return s;
}

/** Resolve the key of `provider` into this process's memory (never to a file, a log or an argv). */
export async function resolveKey(s: Session, provider: string, keyRef: string): Promise<void> {
  const keyVar = PROVIDER_KEY_VAR[provider];
  if (!keyVar) throw new Refusal('usage', `unknown provider ${provider}`, EXIT.usage);
  if (s.key !== null && s.keyVar === keyVar && s.keyRef === keyRef) return;
  if (!ownCoreDumpsOff()) {
    throw new Refusal('core-dumps-on', 'this process\'s core-file limit is not 0 (prlimit --pid failed), so no key is resolved', EXIT.noKey);
  }
  const cmd = s.deps.resolver(s);
  const [bin, ...args] = cmd.argv;
  if (!bin) throw new Refusal('no-unattended-key', 'no resolver', EXIT.noKey);
  const value = await new Promise<string>((res, rej) => {
    const child = spawn(s.deps.prlimit, ['--core=0:0', '--', bin, ...args], {
      env: cmd.env, cwd: s.tmp, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let err = '';
    child.stdout?.on('data', (d: Buffer) => chunks.push(d));
    child.stderr?.on('data', (d: Buffer) => {
      if (err.length < 2000) err += d.toString('utf8');
    });
    const timer = setTimeout(() => {
      try {
        process.kill(-(child.pid ?? 0), 'SIGKILL');
      } catch {
        // gone
      }
    }, 90_000);
    child.on('error', () => {
      clearTimeout(timer);
      rej(new Refusal('no-unattended-key', 'no unattended key: the resolver could not be started', EXIT.noKey));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const v = Buffer.concat(chunks).toString('utf8');
      chunks.length = 0;
      if (code === 0 && v.length > 0) {
        res(v);
        return;
      }
      // The resolver's error text never holds the value; the entry name is replaced all the same.
      const why = sanitizeBackendText(err.trim().split('\n').pop() ?? '', keyRef);
      rej(new Refusal('no-unattended-key', `no unattended key: the resolver exited ${code ?? signal}${why ? ` (${why.slice(0, 300)})` : ''}`, EXIT.noKey));
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(`${keyRef}\n`);
  });
  if (!/^[\x21-\x7e]{16,1024}$/.test(value)) {
    throw new Refusal('no-unattended-key', 'no unattended key: the resolved value is not a key-shaped string', EXIT.noKey);
  }
  s.key = value;
  s.keyVar = keyVar;
  s.keyRef = keyRef;
}

/**
 * [review fix 8] A resolver's error text, with the entry name, account e-mail addresses, project ids and
 * resource paths replaced, so a refusal repeats none of them.
 */
export function sanitizeBackendText(text: string, keyRef: string): string {
  let t = keyRef ? text.split(keyRef).join('<vault entry>') : text;
  t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<account>');
  t = t.replace(/\bprojects\/[^\s/'",;)]+/gi, 'projects/<project>');
  t = t.replace(/\b(project|projects|resource project)(\s*[=: ]\s*)(?!<project>)[A-Za-z0-9][A-Za-z0-9._-]*/gi, '$1$2<project>');
  t = t.replace(/\bsecrets\/[^\s/'",;)]+/gi, 'secrets/<secret>');
  t = t.replace(/This command is authenticated as[^.]*\.?/gi, '');
  return t.replace(/\s+/g, ' ').trim();
}

/** Every regular file under `dir` (links are not followed). */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    let names: string[] = [];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(d, n);
      try {
        const st = lstatSync(p);
        if (st.isDirectory()) walk(p);
        else if (st.isFile()) out.push(p);
      } catch {
        // gone
      }
    }
  };
  walk(dir);
  return out;
}

/** True when `value`, serialized, holds the key: what JSON.parse decoded from escapes is caught here. */
export function holdsKey(key: string | null, value: unknown): boolean {
  if (key === null) return false;
  try {
    return JSON.stringify(value).includes(key);
  } catch {
    return false;
  }
}

/** The decoded JSON documents of a text: the whole text, else each line that parses. */
function jsonDocs(text: string): unknown[] {
  try {
    return [JSON.parse(text)];
  } catch {
    const out: unknown[] = [];
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{') && !t.startsWith('[') && !t.startsWith('"')) continue;
      try {
        out.push(JSON.parse(t));
      } catch {
        // not JSON
      }
    }
    return out;
  }
}

/**
 * [SEC MAJ-3, review fix 1] Files under the session folder holding the key: as bytes (plain or
 * JSON-escaped), or, for a file with \u escapes, once its JSON is decoded (a key written as \uXXXX escapes
 * reads back as the key).
 */
export function filesHoldingKey(s: Session): string[] {
  if (s.key === null) return [];
  const key = s.key;
  const forms = [...new Set([key, JSON.stringify(key).slice(1, -1)])].map((f) => Buffer.from(f, 'utf8'));
  return filesUnder(s.dir).filter((f) => {
    try {
      const b = readFileSync(f);
      if (forms.some((k) => b.includes(k))) return true;
      if (b.length > 64 * 1024 * 1024 || !b.includes('\\u')) return false;
      return jsonDocs(b.toString('utf8')).some((d) => holdsKey(key, d));
    } catch {
      return false;
    }
  });
}

/**
 * Read a child's JSON output file. When the decoded value holds the key, the file is deleted and the run
 * fails as a leak; nothing of the value is printed.
 */
export function readChildJson(s: Session, file: string): Record<string, unknown> | null {
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (holdsKey(s.key, v)) {
    rmSync(file, { force: true });
    leakCheck(s);
    throw new Refusal('key-in-output', LEAK_MESSAGE, EXIT.keyLeak);
  }
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Processes of an instance: its recorded group, plus any whose environ names its home and instance. */
export function instanceProcesses(st: Pick<InstanceState, 'instance' | 'pgid'>): number[] {
  const out: number[] = [];
  for (const p of allPids()) {
    if (p === process.pid) continue;
    const ps = procStat(p);
    if (!ps || ps.state === 'Z') continue;
    if (ps.pgid === st.pgid) {
      out.push(p);
      continue;
    }
    const env = environOf(p);
    if (env && env.includes(`ARIADNE_HOME=${st.instance}/home`) && env.includes(`UIQ_SANDBOX_INSTANCE=${st.instance}`)) out.push(p);
  }
  return out;
}

/** The names of key variables (and whether the key value) a process's environ holds; names only, never values. */
export function keyHolders(pids: readonly number[], key: string | null): string[] {
  const out: string[] = [];
  for (const p of pids) {
    const env = environOf(p);
    if (!env) continue;
    for (const e of env) {
      const name = e.slice(0, Math.max(e.indexOf('='), 0));
      if ((KEY_VARS as readonly string[]).includes(name)) out.push(`${p}:${name}`);
      else if (key !== null && e.includes(key)) out.push(`${p}:${name}(value)`);
    }
  }
  return out;
}

/** End a child's process group (TERM, then KILL), then any process still running with the session's HOME. */
export function endChildren(s: Session): void {
  const c = s.child;
  if (c?.pid) {
    const g = -c.pid;
    try {
      process.kill(g, 'SIGTERM');
    } catch {
      // gone
    }
    for (let i = 0; i < 50; i++) {
      try {
        process.kill(g, 0);
      } catch {
        break;
      }
      sleepSync(100);
    }
    try {
      process.kill(g, 'SIGKILL');
    } catch {
      // gone
    }
  }
  // Browsers run in groups of their own; they inherit HOME, which is unique to the session.
  for (let round = 0; round < 5; round++) {
    const left = allPids().filter((p) => p !== process.pid && procStat(p)?.state !== 'Z' && (environOf(p)?.includes(`HOME=${s.home}`) ?? false));
    if (left.length === 0) break;
    for (const p of left) {
      try {
        process.kill(p, 'SIGKILL');
      } catch {
        // gone
      }
    }
    sleepSync(200);
  }
}

/** This process's environment without any key variable (for the sandbox script, which builds its own allowlist). */
export function envWithoutKeys(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !(KEY_VARS as readonly string[]).includes(k)) env[k] = v;
  return env;
}

/** Stop an instance through the sandbox script (no key in its environment). */
export function stopInstance(deps: Pick<Deps, 'sandboxScript'>, stateFile: string): boolean {
  const r = spawnSync(deps.sandboxScript, ['stop', stateFile], { env: envWithoutKeys(), encoding: 'utf8', timeout: 60_000 });
  return r.status === 0;
}

/** Settle the session's reservation if it has not been settled (used at the end and on abort). */
export function settleSession(s: Session): void {
  const r = s.reservation;
  if (!r || r.settled) return;
  r.settled = true;
  settle(s.deps.ledger, r.session_id, {
    story: s.story, kind: r.kind, provider: r.provider, model: r.model, calls: r.calls, input_tokens: r.input,
    output_tokens: r.output, estimated: r.estimated, ...(r.estimated ? {} : { usd: r.usd }),
  });
}

/** Clean-up for every exit path: children, the instance this run started, the ledger. */
export function closeSession(s: Session): void {
  endChildren(s);
  s.child = null;
  if (s.stopInstance) {
    const f = s.stopInstance;
    s.stopInstance = null;
    if (!stopInstance(s.deps, f)) s.deps.say(`could not stop the instance ${f}`);
  }
  try {
    settleSession(s);
  } catch (e) {
    s.deps.say(`could not settle the ledger: ${(e as Error).message}`);
  }
  s.key = null;
  active.delete(s);
}

let handlersInstalled = false;
/** [SEC MOD-10] SIGINT/SIGTERM end every active session's children and instance, settle, and exit 128+n. */
export function installSignalHandlers(): void {
  if (handlersInstalled) return;
  handlersInstalled = true;
  for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15]] as const) {
    process.on(sig, () => {
      for (const s of [...active]) closeSession(s);
      process.exit(128 + n);
    });
  }
}
/** Register a session that has no child yet but must be cleaned up on a signal (simman-smoke.ts). */
export const track = (s: Session): void => {
  active.add(s);
};

export interface ChildRun {
  label: string; code: number | null; signal: string | null; seconds: number; stdout: string; stderr: string; cwd: string;
}

/**
 * Run `node <worktree>/bin/simman <args>` for a session. With `provider`, the key of that provider (resolved
 * first) is the one extra variable of the child's environment; without it the child holds no key.
 * While it runs, the instance's processes (if any) are checked for key variables.
 */
export async function runChild(
  s: Session,
  o: { label: string; worktree: string; args: string[]; provider: string | null; keyRef: string | null; instance: InstanceState | null; timeoutMs?: number },
): Promise<ChildRun> {
  if (o.provider !== null) {
    if (o.keyRef === null) throw new Refusal('usage', 'a keyed run needs --key-ref', EXIT.usage);
    await resolveKey(s, o.provider, o.keyRef);
  }
  const cwd = join(s.dir, `cwd-${o.label}`);
  mkdirSync(cwd, { mode: 0o700 });
  const stdout = join(s.dir, `${o.label}.stdout`);
  const stderr = join(s.dir, `${o.label}.stderr`);
  const fdOut = openSync(stdout, 'wx', 0o600);
  const fdErr = openSync(stderr, 'wx', 0o600);
  const env: Record<string, string> = { PATH: s.deps.childPath, HOME: s.home, TMPDIR: s.tmp };
  if (s.deps.playwrightBrowsers) env.PLAYWRIGHT_BROWSERS_PATH = s.deps.playwrightBrowsers;
  if (o.provider !== null && s.key !== null && s.keyVar !== null) env[s.keyVar] = s.key;
  const bin = join(o.worktree, 'bin', 'simman');
  const t0 = process.hrtime.bigint();
  const child = spawn(s.deps.prlimit, ['--core=0:0', '--', process.execPath, bin, ...o.args], {
    env, cwd, detached: true, stdio: ['ignore', fdOut, fdErr],
  });
  closeSync(fdOut);
  closeSync(fdErr);
  s.child = child;
  let failure: Refusal | null = null;
  const watch = setInterval(() => {
    if (!o.instance || failure) return;
    const pids = instanceProcesses(o.instance);
    s.envChecks.reads++;
    s.envChecks.processes = Math.max(s.envChecks.processes, pids.length);
    const holders = keyHolders(pids, s.key);
    if (holders.length > 0) {
      s.envChecks.holders.push(...holders);
      failure = new Refusal('sandbox-holds-key', `a process of the instance holds a key variable (${holders.join(', ')})`, EXIT.sandboxKey);
      endChildren(s);
    }
  }, 500);
  const limit = o.timeoutMs ?? 600_000;
  const timer = setTimeout(() => {
    failure = new Refusal('child-timeout', `${o.label} ran longer than ${limit / 1000} s`, EXIT.failed);
    endChildren(s);
  }, limit);
  const [code, signal] = await new Promise<[number | null, string | null]>((res) => {
    child.on('error', () => res([null, 'spawn-error']));
    child.on('close', (c, sg) => res([c, sg]));
  });
  clearInterval(watch);
  clearTimeout(timer);
  const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
  // Anything the child started in a group of its own (a browser) and left behind.
  endChildren(s);
  s.child = null;
  leakCheck(s);
  if (failure) throw failure;
  return { label: o.label, code, signal, seconds, stdout, stderr, cwd };
}

/** [SEC MAJ-3] Search the session folder for the key; on a hit delete every such file and fail. */
export function leakCheck(s: Session): void {
  const hits = filesHoldingKey(s);
  if (hits.length === 0) return;
  for (const f of hits) {
    try {
      unlinkSync(f);
    } catch {
      // gone
    }
  }
  throw new Refusal('key-in-output', `${LEAK_MESSAGE} (${hits.length} file(s) deleted)`, EXIT.keyLeak);
}

/** Write a JSON file of mode 0600, then search the session again (it must hold no key). */
export function writeSessionJson(s: Session, file: string, value: unknown): void {
  if (holdsKey(s.key, value)) {
    leakCheck(s);
    throw new Refusal('key-in-output', LEAK_MESSAGE, EXIT.keyLeak);
  }
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  leakCheck(s);
}

// ------------------------------------------------------------------------------------------ the judge report (C4)

/** [C4, SEC MAJ-3] The judge report's exact key sets (simman-pr5-judge-stored-image). */
/**
 * [simman-pr6 review nit 2] How many asks of a C4 report got a valid score in any cell: the asks index the scores of
 * every cell, and an ask with a valid score made at least its first request.
 */
export function asksWithScore(cells: unknown): number {
  if (!Array.isArray(cells)) return 0;
  const asked = new Set<number>();
  for (const c of cells) {
    const scores = (c as { scores?: unknown } | null)?.scores;
    if (!Array.isArray(scores)) continue;
    scores.forEach((v, k) => { if (typeof v === 'number') asked.add(k); });
  }
  return asked.size;
}

export const C4_KEYS = ['schema', 'session', 'judged_at', 'images', 'view', 'page_state', 'context', 'persona', 'persona_hash', 'simman_sha',
  'prompt_hash', 'rubric_hash', 'model', 'request', 'cells', 'findings', 'counted_findings', 'usage'] as const;
export const C4_IMAGE_KEYS = ['role', 'path', 'sha256'] as const;
export const C4_MODEL_KEYS = ['requested', 'reported'] as const;
export const C4_REQUEST_KEYS = ['temperature', 'thinking', 'max_output_tokens', 'structured_output'] as const;
export const C4_CELL_KEYS = ['criterion', 'scores', 'median', 'range', 'valid_asks', 'status'] as const;
export const C4_FINDING_KEYS = ['ask', 'criterion', 'severity', 'region', 'text'] as const;
export const C4_COUNTED_KEYS = ['criterion', 'severity', 'asks'] as const;
export const C4_USAGE_KEYS = ['calls', 'retries', 'input_tokens', 'output_tokens'] as const;

const plainMap = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (o: unknown, keys: readonly string[]): boolean => {
  if (!plainMap(o)) return false;
  const got = Object.keys(o).sort();
  const want = [...keys].sort();
  return got.length === want.length && got.every((k, i) => k === want[i]);
};

export interface C4Expect {
  simmanSha: string; view: string; pageState: string; context: Record<string, unknown>; session: string | null;
  images: { role: string; path: string; sha256: string }[]; rubricHash: string; personaHash: string; maxRequests: number;
}

/**
 * [C4] A judge report from `simman judge`: schema 1, exactly C4's keys at the top level and in images[], model,
 * request, cells[], findings[], counted_findings[] and usage; the values the wrapper passed (build, view, page
 * state, context, session, images and their SHA-256, rubric and persona hashes) come back unchanged; usage holds
 * whole numbers with calls + retries within asks x 4. Messages name a field, never a value: the report came from
 * the child.
 */
export function checkJudgeReport(rep: Record<string, unknown> | null, e: C4Expect): Record<string, unknown> {
  const bad = (what: string): Refusal => new Refusal('bad-judge-report', what, EXIT.failed);
  if (rep === null || rep.schema !== 1) throw bad('the judge report is missing, unreadable or not schema 1');
  if (!exactKeys(rep, C4_KEYS)) throw bad('the top level of the judge report does not hold exactly the keys C4 names');
  if (!Array.isArray(rep.images) || !rep.images.every((x) => exactKeys(x, C4_IMAGE_KEYS))) throw bad('the field images of the judge report is not a list of { role, path, sha256 }');
  if (JSON.stringify(rep.images) !== JSON.stringify(e.images)) throw bad('the field images of the judge report is not the images sent');
  if (!exactKeys(rep.model, C4_MODEL_KEYS) || !exactKeys(rep.request, C4_REQUEST_KEYS) || !exactKeys(rep.usage, C4_USAGE_KEYS)) {
    throw bad('the field model, request or usage of the judge report does not hold exactly the keys C4 names');
  }
  for (const [field, keys] of [['cells', C4_CELL_KEYS], ['findings', C4_FINDING_KEYS], ['counted_findings', C4_COUNTED_KEYS]] as const) {
    const list = rep[field];
    if (!Array.isArray(list) || !list.every((x) => exactKeys(x, keys))) throw bad(`the field ${field} of the judge report does not hold exactly the keys C4 names`);
  }
  const u = rep.usage as Record<string, unknown>;
  if (C4_USAGE_KEYS.some((k) => !Number.isInteger(u[k]) || (u[k] as number) < 0)) throw bad('the field usage of the judge report does not hold whole numbers');
  if ((u.calls as number) + (u.retries as number) > e.maxRequests) throw bad('the field usage of the judge report counts more requests than asks x 4');
  const same: [string, unknown, unknown][] = [
    ['simman_sha', rep.simman_sha, e.simmanSha], ['view', rep.view, e.view], ['page_state', rep.page_state, e.pageState],
    ['session', rep.session, e.session], ['rubric_hash', rep.rubric_hash, e.rubricHash], ['persona_hash', rep.persona_hash, e.personaHash],
    ['context', JSON.stringify(rep.context), JSON.stringify(e.context)],
  ];
  for (const [field, got, want] of same) if (got !== want) throw bad(`the field ${field} of the judge report is not the value sent`);
  if (typeof rep.prompt_hash !== 'string' || !/^[0-9a-f]{64}$/.test(rep.prompt_hash)) throw bad('the field prompt_hash of the judge report is not a SHA-256');
  // [simman-pr5 review nit 8] The values too, so a SimMan regression cannot store an off-scale score or invisible text.
  const asks = e.maxRequests / 4;
  const isScore = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= C4_SCALE.min && (v as number) <= C4_SCALE.max;
  for (const [i, c] of (rep.cells as Record<string, unknown>[]).entries()) {
    const where = `the field cells[${i}] of the judge report`;
    if (typeof c.criterion !== 'string' || !Array.isArray(c.scores) || c.scores.length !== asks || !c.scores.every((v) => v === null || isScore(v))) {
      throw bad(`${where} does not hold one score on the scale, or null, per ask`);
    }
    const valid = (c.scores as (number | null)[]).filter((v): v is number => v !== null).sort((x, y) => x - y);
    if (c.valid_asks !== valid.length) throw bad(`${where} counts its valid asks wrongly`);
    const scored = valid.length >= C4_MIN_VALID_ASKS;
    if (c.status !== (scored ? 'scored' : 'unscored')) throw bad(`${where} has the wrong status for its valid asks`);
    const median = scored ? valid[Math.floor((valid.length - 1) / 2)] : null;
    const range = scored ? [valid[0], valid[valid.length - 1]] : null;
    if (c.median !== median || JSON.stringify(c.range) !== JSON.stringify(range)) throw bad(`${where} has the wrong median or range`);
  }
  for (const [i, f] of (rep.findings as Record<string, unknown>[]).entries()) {
    const ok = Number.isInteger(f.ask) && (f.ask as number) >= 0 && (f.ask as number) < asks && typeof f.criterion === 'string'
      && C4_SEVERITIES.includes(f.severity as string) && typeof f.region === 'string' && typeof f.text === 'string'
      && [...f.region].length <= 120 && [...f.text].length <= 500 && !C4_INVISIBLE_RE.test(f.region) && !C4_INVISIBLE_RE.test(f.text);
    if (!ok) throw bad(`the field findings[${i}] of the judge report is out of shape (ask, severity, length or characters)`);
  }
  for (const [i, f] of (rep.counted_findings as Record<string, unknown>[]).entries()) {
    if (typeof f.criterion !== 'string' || !['blocker', 'major'].includes(f.severity as string) || !Array.isArray(f.asks)
      || !f.asks.every((a) => Number.isInteger(a) && (a as number) >= 0 && (a as number) < asks)) {
      throw bad(`the field counted_findings[${i}] of the judge report is out of shape`);
    }
  }
  return rep;
}

/** C2's scale, C10's min_valid_asks, C4's severities and the MOD-5 character rule, as the C4 reader checks them. */
export const C4_SCALE = { min: 1, max: 5 } as const;
export const C4_MIN_VALID_ASKS = 3;
const C4_SEVERITIES = ['blocker', 'major', 'minor'];
const C4_INVISIBLE_RE = /[\p{C}\p{Zl}\p{Zp}\uFE00-\uFE0F\u{E0100}-\u{E01EF}\u034F\u115F\u1160\u3164\uFFA0]/u;

/** The judge role's settings as a SimMan config file (C10: the session runner passes them through the role). */
export function judgeConfigYaml(provider: string, model: string | null, temperature: string | null, thinking: string | null): string {
  const lines = ['judge:', `  provider: ${JSON.stringify(provider)}`];
  if (model !== null) lines.push(`  model: ${JSON.stringify(model)}`);
  if (temperature !== null) lines.push(`  temperature: ${Number(temperature)}`);
  if (thinking !== null) lines.push(`  thinking: ${/^\d+$/.test(thinking) ? Number(thinking) : JSON.stringify(thinking)}`);
  return `${lines.join('\n')}\n`;
}

// ------------------------------------------------------------------------------------------ the judge session

export interface JudgeParams {
  index: string; simman: string; rubric: string; persona: string; provider: string; keyRef: string;
  story: string; session: string; view: string; pageState: string; out: string; state: string | null;
  model: string | null; temperature: string | null; thinking: string | null; asks: number;
}

export interface JudgeResult { code: number; sessionDir: string | null; reports: string[]; record: Record<string, unknown> }

/** One judging session (the CLI's body). Never throws: returns an exit code. */
export async function runJudgeSession(p: JudgeParams, deps: Deps): Promise<JudgeResult> {
  let s: Session | null = null;
  const reports: string[] = [];
  const invocations: Record<string, unknown>[] = [];
  const record: Record<string, unknown> = { schema: 1, session: p.session, story: p.story, provider: p.provider, invocations };
  try {
    // 1. the owner's answer
    record.owner_decision = checkOwnerDecision(deps.repoRoot);
    const limits: Limits = readLimits(deps.repoRoot);
    if (!PROVIDER_KEY_VAR[p.provider]) throw new Refusal('usage', `--provider must be one of ${Object.keys(PROVIDER_KEY_VAR).join(' | ')}`, EXIT.usage);
    // 2. the worktree at the pin
    const sha = readPin(deps.repoRoot);
    const wt = checkWorktree(p.simman, sha, deps, { lockHash: true });
    // 3. the index, 4. the instance
    const index = checkIndex(p.index, p.session, deps);
    let inst: InstanceState | null = null;
    if (p.state !== null) {
      inst = await checkState(p.state, deps);
      if (inst.content_sha256 !== index.content_sha256) throw new Refusal('index-state-mismatch', 'the capture index and the instance carry different content_sha256');
    }
    // 5. the ledger: reserve the worst case
    const model = p.model ?? DEFAULT_MODEL[p.provider] ?? 'unknown';
    const worstCalls = index.images.length * 1 * p.asks * ATTEMPTS;
    const res = reserve(deps.ledger, { story: p.story, kind: 'judge', provider: p.provider, model, calls: worstCalls });
    s = openSession(deps, p.out, p.session, p.story, res.session_id);
    const r: Reservation = { session_id: res.session_id, kind: 'judge', provider: p.provider, model, settled: false, calls: 0, input: 0, output: 0, usd: 0, estimated: false };
    s.reservation = r;
    Object.assign(record, { session_id: res.session_id, reserved_usd: res.line.usd, simman_sha: sha, settings: { model: p.model, temperature: p.temperature, thinking: p.thinking, asks: p.asks } });
    deps.say(`session ${res.session_id}: reserved USD ${res.line.usd.toFixed(4)} for ${worstCalls} worst-case calls`);
    // Stable copies of the rubric and persona the child reads.
    const rubric = join(s.dir, 'rubric.yaml');
    const persona = join(s.dir, 'persona.yaml');
    writeFileSync(rubric, readFileSync(p.rubric), { mode: 0o600, flag: 'wx' });
    writeFileSync(persona, readFileSync(p.persona), { mode: 0o600, flag: 'wx' });
    record.rubric_hash = sha256(readFileSync(rubric));
    record.persona_hash = sha256(readFileSync(persona));
    const judgeConfig = join(s.dir, 'judge-config.yaml');
    writeFileSync(judgeConfig, judgeConfigYaml(p.provider, p.model, p.temperature, p.thinking), { mode: 0o600, flag: 'wx' });

    // The key, once, before any invocation is charged: a session whose key is refused made no call and
    // settles calls 0.
    await resolveKey(s, p.provider, p.keyRef);
    let reported: string | null = null;
    let failed = false;
    for (const [n, im] of index.images.entries()) {
      // Metering: the other sessions' sum, plus this session's running total, plus this invocation's worst case.
      const others = ledgerSum(deps.ledger, res.session_id);
      const worst = p.asks * ATTEMPTS * limits.max_cost_per_call_usd;
      if (others + r.usd + worst > limits.ceiling_usd) {
        throw new Refusal('ceiling-reached', `ledger ${others.toFixed(4)} + session ${r.usd.toFixed(4)} + next ${worst.toFixed(4)} would pass the ceiling ${limits.ceiling_usd}`, EXIT.ceiling);
      }
      const have = existsSync(im.abs) ? sha256(readFileSync(im.abs)) : '';
      if (have !== im.sha256) {
        deps.say(`image ${im.path}: its SHA-256 no longer matches the index; it is not sent`);
        failed = true;
        continue;
      }
      // C4's command line (simman-pr5-judge-stored-image): the image relative to the capture root, the row, the
      // context (only size, scroll_stop and condition reach the prompt), the build, and the judge role's settings
      // through a config file in the session folder.
      const context = { size: im.size ?? null, scroll_stop: im.scroll_stop ?? null, condition: im.condition ?? null, build_sha: index.raw.build_sha ?? null };
      const args = ['judge', im.path, '--image-root', index.root, '--rubric', rubric, '--persona', persona, '--view', p.view, '--page-state', p.pageState,
        '--context', JSON.stringify(context), '--build-id', sha, '--session', p.session, '--asks', String(p.asks), '--provider', p.provider, '--config', judgeConfig];
      // [review fix 3] The invocation's worst case is charged before it starts, so a run that ends without a
      // usable report (killed, timed out, leaking, no JSON) settles at the worst case the reservation allowed.
      // [simman-pr5 review 1] It stays at the worst case until the report has passed the model check and
      // checkJudgeReport, and then the report's usage replaces it only when usageProblem finds it plausible (PR 4's
      // settle rules, shared with simman-smoke.ts): at least 1 call when a criterion was asked, at most asks x 4,
      // whole non-negative counts, at least MIN_INPUT_TOKENS_PER_CALL input tokens per call, and a cost within the
      // invocation's worst case.
      const worstCalls = p.asks * ATTEMPTS;
      const worstUsd = worstCalls * limits.max_cost_per_call_usd;
      const before = { calls: r.calls, input: r.input, output: r.output, usd: r.usd, estimated: r.estimated };
      r.calls += worstCalls;
      r.usd += worstUsd;
      r.estimated = true;
      const run = await runChild(s, { label: `judge-${n}`, worktree: wt, args, provider: p.provider, keyRef: p.keyRef, instance: inst });
      const rep = readChildJson(s, run.stdout);
      const m = plainMap(rep?.model) ? rep.model : {};
      const repModel = typeof m.reported === 'string' ? m.reported : null;
      const inv: Record<string, unknown> = {
        label: run.label, image: im.path, exit: run.code, seconds: Number(run.seconds.toFixed(2)), applied: 'worst case',
        calls: worstCalls, input_tokens: 0, output_tokens: 0, usd: Number(worstUsd.toFixed(6)), estimated: true,
        model_requested: typeof m.requested === 'string' ? m.requested : model, model_reported: repModel,
        request: rep?.request ?? null, stderr_lines: readFileSync(run.stderr, 'utf8').split('\n').filter(Boolean).length,
      };
      invocations.push(inv);
      const tell = (): void => deps.say(`${run.label}: exit ${run.code}, ${inv.seconds} s, ${inv.calls} calls, ${inv.input_tokens} in / ${inv.output_tokens} out tokens, USD ${(inv.usd as number).toFixed(6)} (${inv.applied as string})`);
      if (run.code !== 0 || rep === null) {
        tell();
        failed = true;
        continue;
      }
      if (reported !== null && repModel !== null && repModel !== reported) {
        throw new Refusal('model-changed', 'the reported model (field model.reported) changed within the session', EXIT.modelChanged);
      }
      // The C4 file is the judge's own report, once it holds exactly C4's keys and the values sent came back.
      const c4 = checkJudgeReport(rep, {
        simmanSha: sha, view: p.view, pageState: p.pageState, context, session: p.session,
        images: [{ role: 'subject', path: im.path, sha256: im.sha256 }], rubricHash: record.rubric_hash as string,
        personaHash: record.persona_hash as string, maxRequests: worstCalls,
      });
      reported = repModel ?? reported;
      const u = c4.usage as Record<string, number>;
      // Every request counts: an ask's first call and its retries (C4 usage.calls + usage.retries).
      // The input-token floor applies to first attempts only (u.calls): a retry after a 429 or 5xx carries none.
      const used = { calls: u.calls + u.retries, input_tokens: u.input_tokens, output_tokens: u.output_tokens };
      const priceModel = [repModel, model].find((x): x is string => x !== null && priceOf(x, 0, 0) !== null) ?? null;
      // [simman-pr6 review nit 2] First attempts are bounded by the report: at least the asks with a valid score,
      // at most --asks.
      const problem = usageProblem({ ...used, firstCalls: u.calls }, {
        minCalls: (c4.cells as unknown[]).length > 0 ? 1 : 0, maxCalls: worstCalls, maxUsd: worstUsd, model: priceModel,
        minFirstCalls: asksWithScore(c4.cells), maxFirstCalls: p.asks,
      });
      if (problem !== null) {
        // Not plausible: the worst case stands, and no C4 file is kept for this image.
        inv.usage_problem = problem;
        tell();
        deps.say(`${run.label}: the field usage of the judge report is not plausible (${problem}); settled at the worst case, no report kept`);
        failed = true;
        continue;
      }
      const priced = priceModel === null ? null : priceOf(priceModel, used.input_tokens, used.output_tokens);
      const usd = priced ?? used.calls * limits.max_cost_per_call_usd;
      r.calls = before.calls + used.calls;
      r.input = before.input + used.input_tokens;
      r.output = before.output + used.output_tokens;
      r.usd = before.usd + usd;
      r.estimated = before.estimated || priced === null;
      Object.assign(inv, {
        applied: 'measured', calls: used.calls, input_tokens: used.input_tokens, output_tokens: used.output_tokens,
        usd: Number(usd.toFixed(6)), estimated: priced === null, seconds_per_call: Number((run.seconds / Math.max(used.calls, 1)).toFixed(2)),
      });
      tell();
      const file = join(s.dir, `judge-${n}.json`);
      writeSessionJson(s, file, c4);
      reports.push(file);
    }
    if (inst !== null) await checkState(inst.file, deps, false);
    record.env_checks = s.envChecks;
    record.settled = { calls: r.calls, input_tokens: r.input, output_tokens: r.output, usd: Number(r.usd.toFixed(6)), estimated: r.estimated };
    settleSession(s);
    writeSessionJson(s, join(s.dir, 'session.json'), record);
    deps.say(`session ${res.session_id}: ${reports.length} report(s) in ${s.dir}`);
    return { code: failed ? EXIT.failed : EXIT.ok, sessionDir: s.dir, reports, record };
  } catch (e) {
    const code = e instanceof Refusal ? e.code : e instanceof LedgerError ? EXIT.refused : EXIT.failed;
    const msg = e instanceof Refusal || e instanceof LedgerError ? e.message : `failed: ${(e as Error).message}`;
    if (e instanceof Refusal && e.code === EXIT.keyLeak) {
      for (const f of reports) rmSync(f, { force: true });
      reports.length = 0;
    }
    deps.say(msg);
    return { code, sessionDir: s?.dir ?? null, reports, record };
  } finally {
    if (s) closeSession(s);
  }
}

// ------------------------------------------------------------------------------------------ CLI

export const USAGE = `usage: judge-session.ts --index <index.json> --simman <worktree> --rubric <file> --persona <file>
  --provider google|anthropic|openai --key-ref <vault entry> --story <id> --session <name> --view <id>
  --page-state <key> --out <folder> [--state <state.json>] [--model <name>] [--temperature <n>]
  [--thinking <v>] [--asks <n>]`;

export function parseJudgeArgs(argv: readonly string[]): JudgeParams {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv], allowPositionals: true, strict: true,
      options: {
        index: { type: 'string' }, simman: { type: 'string' }, rubric: { type: 'string' }, persona: { type: 'string' },
        provider: { type: 'string' }, 'key-ref': { type: 'string' }, story: { type: 'string' }, session: { type: 'string' },
        view: { type: 'string' }, 'page-state': { type: 'string' }, out: { type: 'string' }, state: { type: 'string' },
        model: { type: 'string' }, temperature: { type: 'string' }, thinking: { type: 'string' }, asks: { type: 'string' },
      },
    });
  } catch (e) {
    throw new Refusal('usage', `${(e as Error).message}\n${USAGE}`, EXIT.usage);
  }
  const { values, positionals } = parsed;
  const need = ['index', 'simman', 'rubric', 'persona', 'provider', 'key-ref', 'story', 'session', 'view', 'page-state', 'out'] as const;
  if (positionals.length > 0 || need.some((k) => !values[k])) throw new Refusal('usage', USAGE, EXIT.usage);
  const asks = values.asks === undefined ? 5 : Number(values.asks);
  // [simman-pr5 review 3] A cell needs three valid asks (C10 min_valid_asks): fewer asks could only give unscored cells.
  if (!Number.isInteger(asks) || asks < 3 || asks > 20) throw new Refusal('usage', '--asks must be 3 to 20 (a cell needs three valid asks)', EXIT.usage);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(values.session ?? '') || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(values.story ?? '')) {
    throw new Refusal('usage', '--session and --story are lower-case ids', EXIT.usage);
  }
  const abs = (v: string | undefined): string => resolve(v ?? '');
  return {
    index: abs(values.index), simman: abs(values.simman), rubric: abs(values.rubric), persona: abs(values.persona),
    provider: values.provider ?? '', keyRef: values['key-ref'] ?? '', story: values.story ?? '', session: values.session ?? '',
    view: values.view ?? '', pageState: values['page-state'] ?? '', out: abs(values.out),
    state: values.state === undefined ? null : abs(values.state), model: values.model ?? null,
    temperature: values.temperature ?? null, thinking: values.thinking ?? null, asks,
  };
}

export async function main(argv: readonly string[], deps: Deps = productionDeps()): Promise<number> {
  process.umask(0o077);
  // Before anything else, and before any key: this process's own core dumps off (resolveKey checks it).
  if (!disableOwnCoreDumps(deps)) deps.say('could not set this process\'s core-file limit to 0; no key will be resolved');
  installSignalHandlers();
  let p: JudgeParams;
  try {
    p = parseJudgeArgs(argv);
  } catch (e) {
    deps.say((e as Error).message);
    return EXIT.usage;
  }
  return (await runJudgeSession(p, deps)).code;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), () => process.exit(EXIT.failed));
}
