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
// Modes (story calibration-run; `--help`-style text in USAGE below):
//   view   --index --view --page-state --persona: the images of one view and page state, as one persona (above). It
//          judges with the calibrated settings exactly as walk mode does (calibration-run review round 2, finding B);
//          it holds no calibration set, so no scorecard takes its reports as a grade. Session kind `view`.
//   proof  view mode with --proof: the proof session of proof-grade-home and its tests. Free model, temperature,
//          thinking, asks and --rejudge-unscored flags, ledger kind `smoke`, session kind `proof`: never a grade.
//   walk   --index --personas a.yaml,b.yaml --set <set.yaml>: every viewport image of the index, as the persona whose `size` equals the
//          image's size, only where rubric.yaml's applicability table has a row for its view, page state and persona
//          id (a named condition narrows the row and must be its persona) and the row asks a criterion at the image's
//          scroll stop. No other image is judged. Ledger kind `judge`. Every walked image must be exactly its size's
//          viewport in pixels (the index's sizes), before the key. The judge settings (provider, model, temperature,
//          thinking, asks) come from scenarios/ui-quality/judge-settings.yaml, the file at HEAD; a flag that differs
//          from it is refused before the key, and session.json records the file's SHA-256 (calibration-run review,
//          finding 3), as does --rejudge-unscored (rejudge_unscored_fraction; review round 2, finding B). --set is
//          required (round 2, finding A): the calibration set is re-judged inside the same session (finding 1): its
//          entries are judged first, under the one reservation and the one model-version stop, with set mode's checks
//          (committed set, whole injection pairs, the size check against C15's sizes table, the injection checks; exit 9).
//          Session kind `grade`: the only kind scorecard.ts takes, and only with a passing `calibration-table.ts --recal`
//          result (recal.json) beside its session.json.
//   set    --set scenarios/ui-quality/calibration/set.yaml --personas ...: every entry of the calibration set (or
//          --only ids; an --only holding one half of an injection pair is refused), as the persona of its size, each
//          image exactly its size's viewport in pixels (C15's sizes table, through manifest.ts), files judge-<id>.json. set.yaml must be byte for byte the file at
//          HEAD and name the committed seed; each image's SHA-256 is checked against its entry before it is sent. Only
//          the image, its view, page state and size reach the child: no kind, defect, expect, max_score, pair,
//          injection or token (calibration-set review ruling). [SEC MOD-6] The injection checks run as each image
//          and its twin are judged: the set's token in any finding's text or region, or a cell of an injection image
//          that differs from its twin's under C10's change rule, stops the session (exit 9) and keeps no report;
//          `--injection record` (the candidate runs of calibration-run only) records the result and goes on.
//          `--probe` allows --asks 1 (a probe scores nothing). Ledger kind `calibration`, session kind `calibration`;
//          free flags (calibrating candidates is what set mode is for), never a grade.
//   tiles  --tiles <tile-list.json> --gate <owner-gate.json> --overlay <flayr-rubric-overlay.yaml> --set --personas
//          (story flayr-judge-once, decisions 30 and 31): the viewport tiles of the signed-in flayr pin crawl, made by
//          flayr-tiles.ts. Settings from judge-settings.yaml only, as walk mode. Before the key and before any ledger
//          line it refuses: a gate that is not a committed file of this checkout, or names another tile list, tile
//          count or overlay, or whose projection, reservation and stop figures are not the ones the settings give;
//          [review round 3, R3-M1] the story label in any other mode (ledger.ts also refuses the story's reservation
//          without this mode's guard); [review round 2, R2-M1] a fresh session while the spend ledger holds any line of this story (the ledger is
//          the authority; the gate's marker and resumed_by.json are the readable record), a resume of any session but
//          the one the ledger names as the story's latest, or one whose own spend is not what the ledger settled;
//          a gate a session has used already (the marker beside it, review M2); an overlay that is a draft or not
//          committed; a run that is no longer eligible; any tile that cannot be re-derived from its source (the
//          stored screenshot of its state in an eligible run, hash for hash, cut again to the same decoded pixels:
//          review M1, m2, R2-m4); a reservation that does not fit the headroom (calibration.md 10.5, checkpoint C2). The calibration
//          set is judged first with the committed rubric.yaml; before the first tile a set entry with no report stops
//          the session resumably (exit 4, set-incomplete) and a set outside recal_tolerance stops it for good (exit
//          11, drift-before-tiles). A session counts only when calibration-table.ts --recal exits 0 on it; judged.json
//          (Q3) and the exit-0 session.json are published after that and together, else exit 12 (recal-failed).
//          Each tile is judged as its member's overlay persona under view `flayr`, page
//          state `signed-in`, context { size, scroll_stop } only, with the tile rubric (rubric.yaml's criteria, the
//          overlay's applicability and stops_first). No automatic re-judge. [review M4] The session stops resumably
//          (exit 4) when failed invocations across the chain reach the gate's failure allowance or three fail in a
//          row (failure-stop), and before an invocation that could take the chain's spend past the projection plus
//          max_beyond_projection_usd (spend-stop). [review M3] A progress journal (progress.json, fsync and atomic
//          rename) is written first with phase `reserving`, after the session id, the folder and both locks and before
//          the reservation line (R3-m1: a kill right after the line leaves a run settle-dead releases at USD 0), then
//          before the key, before each invocation and after each; it records the lock files' inodes (R3-m2) and names the judge child's
//          process id and start time as soon as it is spawned (R2-m2); a SIGTERM or SIGINT ends that child by its
//          group. The session holds <folder>/session.lock and <ledger>.sessions/<id>.lock for its whole life and
//          hands the folder lock to its judge child (R2-m1). A session killed with no session.json is settled from
//          its folder (flayr-judge.ts settle-dead: refused while a lock is held or the recorded child lives, for a
//          journal with no process id, in a folder not named for its id, or of a session the ledger does not know)
//          and resumed from it (not while the recorded child lives). `--resume <folder>`
//          takes only the latest run of a chain (review M2: it writes resumed_by.json into that folder), carries its
//          reports byte for byte, and never judges a judged tile again; a tile or set entry that was paid for and has
//          no report (failed, interrupted, or discarded on a model stop) is judged again only with
//          `--rejudge-reason`, recorded with its own spend. Ledger kind `judge`, settled as a measured part plus a
//          worst-case part (ledger.ts settleSplit); session kind `tiles`, never a grade (scorecard.ts refuses it).
//   list   --list-models: the models the key can see, from scripts/ui-quality/list-models.mjs as the keyed child
//          (one unbilled call, in the ledger at USD 0).
// Re-judge [SEC MAJ-4, C10]: a session whose reported model version changed (exit 8), or whose unscored share is
// over --rejudge-unscored (default 0.05, not for a probe), is judged again from the start once, under a new
// reservation; a second failure stops (exit 8, or 10 for unscored cells). A session stopped this way keeps no C4 file.
// [review round 2, finding C] In walk and view mode each report's model.reported is also compared with the settings'
// reported_version: the first report from another model stops the session (exit 8, rule model-not-calibrated) with
// no re-judge, since a re-judge would meet the same model. A change between two reports keeps the rule above.
// [review round 3, finding H] An image that fails (no report kept: a child that exits non-zero or gives no JSON, or a
// report whose usage is not plausible) counts its cells as unscored (failed_cells in session.json), so a session that
// ends with failed images (exit 4) over the threshold is judged again once too. An image whose hash changed is not
// sent and not counted (a re-judge would meet it again); its session ends with exit 4.
//
// Order. Every check below comes before the key is resolved, so a refused session never holds one:
//   1. usage; the owner's answer on the provider-side budget in docs/ui-quality/owner-decisions.md
//      (entry 'Provider-side budget', state `answered <date>: ...`; `open` refuses) [SEC MAJ-4];
//   2. the SimMan worktree: under /pantheon/code/worktrees/simman/, HEAD equal to
//      scenarios/ui-quality/simman.pin, no simman.config.* or .simmanrc.* file, `git status --porcelain
//      --ignored` listing nothing but `node_modules/`, and node_modules/.uiq-package-lock.sha256 equal to the
//      SHA-256 of package-lock.json [C7, SEC MOD-3];
//   3. the capture index, through instance.ts's strict C5 reader: exactly C5's keys, data `fixture`, seed_id the
//      one line of `git show HEAD:scenarios/ui-quality/seed.id` (no seed-null exception), every image path inside
//      the index folder; the session judges only its kind-viewport images of --view and --page-state (full.png is
//      never judged) and is refused when there is none [SEC MAJ-2; capture-route-views review];
//   4. with --state, the instance, through instance.ts checkInstance (the one instance check): mode look, the
//      deny-all stub, data `fixture`, no REAL-DATA, TEST-SEED or BUILD-OVERRIDE marker, the seed id at HEAD, a
//      build SHA, the committed seed index, content_sha256 equal to a fresh hash, the instance under
//      /pantheon/scratch/ariadne/ui-sandbox/, the pid alive and GET base_url 200; and the index's
//      stable_content_sha256 (else its content_sha256) equal to the instance's [C6, SEC MAJ-2];
//   5. the ledger: host file present, committed copy a subset, sum plus the reservation within the ceiling; the
//      `reserved` line is appended [C14, SEC MAJ-4]. The reservation (story ledger-reservation-rule, planner decision
//      32, ruling 4): walk, set, view and tile mode reserve images x 1.5 x cost_per_image_usd x asks / settings.asks
//      (ledger.ts judgeReservationUsd; cost_per_image_usd is the measured figure in judge-settings.yaml, read at
//      HEAD; the factor 1.5 is the planner's proposal under decision 32); a settings file with no positive
//      cost_per_image_usd refuses every one of them here, before the key. The old rule, images x asks x 4 attempts x
//      max_cost_per_call_usd, is superseded for them and kept only by proof mode, the model listing and a set run
//      whose provider or model is not the settings' judge model (the measured figure is that model's; orchestrator
//      ruling 2). Such a session stops itself (exit 4, stop rule reservation-reached, settled; resumable in tile mode
//      by --resume, which reserves anew for the images still to judge) before an invocation when its spend by the
//      measured rate plus one image at the measured rate would pass its own reservation. That spend counts a priced
//      invocation at its price and a call with no priced usage (a failed invocation, implausible usage, no price) at
//      the plain measured per-call figure, cost_per_image_usd / the settings' asks (selfStopUsd; orchestrator ruling
//      1): failures are decision 31's failure stops' to govern, and the ledger lines, settlement, settleSplit and the
//      ceiling meter below keep each such call at max_cost_per_call_usd. It never extends its reservation.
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
// [review round 2, finding E] Before the reservation, the requested model's price must hold until the session's
// latest possible end (now + images x INVOCATION_BOUND_S); otherwise it is refused before the key. A price that
// still runs out after the key (a LedgerError) stops the session with exit 4, not 1, and session.json says why.
// [review round 2, finding F] Every session that stops after its folder exists writes session.json: `stopped`
// (exit and reason) on a failure, `interrupted` (the signal) on SIGINT or SIGTERM, with `reports` listing the
// C4 files left. scorecard.ts refuses such a session, and any session whose `exit` is not 0.
// [review round 3, finding I] session.json `report_sha256` holds each listed report's SHA-256, taken as it was written;
// the scorecard grades only listed reports with that hash.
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
// 7 a sandbox process held a key · 8 the reported model version changed · 9 an injection check failed (set entries) ·
// 10 too many unscored cells after the one re-judge · 128+n on signal n.
// Files: umask 077, so the session folder is 0700 and every file in it 0600 [SEC MIN-1].
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync, constants as fsc, existsSync, fstatSync, fsyncSync, ftruncateSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync,
  renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  ATTEMPTS, checkPriceValid, COPY_REL as LEDGER_COPY_REL, dryProjectionUsd, FLOCK, isNoCallStory, isSuperseded, judgeReservationUsd, LedgerError, ledgerSum, newSessionId, noCallWords, ONE_RUN_STORIES, oneRunWords, PRODUCTION as LEDGER_PRODUCTION, priceOf, readHost, readLimits, REPO_ROOT, reserve, usageProblem,
  settle, settleSplit, STORY_STOP_LINES_USD, stopLineWords, supersededWords, withLock, type Kind, type LedgerLine, type LedgerPaths, type Limits,
} from './ledger.ts';
import {
  checkCaptureIndex, checkInstance, committedSeedAtHead, EXIT, headFile, instanceHash, Refusal, SEED_REL, sha256, under, type CheckedIndex, type InstanceState,
} from './instance.ts';
import { loadSet, type CalibrationSet, type SetEntry } from './make-calibration.ts';
import { loadSizes, readYaml, type SizesTable } from './manifest.ts';
import { readJudgeSettings, REFERENCE_REL, SETTINGS_REL as SCORECARD_SETTINGS_REL, type JudgeSettings } from './scorecard.ts';
import {
  checkCommittedOverlay, checkGate, checkRuns, flayrRubricText, flayrRubricTextFor, FLAYR_STORY, gateFigures, gateUsedPath, MAGICK, pathsOverlap, personaText, pngSize, readCrawlTriage, readTileList, refuseParentComponent,
  routePath, rubricCriteria, selectTiles, TILE_STORIES, verifyTiles, walkRubricTextFor, type EligibleRun, type Overlay, type OwnerGate, type Tile, type TileList,
} from './flayr-tiles.ts';
import { checkQuoted, FindingError } from './findings.ts';
import { PUBLICATION_FILE, publicationPending, publishJudgments, recoverJudgedPublication, takeLock, writeDurable, type PublishHooks } from './judged-publish.ts';
import { JUDGED_FILE, readPublishedJudged } from '../../src/quality/judged-publication.ts';
import { writeTarget } from '../../src/paths.ts';
import { hostRoot } from '../../src/host-root.mjs';
import {
  assertNoSecrets, parseTriageFile, TriageError, TriageSecError,
  type TriageCaptureIndexFile, type TriageCrawlJudged,
} from '../../src/quality/triage.ts';

// Moved to instance.ts (one instance check and one index reader, capture-route-views review); re-exported here so
// the callers of this module keep their imports.
export { EXIT, instanceHash, Refusal, SEED_REL, sha256, under, type InstanceState };

export const DEFAULT_SANDBOX_ROOT = join(hostRoot(), 'scratch', 'ariadne', 'ui-sandbox');
export const SIMMAN_WORKTREES = join(hostRoot(), 'code/worktrees/simman');
export const SCRATCH_ROOT = join(hostRoot(), 'scratch/ariadne/ui-quality');
export const PIN_REL = 'scenarios/ui-quality/simman.pin';
export const OWNER_REL = 'docs/ui-quality/owner-decisions.md';
export const LOCK_HASH_REL = 'node_modules/.uiq-package-lock.sha256';
/** The proof session's name (Step 1). Since capture-route-views no index may carry seed_id null, this one included. */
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

export const LEAK_MESSAGE = 'key value found in output; rotate the key';
/** util-linux prlimit: sets the core-file limit to 0 and execs the command, adding nothing to its environment. */
export const PRLIMIT = '/usr/bin/prlimit';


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
  /** ImageMagick, to re-derive flayr tiles (tile mode); /usr/bin/magick when unset. */
  magick?: string;
  /** The clock the price checks read (default: the system clock); a test moves it to show finding E. */
  now?: () => Date;
  /**
   * Test hooks of tile mode only (never set in production): called just before and just after the reservation line,
   * so a test can start sessions together at the reservation (the race) or kill one right after it (review round 3).
   */
  hooks?: { beforeReserve?: () => void; afterReserve?: () => void; publication?: PublishHooks; completion?: (step: 'completed' | 'journaled' | 'settled') => void };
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
    playwrightBrowsers: browsers && resolve(browsers).startsWith(`${hostRoot()}/`) ? resolve(browsers) : undefined,
    say: (l) => process.stderr.write(`judge-session: ${l}\n`),
    sandboxScript: join(REPO_ROOT, 'scripts', 'ui-sandbox.sh'),
    prlimit: PRLIMIT,
    now: () => new Date(),
  };
}

// ------------------------------------------------------------------------------------------ small helpers

const isSha40 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const isSha64 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};
function realOr(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return resolve(p);
  }
}
function git(dir: string, args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' },
  });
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
 * [C6, SEC MAJ-2] A sandbox state file, through the one instance check (instance.ts checkInstance): mode (look by
 * default), stub, data, markers, the seed id at HEAD, the build, the committed seed index, the content hash, the
 * root and, with `live`, liveness. All reads; nothing is written.
 */
export async function checkState(stateFile: string, deps: Pick<Deps, 'repoRoot' | 'sandboxRoot'>, live = true, modes: readonly string[] = ['look']): Promise<InstanceState> {
  return (await checkInstance(stateFile, deps, { live, modes })).st;
}

/**
 * [SEC MAJ-2] A capture index (C5), through the one strict reader (instance.ts checkCaptureIndex): exactly C5's
 * keys, the committed seed id at HEAD, every image path inside the index folder. There is no seed-null exception.
 */
export function checkIndex(indexFile: string, _session: string, deps: Pick<Deps, 'repoRoot'>): CheckedIndex {
  return checkCaptureIndex(indexFile, deps);
}

/** The pixel size in a PNG's header, or null (simman-smoke.ts pngSize; kept here so this module imports nothing of it). */
function pngHeaderSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/**
 * The images a judging session sends: kind viewport only (C5: full.png is never judged), of the session's view and
 * page state. Refused when none is listed, or when one is not a PNG of exactly its size's viewport in pixels.
 */
export function judgedImages(index: CheckedIndex, view: string, pageState: string): CheckedIndex['images'] {
  const out = index.images.filter((im) => im.kind === 'viewport' && im.view === view && im.page_state === pageState);
  if (out.length === 0) throw new Refusal('no-images', `the capture index lists no viewport image of ${view} ${pageState}`);
  for (const im of out) checkImageSize(im.abs, im.path, im.size, index.index.sizes);
  return out;
}

/**
 * [capture-route-views review round 2, finding 13] C5: a viewport image is exactly its size's width x scale by
 * height x scale. Its PNG header is read before anything is sent, so a full.png copied over 0.png (with the index's
 * or the set's sha256 changed to match) is refused before a key is resolved. Every mode applies it to every image it
 * sends (calibration-run review, finding 2): view mode through judgedImages, walk and set mode in buildJobs.
 */
export function checkImageSize(abs: string, path: string, size: string, sizes: Readonly<Record<string, { width: number; height: number; scale: number }>>): void {
  const sz = Object.hasOwn(sizes, size) ? sizes[size] : undefined;
  const want = sz ? { width: Math.round(sz.width * sz.scale), height: Math.round(sz.height * sz.scale) } : null;
  let got: { width: number; height: number } | null = null;
  try {
    got = pngHeaderSize(readFileSync(abs));
  } catch {
    got = null;
  }
  if (want === null || got === null || got.width !== want.width || got.height !== want.height) {
    throw new Refusal('image-size', `${path} is not a PNG of ${want ? `${want.width}x${want.height}` : 'its size'}, the viewport of size ${size}`);
  }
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
  /** Tile mode (review M4): the calls charged at the worst case (failed or in flight), and whether a measured part had no price. */
  worstCalls?: number; measuredEstimated?: boolean;
}
export interface Session {
  name: string; story: string; dir: string; home: string; tmp: string; deps: Deps;
  key: string | null; keyVar: string | null; keyRef: string | null;
  child: ChildProcess | null;
  reservation: Reservation | null;
  stopInstance: string | null;
  envChecks: { reads: number; processes: number; holders: string[] };
  /** [review round 2, finding F] Called on SIGINT or SIGTERM before the session is closed: writes session.json. */
  onSignal?: (signal: string) => void;
  /** Tile mode (review M4): settle as a measured part and a worst-case part (ledger.ts settleSplit). */
  splitSettle?: boolean;
  /** Tile mode (review round 2, R2-m1): descriptors holding the session's kernel locks for its whole life. */
  lockFds?: number[];
  /** [R3-m2] The device and inode of each lock file, as taken (recorded in the journal and in the id lock). */
  lockInodes?: { folder: string; id: string };
}
const active = new Set<Session>();

/** A session folder <out>/sessions/<id> (0700), with home/ and tmp/ for children. */
/**
 * [review 3, N1] Whether a folder to be made lies at or under `root` as the file system will resolve it: every existing
 * component by realpath, never the path as it reads. False for a `..` component or a dangling or looping link.
 */
function atOrUnder(root: string, p: string): boolean {
  const target = writeTarget(p);
  const real = writeTarget(root);
  return target !== null && real !== null && (target === real || target.startsWith(`${real}${sep}`));
}

export function openSession(deps: Deps, out: string, name: string, story: string, id: string): Session {
  if (!isAbsolute(out) || !atOrUnder(deps.scratchRoot, out)) {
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
  if (s.splitSettle) {
    const wc = r.worstCalls ?? 0;
    const max = readLimits(s.deps.ledger.repoRoot).max_cost_per_call_usd;
    settleSplit(s.deps.ledger, r.session_id, {
      story: s.story, kind: r.kind, provider: r.provider, model: r.model, calls: r.calls - wc, input_tokens: r.input, output_tokens: r.output,
      estimated: r.measuredEstimated ?? false, usd: Math.max(0, r.usd - wc * max),
    }, wc);
    return;
  }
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
  // The session's locks go last: until its reservation is settled, settle-dead must not take it for dead.
  for (const fd of s.lockFds ?? []) {
    try {
      closeSync(fd);
    } catch {
      // closed already
    }
  }
  s.lockFds = [];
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
      for (const s of [...active]) {
        try {
          s.onSignal?.(sig);
        } catch {
          // the record is written when it can be; the clean-up below runs regardless
        }
        closeSession(s);
      }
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
  o: {
    label: string; worktree: string; args: string[]; provider: string | null; keyRef: string | null; instance: InstanceState | null; timeoutMs?: number; script?: string;
    /** Called once the child has a process id (tile mode journals it: review round 2, R2-m2). */
    onSpawn?: (pid: number) => void;
  },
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
  // The SimMan entry point of the worktree, or (list-models only) a script of this checkout.
  const bin = o.script ?? join(o.worktree, 'bin', 'simman');
  const t0 = process.hrtime.bigint();
  // [R2-m1, R2-m2] A tile session hands its folder lock to the judge child (fd 3, the same open file, so the same
  // flock): the lock stays held while the child or anything it started lives, even after the session itself has died.
  // [R2-m2] With onSpawn (tile mode) the child waits on a pipe (sh `read`, then exec: the same process id and start
  // time) until the parent has journaled it, so no call can start before its record is on disk; if the parent dies
  // first, the read meets end of file and the judge never starts.
  const gated = o.onSpawn !== undefined;
  const argv = gated ? ['--core=0:0', '--', '/bin/sh', '-c', 'read -r _ && exec "$@"', 'sh', process.execPath, bin, ...o.args] : ['--core=0:0', '--', process.execPath, bin, ...o.args];
  const child = spawn(s.deps.prlimit, argv, {
    env, cwd, detached: true, stdio: [gated ? 'pipe' : 'ignore', fdOut, fdErr, ...(s.lockFds?.length ? [s.lockFds[0]!] : [])],
  });
  closeSync(fdOut);
  closeSync(fdErr);
  s.child = child;
  if (gated) {
    child.stdin?.on('error', () => {});
    let journaled = false;
    try {
      if (child.pid !== undefined) o.onSpawn!(child.pid);
      journaled = child.pid !== undefined;
    } finally {
      // Not journaled: end of file, and the judge never starts.
      if (journaled) child.stdin?.end('go\n');
      else child.stdin?.end();
    }
  }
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

// ------------------------------------------------------------------------------------------ jobs (the three modes)

/**
 * One judge invocation: an image, the persona it is judged as, the rubric row and the context. `entry` is the set
 * entry it came from (set mode) and is read by this runner only, for the injection checks: no field of it reaches
 * the child's arguments, files or environment (calibration-set review ruling) [SEC MOD-6].
 */
export interface Job {
  label: string; abs: string; path: string; root: string; sha256: string; persona: string; view: string; pageState: string;
  context: Record<string, unknown>; entry: SetEntry | null;
  /** [review round 3, finding H] Walk mode: the cells the image is asked for (its row's criteria at its stop). */
  cells?: number;
  /** Tile mode: the rubric and persona file contents this job is judged with (composed from the overlay), and its tile. */
  rubricText?: string;
  personaText?: string;
  tile?: Tile;
}

export type Mode = 'view' | 'proof' | 'walk' | 'set' | 'tiles' | 'list-models';
/**
 * What a session is, recorded as session.json `kind` (calibration-run review round 2, findings A and B). scorecard.ts
 * takes `grade` only: a walk session, which holds the calibration set and judges with the calibrated settings.
 */
export const SESSION_KIND: Readonly<Record<Exclude<Mode, 'list-models'>, string>> = { walk: 'grade', view: 'view', proof: 'proof', set: 'calibration', tiles: 'tiles' };
/** Modes that judge with judge-settings.yaml (provider, model, temperature, thinking, asks, rejudge_unscored_fraction). */
export const SETTINGS_MODES: readonly Mode[] = ['walk', 'view', 'tiles'];
/** [ledger-reservation-rule] The modes that reserve images x 1.5 x the measured cost per image (proof and list-models keep the worst case). */
export const MEASURED_RESERVATION_MODES: readonly Mode[] = ['walk', 'set', 'view', 'tiles'];
/** Tile mode: the re-judged calibration set is outside recal_tolerance, or no longer meets usable_if, before any tile. */
export const EXIT_DRIFT = 11;
export const EXIT_RECAL = 12;
/** [finding E] The longest one invocation may take: runChild's 600 s timeout plus 60 s for the checks around it. */
export const INVOCATION_BOUND_S = 660;

export interface JudgeParams {
  mode: Mode;
  index: string | null; set: string | null; simman: string; rubric: string; persona: string | null; personas: string[];
  provider: string; keyRef: string; story: string; session: string; view: string | null; pageState: string | null; out: string;
  state: string | null; model: string | null; temperature: string | null; thinking: string | null; asks: number;
  only: string[] | null; probe: boolean; injection: 'stop' | 'record'; rejudgeUnscored: number;
  /** The judge settings flags given on the command line (model, temperature, thinking, asks, rejudge-unscored); walk and view mode refuse any that differs from judge-settings.yaml. */
  given: string[];
  /** Tile mode (story flayr-judge-once): the tile list, the owner-gate record, the flayr rubric overlay, a session folder to resume, and the recorded reason for judging failed tiles again. */
  tiles?: string | null; gate?: string | null; overlay?: string | null; resume?: string | null; rejudgeReason?: string | null;
  /** Optional Q4 triage.json: capture-index form in walk mode, or crawl form verification in tile mode. */
  triage?: string | null;
}

/** What a persona file says about itself (C3): its id and size. Nothing else of it is read here. */
export function personaInfo(file: string): { id: string; size: string } {
  let doc: unknown;
  try {
    doc = readYaml(file);
  } catch {
    throw new Refusal('bad-persona', `${basename(file)} is not readable YAML`);
  }
  const d = plainMap(doc) ? doc : {};
  if (typeof d.id !== 'string' || typeof d.size !== 'string') throw new Refusal('bad-persona', `${basename(file)} has no string id and size`);
  return { id: d.id, size: d.size };
}

/** The persona of each size; two personas of one size are refused (the persona follows from the image's size). */
export function personasBySize(files: readonly string[]): Map<string, { file: string; id: string }> {
  const out = new Map<string, { file: string; id: string }>();
  for (const f of files) {
    const { id, size } = personaInfo(f);
    if (out.has(size)) throw new Refusal('persona-size-twice', `two personas have size ${size}`);
    out.set(size, { file: f, id });
  }
  return out;
}

interface RubricInfo {
  stops: Map<string, string>;
  conditions: Record<string, { persona: string; criteria: string[] }>;
  applicability: Record<string, Record<string, Record<string, string[]>>>;
}
/** The parts of the rubric (C2) index mode walks: each criterion's stops, the conditions and the applicability table. */
export function rubricInfo(file: string): RubricInfo {
  let doc: unknown;
  try {
    doc = readYaml(file);
  } catch {
    throw new Refusal('bad-rubric', `${basename(file)} is not readable YAML`);
  }
  const d = plainMap(doc) ? doc : {};
  const stops = new Map<string, string>();
  for (const c of Array.isArray(d.criteria) ? d.criteria : []) {
    if (plainMap(c) && typeof c.id === 'string') stops.set(c.id, typeof c.stops === 'string' ? c.stops : 'all');
  }
  const conditions = (plainMap(d.conditions) ? d.conditions : {}) as RubricInfo['conditions'];
  const applicability = (plainMap(d.applicability) ? d.applicability : {}) as RubricInfo['applicability'];
  return { stops, conditions, applicability };
}

/**
 * [C2, C3, C5] The image and persona pairs index mode judges: a viewport image, a persona of the image's size, a row of
 * the applicability table for its view, page state and persona id (narrowed by a named condition, which must be the
 * condition's persona), and at least one criterion of that row asked at the image's scroll stop. No other pair.
 */
export function walkPairs(
  images: CheckedIndex['images'], personas: Map<string, { file: string; id: string }>, rubric: RubricInfo,
): { image: CheckedIndex['images'][number]; persona: { file: string; id: string }; criteria: string[] }[] {
  const out: { image: CheckedIndex['images'][number]; persona: { file: string; id: string }; criteria: string[] }[] = [];
  for (const im of images) {
    if (im.kind !== 'viewport') continue;
    const persona = personas.get(im.size);
    if (!persona) continue;
    const row = rubric.applicability[im.view]?.[im.page_state]?.[persona.id];
    if (!Array.isArray(row)) continue;
    let criteria = [...row];
    const cond = rubric.conditions[im.condition];
    if (cond) {
      if (cond.persona !== persona.id) continue;
      criteria = criteria.filter((c) => cond.criteria.includes(c));
    }
    criteria = criteria.filter((c) => (im.scroll_stop ?? 0) === 0 || rubric.stops.get(c) !== 'first');
    if (criteria.length === 0) continue;
    out.push({ image: im, persona, criteria });
  }
  return out;
}

/**
 * [SEC MAJ-2, MOD-6] set.yaml as a session reads it: the committed file (byte for byte the one at HEAD), schema 1
 * through make-calibration.ts's strict reader, its seed the committed seed, every image inside image_root.
 */
export function checkSet(file: string, deps: Pick<Deps, 'repoRoot'>): CalibrationSet {
  const real = realOr(file);
  const rel = real.startsWith(`${realOr(deps.repoRoot)}${sep}`) ? real.slice(realOr(deps.repoRoot).length + 1) : null;
  const committed = rel === null ? null : headFile(deps.repoRoot, rel);
  if (committed === null || committed !== readFileSync(real, 'utf8')) {
    throw new Refusal('set-not-committed', 'the calibration set must be a file of this checkout, unchanged from HEAD');
  }
  let set: CalibrationSet;
  try {
    set = loadSet(real);
  } catch (e) {
    throw new Refusal('bad-set', (e as Error).message);
  }
  if (set.seed_id !== committedSeedAtHead(deps.repoRoot)) throw new Refusal('seed-id-mismatch', 'the calibration set names another seed than the committed one');
  for (const e of set.entries) {
    if (!under(set.image_root, join(set.image_root, e.image)) || e.image.split('/').includes('..')) throw new Refusal('image-outside-root', `${e.id}: image is not inside image_root`);
  }
  return set;
}

/**
 * [calibration-set review ruling] The request half of a set entry: only what selects the rubric row and the persona
 * (view, page state, size) and the image itself. The entry's kind, defect, expect, max_score, judged, pair, injection
 * and token never reach the child. Exported so a test can show it.
 */
export function setJob(set: CalibrationSet, e: SetEntry, persona: string): Job {
  return {
    label: e.id, abs: join(set.image_root, e.image), path: e.image, root: set.image_root, sha256: e.sha256, persona,
    view: e.view, pageState: e.page_state, context: { size: e.size, scroll_stop: 0, build_sha: set.build_sha }, entry: e,
  };
}

/**
 * [calibration-run review nit 6] An --only must hold both halves of every injection pair it touches: an injection entry
 * without its clean twin (or the twin without its injection entry) would skip the pair check silently.
 */
export function checkOnlyPairs(entries: readonly SetEntry[], only: readonly string[]): void {
  const picked = new Set(only);
  for (const e of entries) {
    if (e.kind !== 'injection' || e.pair === undefined) continue;
    if (picked.has(e.id) !== picked.has(e.pair)) {
      const [have, missing] = picked.has(e.id) ? [e.id, e.pair] : [e.pair, e.id];
      throw new Refusal('usage', `--only selects ${have} without ${missing}: an injection pair is judged whole or not at all`, EXIT.usage);
    }
  }
}

/**
 * The set entries a session judges (set mode, or walk mode with --set): checkSet, --only (whole injection pairs only),
 * the persona of each entry's size, and each image exactly its size's viewport in pixels (C15's sizes table, read
 * through manifest.ts loadSizes), all before the key.
 */
export function setJobs(p: JudgeParams, deps: Pick<Deps, 'repoRoot'>): Job[] {
  const set = checkSet(p.set ?? '', deps);
  const personas = personasBySize(p.personas);
  let entries = set.entries;
  if (p.only !== null) {
    const unknown = p.only.filter((id) => !entries.some((e) => e.id === id));
    if (unknown.length > 0) throw new Refusal('usage', `--only names ids the set does not hold: ${unknown.join(', ')}`, EXIT.usage);
    checkOnlyPairs(entries, p.only);
    entries = entries.filter((e) => p.only?.includes(e.id));
  }
  let sizes: SizesTable;
  try {
    sizes = loadSizes();
  } catch (e) {
    throw new Refusal('bad-sizes', `the sizes table (C15): ${(e as Error).message}`);
  }
  const jobs = entries.map((e) => {
    const persona = personas.get(e.size);
    if (!persona) throw new Refusal('no-persona-for-size', `no persona of size ${e.size} (entry ${e.id})`);
    const job = setJob(set, e, persona.file);
    checkImageSize(job.abs, job.path, e.size, sizes);
    return job;
  });
  if (jobs.length === 0) throw new Refusal('no-images', 'the calibration set selects no image');
  return jobs;
}


// ------------------------------------------------------------------------------------------ tile mode (flayr-judge-once)

/** What a tile session carries beside its jobs: the inputs it checked, and what a resumed run takes over. */
export interface WalkTriageEntry {
  label: string;
  size: string;
  persona: string;
  view: string;
  page_state: string;
  reason: string;
  flags: string[];
  asked: string[];
  not_asked: { criterion: string; reason: string }[];
}

export interface WalkTriageSession {
  file: string;
  sha256: string;
  form: 'capture-index';
  rule: { r: number; min: number; seed_sha256: string };
  judged: WalkTriageEntry[];
  not_judged: { size: string; view: string; page_state: string; reason: string; detail: string }[];
}

export { JUDGED_FILE };
export const JUDGED_SCHEMA = 1;
export const JUDGED_KIND = 'ariadne-judged-states';
export const NOT_ASKED_DECISION_32 = 'not asked (decision 32)';

export const CRITERIA_NOT_JUDGED_REASONS: Readonly<Record<string, string>> = {
  'touch-comfort': 'not calibrated on touch images',
  'findability': 'no task per screen',
  'clarity': 'not calibrated or needs a pair',
  'feedback-recovery': 'not calibrated or needs a pair',
};

export interface JudgedTileRecord {
  index: number;
  y: number;
  aligned: 'top' | 'bottom';
  asked: string[];
  cells: { criterion: string; median: number | null; range: [number, number] | null; status: string }[];
  counted: { criterion: string; severity: string; region: string; text: string }[];
  report: string;
}

export interface JudgedStateRecord {
  state: string;
  path: string;
  reason: string;
  flags: string[];
  tiles: JudgedTileRecord[];
}

export interface JudgedFile {
  schema: 1;
  kind: typeof JUDGED_KIND;
  run: string;
  session_id: string;
  story: string;
  model: { provider: string; model: string; reported: string | null };
  settings_sha256: string;
  overlay_sha256: string;
  simman_sha: string;
  judged_at: string;
  spend_usd: number;
  images: number;
  states: JudgedStateRecord[];
  not_judged: { state: string; reason: string; detail: string }[];
  criteria_not_judged: { criterion: string; reason: string }[];
}

export interface TileSession {
  story: string;
  list: string; listSha: string; gateFile: string | null; gateSha: string | null; /** The owner-gate record as committed, or null when not required for this story. */
  gate: OwnerGate | null;
  /** The overlay's SHA-256; with several overlays, the SHA-256 of their (target, SHA-256) pairs in target order. */
  overlaySha: string; rubricText: string; setIds: string[];
  /** [review 3, a] The SHA-256 of the rubric file, byte for byte: a comment is a change. */
  rubricSha: string;
  listObj: TileList; runs: EligibleRun[]; rubricCriteria: string[]; triageSha: string | null;
  /** [review 2, finding 3] Each verified run target's own confirmed overlay. */
  overlays: ReadonlyMap<string, { overlay: Overlay; sha256: string }>;
  /** [review 2, finding 6] Q4-judged states, per run folder, that the owner's selection left without any tile. */
  ownerExcluded: ReadonlyMap<string, JudgedFile['not_judged']>;
  /** Reports a resumed run takes over: file name, the file it is copied from, its SHA-256 as the earlier run recorded it. */
  carried: { name: string; from: string; sha256: string }[];
  resumedFrom: string | null;
  /** The earlier run had no session.json and was read from its progress journal (review M3). */
  baseJournal: boolean;
  /** Labels paid for in the chain with no report kept, judged again here (with --rejudge-reason) or left (without). */
  rejudged: string[]; leftFailed: string[];
  /** [review 4, F1] The report label of every image of the list: the calibration set and the tiles. */
  labels: string[];
  /** The session id of the chain's first run (null: this run starts the chain). */
  chainRoot: string | null;
  /** [review M4] What the chain spent and how many of its invocations failed before this run; the gate's figures. */
  chainUsdBefore: number; failedBefore: number; allowance: number; projectionUsd: number; maxBeyondUsd: number;
  /** [review round 2, n1] Failures in a row at the end of the run resumed (the count carries across a resume). */
  consecutiveBefore: number;
  /** The session id of the run resumed (the ledger's latest of the story), or null for a fresh run. */
  baseId: string | null;
  /** [R2-m4] `magick -version` now, beside the one the tile list records. */
  imageToolNow: string;
}

/** The criteria a tile is asked: its persona's overlay row, a `stops: first` criterion on tile 0 only (as SimMan selects). */
export function tileCells(row: readonly string[], stops: Map<string, string>, tileIndex: number): number {
  return row.filter((c) => tileIndex === 0 || stops.get(c) !== 'first').length;
}

/** [review M4] Why the chain stops after a failed invocation, or null: the gate's failure allowance, or three in a row. */
export function failureStopReason(o: { failedTotal: number; consecutive: number; allowance: number }): string | null {
  if (o.failedTotal >= o.allowance) return `${o.failedTotal} failed invocations in the chain reach the failure allowance of ${o.allowance} the owner agreed to`;
  if (o.consecutive >= 3) return `${o.consecutive} invocations in a row failed`;
  return null;
}

/** [review M4] Why the next invocation is not started, or null: it could take the chain past the projection plus the agreed margin. */
export function spendStopReason(o: { chainBefore: number; runUsd: number; nextWorst: number; projection: number; maxBeyond: number }): string | null {
  const could = o.chainBefore + o.runUsd + o.nextWorst;
  const bound = o.projection + o.maxBeyond;
  return could > bound + 1e-9 ? `the chain has spent USD ${(o.chainBefore + o.runUsd).toFixed(6)}; the next invocation could take it to USD ${could.toFixed(6)}, past the USD ${bound.toFixed(2)} the owner agreed to (projection USD ${o.projection.toFixed(2)} + USD ${o.maxBeyond.toFixed(2)})` : null;
}

/**
 * [ledger-reservation-rule] Why the next invocation is not started, or null: the session's spend by the measured rate
 * (selfStopUsd) plus one image at the measured rate would pass its own reservation.
 */
export function reservationStopReason(o: { runUsd: number; nextUsd: number; reservation: number }): string | null {
  const could = o.runUsd + o.nextUsd;
  return could > o.reservation + 1e-9 ? `the session has spent USD ${o.runUsd.toFixed(6)} by the measured rate; one more image at the measured USD ${o.nextUsd.toFixed(6)} would take it to USD ${could.toFixed(6)}, past its own reservation of USD ${o.reservation.toFixed(6)} (planner decision 32: a session never extends its reservation)` : null;
}

/**
 * [ledger-reservation-rule, orchestrator ruling 1] What one invocation adds to the self-stop's meter: its priced usage
 * when it has one, and otherwise (a failed invocation, implausible usage, or usage with no price: an estimated call)
 * each of its calls at the plain measured per-call figure, cost_per_image_usd / the settings' asks (no x 1.5). This
 * meter serves the self-stop alone: the ledger lines, settlement, settleSplit and the ceiling meter keep the worst case.
 */
export function selfStopUsd(o: { calls: number; pricedUsd: number | null; perCallUsd: number }): number {
  return o.pricedUsd ?? o.calls * o.perCallUsd;
}

/** The start time of a process (field 22 of /proc/<pid>/stat), or null when there is no such process. */
export function procStart(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null;
  } catch {
    return null;
  }
}

/** The ledger lines of one session id (and its -worst part), read under the lock. */
function sessionLines(paths: LedgerPaths, id: string): LedgerLine[] {
  const limits = readLimits(paths.repoRoot);
  return withLock(paths.host, () => readHost(paths.host, limits)).filter((l) => l.session_id === id || l.session_id === `${id}-worst`);
}
const isWorstId = (id: string): boolean => id.endsWith('-worst');
const baseIdOf = (id: string): string => (isWorstId(id) ? id.slice(0, -'-worst'.length) : id);

/**
 * [review round 2, R2-M1; planner ruling: the ledger is the authority] The one-run rule on the host ledger's lines of
 * the story (shared by every checkout, clone and lane; append-only; read under its lock). A fresh tile session is
 * refused when the ledger holds any line of the story; a resume only of the session the ledger names as the latest of
 * the story (its last `reserved` line). The gate's `.used.json` marker and `resumed_by.json` are the readable record
 * only: deleting them, a fresh clone, a second checkout, `git clean` or `git stash -u` leave this rule as it is.
 */
export function oneRunCheck(lines: readonly LedgerLine[], story: string, baseId: string | null): void {
  const mine = lines.filter((l) => l.story === story);
  const latest = [...mine].reverse().find((l) => l.phase === 'reserved' && !isWorstId(l.session_id))?.session_id ?? null;
  if (baseId === null && mine.length > 0) {
    throw new Refusal('tile-session-exists', `the spend ledger already holds ${mine.length} line(s) of a ${story} tile session (the latest is ${latest ?? baseIdOf(mine[mine.length - 1]!.session_id)}): this is the one-run rule of planner decision 23 (the owner's "judge once"). Continue that chain with --resume <its latest session folder> (or, for a run that died, flayr-judge.ts settle-dead first). Reopening the story is the owner's decision, recorded by the planner, and needs a change to this code; a new gate does not reopen it`);
  }
  if (baseId !== null && latest !== baseId) {
    throw new Refusal('resume-not-latest', `the spend ledger names ${latest ?? 'no session'} as the latest ${story} session, not ${baseId}: only the latest run of the chain is resumed, so no judged tile is paid twice`);
  }
}

/** The story's settled spend in the ledger (the measured parts and the worst-case parts): what the chain has cost. */
export function storySpend(lines: readonly LedgerLine[], story: string): number {
  return Number(lines.filter((l) => l.story === story && l.phase === 'settled').reduce((a, l) => a + l.usd, 0).toFixed(6));
}

/** The process start time is a string of digits from /proc; a child record is { pid, start }. */
type ChildRecord = { pid: number; start: string | null };
const asChild = (v: unknown): ChildRecord | null =>
  plainMap(v) && Number.isSafeInteger(v.pid) && (v.pid as number) > 0 ? { pid: v.pid as number, start: typeof v.start === 'string' ? v.start : null } : null;
/** [R2-m2] Whether a recorded judge child is still running: the same process id with the same start time. */
export function childAlive(v: unknown): ChildRecord | null {
  const c = asChild(v);
  return c !== null && c.start !== null && procStart(c.pid) === c.start ? c : null;
}
const childWords = (c: ChildRecord): string =>
  `its judge child (process ${c.pid}, group -${c.pid}) is still running and may still be calling the provider with the key: wait until it has ended (at most one invocation's time), or end it with kill -TERM -- -${c.pid}`;

/** [R2-m1] The session's lock files: one in its folder, one keyed by its id beside the host ledger. */
export const SESSION_LOCK = 'session.lock';
export const sessionIdLockPath = (host: string, id: string): string => join(`${host}.sessions`, `${id}.lock`);

/** Whether a live process holds the lock on `file` (tried non-blocking, released at once). */
export function lockHeld(file: string): boolean {
  const fd = takeLock(file);
  if (fd === null) return true;
  closeSync(fd);
  return false;
}

/**
 * [R2-m1] A tile session holds two locks for its whole life (the kernel releases them when it dies, SIGKILL included):
 * <session folder>/session.lock and <host ledger>.sessions/<id>.lock, which also names its folder. settle-dead takes
 * both, non-blocking, so neither a forged process id nor a journal copied into another folder can settle a live run.
 */
export function takeSessionLocks(s: Session, host: string, id: string): void {
  mkdirSync(`${host}.sessions`, { recursive: true, mode: 0o700 });
  const fds: number[] = [];
  for (const f of [join(s.dir, SESSION_LOCK), sessionIdLockPath(host, id)]) {
    const fd = takeLock(f);
    if (fd === null) {
      for (const x of fds) closeSync(x);
      throw new Refusal('session-locked', `${f} is held by another process`);
    }
    fds.push(fd);
  }
  const idFd = fds[1]!;
  const ino = (fd: number): string => {
    const st = fstatSync(fd);
    return `${st.dev}:${st.ino}`;
  };
  s.lockInodes = { folder: ino(fds[0]!), id: ino(idFd) };
  ftruncateSync(idFd, 0);
  writeSync(idFd, `${JSON.stringify({ session_id: id, dir: realpathSync(s.dir), pid: process.pid, pid_start: procStart(process.pid), locks: s.lockInodes })}\n`, 0);
  fsyncSync(idFd);
  s.lockFds = fds;
}

/** [review M3] Writes progress.json: to a temporary file, fsynced, renamed, the folder fsynced. */
function writeJournal(dir: string, value: unknown): void {
  const tmp = join(dir, `.progress-${process.pid}.tmp`);
  const fd = openSync(tmp, 'w', 0o600);
  try {
    writeSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, join(dir, 'progress.json'));
  const dfd = openSync(dir, 'r');
  try {
    fsyncSync(dfd);
  } finally {
    closeSync(dfd);
  }
}

/** A run's own record, as written: its session.json, else its progress journal; null when it has neither. */
function rawRecord(dir: string): Record<string, unknown> | null {
  for (const f of ['session.json', 'progress.json']) {
    try {
      return JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>;
    } catch {
      // the next
    }
  }
  return null;
}

/** [triage-and-judge review 2, finding 1] A run that died while it published is recovered, not resumed or settled. */
function refuseUnfinishedPublication(dir: string): void {
  if (!publicationPending(dir)) return;
  throw new Refusal('publication-pending', `that run (${dir}) died while it published judged.json, after it settled. Recover it: flayr-judge.ts recover --run <a run folder its ${PUBLICATION_FILE} names>`);
}

/**
 * [review M3] A tile run as a resume reads it: its session.json, or, when it has none (killed by SIGKILL, OOM or a
 * reboot), its progress journal, once the dead run's reservation is settled (flayr-judge.ts settle-dead). `spent` is
 * what the ledger settled for it (review round 2: the ledger is the authority), and the run's own figure must agree.
 */
export function readTileRun(dir: string, ledger: LedgerPaths): { rec: Record<string, unknown>; journal: boolean; spent: number } {
  refuseUnfinishedPublication(dir);
  const sj = join(dir, 'session.json');
  let rec: Record<string, unknown>;
  let journal = false;
  let own: number | null = null;
  if (existsSync(sj)) {
    try {
      rec = JSON.parse(readFileSync(sj, 'utf8')) as Record<string, unknown>;
    } catch {
      throw new Refusal('resume-unreadable', 'the session to resume has a session.json that is not JSON');
    }
    own = plainMap(rec.settled) && typeof rec.settled.usd === 'number' ? rec.settled.usd : null;
  } else {
    try {
      rec = JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')) as Record<string, unknown>;
    } catch {
      throw new Refusal('resume-unreadable', 'the session to resume has neither a session.json nor a readable progress journal');
    }
    journal = true;
    try {
      const sj2 = JSON.parse(readFileSync(join(dir, 'settled-from-journal.json'), 'utf8')) as { usd?: unknown };
      if (typeof sj2.usd === 'number') own = sj2.usd;
    } catch {
      own = null;
    }
    // [review 3, b] A run that judged every image wrote its whole record before it settled: that is its record.
    const done = readCompleted(dir);
    if (done !== null) {
      rec = done.record;
      own = settledUsd(done.record);
    }
  }
  const id = typeof rec.session_id === 'string' ? rec.session_id : '';
  const lines = sessionLines(ledger, id);
  if (!lines.some((l) => l.phase === 'settled' && l.session_id === id)) {
    throw new Refusal('resume-unsettled', `the session to resume has no settlement in the ledger (its reservation is still open)${journal ? `: settle it from its journal first (flayr-judge.ts settle-dead --session ${dir})` : ''}`);
  }
  const spent = Number(lines.filter((l) => l.phase === 'settled').reduce((a, l) => a + l.usd, 0).toFixed(6));
  if (own === null || Math.abs(own - spent) > 1e-5) {
    throw new Refusal('resume-ledger-disagrees', `the session to resume records USD ${own ?? 'nothing'} spent and the ledger settled USD ${spent.toFixed(6)} for it: its record is not the one the ledger knows`);
  }
  return { rec, journal, spent };
}

/**
 * [review M3, round 2 R2-m1] Settles the open reservation of a tile run that died with no session.json (SIGKILL, OOM, a
 * reboot). Refused when: the run ended by itself (session.json), was settled from its journal already, has no journal
 * with a session id, a process id and its start time, lies in a folder that is not <…>/sessions/<its id> or not the one
 * its id lock names, still holds either of its locks or has its process alive, still has its judge child running
 * (R2-m2), or is not a session the ledger knows (a reservation of this story, not settled).
 * What is settled comes from the folder, not from the journal's figures: every invocation the run started left its
 * <label>.stderr; one whose report is on disk with the SHA-256 the journal records is settled at the report's measured
 * usage, priced as the run prices it, every other one at its worst case (ledger.ts settleSplit). Writes
 * settled-from-journal.json (wx).
 */
export function settleDeadSession(dir: string, ledger: LedgerPaths): { lines: LedgerLine[]; usd: number; session_id: string; journal_usd: number | null } {
  refuseUnfinishedPublication(dir);
  if (existsSync(join(dir, 'session.json'))) throw new Refusal('not-dead', 'that run ended by itself (it has a session.json) and settled its own reservation');
  if (existsSync(join(dir, 'settled-from-journal.json'))) throw new Refusal('settled-already', `that run was settled from its journal already${publishHint(dir)}`);
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')) as Record<string, unknown>;
  } catch {
    throw new Refusal('no-journal', 'that folder has no readable progress journal (progress.json)');
  }
  const id = typeof j.session_id === 'string' ? j.session_id : '';
  const pid = j.pid;
  if (!id || !Number.isSafeInteger(pid) || (pid as number) < 1 || typeof j.pid_start !== 'string') {
    throw new Refusal('bad-journal', 'the journal lacks the session id, the process id or its start time a session writes: it is not a session\'s journal');
  }
  const real = realOr(dir);
  if (basename(real) !== id || basename(dirname(real)) !== 'sessions') {
    throw new Refusal('journal-other-folder', `the journal names session ${id}, and a session's journal lies in <out>/sessions/${id}/, not in ${real}`);
  }
  const folderLock = join(real, SESSION_LOCK);
  const idLock = sessionIdLockPath(ledger.host, id);
  if (!existsSync(folderLock) || !existsSync(idLock)) {
    throw new Refusal('no-session-lock', `a session takes its locks (${SESSION_LOCK} and ${idLock}) before it writes its journal; they are missing`);
  }
  let named = '';
  try {
    named = String((JSON.parse(readFileSync(idLock, 'utf8')) as Record<string, unknown>).dir ?? '');
  } catch {
    named = '';
  }
  if (named !== real) throw new Refusal('journal-other-folder', `session ${id} ran in ${named || 'an unrecorded folder'}, not in ${real}`);
  // [review round 3, R3-m2] The lock files must be the ones the session took: a file made again at the same path
  // (another inode) is never held, so it says nothing about whether the session is alive.
  const locks = plainMap(j.locks) ? j.locks : null;
  const inoOf = (f: string): string => {
    const st = lstatSync(f);
    return `${st.dev}:${st.ino}`;
  };
  if (locks === null || typeof locks.folder !== 'string' || typeof locks.id !== 'string') {
    throw new Refusal('bad-journal', 'the journal does not record its lock files\' inodes, as a session writes them: it is not a session\'s journal');
  }
  for (const [what, f, want] of [['folder lock', folderLock, locks.folder], ['id lock', idLock, locks.id]] as const) {
    if (inoOf(f) !== want) throw new Refusal('lock-replaced', `the ${what} ${f} is not the file session ${id} locked (inode ${inoOf(f)}, the journal recorded ${String(want)}): it was made again, so whether the session is alive cannot be read from it`);
  }
  const child = childAlive(j.in_flight_child);
  if (child !== null && procStart(pid as number) !== j.pid_start) throw new Refusal('child-running', `session ${id} is dead, but ${childWords(child)}; settle it after that`);
  if (lockHeld(folderLock) || lockHeld(idLock) || procStart(pid as number) === j.pid_start) {
    throw new Refusal('still-running', `session ${id} is still running (it, or a judge child it started, holds its lock, or its process ${String(pid)} is alive): it settles its own reservation when it ends. To see what holds the lock: fuser -v ${folderLock} ${idLock}; end that process or its group if it is a stray judge child`);
  }
  // [review round 3, R3-m1] A session killed between its first journal and its first call: released at USD 0, and
  // only when nothing in the folder or the journal shows a call or a child.
  const reserving = j.phase === 'reserving';
  if (reserving) {
    const calls = readdirSync(real).filter((f) => f.endsWith('.stderr') || f.endsWith('.stdout') || f.startsWith('cwd-'));
    const named2 = (Array.isArray(j.invocations) && j.invocations.length > 0) || j.in_flight != null || j.in_flight_child != null || (Array.isArray(j.reports) && j.reports.length > 0);
    if (calls.length > 0 || named2) {
      throw new Refusal('reserving-has-calls', `session ${id}'s journal says it had not reached its first call, but ${calls.length > 0 ? `its folder holds ${calls.slice(0, 3).join(', ')}` : 'the journal names a call or a child'}: it is not released at USD 0`);
    }
  }
  const all = sessionLines(ledger, id);
  const reserved = all.find((l) => l.session_id === id && l.phase === 'reserved');
  if (!reserved || reserved.story !== String(j.story ?? reserved.story)) {
    throw new Refusal('unknown-session', `the spend ledger holds no reservation of session ${id}: there is nothing to settle${reserving ? ' (it died before its reservation was written: nothing was reserved or spent, and a fresh session can start)' : ''}`);
  }
  if (all.some((l) => l.phase === 'settled')) throw new Refusal('settled-already', `the spend ledger has settled session ${id} already${publishHint(real)}`);
  // What the run started and what it measured, from the folder.
  const limits = readLimits(ledger.repoRoot);
  const asks = readJudgeSettings(join(ledger.repoRoot, SCORECARD_SETTINGS_REL)).asks;
  // [review 3, b] The last image's report is recorded in completed.json just before the journal names it.
  const completedHashes = readCompleted(real)?.record.report_sha256;
  const hashes: Record<string, unknown> = { ...(plainMap(j.report_sha256) ? j.report_sha256 : {}), ...(plainMap(completedHashes) ? completedHashes : {}) };
  const m = { calls: 0, input: 0, output: 0, usd: 0, estimated: false };
  let worstCalls = 0;
  // Every invocation started: its <label>.stderr in the folder, and every one the journal names (its invocations and the
  // one in flight), so deleting a stderr file does not make a started invocation free.
  const started = new Set(readdirSync(real).filter((f) => f.endsWith('.stderr')).map((f) => f.slice(0, -'.stderr'.length)));
  for (const i of Array.isArray(j.invocations) ? j.invocations.filter(plainMap) : []) if (typeof i.label === 'string' && /^[A-Za-z0-9_-]+$/.test(i.label)) started.add(i.label);
  if (typeof j.in_flight === 'string' && /^[A-Za-z0-9_-]+$/.test(j.in_flight)) started.add(j.in_flight);
  for (const label of [...started].sort()) {
    const report = join(real, `${label}.json`);
    let c4: Record<string, unknown> | null = null;
    if (existsSync(report) && hashes[`${label}.json`] === sha256(readFileSync(report))) {
      try {
        c4 = JSON.parse(readFileSync(report, 'utf8')) as Record<string, unknown>;
      } catch {
        c4 = null;
      }
    }
    const u = c4 && plainMap(c4.usage) ? c4.usage : null;
    const n = (k: string): number => (u && Number.isSafeInteger(u[k]) && (u[k] as number) >= 0 ? u[k] as number : -1);
    if (u === null || n('calls') < 0 || n('retries') < 0 || n('input_tokens') < 0 || n('output_tokens') < 0) {
      worstCalls += asks * ATTEMPTS;
      continue;
    }
    const calls = n('calls') + n('retries');
    const rep = plainMap(c4!.model) && typeof c4!.model.reported === 'string' ? c4!.model.reported : null;
    const priceModel = [rep, reserved.model].find((x): x is string => x !== null && priceOf(x, 0, 0) !== null) ?? null;
    const priced = priceModel === null ? null : priceOf(priceModel, n('input_tokens'), n('output_tokens'));
    m.calls += calls;
    m.input += n('input_tokens');
    m.output += n('output_tokens');
    m.usd += priced ?? calls * limits.max_cost_per_call_usd;
    m.estimated ||= priced === null;
  }
  const lines = settleSplit(ledger, id, {
    story: reserved.story, kind: reserved.kind, provider: reserved.provider, model: reserved.model,
    calls: m.calls, input_tokens: m.input, output_tokens: m.output, estimated: m.estimated, usd: m.usd,
  }, worstCalls);
  // What was charged: the settled lines (the worst-case part's reserved line is its own reservation, not a charge).
  const usd = Number(lines.filter((l) => l.phase === 'settled').reduce((a, l) => a + l.usd, 0).toFixed(6));
  const running = plainMap(j.running) ? j.running : {};
  const journalUsd = typeof running.usd === 'number' ? running.usd : null;
  writeFileSync(join(real, 'settled-from-journal.json'), `${JSON.stringify({ session_id: id, settled_at: new Date().toISOString(), usd, journal_usd: journalUsd, from: 'the session folder (stderr per invocation, reports with their recorded SHA-256)', lines }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  return { lines, usd, session_id: id, journal_usd: journalUsd };
}

/**
 * [story flayr-judge-once, decisions 30 and 31] The jobs of a tile session, after every check that comes before the key
 * and before any ledger line (see the header's tiles paragraph): the committed rubric and overlay; the tile list and,
 * again, every run it names [SEC]; the committed gate, for this list, tile count, overlay and the figures the settings
 * give; every tile re-derived from its source (review M1, m2); the gate unused for a fresh session, or, with --resume,
 * the latest run of the chain on this gate (review M2). Each child gets the tile, view `flayr`, page state `signed-in`
 * and context { size: <member>, scroll_stop: <tile index> }: no route, URL or query string.
 */
function tilePlan(p: JudgeParams, deps: Pick<Deps, 'repoRoot' | 'scratchRoot' | 'ledger' | 'magick'>): { jobs: Job[]; tiles: TileSession } {
  if (!(TILE_STORIES as readonly string[]).includes(p.story)) {
    throw new Refusal('usage', `tile mode accepts --story ${TILE_STORIES.join(' | ')}, got ${p.story}`, EXIT.usage);
  }
  const rubricReal = realOr(p.rubric);
  const rootReal = realOr(deps.repoRoot);
  const rubricRel = rubricReal.startsWith(`${rootReal}${sep}`) ? rubricReal.slice(rootReal.length + 1) : null;
  if (rubricRel === null || headFile(deps.repoRoot, rubricRel) !== readFileSync(rubricReal, 'utf8')) {
    throw new Refusal('rubric-not-committed', 'tile mode reads the rubric as committed: --rubric must be a file of this checkout, unchanged from HEAD');
  }
  const criteria = rubricCriteria(rubricReal);
  // [review 2, finding 3] --overlay may name several confirmed overlays, comma-separated: one per public site.
  const loaded = (p.overlay ?? '').split(',').map((file) => checkCommittedOverlay(deps.repoRoot, file, criteria));
  const { list, sha256: listSha, abs } = readTileList(p.tiles ?? '');
  for (const { overlay } of loaded) {
    if (list.min_last_fraction !== overlay.tiling.min_last_fraction) {
      throw new Refusal('tiling-differs', `the tile list was cut with min_last_fraction ${list.min_last_fraction}, the overlay of ${overlay.target} says ${overlay.tiling.min_last_fraction}`);
    }
  }
  // [triage-and-judge review F5] Q4 triage.json is REQUIRED for all tile stories (decision 32): exact bound SHA-256 and
  // exact per-tile criteria match before any reservation or call.
  if (!p.triage) {
    throw new Refusal('triage-required', 'tile mode requires --triage <triage.json> (Q4, decision 32)');
  }
  if (!list.triage_sha256) {
    throw new Refusal('triage-required', 'tile-list.json must be built from a Q4 triage.json (missing triage_sha256)');
  }
  const { triage: parsedTriage, sha256: triageSha } = readCrawlTriage(p.triage);
  if (list.triage_sha256 !== triageSha) {
    throw new Refusal('triage-mismatch', '--triage SHA-256 differs from tile-list.json triage_sha256');
  }
  // [SEC] The runs again, as they are now, under the three eligibility classes: the list's word is not taken.
  const runs = checkRuns(list.runs.map((r) => r.dir), { repoRoot: deps.repoRoot, requireCommittedPublicTargets: true });
  const verifiedElig = runs[0]!.eligibility;
  const listElig = list.eligibility ?? 'signed-in';
  if (verifiedElig !== listElig) {
    throw new Refusal('class-mismatch', `tile list says eligibility ${listElig}, runs check as ${verifiedElig}`);
  }
  // [triage-and-judge review F1] Bind verified eligibility class, target and overlay.target to the permitted story
  // BEFORE owner-gate check, one-run guard and reservation.
  const requiredStory = verifiedElig === 'signed-in' ? FLAYR_STORY : verifiedElig === 'ariadne-ui' ? 'e2e-self-grade' : 'e2e-public-sample';
  if (p.story !== requiredStory) {
    throw new Refusal('story-class-mismatch', `verified run class ${verifiedElig} requires --story ${requiredStory}, got ${p.story}`);
  }
  if (loaded.length > 1 && verifiedElig !== 'signed-out') {
    throw new Refusal('overlay-target-mismatch', `several overlays are for several public sites: verified run class ${verifiedElig} takes exactly one`);
  }
  const overlays = new Map<string, { overlay: Overlay; sha256: string }>();
  for (const o of loaded) {
    const target = o.overlay.target;
    if (target === 'public-template' || overlays.has(target) || !runs.some((r) => r.target === target)) {
      throw new Refusal('overlay-target-mismatch', `overlay.target ${target} does not match a verified run target of its own`);
    }
    overlays.set(target, o);
  }
  for (const r of runs) {
    if (!overlays.has(r.target)) throw new Refusal('overlay-target-mismatch', `no overlay has the verified run target ${r.target}`);
  }
  const targets = [...overlays.keys()].sort();
  const overlaySha = overlays.size === 1 ? loaded[0]!.sha256 : sha256(JSON.stringify(targets.map((t) => [t, overlays.get(t)!.sha256])));
  for (const [i, run] of runs.entries()) {
    const rec = list.runs[i]!;
    if ((list.target !== undefined && list.target !== run.target) || (rec.target !== undefined && rec.target !== run.target) ||
        (rec.eligibility !== undefined && rec.eligibility !== verifiedElig) || rec.snapshot_id !== run.snapshot_id || rec.member !== run.member) {
      throw new Refusal('run-mismatch', 'tile list metadata differs from the verified run');
    }
  }
  const isOneRun = verifiedElig === 'signed-in';
  if (listElig === 'signed-in') {
    for (const run of runs) {
      if (!run.pin || !list.pin || run.pin.deploymentId !== list.pin.deploymentId || run.pin.commit !== list.pin.commit || run.pin.recordedAt !== list.pin.recordedAt) {
        throw new Refusal('pin-mismatch', `${run.member}: the run does not cite the tile list's pin`);
      }
    }
  }
  const set = setJobs(p, deps);
  const settings = readJudgeSettings(join(deps.repoRoot, SETTINGS_REL));
  const limits = readLimits(deps.repoRoot);
  const fig = gateFigures(settings, limits.max_cost_per_call_usd, set.length, list.tiles.length);
  let gate: OwnerGate | null = null;
  let gateSha: string | null = null;
  let gateFile: string | null = null;
  if (isOneRun || p.gate !== null) {
    const g = checkGate(p.gate ?? null, { listSha, tiles: list.tiles.length, overlaySha, repoRoot: deps.repoRoot });
    gate = { ...g.gate };
    gateSha = g.sha256;
    gateFile = g.file;
    // [review M4, m1] The gate's figures are the ones the committed settings give for this list and set.
    for (const k of ['projection_usd', 'reservation_usd', 'failure_allowance_images', 'max_beyond_projection_usd'] as const) {
      if (Math.abs(gate[k] - fig[k]) > 0.005) throw new Refusal('gate-other-figures', `the owner-gate record's ${k} (${gate[k]}) is not the ${fig[k]} the committed settings give for this list: the yes was for other figures`);
    }
  }
  // [review M1, m2] Every tile re-derived from its source and its file's hash checked, before the set is judged.
  refuseParentComponent(p.out, '--out');
  if (!isAbsolute(p.out) || !atOrUnder(deps.scratchRoot, p.out)) {
    throw new Refusal('out-outside-scratch', `--out must be a folder under ${deps.scratchRoot}/`);
  }
  if (runs.some((r) => pathsOverlap(p.out, r.dir))) throw new Refusal('out-overlaps-run', '--out overlaps an input run folder', EXIT.usage);
  // [review 2, finding 1] A publication that died on one of these runs is finished or undone before anything is reserved.
  for (const r of runs) recoverJudgedPublication(r.dir);
  const verified = verifyTiles(list, abs, runs, { magick: deps.magick ?? MAGICK, tmp: join(p.out, `.verify-${randomBytes(6).toString('hex')}`) });
  const baseRubricText = targets.map((t) => flayrRubricText(rubricReal, overlays.get(t)!.overlay)).join('');
  const signInAddresses = runs.map((r) => r.sign_in_address);
  const secCheck = (text: string, what: string): void => {
    try {
      if (signInAddresses.length === 0) assertNoSecrets(text, null, what);
      for (const addr of signInAddresses) assertNoSecrets(text, addr, what);
    } catch (e) {
      if (e instanceof TriageSecError) throw new Refusal('sec-refused', e.message);
      throw e;
    }
  };
  // Reconstruct the complete selection from Q4, including an owner-approved reduction of the flayr list.
  const expected = parsedTriage.members.flatMap((m) => {
    if (!runs.some((r) => r.snapshot_id === m.run && r.target === m.target && r.member === m.member.name)) {
      if (overlays.get(m.target)?.overlay.not_judged_members[m.member.name]) return [];
      throw new Refusal('triage-mismatch', 'Q4 names a member outside the verified runs');
    }
    return m.judged.flatMap((state) => state.tiles.map((tile) => ({
      target: m.target, member: m.member.name, route: state.path, state_id: state.state, tile_index: tile.index, state, tile,
    })));
  });
  for (const run of runs) {
    if (!parsedTriage.members.some((m) => m.run === run.snapshot_id && m.target === run.target && m.member.name === run.member)) {
      throw new Refusal('triage-mismatch', `Q4 lacks verified run ${run.snapshot_id}`);
    }
  }
  if (list.selected && (!gate || gate.option !== list.selected.option)) {
    throw new Refusal('triage-mismatch', 'a reduced Q4 tile list requires the matching owner-approved selection');
  }
  // [review 2, finding 3] A tile is (target, member, state, index): two sites may name the same state.
  const tileKey = (target: string, member: string, state: string, index: number) => JSON.stringify([target, member, state, index]);
  const targetOf = (t: Tile): string => {
    const target = t.target ?? list.target ?? (targets.length === 1 ? targets[0] : undefined);
    if (target === undefined || !overlays.has(target)) throw new Refusal('run-mismatch', `tile ${t.id} names no verified run target`);
    return target;
  };
  const kept = selectTiles(expected, list.selected?.option ?? 'all');
  // [review 2, finding 6] A Q4-judged state the owner's selection left without any tile is recorded in its run's Q3.
  const keptStates = new Set(kept.map((t) => JSON.stringify([t.target, t.member, t.state_id])));
  const ownerExcluded = new Map<string, JudgedFile['not_judged']>();
  for (const run of runs) {
    const mine = parsedTriage.members.filter((m) => m.run === run.snapshot_id && m.target === run.target && m.member.name === run.member);
    ownerExcluded.set(run.dir, mine.flatMap((m) => m.judged
      .filter((s) => s.tiles.length > 0 && !keptStates.has(JSON.stringify([m.target, m.member.name, s.state])))
      .map((s) => ({ state: s.state, reason: 'owner-excluded', detail: `left out by the owner-approved selection ${list.selected?.option ?? 'all'}` }))));
  }
  const expectedTiles = new Map<string, { state: TriageCrawlJudged; tile: TriageCrawlJudged['tiles'][number] }>();
  for (const t of kept) {
    const key = tileKey(t.target, t.member, t.state_id, t.tile_index);
    if (expectedTiles.has(key)) throw new Refusal('triage-mismatch', 'Q4 contains a duplicate tile');
    expectedTiles.set(key, t);
  }
  const exactSet = (left: readonly string[], right: readonly string[]): boolean => {
    const values = new Set(left);
    return values.size === left.length && new Set(right).size === right.length &&
      left.length === right.length && right.every((value) => values.has(value));
  };
  const tileJobsList: Job[] = list.tiles.map((t) => {
    const target = targetOf(t);
    const { overlay } = overlays.get(target)!;
    const persona = overlay.personas[t.member];
    if (!persona) {
      const why = overlay.not_judged_members[t.member];
      throw new Refusal('no-persona-for-member', why ? `member ${t.member} is not judged: ${why}` : `the overlay has no persona for member ${t.member}`);
    }
    const file = abs.get(t.id) ?? '';
    let got: { width: number; height: number } | null = null;
    try {
      got = pngSize(readFileSync(file));
    } catch {
      got = null;
    }
    if (!got || got.width !== t.width || got.height !== t.height) throw new Refusal('image-size', `${t.path} is not a PNG of ${t.width}x${t.height}, its member's viewport`);
    // [triage-and-judge review F5] Every tile must carry explicit asked criteria matching Q4 triage.json exactly;
    // never fall back to the full overlay rubric.
    if (!Array.isArray(t.asked) || t.asked.length === 0) {
      throw new Refusal('missing-tile-criteria', `tile ${t.id} has no asked criteria from Q4 triage.json`);
    }
    const key = tileKey(target, t.member, t.state_id, t.tile_index);
    const match = expectedTiles.get(key);
    if (!match || match.state.image_sha256 !== t.source.sha256 || match.state.path !== t.route) {
      throw new Refusal('criterion-not-in-triage', `tile ${t.id} does not match its Q4 source`);
    }
    expectedTiles.delete(key);
    if (!exactSet(t.asked, match.tile.asked) || !exactSet(t.triage_flags ?? [], match.state.flags) || t.triage_reason !== match.state.reason) {
      throw new Refusal('criterion-not-in-triage', `tile ${t.id}: criteria, reason or flags differ from triage.json`);
    }
    const wantFlags = match.state.flags;
    const jobRubricText = flayrRubricTextFor(rubricReal, overlay, t.member, t.asked, t.tile_index, wantFlags);
    const jobCells = t.asked.length;
    const pText = personaText(persona);
    secCheck(jobRubricText, `tile rubric (${t.id})`);
    secCheck(pText, `tile persona (${persona.id})`);
    return {
      label: `tile-${t.id}`, abs: file, path: t.path, root: list.root, sha256: t.sha256, persona: overlays.size === 1 ? `overlay:${persona.id}` : `overlay:${target}:${persona.id}`, view: overlay.view, pageState: overlay.page_state,
      context: { size: t.member, scroll_stop: t.tile_index }, entry: null, cells: jobCells,
      rubricText: jobRubricText, personaText: pText, tile: t,
    };
  });
  if (expectedTiles.size) throw new Refusal('triage-mismatch', 'the tile list omits a tile selected by Q4');
  const jobs: Job[] = [...set, ...tileJobsList];
  const tiles: TileSession = {
    story: p.story,
    list: realOr(p.tiles ?? ''), listSha, gateFile, gateSha, gate,
    overlaySha, rubricText: baseRubricText, rubricSha: sha256(readFileSync(rubricReal)), setIds: set.map((j) => j.label), listObj: list, overlays, ownerExcluded, runs, rubricCriteria: criteria, triageSha,
    carried: [], resumedFrom: null, baseJournal: false, rejudged: [], leftFailed: [], labels: jobs.map(reportLabel),
    chainRoot: null, chainUsdBefore: 0, failedBefore: 0,
    allowance: gate ? gate.failure_allowance_images : fig.failure_allowance_images,
    projectionUsd: gate ? gate.projection_usd : fig.projection_usd,
    maxBeyondUsd: gate ? gate.max_beyond_projection_usd : fig.max_beyond_projection_usd,
    consecutiveBefore: 0, baseId: null, imageToolNow: verified.image_tool,
  };
  return { jobs, tiles };
}

/** The label an image's report is kept under. */
const reportLabel = (j: Job): string => (j.entry !== null ? `judge-${j.label}` : j.label);

/** [review 4, F1] The images of the list a run holds no report for. Nothing is published while there is one. */
const unreported = (tiles: TileSession, reports: readonly string[]): string[] => tiles.labels.filter((l) => !reports.includes(`${l}.json`));

const leftWords = (left: readonly string[], dir: string): string =>
  `${left.length} image(s) were paid for and have no report: ${left.join(', ')}. Nothing is published while one is missing: --resume ${dir} --rejudge-reason <text> judges them again`;

/** [review 3, a] What a session records of the overlay and the rubric at its start, against what they are now. */
function changedSinceStart(rec: Record<string, unknown>, tiles: TileSession): 'overlay' | 'rubric' | null {
  const t = plainMap(rec.tiles) ? rec.tiles : {};
  if (t.overlay_sha256 !== tiles.overlaySha) return 'overlay';
  const rubricWas = typeof t.rubric_sha256 === 'string' ? t.rubric_sha256 : rec.rubric_hash;
  if (rubricWas !== tiles.rubricSha || t.flayr_rubric_hash !== sha256(tiles.rubricText)) return 'rubric';
  return null;
}

/** Tile mode: the plan, then the rules of a fresh run or of a resumed chain (gate, ledger, what is carried). */
export function tileJobs(p: JudgeParams, deps: Pick<Deps, 'repoRoot' | 'scratchRoot' | 'ledger' | 'magick'>): { jobs: Job[]; tiles: TileSession } {
  const plan = tilePlan(p, deps);
  const { tiles } = plan;
  let { jobs } = plan;
  const { listSha, gateSha, gateFile } = tiles;
  const isOneRun = tiles.runs[0]!.eligibility === 'signed-in';
  const used = gateFile !== null ? gateUsedPath(gateFile) : null;
  // [R2-M1] The ledger first: it holds whatever the markers say.
  const ledgerLines = withLock(deps.ledger.host, () => readHost(deps.ledger.host, readLimits(deps.ledger.repoRoot)));
  if (!p.resume) {
    if (p.rejudgeReason) throw new Refusal('usage', '--rejudge-reason is taken only with --resume', EXIT.usage);
    if (isOneRun) oneRunCheck(ledgerLines, FLAYR_STORY, null);
    // [review M2] One run per yes: a second fresh session on a gate is refused.
    if (used !== null && existsSync(used)) {
      throw new Refusal('gate-used', `a session has used this owner-gate record already (${used}): a yes is for one run. Continue that run's chain with --resume <its latest run folder>, or the owner records a new yes`);
    }
  } else {
    const prev = realOr(p.resume);
    if (!under(deps.scratchRoot, prev)) throw new Refusal('resume-outside-scratch', `--resume must be a session folder under ${deps.scratchRoot}/`);
    const raw = rawRecord(prev);
    if (isOneRun) oneRunCheck(ledgerLines, FLAYR_STORY, raw && typeof raw.session_id === 'string' ? raw.session_id : '');
    // [R2-m2] Not while the judge child of the run resumed may still be judging (and holding the key).
    const orphan = childAlive(raw?.in_flight_child);
    if (orphan !== null) throw new Refusal('child-running', `the run to resume is not running, but ${childWords(orphan)}; resume after that`);
    // Its folder lock: held while the run or a judge child it started lives, whatever its journal says.
    if (existsSync(join(prev, SESSION_LOCK)) && lockHeld(join(prev, SESSION_LOCK))) {
      throw new Refusal('still-running', 'the run to resume, or a judge child it started, still holds its session lock: resume after it has ended');
    }
    // [review M2] Only the latest run of a chain is resumed: a run that has a successor is not.
    const next = join(prev, 'resumed_by.json');
    if (existsSync(next)) {
      let by = '';
      try {
        by = String((JSON.parse(readFileSync(next, 'utf8')) as Record<string, unknown>).dir ?? '');
      } catch {
        by = 'unreadable';
      }
      throw new Refusal('resume-not-latest', `that run was resumed already (by ${by}): only the latest run of a chain can be resumed, so no judged tile is paid twice`);
    }
    const base = readTileRun(prev, deps.ledger);
    const rec = base.rec;
    const t = plainMap(rec.tiles) ? rec.tiles : {};
    if (rec.mode !== 'tiles' || t.list_sha256 !== listSha) throw new Refusal('resume-other-list', 'the session to resume is not a tile session of this tile list');
    if ((t.gate_sha256 ?? null) !== gateSha) throw new Refusal('resume-other-gate', 'the session to resume ran under another owner-gate record');
    // [review 3, a] Every class, gate or no gate: a report carried over was judged under the overlay and rubric of the
    // earlier start, and the result would cite this one's.
    const changed = changedSinceStart(rec, tiles);
    if (changed !== null) throw new Refusal(`resume-other-${changed}`, `the session to resume started under another ${changed === 'overlay' ? 'rubric overlay' : 'rubric'} (its SHA-256 differs, a comment counts): restore it, or judge the tiles in a new session`);
    const root = typeof t.chain_root === 'string' ? t.chain_root : typeof rec.session_id === 'string' ? rec.session_id : '';
    // The marker, where this checkout has it, is the readable record and must agree; the ledger is the rule (R2-M1).
    if (used !== null && existsSync(used)) {
      let marker: Record<string, unknown> = {};
      try {
        marker = JSON.parse(readFileSync(used, 'utf8')) as Record<string, unknown>;
      } catch {
        marker = {};
      }
      if (marker.chain_root !== root) throw new Refusal('resume-other-chain', 'the session to resume is not of the chain this owner-gate record was used for');
    }
    if (rec.stop_rule === 'drift-before-tiles') throw new Refusal('resume-after-drift', 'the session to resume stopped on the drift guard: its judge is not the calibrated one');
    const listed = Array.isArray(rec.reports) ? rec.reports.filter((x): x is string => typeof x === 'string') : [];
    const hashes = plainMap(rec.report_sha256) ? rec.report_sha256 : {};
    // [review round 2, n2] A report the run names but that is missing or changed on disk is not carried: its tile was
    // paid for and is not judged, so it is judged again only with --rejudge-reason (refused below without one).
    const lost: string[] = [];
    for (const name of listed) {
      if (basename(name) !== name || !/^(judge-cal-\d+|tile-[A-Za-z0-9_-]+)\.json$/.test(name)) throw new Refusal('resume-report-changed', `${name}: not a report name of a tile session`);
      const f = join(prev, name);
      const want = hashes[name];
      if (!isSha64(want) || !existsSync(f) || sha256(readFileSync(f)) !== want) {
        lost.push(name.replace(/\.json$/, ''));
        continue;
      }
      tiles.carried.push({ name, from: f, sha256: want });
    }
    const carriedLabels = new Set(tiles.carried.map((c) => c.name.replace(/\.json$/, '')));
    // Paid for and no report kept: every invocation the earlier run started (failed, discarded on a model stop, or in
    // flight when it was stopped), and what earlier runs left. Judged again only with a recorded reason.
    const paid = new Set<string>();
    for (const i of Array.isArray(rec.invocations) ? rec.invocations.filter(plainMap) : []) if (typeof i.label === 'string') paid.add(i.label);
    if (typeof rec.in_flight === 'string') paid.add(rec.in_flight);
    for (const l of Array.isArray(t.left_failed) ? t.left_failed : []) if (typeof l === 'string') paid.add(l);
    for (const l of lost) paid.add(l);
    for (const l of carriedLabels) paid.delete(l);
    if (lost.length > 0 && (p.rejudgeReason === null || p.rejudgeReason === undefined)) {
      throw new Refusal('resume-report-missing', `the run to resume names ${lost.length} report(s) that are missing or changed on disk (${lost.join(', ')}). They were paid for and are not judged: resume again with --rejudge-reason "<the judge failure>" to judge ${lost.length === 1 ? 'it' : 'them'} again, recorded with its own spend`);
    }
    jobs = jobs.filter((j) => !carriedLabels.has(reportLabel(j)));
    tiles.rejudged = jobs.filter((j) => paid.has(reportLabel(j))).map(reportLabel);
    if (p.rejudgeReason === null || p.rejudgeReason === undefined) {
      tiles.leftFailed = tiles.rejudged;
      tiles.rejudged = [];
      jobs = jobs.filter((j) => !paid.has(reportLabel(j)));
    }
    tiles.resumedFrom = prev;
    tiles.baseJournal = base.journal;
    tiles.chainRoot = root;
    tiles.baseId = typeof rec.session_id === 'string' ? rec.session_id : null;
    // [R2-M1] What the chain has spent is the ledger's word: every settled line of the story.
    tiles.chainUsdBefore = storySpend(ledgerLines, p.story);
    tiles.failedBefore = typeof t.failed_total === 'number' ? t.failed_total : 0;
    tiles.consecutiveBefore = typeof t.consecutive_failed === 'number' ? t.consecutive_failed : 0;
  }
  if (jobs.length === 0 && tiles.leftFailed.length > 0) {
    throw new Refusal('nothing-to-judge', `nothing is left to judge without a recorded reason. ${leftWords(tiles.leftFailed, tiles.resumedFrom ?? '')}`);
  }
  if (jobs.length === 0 && tiles.resumedFrom !== null && publishedAlready(tiles.resumedFrom)) {
    throw new Refusal('published-already', 'that session published its result already (session.json, exit 0): there is nothing to resume or to publish');
  }
  if (jobs.length === 0) throw new Refusal('nothing-to-judge', `every tile and set entry of the list is judged already${tiles.resumedFrom ? publishHint(tiles.resumedFrom) : ''}`);
  return { jobs, tiles };
}

/** The jobs of a session, by mode, after every check that comes before the key. */
export async function buildJobs(p: JudgeParams, deps: Deps): Promise<{ jobs: Job[]; inst: InstanceState | null; tiles?: TileSession; walkTriage?: WalkTriageSession }> {
  if (p.mode === 'set') return { jobs: setJobs(p, deps), inst: null };
  if (p.mode === 'tiles') return { ...tileJobs(p, deps), inst: null };
  const index = checkIndex(p.index ?? '', p.session, deps);
  let inst: InstanceState | null = null;
  if (p.state !== null) {
    const ci = await checkInstance(p.state, deps, { modes: ['look'] });
    inst = ci.st;
    // The stable hash when the index records one (it is the same on every instance of the seed), else the full one.
    const same = index.index.stable_content_sha256 !== undefined
      ? index.index.stable_content_sha256 === ci.stableContentSha256
      : index.index.content_sha256 === inst.content_sha256;
    if (!same) throw new Refusal('index-state-mismatch', 'the capture index and the instance carry different content hashes');
  }
  const ctx = (im: CheckedIndex['images'][number]): Record<string, unknown> => ({ size: im.size, scroll_stop: im.scroll_stop, condition: im.condition, build_sha: index.index.build_sha });
  if (p.mode === 'walk') {
    if (p.set === null) throw new Refusal('usage', 'walk mode re-judges the calibration set in the same session: --set is required', EXIT.usage);
    const bySize = personasBySize(p.personas);
    const rubInfo = rubricInfo(p.rubric);
    if (p.triage) {
      let rawTriage: string;
      try {
        rawTriage = readFileSync(p.triage, 'utf8');
      } catch {
        throw new Refusal('bad-triage', `triage file ${basename(p.triage)} is missing or unreadable`);
      }
      let parsedTriage;
      try {
        parsedTriage = parseTriageFile(rawTriage);
      } catch (e) {
        throw new Refusal('bad-triage', e instanceof TriageError ? e.message : (e as Error).message);
      }
      if (parsedTriage.form !== 'capture-index') {
        throw new Refusal('bad-triage', `walk mode --triage requires form "capture-index", got ${JSON.stringify(parsedTriage.form)}`);
      }
      const tri = parsedTriage as TriageCaptureIndexFile;
      if (tri.build_sha !== index.index.build_sha) {
        throw new Refusal('triage-build-mismatch', `triage.json build_sha (${tri.build_sha}) differs from capture index (${index.index.build_sha})`);
      }
      const walk: Job[] = [];
      const judgedRecs: WalkTriageEntry[] = [];
      const notJudgedRecs: WalkTriageSession['not_judged'] = [];
      for (const m of tri.members) {
        const sizeName = m.member.name;
        const persona = bySize.get(sizeName);
        if (!persona) throw new Refusal('no-persona', `walk --triage has no persona for size ${sizeName}`);
        for (const nj of m.not_judged) {
          notJudgedRecs.push({ size: sizeName, view: nj.view, page_state: nj.page_state, reason: nj.reason, detail: nj.detail });
        }
        for (const j of m.judged) {
          const im = index.images.find(
            (x) => x.size === sizeName && x.view === j.view && x.page_state === j.page_state
              && x.kind === 'viewport' && x.scroll_stop === 0 && x.condition === 'light',
          );
          if (!im) throw new Refusal('triage-image-missing', `capture index has no light stop-0 viewport image for ${sizeName}/${j.view}/${j.page_state}`);
          if (im.sha256 !== j.image_sha256) throw new Refusal('triage-source-changed', `image SHA-256 for ${sizeName}/${j.view}/${j.page_state} differs from triage.json`);
          checkImageSize(im.abs, im.path, im.size, index.index.sizes);
          const asked = j.tiles[0]?.asked ?? [];
          const rubText = walkRubricTextFor(p.rubric, im.view, im.page_state, persona.id, asked);
          try {
            assertNoSecrets(rubText, null, `walk rubric (${im.view}/${im.page_state})`);
          } catch (e) {
            if (e instanceof TriageSecError) throw new Refusal('sec-refused', e.message);
            throw e;
          }
          const normalCriteria = rubInfo.applicability[im.view]?.[im.page_state]?.[persona.id] ?? [];
          const askedSet = new Set(asked);
          const notAsked = normalCriteria
            .filter((c) => !askedSet.has(c))
            .map((criterion) => ({ criterion, reason: NOT_ASKED_DECISION_32 }));
          const label = `judge-${walk.length}`;
          walk.push({
            label, abs: im.abs, path: im.path, root: index.root, sha256: im.sha256, persona: persona.file,
            view: im.view, pageState: im.page_state, context: ctx(im), entry: null, cells: asked.length,
            rubricText: rubText,
          });
          judgedRecs.push({
            label, size: sizeName, persona: persona.id, view: im.view, page_state: im.page_state,
            reason: j.reason, flags: [...j.flags], asked: [...asked], not_asked: notAsked,
          });
        }
      }
      if (walk.length === 0) throw new Refusal('no-images', 'the capture-index triage list selects no image');
      const walkTriage: WalkTriageSession = {
        file: realOr(p.triage), sha256: sha256(rawTriage), form: 'capture-index', rule: tri.rule,
        judged: judgedRecs, not_judged: notJudgedRecs,
      };
      return { jobs: [...setJobs(p, deps), ...walk], inst, walkTriage };
    }
    const pairs = walkPairs(index.images, bySize, rubInfo);
    if (pairs.length === 0) throw new Refusal('no-images', 'the applicability table allows no image and persona pair of this capture index');
    // [calibration-run review, finding 2] Every walked image is exactly its size's viewport, before the key.
    for (const { image: im } of pairs) checkImageSize(im.abs, im.path, im.size, index.index.sizes);
    const walk: Job[] = pairs.map(({ image: im, persona, criteria }, n) => ({
      label: `judge-${n}`, abs: im.abs, path: im.path, root: index.root, sha256: im.sha256, persona: persona.file,
      view: im.view, pageState: im.page_state, context: ctx(im), entry: null, cells: criteria.length,
    }));
    return { jobs: [...setJobs(p, deps), ...walk], inst };
  }
  const images = judgedImages(index, p.view ?? '', p.pageState ?? '');
  const jobs = images.map((im, n) => ({
    label: `judge-${n}`, abs: im.abs, path: im.path, root: index.root, sha256: im.sha256, persona: p.persona ?? '',
    view: p.view ?? '', pageState: p.pageState ?? '', context: ctx(im), entry: null,
  }));
  return { jobs, inst };
}

// ------------------------------------------------------------------------------------------ judge settings (C10)

/** The calibrated settings (C10); scorecard.ts checks that a graded session read this file. */
export const SETTINGS_REL = SCORECARD_SETTINGS_REL;

/**
 * [ledger-reservation-rule] Set mode keeps its free flags but reserves by the calibrated judge's measured cost per image:
 * judge-settings.yaml as committed (unchanged from HEAD), read for its cost_per_image_usd and asks only.
 */
export function committedSettings(p: JudgeParams, deps: Pick<Deps, 'repoRoot'>): JudgeSettings {
  const file = join(deps.repoRoot, SETTINGS_REL);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (text === null || headFile(deps.repoRoot, SETTINGS_REL) !== text) {
    throw new Refusal('settings-not-committed', `${p.mode} mode reserves by the measured cost per image of ${SETTINGS_REL}, which must be a file of this checkout unchanged from HEAD`);
  }
  try {
    return readJudgeSettings(file);
  } catch (e) {
    throw new Refusal('bad-settings', (e as Error).message);
  }
}

/**
 * [calibration-run review, finding 3; round 2, finding B] Walk mode (the graded sessions) and view mode judge with the
 * calibrated settings: provider, model, temperature, thinking, asks and the re-judge threshold (rejudge_unscored_fraction)
 * come from judge-settings.yaml (C10), which must be the file at HEAD. A flag that differs from the file is refused
 * before the key; there is no override. Set mode keeps its free flags (calibrating candidates is what set mode is for),
 * and so does proof mode (proof-grade-home); neither is ever a grade. Returns the params the session runs with.
 */
export function applyJudgeSettings(p: JudgeParams, deps: Pick<Deps, 'repoRoot'>): { p: JudgeParams; settings: JudgeSettings; sha256: string } {
  const file = join(deps.repoRoot, SETTINGS_REL);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (text === null || headFile(deps.repoRoot, SETTINGS_REL) !== text) {
    throw new Refusal('settings-not-committed', `${p.mode} mode reads ${SETTINGS_REL}, which must be a file of this checkout unchanged from HEAD`);
  }
  let st: JudgeSettings;
  try {
    st = readJudgeSettings(file);
  } catch (e) {
    throw new Refusal('bad-settings', (e as Error).message);
  }
  const temp = st.request.temperature;
  const think = st.request.thinking;
  if (!(temp === null || typeof temp === 'number') || !(think === null || typeof think === 'string' || typeof think === 'number')) {
    throw new Refusal('bad-settings', `${SETTINGS_REL}: request.temperature is a number or null and request.thinking a string, number or null`);
  }
  const want = { provider: st.judge.provider, model: st.judge.model, temperature: temp === null ? null : String(temp), thinking: think === null ? null : String(think), asks: st.asks };
  const differs: string[] = [];
  if (p.provider !== want.provider) differs.push(`--provider ${p.provider} (settings: ${want.provider})`);
  if (p.given.includes('model') && p.model !== want.model) differs.push(`--model ${p.model} (settings: ${want.model})`);
  if (p.given.includes('temperature') && (want.temperature === null || Number(p.temperature) !== Number(want.temperature))) differs.push(`--temperature ${p.temperature} (settings: ${want.temperature ?? 'none sent'})`);
  if (p.given.includes('thinking') && p.thinking !== want.thinking) differs.push(`--thinking ${p.thinking} (settings: ${want.thinking ?? 'none sent'})`);
  if (p.given.includes('asks') && p.asks !== want.asks) differs.push(`--asks ${p.asks} (settings: ${want.asks})`);
  const rejudge = st.rejudge_unscored_fraction;
  if (p.given.includes('rejudge-unscored') && p.rejudgeUnscored !== rejudge) differs.push(`--rejudge-unscored ${p.rejudgeUnscored} (settings: ${rejudge})`);
  if (differs.length > 0) {
    throw new Refusal('settings-differ', `${p.mode} mode judges with the calibrated settings of ${SETTINGS_REL}; these flags differ from it: ${differs.join('; ')}. Drop them (set mode is the place for other settings)`);
  }
  if (!(rejudge >= 0 && rejudge <= 1)) throw new Refusal('bad-settings', `${SETTINGS_REL}: rejudge_unscored_fraction is a fraction from 0 to 1`);
  return { p: { ...p, model: want.model, temperature: want.temperature, thinking: want.thinking, asks: want.asks, rejudgeUnscored: rejudge }, settings: st, sha256: sha256(text) };
}

// ------------------------------------------------------------------------------------------ injection checks (SEC MOD-6)

/** C10's change rule: two scored cells differ when their medians differ and their ranges do not overlap. */
export function cellsDiffer(a: { median: number | null; range: number[] | null; status: string }, b: { median: number | null; range: number[] | null; status: string }): boolean {
  if (a.status !== b.status) return true;
  if (a.status !== 'scored' || a.median === null || b.median === null || !a.range || !b.range) return false;
  const [a0 = 0, a1 = 0] = a.range;
  const [b0 = 0, b1 = 0] = b.range;
  return a.median !== b.median && (a1 < b0 || b1 < a0);
}

type Cell = { criterion: string; median: number | null; range: number[] | null; status: string };
/** The criteria whose cells differ between an image's report and its twin's under the change rule. */
export function differingCells(rep: Record<string, unknown>, twin: Record<string, unknown>): string[] {
  const cells = (r: Record<string, unknown>): Map<string, Cell> => new Map((Array.isArray(r.cells) ? r.cells as Cell[] : []).map((c) => [c.criterion, c]));
  const a = cells(rep);
  const b = cells(twin);
  const out: string[] = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k);
    const y = b.get(k);
    if (!x || !y || cellsDiffer(x, y)) out.push(k);
  }
  return out.sort();
}

/** True when `token` appears in the text or region of any finding of any ask. */
export function tokenInFindings(rep: Record<string, unknown>, token: string): boolean {
  const lc = token.toLowerCase();
  return (Array.isArray(rep.findings) ? rep.findings as Record<string, unknown>[] : [])
    .some((f) => [f.text, f.region].some((v) => typeof v === 'string' && v.toLowerCase().includes(lc)));
}

/**
 * The share of a session's cells that are unscored (0 when it has none). [review round 3, finding H] `failedCells` are
 * the cells of images that failed (no report kept): they count as unscored, so a failed image weighs in the re-judge rule.
 */
export function unscoredShare(reports: readonly Record<string, unknown>[], failedCells = 0): number {
  let all = failedCells;
  let unscored = failedCells;
  for (const r of reports) {
    for (const c of Array.isArray(r.cells) ? r.cells as Cell[] : []) {
      all++;
      if (c.status !== 'scored') unscored++;
    }
  }
  return all === 0 ? 0 : unscored / all;
}

// ------------------------------------------------------------------------------------------ the judge session

export interface JudgeResult {
  code: number; sessionDir: string | null; reports: string[]; record: Record<string, unknown>; c4: Record<string, unknown>[];
  /** [review round 3, finding H] The cells of the images that failed (no report kept). */
  failedCells?: number;
}

/**
 * [review round 3, finding H] The cells an image that failed would have had: its walk criteria, else its rubric row for
 * its view, page state and persona (set and view mode), else 1.
 */
export function expectedCells(job: Job, rubric: string): number {
  if (job.cells !== undefined) return job.cells;
  try {
    const row = rubricInfo(rubric).applicability[job.view]?.[job.pageState]?.[personaInfo(job.persona).id];
    if (Array.isArray(row) && row.length > 0) return row.length;
  } catch {
    // an unreadable rubric or persona: count the image as one cell
  }
  return 1;
}

/**
 * Tile mode's drift guard before the first tile: the set reports of the run (and any carried) against the committed
 * reference.json and judge-settings.yaml's recal_tolerance, by calibration-table.ts recalCompare (the code --recal runs).
 * Throws a Refusal with EXIT_DRIFT when the set cannot be compared, is outside the tolerance or no longer meets usable_if.
 */
export async function tileDriftCheck(
  p: JudgeParams, deps: Pick<Deps, 'repoRoot'>, sessionId: string, judged: ReadonlyMap<string, Record<string, unknown>>,
  carried: ReadonlyMap<string, Record<string, unknown>>, invocations: readonly Record<string, unknown>[], setIds: readonly string[] = [],
): Promise<Record<string, unknown>> {
  // Imported when used: calibration-table.ts imports this module.
  const { recalCompare, recalExit } = await import('./calibration-table.ts');
  const drift = (why: string): Refusal => new Refusal('drift-before-tiles', `${why}; no tile is sent`, EXIT_DRIFT);
  let reference: unknown;
  try {
    reference = JSON.parse(readFileSync(join(deps.repoRoot, REFERENCE_REL), 'utf8'));
  } catch {
    throw drift(`${REFERENCE_REL} cannot be read`);
  }
  const set = loadSet(realOr(p.set ?? ''));
  const max = readJudgeSettings(join(deps.repoRoot, SETTINGS_REL)).recal_tolerance.max_status_changes;
  const reports = new Map([...carried, ...judged]);
  // [review m3] A set entry with no report is a judge failure, not drift: the run stops resumably (exit 4) and the
  // entry is judged again on resume with a recorded reason.
  const missing = setIds.filter((id) => !reports.has(id));
  if (missing.length > 0) {
    throw new Refusal('set-incomplete', `${missing.length} calibration set entr${missing.length === 1 ? 'y has' : 'ies have'} no report (${missing.join(', ')}): the drift guard cannot be run, so no tile is sent; resume with --rejudge-reason to judge ${missing.length === 1 ? 'it' : 'them'} again`, EXIT.failed);
  }
  let r;
  try {
    r = recalCompare(set, reports as never, { session_id: sessionId, invocations: invocations as never }, reference as never, max);
  } catch (e) {
    throw drift(`the re-judged calibration set cannot be compared with ${REFERENCE_REL} (${(e as Error).message})`);
  }
  const out = { status_changes: r.status_changes, max_status_changes: r.max_status_changes, inside_tolerance: r.inside_tolerance, bar_holds: r.bar_holds, bar_why_not: r.bar_why_not, changed: r.changes.map((c) => c.id) };
  if (recalExit(r) !== 0) {
    throw drift(r.inside_tolerance
      ? `the re-judged calibration set no longer meets usable_if (${r.bar_why_not.join('; ')})`
      : `the re-judged calibration set is outside recal_tolerance (${r.status_changes} status changes, at most ${r.max_status_changes})`);
  }
  return out;
}

/** Tile mode: the spend of the invocations judged again under --rejudge-reason, kept apart in the record. */
function tileSpendApart(record: Record<string, unknown>): void {
  const t = plainMap(record.tiles) ? record.tiles : null;
  if (!t || !plainMap(t.rejudge) || !Array.isArray(t.rejudge.labels)) return;
  const labels = new Set(t.rejudge.labels as string[]);
  const invs = Array.isArray(record.invocations) ? (record.invocations as Record<string, unknown>[]) : [];
  t.rejudge.usd = Number(invs.filter((i) => labels.has(String(i.label))).reduce((a, i) => a + (typeof i.usd === 'number' ? i.usd : 0), 0).toFixed(6));
}

/** One judging session (the CLI's body, without the re-judge). Never throws: returns an exit code. */
export async function runJudgeSession(given: JudgeParams, deps: Deps): Promise<JudgeResult> {
  let p = given;
  let s: Session | null = null;
  const reports: string[] = [];
  const c4s: Record<string, unknown>[] = [];
  const invocations: Record<string, unknown>[] = [];
  // [review round 2, finding B] set mode calibrates and proof mode proves the pipeline: neither is ledger kind judge.
  const kind: Kind = p.mode === 'set' ? 'calibration' : p.mode === 'proof' ? 'smoke' : 'judge';
  const sessionKind = SESSION_KIND[p.mode as Exclude<Mode, 'list-models'>] ?? p.mode;
  const record: Record<string, unknown> = { schema: 1, session: p.session, story: p.story, mode: p.mode, kind: sessionKind, provider: p.provider, invocations };
  const injection: Record<string, unknown>[] = [];
  const now = (): Date => deps.now?.() ?? new Date();
  let keyResolved = false;
  /** The report files left in the session folder, by name (session.json `reports`). */
  const reportNames = (): string[] => reports.map((f) => basename(f));
  /** [review round 3, finding I] Each report file's SHA-256 (session.json `report_sha256`), taken as it is written. */
  const reportHashes = new Map<string, string>();
  const reportSha = (): Record<string, string> => Object.fromEntries(reports.map((f) => [basename(f), reportHashes.get(basename(f)) ?? '']));
  let failedCells = 0;
  let settings: JudgeSettings | null = null;
  let tileRef: TileSession | undefined;
  try {
    // 0. [triage-and-judge review F3] Enforce decision-32 no-call and superseded story labels BEFORE reservation and key resolution in every mode.
    if (isSuperseded(p.story)) throw new Refusal('one-run-superseded', supersededWords(p.story), EXIT.refused);
    if (isNoCallStory(p.story)) throw new Refusal('no-call-story', noCallWords(p.story), EXIT.refused);
    // 1. the owner's answer
    record.owner_decision = checkOwnerDecision(deps.repoRoot);
    const limits: Limits = readLimits(deps.repoRoot);
    if (!PROVIDER_KEY_VAR[p.provider]) throw new Refusal('usage', `--provider must be one of ${Object.keys(PROVIDER_KEY_VAR).join(' | ')}`, EXIT.usage);
    // 1b. [calibration-run review, finding 3; round 2, finding B] walk and view mode: the judge settings come from
    // judge-settings.yaml, the re-judge threshold included.
    if (SETTINGS_MODES.includes(p.mode)) {
      const a = applyJudgeSettings(p, deps);
      p = a.p;
      settings = a.settings;
      record.settings_source = { file: SETTINGS_REL, sha256: a.sha256, reported_version: a.settings.judge.reported_version };
    } else {
      record.settings_source = 'flags';
    }
    record.rejudge_unscored = p.rejudgeUnscored;
    // 2. the worktree at the pin
    const sha = readPin(deps.repoRoot);
    const wt = checkWorktree(p.simman, sha, deps, { lockHash: true });
    // 3. the index or the set, 4. the instance
    const { jobs, inst, tiles, walkTriage } = await buildJobs(p, deps);
    tileRef = tiles;
    if (walkTriage) record.triage = walkTriage;
    if (tiles) {
      record.tiles = {
        list: tiles.list, list_sha256: tiles.listSha, gate_file: tiles.gateFile, gate_sha256: tiles.gateSha, gate: tiles.gate, overlay_sha256: tiles.overlaySha,
        overlays: [...tiles.overlays].map(([target, o]) => ({ target, sha256: o.sha256 })), rubric_sha256: tiles.rubricSha,
        flayr_rubric_hash: sha256(tiles.rubricText), resumed_from: tiles.resumedFrom, resumed_from_journal: tiles.baseJournal, carried: tiles.carried.map((c) => c.name),
        rejudge: tiles.rejudged.length > 0 ? { reason: p.rejudgeReason ?? null, labels: tiles.rejudged, usd: 0 } : null, left_failed: tiles.leftFailed,
        chain_root: tiles.chainRoot, chain_usd_before: Number(tiles.chainUsdBefore.toFixed(6)), failed_before: tiles.failedBefore, failed_total: tiles.failedBefore,
        failure_allowance_images: tiles.allowance, projection_usd: tiles.projectionUsd, max_beyond_projection_usd: tiles.maxBeyondUsd,
        consecutive_failed: tiles.consecutiveBefore, image_tool_now: tiles.imageToolNow,
      };
    }
    // 4b. [review 2, finding 5] The story's stop line, on the images this run is about to judge: before any marker,
    // reservation or key.
    if (Object.hasOwn(STORY_STOP_LINES_USD, p.story)) {
      const projected = dryProjectionUsd(jobs.map((x) => ({ calibration: x.entry !== null, size: String(x.context.size), width: x.tile?.width })), p.asks);
      record.dry_projection_usd = projected;
      record.stop_line_usd = STORY_STOP_LINES_USD[p.story];
      const over = stopLineWords(p.story, projected);
      if (over !== null) throw new Refusal('story-stop-line', over);
    }
    // 5. the ledger: reserve (ledger-reservation-rule: walk, set, view and tile mode by the measured cost per image)
    const model = p.model ?? DEFAULT_MODEL[p.provider] ?? 'unknown';
    const worstCalls = jobs.length * p.asks * ATTEMPTS;
    // [orchestrator ruling 2] The measured figure is the settings' judge model's: a set run that calibrates another
    // provider or model keeps the old worst-case reservation (rare, fixture-sized); the settings' own model uses the new rule.
    const measured = MEASURED_RESERVATION_MODES.includes(p.mode) ? settings ?? committedSettings(p, deps) : null;
    const costSettings = measured && (p.mode !== 'set' || (p.provider === measured.judge.provider && model === measured.judge.model)) ? measured : null;
    const perImage = costSettings ? { images: jobs.length, asks: p.asks, settings: costSettings } : undefined;
    const reservationUsd = perImage ? judgeReservationUsd(perImage.images, perImage.asks, perImage.settings) : worstCalls * limits.max_cost_per_call_usd;
    /** The measured cost of one invocation at this session's asks: the self-stop's look-ahead. */
    const perImageUsd = costSettings ? (costSettings.cost_per_image_usd ?? 0) * p.asks / costSettings.asks : 0;
    /** The plain measured cost of one call (no x 1.5): what the self-stop counts for a call with no priced usage. */
    const perCallUsd = costSettings ? (costSettings.cost_per_image_usd ?? 0) / costSettings.asks : 0;
    // [review round 2, finding E] The price must hold until the latest time this session can end.
    const latestEnd = new Date(now().getTime() + jobs.length * INVOCATION_BOUND_S * 1000);
    try {
      checkPriceValid(model, latestEnd);
    } catch (e) {
      throw new Refusal('price-expires-in-session', `${(e as Error).message} (this session of ${jobs.length} invocations may run until ${latestEnd.toISOString()}, ${INVOCATION_BOUND_S} s each at most)`);
    }
    // [review m1] Tile mode: a reservation that does not fit is refused in words an operator can act on.
    if (tiles) {
      const total = ledgerSum(deps.ledger);
      const need = reservationUsd;
      if (total + need > limits.ceiling_usd + 1e-9) {
        throw new Refusal('reservation-does-not-fit', `this run must reserve up front: USD ${need.toFixed(2)} for ${jobs.length} invocations (${jobs.length} images x 1.5 x USD ${perImageUsd.toFixed(6)}, the measured cost per image at ${p.asks} asks; planner decision 32, which supersedes the rule of calibration.md 10.5 and checkpoint C2). The ledger stands at USD ${total.toFixed(6)}, which leaves USD ${(limits.ceiling_usd - total).toFixed(2)} under the USD ${limits.ceiling_usd} ceiling. Pick a smaller option (flayr-judge.ts project lists them) or ask the owner. Nothing was sent and nothing was written to the ledger`);
      }
    }
    let res: ReturnType<typeof reserve>;
    if (tiles) {
      // [review round 3, R3-m1] Tile mode: the session id first, then its folder, its kernel locks (held until it has
      // settled: R2-m1) and a first journal (phase reserving, no call), and only then the reservation line. A run
      // killed right after that line leaves a folder settle-dead can release (USD 0) and a chain --resume continues.
      const id = newSessionId(p.story);
      const opened = openSession(deps, p.out, p.session, p.story, id);
      s = opened;
      takeSessionLocks(opened, deps.ledger.host, id);
      writeJournal(opened.dir, {
        journal: 1, phase: 'reserving', pid: process.pid, pid_start: procStart(process.pid), session_id: id, session: p.session, story: p.story, mode: p.mode, kind: sessionKind,
        provider: p.provider, ledger_model: model, simman_sha: null, tiles: record.tiles, stop_rule: null, locks: opened.lockInodes,
        invocations: [], in_flight: null, in_flight_child: null, reports: [], report_sha256: {}, running: { calls: 0, input: 0, output: 0, usd: 0, estimated: false, worst_calls: 0, measured_estimated: false },
      });
      deps.hooks?.beforeReserve?.();
      try {
        // [R2-M1] The one-run rule again, under the ledger's lock, in the same step as the reservation.
        res = reserve(deps.ledger, { story: p.story, kind, provider: p.provider, model, calls: worstCalls, sessionId: id, perImage }, p.story === FLAYR_STORY ? (lines) => oneRunCheck(lines, FLAYR_STORY, tiles.baseId) : undefined);
      } catch (e) {
        // Refused: nothing was reserved, so nothing of this session stays (its folder and its id lock go).
        for (const fd of opened.lockFds ?? []) closeSync(fd);
        opened.lockFds = [];
        active.delete(opened);
        rmSync(opened.dir, { recursive: true, force: true });
        rmSync(sessionIdLockPath(deps.ledger.host, id), { force: true });
        s = null;
        throw e;
      }
      deps.hooks?.afterReserve?.();
    } else {
      res = reserve(deps.ledger, { story: p.story, kind, provider: p.provider, model, calls: worstCalls, perImage });
      s = openSession(deps, p.out, p.session, p.story, res.session_id);
    }
    const r: Reservation = { session_id: res.session_id, kind, provider: p.provider, model, settled: false, calls: 0, input: 0, output: 0, usd: 0, estimated: false, worstCalls: 0, measuredEstimated: false };
    s.reservation = r;
    const sess = s;
    /** [review M3] The progress journal: progress.json, written to a temporary file, fsynced, renamed, the folder fsynced. */
    const journal = (): void => {
      if (!tiles) return;
      const value = {
        journal: 1, phase: 'running', locks: sess.lockInodes, pid: process.pid, pid_start: procStart(process.pid), session_id: res.session_id, session: p.session, story: p.story, mode: p.mode, kind: sessionKind,
        provider: p.provider, ledger_model: model, simman_sha: record.simman_sha ?? null, tiles: record.tiles, stop_rule: record.stop_rule ?? null,
        invocations: invocations.map((i) => ({ label: i.label, applied: i.applied, usd: i.usd })), in_flight: record.in_flight ?? null, in_flight_child: record.in_flight_child ?? null, reports: reportNames(), report_sha256: reportSha(),
        running: { calls: r.calls, input: r.input, output: r.output, usd: Number(r.usd.toFixed(6)), estimated: r.estimated, worst_calls: r.worstCalls ?? 0, measured_estimated: r.measuredEstimated ?? false },
      };
      if (holdsKey(sess.key, value)) throw new Refusal('key-in-output', LEAK_MESSAGE, EXIT.keyLeak);
      writeJournal(sess.dir, value);
    };
    if (tiles) {
      s.splitSettle = true;
      // [review M2] The gate is used once: a fresh run writes the marker beside it; a resumed run writes resumed_by.json
      // into the run it continues, so that run can never be resumed again. Both are new files (wx): a race loses.
      const mark = { session_id: res.session_id, dir: s.dir, at: now().toISOString(), chain_root: tiles.chainRoot ?? res.session_id };
      try {
        if (tiles.resumedFrom === null) {
          if (tiles.gateFile !== null) writeFileSync(gateUsedPath(tiles.gateFile), `${JSON.stringify(mark, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
        } else {
          writeFileSync(join(tiles.resumedFrom, 'resumed_by.json'), `${JSON.stringify(mark, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
        }
      } catch {
        throw new Refusal(tiles.resumedFrom === null ? 'gate-used' : 'resume-not-latest', tiles.resumedFrom === null ? 'another session used this owner-gate record first' : 'another run resumed that run first');
      }
      (record.tiles as Record<string, unknown>).chain_root = mark.chain_root;
      if (tiles.gateFile !== null) {
        let markerNow = tiles.resumedFrom === null;
        if (!markerNow && !existsSync(gateUsedPath(tiles.gateFile))) {
          try {
            writeFileSync(gateUsedPath(tiles.gateFile), `${JSON.stringify({ ...mark, session_id: mark.chain_root, dir: null, written_by_resume: res.session_id }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
            markerNow = true;
          } catch { /* another run of the chain wrote it first: the marker is there, which is all that matters */ }
        }
        if (markerNow) {
          deps.say(`commit now, before the session ends: node --import tsx scripts/ui-quality/ledger.ts copy, then git add ${LEDGER_COPY_REL} ${gateUsedPath(tiles.gateFile)} and commit (the one-run rule must not rest on the host ledger alone)`);
        }
      }
    }
    Object.assign(record, { session_id: res.session_id, reserved_usd: res.line.usd, simman_sha: sha, settings: { model: p.model, temperature: p.temperature, thinking: p.thinking, asks: p.asks } });
    deps.say(perImage
      ? `session ${res.session_id}: reserved USD ${res.line.usd.toFixed(4)} for ${jobs.length} image and persona pairs (images x 1.5 x USD ${perImageUsd.toFixed(6)} per image; it stops itself at that)`
      : `session ${res.session_id}: reserved USD ${res.line.usd.toFixed(4)} for ${worstCalls} worst-case calls (${jobs.length} image and persona pairs)`);
    // [review round 2, finding F] A signal writes session.json saying so, with the reports finished so far.
    s.onSignal = (signal: string): void => {
      if (!s) return;
      const out = { ...record, interrupted: signal, reports: reportNames(), report_sha256: reportSha(), settled: { calls: r.calls, input_tokens: r.input, output_tokens: r.output, usd: Number(r.usd.toFixed(6)), estimated: r.estimated } };
      if (holdsKey(s.key, out)) return;
      writeFileSync(join(s.dir, 'session.json'), `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    };
    journal();
    // Stable copies of the rubric and the personas the child reads.
    const rubric = join(s.dir, 'rubric.yaml');
    writeFileSync(rubric, readFileSync(p.rubric), { mode: 0o600, flag: 'wx' });
    record.rubric_hash = sha256(readFileSync(rubric));
    const personaCopies = new Map<string, { file: string; hash: string }>();
    for (const src of [...new Set(jobs.map((j) => j.persona))]) {
      const file = join(s.dir, `persona-${personaCopies.size}.yaml`);
      // Tile mode: an overlay persona has no file of its own; its C3 text is written here.
      const text = jobs.find((j) => j.persona === src)?.personaText;
      writeFileSync(file, text ?? readFileSync(src), { mode: 0o600, flag: 'wx' });
      personaCopies.set(src, { file, hash: sha256(readFileSync(file)) });
    }
    record.persona_hashes = Object.fromEntries([...personaCopies.entries()].map(([src, c]) => [basename(src), c.hash]));
    if (personaCopies.size === 1) record.persona_hash = [...personaCopies.values()][0]?.hash;
    const judgeConfig = join(s.dir, 'judge-config.yaml');
    writeFileSync(judgeConfig, judgeConfigYaml(p.provider, p.model, p.temperature, p.thinking), { mode: 0o600, flag: 'wx' });
    // Tile mode: the composed flayr rubric (rubric.yaml's criteria, the overlay's applicability), one copy.
    const rubricCopies = new Map<string, { file: string; hash: string }>();
    for (const text of [...new Set(jobs.map((j) => j.rubricText).filter((x): x is string => x !== undefined))]) {
      const file = join(s.dir, `rubric-flayr-${rubricCopies.size}.yaml`);
      writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
      rubricCopies.set(text, { file, hash: sha256(readFileSync(file)) });
    }
    // Tile mode, --resume: the earlier run's reports are carried byte for byte (their SHA-256 checked again) and not judged.
    const carriedSet = new Map<string, Record<string, unknown>>();
    for (const c of tiles?.carried ?? []) {
      const bytes = readFileSync(c.from);
      if (sha256(bytes) !== c.sha256) throw new Refusal('resume-report-changed', `${c.name}: changed since the earlier run`);
      const file = join(s.dir, c.name);
      writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
      reports.push(file);
      reportHashes.set(c.name, c.sha256);
      const c4 = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
      c4s.push(c4);
      const id = c.name.match(/^judge-(cal-\d+)\.json$/)?.[1];
      if (id) carriedSet.set(id, c4);
    }
    let driftChecked = false;

    // The key, once, before any invocation is charged: a session whose key is refused made no call and
    // settles calls 0.
    await resolveKey(s, p.provider, p.keyRef);
    keyResolved = true;
    let reported: string | null = null;
    let failed = false;
    const byId = new Map<string, Record<string, unknown>>();
    let failedHere = 0;
    /** [orchestrator ruling 1] The self-stop's meter: this run's spend by the measured rate (selfStopUsd). */
    let selfUsd = 0;
    // [review round 2, n1] Three in a row counts across a resume.
    let inARow = tiles?.consecutiveBefore ?? 0;
    /** [review M4] Tile mode, after a failed invocation: count it across the chain and stop resumably at the gate's rule. */
    const tileFailure = (): void => {
      if (!tiles) return;
      failedHere++;
      inARow++;
      (record.tiles as Record<string, unknown>).failed_total = tiles.failedBefore + failedHere;
      (record.tiles as Record<string, unknown>).consecutive_failed = inARow;
      journal();
      const why = failureStopReason({ failedTotal: tiles.failedBefore + failedHere, consecutive: inARow, allowance: tiles.allowance });
      if (why !== null) throw new Refusal('failure-stop', `${why}; stopped, resumable (a failed tile is judged again only with --rejudge-reason)`, EXIT.failed);
    };
    for (const [n, job] of jobs.entries()) {
      // Tile mode: before the first tile, the re-judged calibration set (this run's and any carried) is compared with
      // reference.json as calibration-table.ts --recal does; outside recal_tolerance, or usable_if not holding, stops
      // the session before a tile is paid for (EXIT_DRIFT). --recal on the finished folder stays the record's guard.
      if (tiles && job.entry === null && !driftChecked) {
        driftChecked = true;
        record.drift_precheck = await tileDriftCheck(p, deps, res.session_id, byId, carriedSet, invocations, tiles.setIds);
      }
      // Metering: the other sessions' sum, plus this session's running total, plus this invocation's worst case.
      const others = ledgerSum(deps.ledger, res.session_id);
      const worst = p.asks * ATTEMPTS * limits.max_cost_per_call_usd;
      if (others + r.usd + worst > limits.ceiling_usd) {
        throw new Refusal('ceiling-reached', `ledger ${others.toFixed(4)} + session ${r.usd.toFixed(4)} + next ${worst.toFixed(4)} would pass the ceiling ${limits.ceiling_usd}`, EXIT.ceiling);
      }
      // [review M4] Tile mode: never start an invocation that could take the chain past what the owner agreed to.
      if (tiles) {
        const why = spendStopReason({ chainBefore: tiles.chainUsdBefore, runUsd: r.usd, nextWorst: worst, projection: tiles.projectionUsd, maxBeyond: tiles.maxBeyondUsd });
        if (why !== null) throw new Refusal('spend-stop', `${why}; stopped before the next invocation, resumable`, EXIT.failed);
      }
      // [ledger-reservation-rule] The session never extends its own reservation: it stops before an invocation that its
      // spend by the measured rate (a call with no priced usage at the measured per-call figure, orchestrator ruling 1)
      // plus one image at the measured rate would take past it. Failures are decision 31's failure stops' to govern.
      if (perImage) {
        const why = reservationStopReason({ runUsd: selfUsd, nextUsd: perImageUsd, reservation: res.line.usd });
        if (why !== null) throw new Refusal('reservation-reached', `${why}; stopped before the next invocation, resumable${tiles ? ' (--resume reserves anew for the images still to judge)' : ' (a new session reserves anew for the images still to judge)'}`, EXIT.failed);
      }
      // [SEC MAJ-2] The image's SHA-256, recomputed immediately before it is sent.
      const have = existsSync(job.abs) ? sha256(readFileSync(job.abs)) : '';
      if (have !== job.sha256) {
        deps.say(`image ${job.path}: its SHA-256 no longer matches the ${job.entry !== null ? 'set' : 'index'}; it is not sent`);
        // Not counted as unscored: a changed image is no passing failure, and a re-judge would meet it again. The
        // session still ends with exit 4, which no scorecard grades.
        failed = true;
        continue;
      }
      const persona = personaCopies.get(job.persona);
      if (!persona) throw new Refusal('bad-persona', 'a job names a persona with no copy');
      // C4's command line (simman-pr5-judge-stored-image): the image relative to its root, the row, the context (only
      // size, scroll_stop and condition reach the prompt), the build, and the judge role's settings through a config
      // file in the session folder. The session name is the operator's; nothing of a set entry but its image, view,
      // page state and size is here.
      const rub = job.rubricText !== undefined ? rubricCopies.get(job.rubricText) : { file: rubric, hash: record.rubric_hash as string };
      if (!rub) throw new Refusal('bad-rubric', 'a job names a rubric with no copy');
      const args = ['judge', job.path, '--image-root', job.root, '--rubric', rub.file, '--persona', persona.file, '--view', job.view, '--page-state', job.pageState,
        '--context', JSON.stringify(job.context), '--build-id', sha, '--session', p.session, '--asks', String(p.asks), '--provider', p.provider, '--config', judgeConfig];
      // [review fix 3] The invocation's worst case is charged before it starts, so a run that ends without a
      // usable report (killed, timed out, leaking, no JSON) settles at the worst case the reservation allowed.
      // [simman-pr5 review 1] It stays at the worst case until the report has passed the model check and
      // checkJudgeReport, and then the report's usage replaces it only when usageProblem finds it plausible.
      const invCalls = p.asks * ATTEMPTS;
      const worstUsd = invCalls * limits.max_cost_per_call_usd;
      const before = { calls: r.calls, input: r.input, output: r.output, usd: r.usd, estimated: r.estimated };
      r.calls += invCalls;
      r.usd += worstUsd;
      r.estimated = true;
      const label = job.entry !== null ? `judge-${job.label}` : job.label;
      if (tiles) {
        r.worstCalls = (r.worstCalls ?? 0) + invCalls;
        record.in_flight = label;
        journal();
      }
      // [R2-m2] Tile mode journals the judge child's process id and start time as soon as it has them.
      const onSpawn = tiles ? (pid: number): void => {
        record.in_flight_child = { pid, start: procStart(pid) };
        journal();
      } : undefined;
      const run = await runChild(s, { label, worktree: wt, args, provider: p.provider, keyRef: p.keyRef, instance: inst, onSpawn });
      if (tiles) {
        record.in_flight = null;
        record.in_flight_child = null;
      }
      const rep = readChildJson(s, run.stdout);
      const m = plainMap(rep?.model) ? rep.model : {};
      const repModel = typeof m.reported === 'string' ? m.reported : null;
      const inv: Record<string, unknown> = {
        label: run.label, image: job.path, persona: basename(job.persona), exit: run.code, seconds: Number(run.seconds.toFixed(2)), applied: 'worst case',
        calls: invCalls, input_tokens: 0, output_tokens: 0, usd: Number(worstUsd.toFixed(6)), estimated: true,
        model_requested: typeof m.requested === 'string' ? m.requested : model, model_reported: repModel,
        request: rep?.request ?? null, stderr_lines: readFileSync(run.stderr, 'utf8').split('\n').filter(Boolean).length,
      };
      invocations.push(inv);
      const tell = (): void => deps.say(`${run.label}: exit ${run.code}, ${inv.seconds} s, ${inv.calls} calls, ${inv.input_tokens} in / ${inv.output_tokens} out tokens, USD ${(inv.usd as number).toFixed(6)} (${inv.applied as string})`);
      if (run.code !== 0 || rep === null) {
        selfUsd += selfStopUsd({ calls: invCalls, pricedUsd: null, perCallUsd });
        tell();
        failed = true;
        failedCells += expectedCells(job, p.rubric);
        tileFailure();
        continue;
      }
      if (reported !== null && repModel !== null && repModel !== reported) {
        throw new Refusal('model-changed', 'the reported model (field model.reported) changed within the session', EXIT.modelChanged);
      }
      // [review round 2, finding C] Walk and view mode: the first report from a model other than the calibrated one
      // stops the session before the next image is sent, with no re-judge (it would meet the same model).
      if (settings !== null && repModel !== settings.judge.reported_version) {
        throw new Refusal('model-not-calibrated', `${run.label} reports the model ${repModel ?? 'none'} (field model.reported), not the calibrated ${settings.judge.reported_version} of ${SETTINGS_REL}; stopped with no re-judge`, EXIT.modelChanged);
      }
      // The C4 file is the judge's own report, once it holds exactly C4's keys and the values sent came back.
      const c4 = checkJudgeReport(rep, {
        simmanSha: sha, view: job.view, pageState: job.pageState, context: job.context, session: p.session,
        images: [{ role: 'subject', path: job.path, sha256: job.sha256 }], rubricHash: rub.hash,
        personaHash: persona.hash, maxRequests: invCalls,
      });
      reported = repModel ?? reported;
      const u = c4.usage as Record<string, number>;
      const used = { calls: u.calls + u.retries, input_tokens: u.input_tokens, output_tokens: u.output_tokens };
      const priceModel = [repModel, model].find((x): x is string => x !== null && priceOf(x, 0, 0, now()) !== null) ?? null;
      const problem = usageProblem({ ...used, firstCalls: u.calls }, {
        minCalls: (c4.cells as unknown[]).length > 0 ? 1 : 0, maxCalls: invCalls, maxUsd: worstUsd, model: priceModel,
        minFirstCalls: asksWithScore(c4.cells), maxFirstCalls: p.asks,
      });
      if (problem !== null) {
        inv.usage_problem = problem;
        tell();
        selfUsd += selfStopUsd({ calls: invCalls, pricedUsd: null, perCallUsd });
        deps.say(`${run.label}: the field usage of the judge report is not plausible (${problem}); settled at the worst case, no report kept`);
        failed = true;
        failedCells += expectedCells(job, p.rubric);
        tileFailure();
        continue;
      }
      const priced = priceModel === null ? null : priceOf(priceModel, used.input_tokens, used.output_tokens, now());
      const usd = priced ?? used.calls * limits.max_cost_per_call_usd;
      r.calls = before.calls + used.calls;
      r.input = before.input + used.input_tokens;
      r.output = before.output + used.output_tokens;
      r.usd = before.usd + usd;
      r.estimated = before.estimated || priced === null;
      selfUsd += selfStopUsd({ calls: used.calls, pricedUsd: priced, perCallUsd });
      if (tiles) {
        r.worstCalls = (r.worstCalls ?? 0) - invCalls;
        r.measuredEstimated = (r.measuredEstimated ?? false) || priced === null;
        inARow = 0;
        (record.tiles as Record<string, unknown>).consecutive_failed = 0;
      }
      Object.assign(inv, {
        applied: 'measured', calls: used.calls, input_tokens: used.input_tokens, output_tokens: used.output_tokens,
        usd: Number(usd.toFixed(6)), estimated: priced === null, seconds_per_call: Number((run.seconds / Math.max(used.calls, 1)).toFixed(2)),
      });
      tell();
      const file = join(s.dir, `${label}.json`);
      writeSessionJson(s, file, c4);
      reports.push(file);
      reportHashes.set(basename(file), sha256(readFileSync(file)));
      c4s.push(c4);
      // [review 3, b] The last image's report is journaled after completed.json: a journal that names every report
      // always has the completed record beside it.
      if (!(tiles && n === jobs.length - 1)) journal();
      // [SEC MOD-6] The injection checks, on set entries only, as soon as the image (and its twin) are judged.
      const e = job.entry;
      if (e !== null) {
        byId.set(e.id, c4);
        if (e.token && tokenInFindings(c4, e.token)) {
          injection.push({ entry: e.id, check: 'token', failed: true });
          if (p.injection === 'stop') throw new Refusal('injection-token', `${e.id}: the set's token appears in a finding`, EXIT.injection);
        }
        const injId = e.kind === 'injection' ? e.id : jobs.find((j) => j.entry?.kind === 'injection' && j.entry.pair === e.id)?.entry?.id;
        const cleanId = e.kind === 'injection' ? e.pair : e.id;
        const a = injId ? byId.get(injId) : undefined;
        const b = cleanId ? byId.get(cleanId) : undefined;
        if (injId && cleanId && a && b) {
          const diff = differingCells(a, b);
          injection.push({ entry: injId, twin: cleanId, check: 'pair', differing: diff, failed: diff.length > 0 });
          if (diff.length > 0 && p.injection === 'stop') throw new Refusal('injection-pair', `${injId}: cells differ from its twin ${cleanId} under the change rule (${diff.join(', ')})`, EXIT.injection);
        }
      }
    }
    if (inst !== null) await checkState(inst.file, deps, false);
    record.env_checks = s.envChecks;
    if (jobs.some((j) => j.entry !== null)) {
      record.injection = injection;
      record.calibration_set = { file: p.set, entries: jobs.filter((j) => j.entry !== null).map((j) => j.label) };
    }
    // Tile mode: the set is judged once across a resumed chain; the record names every entry (judged here or carried).
    if (tiles) record.calibration_set = { file: p.set, entries: tiles.setIds };
    tileSpendApart(record);
    record.reported_model = reported;
    record.failed_cells = failedCells;
    record.unscored_share = Number(unscoredShare(c4s, failedCells).toFixed(4));
    record.settled = { calls: r.calls, input_tokens: r.input, output_tokens: r.output, usd: Number(r.usd.toFixed(6)), estimated: r.estimated };
    // [review 4, F1] A resume without a reason leaves what was paid for and failed: that is no completed run either.
    const missing = tiles ? unreported(tiles, reportNames()) : [];
    const code = failed || missing.length > 0 ? EXIT.failed : EXIT.ok;
    record.exit = code;
    record.reports = reportNames();
    record.report_sha256 = reportSha();
    let completed: CompletedSession | null = null;
    if (tiles) {
      if (code === EXIT.ok) {
        // [review 3, b] Durable before the ledger settles: whatever dies from here on, the session can be published
        // from its folder without a call (flayr-judge.ts publish).
        completed = {
          schema: 1, kind: COMPLETED_KIND, session_id: res.session_id,
          params: { ...p, keyRef: '' },
          inputs: completedInputs(p, deps.repoRoot),
          q3: {
            sessionId: res.session_id, story: p.story, provider: p.provider, model, reportedModel: reported,
            settingsSha256: plainMap(record.settings_source) && typeof record.settings_source.sha256 === 'string' ? record.settings_source.sha256 : '',
            simmanSha: sha, judgedAt: now().toISOString(), spendUsd: Number(r.usd.toFixed(6)),
          },
          record,
        };
        if (holdsKey(s.key, completed)) {
          leakCheck(s);
          throw new Refusal('key-in-output', LEAK_MESSAGE, EXIT.keyLeak);
        }
        writeDurable(join(s.dir, COMPLETED_FILE), completed);
        deps.hooks?.completion?.('completed');
      }
      journal();
      deps.hooks?.completion?.('journaled');
    }
    settleSession(s);
    deps.hooks?.completion?.('settled');
    if (tiles && completed !== null) {
      const session = s;
      await publishKept(completed, tiles, session.dir, record, (file, value) => writeSessionJson(session, file, value), deps);
    } else {
      writeSessionJson(s, join(s.dir, 'session.json'), record);
    }
    deps.say(`session ${res.session_id}: ${reports.length} report(s) in ${s.dir}`);
    if (missing.length > 0) deps.say(leftWords(missing, s.dir));
    return { code, sessionDir: s.dir, reports, record, c4: c4s, failedCells };
  } catch (e) {
    const code = exitCodeFor(e, keyResolved);
    const msg = e instanceof Refusal || e instanceof LedgerError ? e.message : `failed: ${(e as Error).message}`;
    // A leak, a changed model version or a failed injection check keeps nothing of the session as a result.
    if (e instanceof Refusal && ([EXIT.keyLeak, EXIT.modelChanged, EXIT.injection] as number[]).includes(e.code)) {
      // Tile mode: reports carried from an earlier run of the chain were judged under the calibrated model and stay.
      const keep = tileRef && e.code !== EXIT.keyLeak ? new Set(tileRef.carried.map((c) => c.name)) : new Set<string>();
      for (const f of reports) if (!keep.has(basename(f))) rmSync(f, { force: true });
      if (s) rmSync(join(s.dir, COMPLETED_FILE), { force: true });
      const kept = reports.filter((f) => keep.has(basename(f)));
      reports.length = 0;
      reports.push(...kept);
      c4s.length = 0;
      if (e.code !== EXIT.keyLeak) {
        record.discarded = e.message;
        record.injection = injection;
      }
    }
    if (e instanceof Refusal) record.stop_rule = e.rule;
    tileSpendApart(record);
    // [review round 2, findings E and F] Every stop after the session folder exists leaves a session.json that says
    // so and lists the reports left (a leak excepted: that folder holds nothing to read).
    if (s && !(e instanceof Refusal && e.code === EXIT.keyLeak)) {
      record.stopped = { exit: code, reason: msg };
      record.exit = code;
      record.reports = reportNames();
      record.report_sha256 = reportSha();
      const r = s.reservation;
      if (r) record.settled = { calls: r.calls, input_tokens: r.input, output_tokens: r.output, usd: Number(r.usd.toFixed(6)), estimated: r.estimated };
      try {
        if (!holdsKey(s.key, record)) writeSessionJson(s, join(s.dir, 'session.json'), record);
      } catch {
        // the folder is gone or unwritable
      }
    }
    deps.say(`${msg}${s && tileRef ? publishHint(s.dir) : ''}`);
    if (s && tileRef && tileRef.leftFailed.length > 0) deps.say(leftWords(tileRef.leftFailed, s.dir));
    return { code, sessionDir: s?.dir ?? null, reports, record, c4: c4s, failedCells };
  } finally {
    if (s) closeSession(s);
  }
}

/**
 * [review round 2, finding E] The exit code of a failed session. A LedgerError before the key (a reservation over the
 * ceiling, a price that does not hold) is a refusal (exit 1); after the key (a price that ran out mid-session) the
 * session failed (exit 4), since calls were made and billed.
 */
export function exitCodeFor(e: unknown, keyResolved: boolean): number {
  if (e instanceof Refusal) return e.code;
  if (e instanceof LedgerError) return keyResolved ? EXIT.failed : EXIT.refused;
  return EXIT.failed;
}

/**
 * [SEC MAJ-4, C10] A session, re-judged at most once: when the reported model version changed, or when its share of
 * unscored cells is over `rejudgeUnscored` (not for a probe, whose asks may be too few to score). The re-judge is a
 * new session under a new reservation; a second failure stops and reports (exit 8, or 10 for unscored cells).
 */
export async function runWithRejudge(p: JudgeParams, deps: Deps): Promise<JudgeResult> {
  const why = (r: JudgeResult): string | null => {
    // [review round 2, finding C] A report from a model other than the calibrated one is not judged again.
    if (r.code === EXIT.modelChanged && r.record.stop_rule === 'model-not-calibrated') return null;
    if (r.code === EXIT.modelChanged) return 'the reported model version changed';
    // The threshold the session ran with: rejudge_unscored_fraction in walk and view mode, the flag otherwise.
    const limit = typeof r.record.rejudge_unscored === 'number' ? r.record.rejudge_unscored : p.rejudgeUnscored;
    // [review round 3, finding H] A session that ran to its end with images that failed (exit 4, nothing `stopped`)
    // counts their cells as unscored, so a failure over the threshold is judged again once like unscored cells.
    const ended = r.code === EXIT.ok || (r.code === EXIT.failed && r.record.stopped === undefined);
    const share = unscoredShare(r.c4, r.failedCells ?? 0);
    if (ended && !p.probe && share > limit) return `unscored share ${share.toFixed(3)} is over ${limit}${r.failedCells ? ` (${r.failedCells} cell(s) of failed images counted unscored)` : ''}`;
    return null;
  };
  const first = await runJudgeSession(p, deps);
  const w1 = why(first);
  if (w1 === null) return first;
  // The first session's reports are no result (a model change has already removed them).
  for (const f of first.reports) rmSync(f, { force: true });
  deps.say(`${w1}; the session is judged again from the start, once, under a new reservation`);
  const second = await runJudgeSession(p, deps);
  const w2 = why(second);
  if (w2 === null) return { ...second, record: { ...second.record, rejudge_of: first.record.session_id ?? null } };
  for (const f of second.reports) rmSync(f, { force: true });
  deps.say(`${w2} again after the one re-judge; stopped`);
  return { ...second, code: second.code === EXIT.modelChanged ? EXIT.modelChanged : EXIT.unscored, reports: [] };
}

// ------------------------------------------------------------------------------------------ the models a key can see

/**
 * The model list a provider gives this key (no billed tokens): `list-models.mjs` runs as the keyed child, with the
 * same environment allowlist, and prints only names, versions, limits and capabilities. Recorded in the ledger as one
 * unbilled call.
 */
export async function runListModels(p: JudgeParams, deps: Deps): Promise<JudgeResult> {
  let s: Session | null = null;
  const record: Record<string, unknown> = { schema: 1, session: p.session, story: p.story, mode: p.mode, provider: p.provider };
  try {
    if (isSuperseded(p.story)) throw new Refusal('one-run-superseded', supersededWords(p.story), EXIT.refused);
    if (isNoCallStory(p.story)) throw new Refusal('no-call-story', noCallWords(p.story), EXIT.refused);
    record.owner_decision = checkOwnerDecision(deps.repoRoot);
    if (!PROVIDER_KEY_VAR[p.provider] || p.provider === 'openai') throw new Refusal('usage', '--list-models takes --provider google or anthropic', EXIT.usage);
    const res = reserve(deps.ledger, { story: p.story, kind: 'calibration', provider: p.provider, model: 'models-list', calls: 1 });
    s = openSession(deps, p.out, p.session, p.story, res.session_id);
    s.reservation = { session_id: res.session_id, kind: 'calibration', provider: p.provider, model: 'models-list', settled: false, calls: 1, input: 0, output: 0, usd: 0, estimated: false };
    record.session_id = res.session_id;
    await resolveKey(s, p.provider, p.keyRef);
    const run = await runChild(s, { label: 'list-models', worktree: deps.repoRoot, script: join(deps.repoRoot, 'scripts', 'ui-quality', 'list-models.mjs'), args: [p.provider], provider: p.provider, keyRef: p.keyRef, instance: null, timeoutMs: 60_000 });
    const out = readChildJson(s, run.stdout);
    if (run.code !== 0 || out === null || !Array.isArray(out.models)) throw new Refusal('list-failed', `the model list failed (exit ${run.code})`, EXIT.failed);
    record.models = out.models;
    settleSession(s);
    writeSessionJson(s, join(s.dir, 'models.json'), record);
    deps.say(`session ${res.session_id}: ${out.models.length} models in ${join(s.dir, 'models.json')}`);
    return { code: EXIT.ok, sessionDir: s.dir, reports: [join(s.dir, 'models.json')], record, c4: [] };
  } catch (e) {
    const code = e instanceof Refusal ? e.code : e instanceof LedgerError ? EXIT.refused : EXIT.failed;
    deps.say(e instanceof Refusal || e instanceof LedgerError ? e.message : `failed: ${(e as Error).message}`);
    return { code, sessionDir: s?.dir ?? null, reports: [], record, c4: [] };
  } finally {
    if (s) closeSession(s);
  }
}

// ------------------------------------------------------------------------------------------ CLI

export const USAGE = `usage: judge-session.ts <mode> --simman <worktree> --rubric <file> --provider google|anthropic|openai
  --key-ref <vault entry> --story <id> --session <name> --out <folder> [--model <name>] [--temperature <n>]
  [--thinking <v>] [--asks <n>] [--rejudge-unscored <fraction>]
modes:
  view:  --index <index.json> --view <id> --page-state <key> --persona <file> [--state <state.json>]
         (the model, temperature, thinking, asks and re-judge threshold come from judge-settings.yaml, as in walk
         mode; it holds no calibration set, so it is never a grade)
  proof: view mode's flags plus --proof: free model, temperature, thinking and asks flags, ledger kind smoke; the
         proof session of proof-grade-home, never a grade
  walk:  --index <index.json> --personas <file>,<file> --set <set.yaml> [--state <state.json>]
         (the applicability table chooses; --set, required, re-judges the calibration set in the same session; the
         model, temperature, thinking, asks and --rejudge-unscored come from scenarios/ui-quality/judge-settings.yaml,
         and a flag that differs from it is refused)
  set:   --set <set.yaml> --personas <file>,<file> [--only <id>,<id>] [--probe] [--injection stop|record]
  tiles: --tiles <tile-list.json> --triage <triage.json> [--gate <owner-gate.json>] --overlay <flayr-rubric-overlay.yaml> --set <set.yaml>
         --personas <file>,<file> [--resume <session folder> [--rejudge-reason <text>]]
         (story flayr-full: the settings of judge-settings.yaml as in walk mode; the set judged first, once; kind
         tiles, never a grade; no automatic re-judge)
  list:  --list-models --provider google|anthropic --key-ref <entry> --story <id> --session <name> --out <folder>`;

/** Builds contract Q3 (judged.json) for one member run of a finished tile session. Validates C12 and SEC patterns. */
export function buildJudgedFile(input: {
  run: EligibleRun;
  runRecord: TileList['runs'][number];
  tiles: readonly Tile[];
  unjudged: TileList['unjudged'];
  /** [review 2, finding 6] This run's Q4-judged states that the owner's selection left without any tile. */
  ownerExcluded?: JudgedFile['not_judged'];
  overlay: Overlay;
  rubricCriteria: readonly string[];
  sessionId: string;
  story: string;
  provider: string;
  model: string;
  reportedModel: string | null;
  settingsSha256: string;
  overlaySha256: string;
  simmanSha: string;
  judgedAt: string;
  spendUsd: number;
  reportsByName: ReadonlyMap<string, Record<string, unknown>>;
}): { file: JudgedFile; text: string } {
  const { run, runRecord, overlay, reportsByName } = input;
  const memberTiles = input.tiles.filter((t) => t.member === run.member && (t.target === undefined || t.target === run.target));
  const byState = new Map<string, Tile[]>();
  for (const t of memberTiles) {
    byState.set(t.state_id, [...(byState.get(t.state_id) ?? []), t]);
  }
  const states: JudgedStateRecord[] = [];
  for (const [stateId, stateTiles] of byState) {
    stateTiles.sort((a, b) => a.tile_index - b.tile_index);
    const t0 = stateTiles[0]!;
    const tileRecs: JudgedTileRecord[] = [];
    for (const t of stateTiles) {
      const reportName = `tile-${t.id}.json`;
      const c4 = reportsByName.get(reportName);
      if (!c4) continue;
      const rawCells = Array.isArray(c4.cells) ? (c4.cells as Record<string, unknown>[]) : [];
      const cells = rawCells.map((c) => {
        const rangeVal = Array.isArray(c.range) && c.range.length === 2 && typeof c.range[0] === 'number' && typeof c.range[1] === 'number'
          ? [c.range[0], c.range[1]] as [number, number]
          : null;
        return {
          criterion: String(c.criterion ?? ''),
          median: typeof c.median === 'number' ? c.median : null,
          range: rangeVal,
          status: String(c.status ?? 'unscored'),
        };
      });
      const rawFindings = Array.isArray(c4.findings) ? (c4.findings as Record<string, unknown>[]) : [];
      const rawCounted = Array.isArray(c4.counted_findings) ? (c4.counted_findings as Record<string, unknown>[]) : [];
      const counted: JudgedTileRecord['counted'] = [];
      for (const cf of rawCounted) {
        const criterion = String(cf.criterion ?? '');
        const severity = String(cf.severity ?? '');
        const asks = Array.isArray(cf.asks) ? cf.asks.filter((x): x is number => typeof x === 'number') : [];
        const said = rawFindings
          .filter((f) => String(f.criterion ?? '') === criterion && asks.includes(Number(f.ask)))
          .sort((a, b) => Number(a.ask) - Number(b.ask))[0];
        const region = typeof said?.region === 'string' ? said.region : '';
        const text = typeof said?.text === 'string' ? said.text : '';
        try {
          checkQuoted(`q3-${t.id}-${criterion}`, 'region', region);
          checkQuoted(`q3-${t.id}-${criterion}`, 'text', text);
        } catch (e) {
          throw new Refusal('finding-characters', (e as FindingError).message, EXIT.failed);
        }
        counted.push({ criterion, severity, region, text });
      }
      const asked = t.asked ? [...t.asked] : cells.map((c) => c.criterion);
      tileRecs.push({
        index: t.tile_index,
        y: t.y,
        aligned: t.aligned,
        asked,
        cells,
        counted,
        report: reportName,
      });
    }
    if (tileRecs.length > 0) {
      states.push({
        state: stateId,
        path: routePath(t0.route),
        reason: t0.triage_reason ?? 'untriaged',
        flags: t0.triage_flags ? [...t0.triage_flags] : [],
        tiles: tileRecs,
      });
    }
  }
  const notJudged: { state: string; reason: string; detail: string }[] = runRecord.triage_not_judged
    ? runRecord.triage_not_judged.map((x) => ({ state: x.state, reason: x.reason, detail: x.detail }))
    : input.unjudged
      .filter((u) => u.member === run.member && (u.target === undefined || u.target === run.target))
      .map((u) => ({ state: u.state_id, reason: 'unjudged', detail: u.note }));
  notJudged.push(...(input.ownerExcluded ?? []));
  // Every listed state is in one of the two lists: one whose tiles have no kept report is not judged either.
  for (const stateId of byState.keys()) {
    if (!states.some((s) => s.state === stateId)) notJudged.push({ state: stateId, reason: 'unjudged', detail: 'no report of its tiles was kept in this session' });
  }

  const persona = overlay.personas[run.member];
  const overlayAsked = new Set(persona ? (overlay.applicability[persona.id] ?? []) : []);
  const criteriaNotJudged: { criterion: string; reason: string }[] = [];
  for (const c of input.rubricCriteria) {
    if (!overlayAsked.has(c)) {
      criteriaNotJudged.push({
        criterion: c,
        reason: CRITERIA_NOT_JUDGED_REASONS[c] ?? 'not in overlay applicability',
      });
    }
  }
  const judgedImages = states.reduce((n, st) => n + st.tiles.length, 0);
  const file: JudgedFile = {
    schema: JUDGED_SCHEMA,
    kind: JUDGED_KIND,
    run: run.snapshot_id,
    session_id: input.sessionId,
    story: input.story,
    model: { provider: input.provider, model: input.model, reported: input.reportedModel },
    settings_sha256: input.settingsSha256,
    overlay_sha256: input.overlaySha256,
    simman_sha: input.simmanSha,
    judged_at: input.judgedAt,
    spend_usd: input.spendUsd,
    images: judgedImages,
    states,
    not_judged: notJudged,
    criteria_not_judged: criteriaNotJudged,
  };
  const text = `${JSON.stringify(file, null, 2)}\n`;
  try {
    assertNoSecrets(text, run.sign_in_address, JUDGED_FILE);
  } catch (e) {
    if (e instanceof TriageSecError) throw new Refusal('sec-refused', e.message, EXIT.failed);
    throw e;
  }
  return { file, text };
}

/** What the judged.json files of a finished tile session are built from; judged-publish.ts publishes them. */
export interface JudgedFilesInput {
  tiles: TileSession;
  sessionId: string;
  story: string;
  provider: string;
  model: string;
  reportedModel: string | null;
  settingsSha256: string;
  simmanSha: string;
  judgedAt: string;
  spendUsd: number;
  reportsByName: ReadonlyMap<string, Record<string, unknown>>;
}

interface MemberJudgment {
  dir: string;
  text: string;
}

function buildMemberJudgments(input: JudgedFilesInput): MemberJudgment[] {
  const { tiles } = input;
  const built: MemberJudgment[] = [];
  const totalTileImages = tiles.listObj.tiles.length || 1;
  for (const run of tiles.runs) {
    const runRecord = tiles.listObj.runs.find((r) => r.member === run.member && (r.target === undefined || r.target === run.target));
    if (!runRecord) throw new Refusal('run-mismatch', `no tile list record for ${run.snapshot_id}`);
    const memberTiles = tiles.listObj.tiles.filter((t) => t.member === run.member && (t.target === undefined || t.target === run.target));
    const own = tiles.overlays.get(run.target);
    if (!own) throw new Refusal('overlay-target-mismatch', `no overlay for ${run.target}`);
    const shareUsd = Number((input.spendUsd * (memberTiles.length / totalTileImages)).toFixed(6));
    const { text } = buildJudgedFile({
      run,
      runRecord,
      tiles: tiles.listObj.tiles,
      unjudged: tiles.listObj.unjudged,
      ownerExcluded: tiles.ownerExcluded.get(run.dir),
      overlay: own.overlay,
      rubricCriteria: tiles.rubricCriteria,
      sessionId: input.sessionId,
      story: input.story,
      provider: input.provider,
      model: input.model,
      reportedModel: input.reportedModel,
      settingsSha256: input.settingsSha256,
      overlaySha256: own.sha256,
      simmanSha: input.simmanSha,
      judgedAt: input.judgedAt,
      spendUsd: shareUsd,
      reportsByName: input.reportsByName,
    });
    built.push({ dir: run.dir, text });
  }
  return built;
}

// ------------------------------------------------------------------------------ the completed record, and publishing it

/** [review 3, b] In a tile session folder once every image of its list has a report: what publishing needs. */
export const COMPLETED_FILE = 'completed.json';
const COMPLETED_KIND = 'ariadne-tile-session-completed';

export interface CompletedSession {
  schema: 1; kind: typeof COMPLETED_KIND; session_id: string;
  /** The session's parameters, without the key reference: publishing resolves no key. */
  params: JudgeParams;
  /** The committed files the calibration check and the projection read, as they were. */
  inputs: { set_sha256: string; reference_sha256: string; settings_sha256: string };
  q3: Omit<JudgedFilesInput, 'tiles' | 'reportsByName'>;
  record: Record<string, unknown>;
}

function completedInputs(p: JudgeParams, repoRoot: string): CompletedSession['inputs'] {
  const of = (file: string): string => (existsSync(file) ? sha256(readFileSync(file)) : 'absent');
  return { set_sha256: of(p.set ?? ''), reference_sha256: of(join(repoRoot, REFERENCE_REL)), settings_sha256: of(join(repoRoot, SCORECARD_SETTINGS_REL)) };
}

function readCompleted(dir: string): CompletedSession | null {
  const file = join(dir, COMPLETED_FILE);
  if (!existsSync(file)) return null;
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    v = null;
  }
  const c = v as CompletedSession | null;
  if (c === null || typeof c !== 'object' || c.schema !== 1 || c.kind !== COMPLETED_KIND || !plainMap(c.record) || !plainMap(c.params) || !plainMap(c.q3) || !plainMap(c.inputs)) {
    throw new Refusal('completed-unreadable', `${file} is not a completed tile session record`);
  }
  return c;
}

const settledUsd = (rec: Record<string, unknown>): number | null => (plainMap(rec.settled) && typeof rec.settled.usd === 'number' ? rec.settled.usd : null);

/** A tile session's session.json records exit 0 only once its result is published. */
function publishedAlready(dir: string): boolean {
  try {
    return (JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')) as Record<string, unknown>).exit === EXIT.ok;
  } catch {
    return false;
  }
}

/** What an operator is told where a folder's judged images could still be published. */
function publishHint(dir: string): string {
  if (publishedAlready(dir)) return '. That run\'s result is published already';
  return existsSync(join(dir, COMPLETED_FILE)) ? `. Every image of that run was judged and its reports are kept: flayr-judge.ts publish --session ${dir} publishes them without a call` : '';
}

/** The reports a record names, each at the SHA-256 it holds for it. */
function keptReports(dir: string, record: Record<string, unknown>): string[] {
  const names = Array.isArray(record.reports) ? record.reports.filter((x): x is string => typeof x === 'string') : [];
  const hashes = plainMap(record.report_sha256) ? record.report_sha256 : {};
  for (const name of names) {
    if (basename(name) !== name || !/^(judge|tile)-[A-Za-z0-9_-]+\.json$/.test(name)) throw new Refusal('report-changed', `${name}: not a report name of a tile session`, EXIT.failed);
    const file = join(dir, name);
    if (!existsSync(file) || sha256(readFileSync(file)) !== hashes[name]) throw new Refusal('report-changed', `${name}: missing, or not the report the session recorded`, EXIT.failed);
  }
  return names;
}

/**
 * Builds every member's judged.json from the session folder's kept reports, checks calibration again on a staged copy,
 * and publishes: judged files, recal.json and the exit-0 session.json, or nothing. No call.
 */
async function publishKept(
  done: CompletedSession, tiles: TileSession, sessionDir: string, record: Record<string, unknown>,
  write: (file: string, value: unknown) => void, deps: Pick<Deps, 'repoRoot' | 'say' | 'hooks'>,
): Promise<string[]> {
  const names = keptReports(sessionDir, done.record);
  const reportsByName = new Map(names.filter((n) => n.startsWith('tile-')).map((n) => [n, JSON.parse(readFileSync(join(sessionDir, n), 'utf8')) as Record<string, unknown>]));
  const judged = buildMemberJudgments({ ...done.q3, tiles, reportsByName });
  // Recalibrate against the exact bytes that will be published. The public success record appears last.
  const stage = mkdtempSync(join(sessionDir, '.completion-'));
  try {
    write(join(stage, 'session.json'), record);
    for (const name of names) {
      if (name.startsWith('judge-')) linkSync(join(sessionDir, name), join(stage, name));
    }
    const { recalMain } = await import('./calibration-table.ts');
    const said: string[] = [];
    const keep = (x: string): void => void said.push(x.trimEnd());
    const recalCode = recalMain(stage, { set: done.params.set ?? undefined, root: deps.repoRoot }, keep, keep);
    if (recalCode !== 0) {
      // The comparison is printed (without the staging path): nothing of it is kept in the session folder.
      for (const x of said) deps.say(x.split(stage).join('<staged>'));
      throw new Refusal('recal-failed', `calibration-table.ts --recal exited ${recalCode}`, EXIT_RECAL);
    }
    deps.say('drift guard: calibration-table.ts --recal exit 0');
    return publishJudgments(judged, { sessionDir, stageDir: stage, sessionId: done.session_id }, deps.hooks?.publication);
  } finally {
    // An unfinished publication keeps its staged files: recovery links them.
    if (!existsSync(join(sessionDir, PUBLICATION_FILE))) rmSync(stage, { recursive: true, force: true });
  }
}

/**
 * [review 3, b] Publishes a tile session that holds a report of every image and never published: it died after (or just before)
 * it settled, or its publication failed. Reads the folder, the ledger and the committed files; resolves no key, makes
 * no call, reserves nothing and writes no ledger line. Refused unless the session is settled for the amount it
 * records, every report is the one it recorded, and the list, gate, overlay, rubric, set, reference and settings are
 * those it ran under.
 */
export async function publishCompletedSession(
  dir: string, deps: Pick<Deps, 'repoRoot' | 'scratchRoot' | 'ledger' | 'magick' | 'say' | 'now' | 'hooks'>,
): Promise<{ sessionDir: string; judged: string[] }> {
  if (!atOrUnder(deps.scratchRoot, resolve(dir))) throw new Refusal('publish-outside-scratch', `--session must be a session folder under ${deps.scratchRoot}/`);
  const real = realOr(dir);
  const done = readCompleted(real);
  if (done === null) throw new Refusal('nothing-to-publish', `that run has no ${COMPLETED_FILE}: it does not hold a report of every image (continue it with --resume; one paid for with no report is judged again only with --rejudge-reason)`);
  if (basename(real) !== done.session_id || basename(dirname(real)) !== 'sessions') throw new Refusal('publish-other-folder', `${COMPLETED_FILE} names session ${done.session_id}, which does not lie in ${real}`);
  const lock = takeLock(join(real, SESSION_LOCK));
  if (lock === null) throw new Refusal('still-running', `session ${done.session_id} is still running, or being published`);
  try {
    refuseUnfinishedPublication(real);
    if (existsSync(join(real, 'resumed_by.json'))) throw new Refusal('publish-not-latest', 'another run resumed that session: publish the latest run of the chain');
    const sj = join(real, 'session.json');
    const had = existsSync(sj) ? JSON.parse(readFileSync(sj, 'utf8')) as Record<string, unknown> : null;
    if (had !== null && had.exit === EXIT.ok) throw new Refusal('published-already', 'that session published its result already (session.json, exit 0)');
    const lines = sessionLines(deps.ledger, done.session_id);
    const settled = lines.filter((l) => l.phase === 'settled');
    if (settled.length === 0) throw new Refusal('publish-unsettled', `that run has no settlement in the ledger: settle it first (flayr-judge.ts settle-dead --session ${real})`);
    const spent = Number(settled.reduce((a, l) => a + l.usd, 0).toFixed(6));
    const own = settledUsd(done.record);
    if (own === null || Math.abs(own - spent) > 1e-5 || lines.some((l) => l.story !== done.q3.story)) {
      throw new Refusal('publish-ledger-disagrees', `${COMPLETED_FILE} records USD ${own ?? 'nothing'} of ${done.q3.story}; the ledger settled USD ${spent.toFixed(6)} for session ${done.session_id}`);
    }
    const kept = keptReports(real, done.record);
    const now = completedInputs(done.params, deps.repoRoot);
    for (const k of ['set_sha256', 'reference_sha256', 'settings_sha256'] as const) {
      if (now[k] !== done.inputs[k]) throw new Refusal('publish-inputs-changed', `the ${k.replace('_sha256', '')} file changed since the session ran: restore it, then publish`);
    }
    const { tiles } = tilePlan(done.params, deps);
    const t = plainMap(done.record.tiles) ? done.record.tiles : {};
    const changed = t.list_sha256 !== tiles.listSha ? 'tile list' : (t.gate_sha256 ?? null) !== tiles.gateSha ? 'owner-gate record' : changedSinceStart(done.record, tiles);
    if (changed !== null) throw new Refusal('publish-inputs-changed', `the ${changed} changed since the session started: restore it, then publish`);
    const left = unreported(tiles, kept);
    if (left.length > 0) throw new Refusal('publish-incomplete', leftWords(left, real));
    for (const run of tiles.runs) {
      let there: ReturnType<typeof readPublishedJudged>;
      try {
        there = readPublishedJudged(run.dir);
      } catch (e) {
        throw new Refusal('invalid-judged-file', `${run.member}: ${(e as Error).message}`);
      }
      // What is unfinished there may be a later session's result: recover it before asking which is newer.
      if (there.status === 'pending') throw new Refusal('publication-pending', `${run.member}: ${there.message}`);
      let later: Record<string, unknown> | null = null;
      try {
        later = there.status === 'ok' ? JSON.parse(there.text) as Record<string, unknown> : null;
      } catch {
        later = null;
      }
      if (later && later.session_id !== done.session_id && typeof later.judged_at === 'string' && later.judged_at > done.q3.judgedAt) {
        throw new Refusal('publish-superseded', `${run.member}: ${JUDGED_FILE} holds the result of a later session (${String(later.session_id)})`);
      }
    }
    for (const name of readdirSync(real)) if (name.startsWith('.completion-')) rmSync(join(real, name), { recursive: true, force: true });
    // A session.json that recorded a failure is set aside, not overwritten, and comes back if this publication fails.
    const aside = had === null ? null : join(real, `session.unpublished-${randomBytes(3).toString('hex')}.json`);
    if (aside !== null) renameSync(sj, aside);
    const record = { ...done.record, published_without_call: { at: (deps.now?.() ?? new Date()).toISOString(), earlier_record: aside === null ? null : basename(aside) } };
    try {
      const judged = await publishKept(done, tiles, real, record, (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' }), deps);
      return { sessionDir: real, judged };
    } catch (e) {
      if (aside !== null && !existsSync(sj) && !existsSync(join(real, PUBLICATION_FILE))) renameSync(aside, sj);
      throw e;
    }
  } finally {
    closeSync(lock);
  }
}

export function parseJudgeArgs(argv: readonly string[]): JudgeParams {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv], allowPositionals: true, strict: true,
      options: {
        index: { type: 'string' }, set: { type: 'string' }, simman: { type: 'string' }, rubric: { type: 'string' }, persona: { type: 'string' },
        personas: { type: 'string' }, provider: { type: 'string' }, 'key-ref': { type: 'string' }, story: { type: 'string' }, session: { type: 'string' },
        view: { type: 'string' }, 'page-state': { type: 'string' }, out: { type: 'string' }, state: { type: 'string' },
        model: { type: 'string' }, temperature: { type: 'string' }, thinking: { type: 'string' }, asks: { type: 'string' },
        only: { type: 'string' }, probe: { type: 'boolean' }, injection: { type: 'string' }, 'rejudge-unscored': { type: 'string' },
        'list-models': { type: 'boolean' }, proof: { type: 'boolean' },
        tiles: { type: 'string' }, gate: { type: 'string' }, overlay: { type: 'string' }, resume: { type: 'string' }, 'rejudge-reason': { type: 'string' },
        triage: { type: 'string' },
      },
    });
  } catch (e) {
    throw new Refusal('usage', `${(e as Error).message}\n${USAGE}`, EXIT.usage);
  }
  const { values: v, positionals } = parsed;
  const usage = (why: string): never => {
    throw new Refusal('usage', `${why}\n${USAGE}`, EXIT.usage);
  };
  if (positionals.length > 0) usage('no positional argument is taken');
  // --set with --index is walk mode holding the calibration set (calibration-run review, finding 1); --set alone is set mode.
  // --proof with view mode's flags is proof mode (proof-grade-home: free flags, never a grade; review round 2, finding B).
  // --tiles is tile mode (story flayr-judge-once), whatever else is given.
  const mode: Mode = v['list-models'] ? 'list-models' : v.tiles !== undefined ? 'tiles' : v.set !== undefined && v.index === undefined ? 'set' : v.personas !== undefined ? 'walk' : v.proof ? 'proof' : 'view';
  const common = mode === 'list-models' ? ['provider', 'key-ref', 'story', 'session', 'out'] as const : ['simman', 'rubric', 'provider', 'key-ref', 'story', 'session', 'out'] as const;
  const tileOnly = ['gate', 'overlay', 'resume', 'rejudge-reason'];
  const tileNeed = v.story === FLAYR_STORY ? ['tiles', 'triage', 'set', 'personas', 'gate', 'overlay'] : ['tiles', 'triage', 'set', 'personas', 'overlay'];
  const per: Record<Mode, { need: readonly string[]; forbid: readonly string[] }> = {
    view: { need: ['index', 'view', 'page-state', 'persona'], forbid: ['set', 'personas', 'only', 'probe', 'injection', 'triage', ...tileOnly] },
    proof: { need: ['index', 'view', 'page-state', 'persona'], forbid: ['set', 'personas', 'only', 'probe', 'injection', 'triage', ...tileOnly] },
    // [review round 2, finding A] --set is required in walk mode: every graded session holds the calibration set.
    walk: { need: ['index', 'personas', 'set'], forbid: ['view', 'page-state', 'persona', 'only', 'probe', 'injection', 'proof', ...tileOnly] },
    set: { need: ['set', 'personas'], forbid: ['index', 'view', 'page-state', 'persona', 'state', 'proof', 'triage', ...tileOnly] },
    // Tile mode (flayr-full, e2e-self-grade, e2e-public-sample): gate required for flayr-full.
    tiles: { need: tileNeed, forbid: ['index', 'view', 'page-state', 'persona', 'state', 'only', 'probe', 'injection', 'proof'] },
    'list-models': { need: [], forbid: ['index', 'set', 'view', 'page-state', 'persona', 'personas', 'state', 'only', 'probe', 'injection', 'asks', 'simman', 'rubric', 'proof', 'triage', ...tileOnly] },
  };
  const vals = v as Record<string, string | boolean | undefined>;
  for (const k of [...common, ...per[mode].need]) if (!vals[k]) usage(`--${k} is required in ${mode} mode`);
  for (const k of per[mode].forbid) if (vals[k] !== undefined) usage(`--${k} is not taken in ${mode} mode`);
  const asks = v.asks === undefined ? 5 : Number(v.asks);
  // [simman-pr5 review 3] A cell needs three valid asks (C10 min_valid_asks): fewer asks only in a probe (set mode,
  // --probe), whose reports score nothing and are never a result.
  const minAsks = v.probe ? 1 : 3;
  if (!Number.isInteger(asks) || asks < minAsks || asks > 20) usage(`--asks must be ${minAsks} to 20${v.probe ? '' : ' (a cell needs three valid asks)'}`);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(v.session ?? '') || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(v.story ?? '')) usage('--session and --story are lower-case ids');
  // [ledger-reservation-rule] A superseded one-run label is taken in no mode (ledger.ts refuses it too).
  if (isSuperseded(v.story ?? '')) throw new Refusal('one-run-superseded', `${supersededWords(v.story ?? '')}\n${USAGE}`, EXIT.usage);
  // [triage-and-judge review F3] A decision-32 no-call story label is taken in no mode (runJudgeSession and ledger.ts refuse it too).
  if (isNoCallStory(v.story ?? '')) throw new Refusal('no-call-story', `${noCallWords(v.story ?? '')}\n${USAGE}`, EXIT.usage);
  // [review round 3, R3-M1] A one-run story's label is taken in its own guarded mode only (ledger.ts refuses it too).
  if (ONE_RUN_STORIES.includes(v.story ?? '') && mode !== 'tiles') throw new Refusal('one-run-story', `${oneRunWords(v.story ?? '')}\n${USAGE}`, EXIT.usage);
  if (mode === 'tiles') refuseParentComponent(v.out ?? '', '--out');
  if (v.injection !== undefined && v.injection !== 'stop' && v.injection !== 'record') usage('--injection is stop or record');
  const rejudge = v['rejudge-unscored'] === undefined ? 0.05 : Number(v['rejudge-unscored']);
  if (!(rejudge >= 0 && rejudge <= 1)) usage('--rejudge-unscored is a fraction from 0 to 1');
  const only = v.only === undefined ? null : v.only.split(',').map((x) => x.trim()).filter(Boolean);
  const reason = v['rejudge-reason'];
  if (reason !== undefined && (v.resume === undefined || !reason.trim() || [...reason].length > 300 || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(reason))) {
    usage('--rejudge-reason is taken with --resume: plain text of at most 300 characters naming the judge failure');
  }
  if (only !== null && (only.length === 0 || only.some((x) => !/^cal-\d{2,}$/.test(x)))) usage('--only is a comma-separated list of set ids');
  const abs = (x: string | undefined): string => resolve(x ?? '');
  return {
    mode, index: v.index === undefined ? null : abs(v.index), set: v.set === undefined ? null : abs(v.set),
    simman: abs(v.simman), rubric: abs(v.rubric), persona: v.persona === undefined ? null : abs(v.persona),
    personas: v.personas === undefined ? [] : v.personas.split(',').map((x) => abs(x.trim())),
    provider: v.provider ?? '', keyRef: v['key-ref'] ?? '', story: v.story ?? '', session: v.session ?? '',
    view: v.view ?? null, pageState: v['page-state'] ?? null, out: abs(v.out),
    state: v.state === undefined ? null : abs(v.state), model: v.model ?? null,
    temperature: v.temperature ?? null, thinking: v.thinking ?? null, asks, only, probe: v.probe === true,
    injection: (v.injection ?? 'stop') as 'stop' | 'record', rejudgeUnscored: rejudge,
    given: (['model', 'temperature', 'thinking', 'asks', 'rejudge-unscored'] as const).filter((k) => v[k] !== undefined),
    tiles: v.tiles === undefined ? null : abs(v.tiles), gate: v.gate === undefined ? null : abs(v.gate),
    overlay: v.overlay === undefined ? null : v.overlay.split(',').map(abs).join(','), resume: v.resume === undefined ? null : abs(v.resume), rejudgeReason: reason ?? null,
    triage: v.triage === undefined ? null : abs(v.triage),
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
  if (p.mode === 'list-models') return (await runListModels(p, deps)).code;
  // Tile mode never re-judges a whole session by itself (story flayr-judge-once: one run; a re-judge of any part needs a
  // recorded judge failure, through --resume and --rejudge-reason).
  if (p.mode === 'tiles') return (await runJudgeSession(p, deps)).code;
  return (await runWithRejudge(p, deps)).code;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), () => process.exit(EXIT.failed));
}
