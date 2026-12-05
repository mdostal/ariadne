// Triage for UI quality judging (contract Q4, story triage-and-judge, planner decision 32 ruling 2).
//
// Two forms of the rule:
//   1. Crawl form (`form: "crawl"`): from each member's graph.json and findings.json (Q1), selects:
//      - drop unjudged states (no screenshot, missing file, or dimensions not matching viewport: decision 31);
//      - drop states whose screenshot bytes (SHA-256) equal an earlier state's (`same-image`);
//      - group by route path (query & fragment dropped) + sorted open dialogs (`State.dialogs`);
//      - pick one representative per group: most judge-confirms flags, then smallest depth, then smallest id;
//      - add extra states in the group carrying a judge-confirms flag (check + sorted controls) not yet covered;
//      - add a seeded random share r (at least min per member, all when fewer) of the remaining distinct states;
//      - tiles: tile 0 of every judged state + each valid below-fold viewport tile holding a judge-confirms box;
//      - asked criteria: hierarchy-density and cleanliness on tile 0; readability on tile 0 of a flagged state
//        and on every flagged tile below the fold (cleanliness on flagged later tiles only when enabled by the
//        confirmed overlay). Decisive findings never send a state to the judge.
//   2. Capture-index form (`form: "capture-index"`): from a C5 capture index, C1 view manifest, and C8
//      known-failure files at that build, per size selects each view's first C1 page state plus the same
//      seeded random share r (at least min per size) of remaining page states. Asked: hierarchy-density and
//      cleanliness on each, plus readability where a geometry check-3/check-10 or sweep check-7 C8 file
//      matches that view and size. Given an earlier session's list, includes at least those image keys and criteria.
//
// Parameters (r, min, seed) come ONLY from scenarios/ui-quality/triage.yaml (no flag, no env var).
// Calls no model and reads no image bytes except to SHA-256 hash them.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Box, Control, Graph, State } from '../model.ts';
import { hasParentComponent, pathsOverlap, writeTarget } from '../paths.ts';
import { parseGraphJson } from '../read/graph-json.ts';
import { loadViews, readYaml, SIZES_PATH, VIEWS_DIR } from '../../scripts/ui-quality/manifest.ts';
import {
  FINDINGS_FILE, FORBIDDEN_CHAR, parseFindingsFile, secretIn, signInAddress, type FindingsFile, type QualityFinding,
} from './findings.ts';
import { routePath } from './rules.ts';

export const TRIAGE_SCHEMA = 1;
export const TRIAGE_KIND = 'ariadne-triage';
export const TRIAGE_FILE = 'triage.json';
export const TRIAGE_CONFIG_REL = 'scenarios/ui-quality/triage.yaml';
export const TRIAGE_OUT_ROOT = '/pantheon/scratch';
export const DEFAULT_MIN_LAST_FRACTION = 0.25;

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const CREDENTIAL_PATTERNS: readonly [RegExp, string][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i, 'a bearer credential'],
  [/\bAuthorization\s*:\s*\S+/i, 'an authorization header'],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/i, 'an Anthropic API key'],
  [/\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/, 'an API key'],
  [/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/, 'an API key'],
  [/\bAIza[0-9A-Za-z_-]{20,}/, 'a Google API key'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/, 'a GitHub token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'a JWT credential'],
  [/\b(?:password|passwd|api_key|access_token|refresh_token|client_secret)\s*[:=]\s*[^\s"',}]+/i, 'a credential value'],
];

/** Canonical ordering of rubric criteria when merging / listing asked criteria. */
export const CRITERION_ORDER = [
  'clarity', 'findability', 'hierarchy-density', 'cleanliness', 'readability', 'touch-comfort', 'feedback-recovery',
] as const;

export class TriageError extends Error {}
export class TriageSecError extends Error {}

export interface TriageConfig {
  schema: 1;
  r: number;
  min: number;
  seed: string;
  seed_sha256: string;
}

export interface TriageTilePlan {
  index: number;
  asked: string[];
}

export type TriageJudgedReason = 'representative' | 'flagged' | 'random' | 'baseline';
export type TriageNotJudgedReason = 'same-image' | 'same-screen' | 'decided-by-code' | 'not-sampled' | 'unjudged';

export interface TriageCrawlJudged {
  state: string;
  path: string;
  reason: TriageJudgedReason;
  flags: string[];
  image_sha256: string;
  tiles: TriageTilePlan[];
}

export interface TriageCrawlNotJudged {
  state: string;
  reason: TriageNotJudgedReason;
  detail: string;
}

export interface TriageCrawlMember {
  run: string;
  target: string;
  member: { name: string; width: number; height: number };
  findings_sha256: string;
  not_judged_reason?: string;
  judged: TriageCrawlJudged[];
  not_judged: TriageCrawlNotJudged[];
}

export interface TriageCaptureIndexJudged {
  view: string;
  page_state: string;
  reason: TriageJudgedReason;
  flags: string[];
  image_sha256: string;
  tiles: TriageTilePlan[];
}

export interface TriageCaptureIndexNotJudged {
  view: string;
  page_state: string;
  reason: TriageNotJudgedReason;
  detail: string;
}

export interface TriageCaptureIndexMember {
  run: string;
  target: string;
  member: { name: string; width: number; height: number };
  findings_sha256: string;
  judged: TriageCaptureIndexJudged[];
  not_judged: TriageCaptureIndexNotJudged[];
}

export interface TriageRuleMeta {
  r: number;
  min: number;
  seed_sha256: string;
}

export interface TriageCrawlFile {
  schema: typeof TRIAGE_SCHEMA;
  kind: typeof TRIAGE_KIND;
  form: 'crawl';
  rule: TriageRuleMeta;
  members: TriageCrawlMember[];
}

export interface TriageCaptureIndexFile {
  schema: typeof TRIAGE_SCHEMA;
  kind: typeof TRIAGE_KIND;
  form: 'capture-index';
  build_sha?: string;
  index_sha256?: string;
  rule: TriageRuleMeta;
  members: TriageCaptureIndexMember[];
}

export type TriageFile = TriageCrawlFile | TriageCaptureIndexFile;

const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * [SEC] Refuses any text holding the sign-in address, an email-shaped string, URL query text (?k=),
 * a cookie header/session cookie name, or a credential pattern (same scan as check-stored-rules plus
 * credential tokens). Names only the kind of secret, never the value.
 */
export function assertNoSecrets(text: string, address: string | null, what: string): void {
  const why = secretIn(text, address);
  if (why !== null) throw new TriageSecError(`${what} holds ${why}; nothing written`);
  for (const [re, kind] of CREDENTIAL_PATTERNS) {
    if (re.test(text)) throw new TriageSecError(`${what} holds ${kind}; nothing written`);
  }
}

/**
 * Reads scenarios/ui-quality/triage.yaml ONLY (no CLI flag, no env var; AC3).
 * Validates schema 1 and exact keys: schema, r, min, seed.
 */
export function readTriageConfig(repoRoot: string = REPO_ROOT): TriageConfig {
  const file = join(repoRoot, TRIAGE_CONFIG_REL);
  if (!existsSync(file)) throw new TriageError(`${TRIAGE_CONFIG_REL} is missing`);
  let raw: unknown;
  try {
    raw = readYaml(file);
  } catch (e) {
    throw new TriageError(`${TRIAGE_CONFIG_REL}: ${(e as Error).message}`);
  }
  if (!isMap(raw) || raw.schema !== 1) throw new TriageError(`${TRIAGE_CONFIG_REL} is not schema 1`);
  const allowed = ['schema', 'r', 'min', 'seed'];
  const keys = Object.keys(raw);
  if (keys.some((k) => !allowed.includes(k)) || allowed.some((k) => !Object.hasOwn(raw, k))) {
    throw new TriageError(`${TRIAGE_CONFIG_REL} must hold exactly ${allowed.join(', ')}`);
  }
  const { r, min, seed } = raw;
  if (typeof r !== 'number' || !Number.isFinite(r) || r < 0 || r > 1) {
    throw new TriageError(`${TRIAGE_CONFIG_REL}: r must be a number in [0, 1]`);
  }
  if (typeof min !== 'number' || !Number.isSafeInteger(min) || min < 0) {
    throw new TriageError(`${TRIAGE_CONFIG_REL}: min must be a non-negative integer`);
  }
  if (typeof seed !== 'string' || seed.trim() === '' || FORBIDDEN_CHAR.test(seed)) {
    throw new TriageError(`${TRIAGE_CONFIG_REL}: seed must be a non-empty plain string`);
  }
  return { schema: 1, r, min, seed, seed_sha256: sha256(seed) };
}

/** Exact tiler size-refusal wording (decision 31: no padding, no cropping). */
export function notCutSizeReason(width: number, height: number, vw: number, vh: number): string | null {
  if (width !== vw) return `the image is ${width} px wide and the viewport ${vw} px: it is not cut (no padding or cropping)`;
  if (height < vh) return `the image is ${height} px high, shorter than the viewport's ${vh} px: it is not cut (no padding)`;
  return null;
}

/** Number of tiles allTiles(imageHeight, viewportHeight, minLast) produces (decision 31). */
export function validTileCount(imageHeight: number, viewportHeight: number, minLast: number): number {
  if (imageHeight < viewportHeight) return 0;
  const full = Math.floor(imageHeight / viewportHeight);
  const rem = imageHeight - full * viewportHeight;
  return full + (rem > 0 && rem >= minLast * viewportHeight ? 1 : 0);
}

/** Canonical ordering of a list of criterion ids (deduplicated). */
export function sortCriteria(criteria: Iterable<string>): string[] {
  const uniq = [...new Set(criteria)];
  const rank = (c: string): number => {
    const i = (CRITERION_ORDER as readonly string[]).indexOf(c);
    return i >= 0 ? i : CRITERION_ORDER.length;
  };
  return uniq.sort((a, b) => rank(a) - rank(b) || cmp(a, b));
}

/** Inside `root` without following symlinks outside `root`: regular file path or null. */
function screenshotPathInside(runDir: string, rel: string): string | null {
  if (isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) return null;
  const abs = join(runDir, rel);
  let st;
  try {
    st = lstatSync(abs);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const rootReal = realpathSync(runDir);
  const absReal = realpathSync(abs);
  if (!absReal.startsWith(`${rootReal}${sep}`)) return null;
  return absReal;
}

// ---------- Research triage.mjs flag set (for AC2 reproduction in test mode) ----------

interface FlagItem { key: string; check: string; tiles: number[] }

function researchFlagsOf(s: State, vw: number, vh: number): FlagItem[] {
  const rendered = (c: Control): boolean =>
    c.visibility !== 'hidden' && !(c.box.width <= 2 && c.box.height <= 2) && c.box.width > 0 && c.box.height > 0;
  const inter = (a: Box, b: Box): number =>
    Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const contains = (a: Box, b: Box): boolean =>
    a.x <= b.x + 0.5 && a.y <= b.y + 0.5 && a.x + a.width >= b.x + b.width - 0.5 && a.y + a.height >= b.y + b.height - 0.5;
  const out: FlagItem[] = [];
  const cs = s.controls.filter(rendered);
  for (let i = 0; i < cs.length; i++) {
    for (let j = i + 1; j < cs.length; j++) {
      const A = cs[i]!;
      const B = cs[j]!;
      if (A.navLandmark !== null && B.navLandmark !== null) continue;
      const ov = inter(A.box, B.box);
      if (ov <= 0 || contains(A.box, B.box) || contains(B.box, A.box)) continue;
      if (ov / Math.min(A.box.width * A.box.height, B.box.width * B.box.height) < 0.2) continue;
      const y = Math.max(A.box.y, B.box.y);
      out.push({ key: `overlap:${[A.role + A.name, B.role + B.name].sort().join('/')}`, check: 'overlap', tiles: [Math.floor(y / vh)] });
    }
  }
  for (const c of cs) {
    if (c.navLandmark === null && (c.box.x + c.box.width > vw + 1 || c.box.x < -1)) {
      out.push({ key: `offx:${c.role}${c.name}`, check: 'edge-overflow', tiles: [Math.floor(c.box.y / vh)] });
    }
  }
  if (s.screenshot && s.screenshot.width > vw + 1) {
    out.push({ key: 'doc-overflow', check: 'page-overflow', tiles: [0] });
  }
  return out;
}

// ---------- Crawl form ----------

export interface CrawlTriageOptions {
  minLastFraction?: number;
  cleanlinessOnFlaggedLaterTiles?: boolean;
  /** Test-only mode: uses triage.mjs's stored-data flag definitions to verify AC2 reproduction. */
  researchFlagsMode?: boolean;
  /** Optional map of member name -> reason why that member is not judged (e.g. tablet on ariadne-ui). */
  notJudgedMembers?: Readonly<Record<string, string>>;
  /** Several sites, each with its own overlay: the knobs above, per graph snapshot target. They replace the ones above. */
  byTarget?: ReadonlyMap<string, CrawlTriageOptions>;
}

function readRegularGraph(runDir: string): Graph {
  const graphFile = join(runDir, 'graph.json');
  const st = lstatSync(graphFile, { throwIfNoEntry: false });
  if (!st || !st.isFile()) throw new TriageError(`no regular graph.json in ${runDir}`);
  let graph: Graph;
  try {
    graph = parseGraphJson(readFileSync(graphFile, 'utf8'));
  } catch (e) {
    throw new TriageError(`${graphFile}: ${(e as Error).message}`);
  }
  const vp = graph.snapshot?.viewport;
  const sized = (n: unknown): boolean => typeof n === 'number' && Number.isFinite(n) && n > 0;
  if (!Array.isArray(graph.states) || !vp || !sized(vp.width) || !sized(vp.height)) {
    throw new TriageError(`${graphFile}: incomplete graph (states and viewport are required)`);
  }
  return graph;
}

function readRegularFindings(runDir: string): { file: FindingsFile; sha256: string } {
  const findingsPath = join(runDir, FINDINGS_FILE);
  const st = lstatSync(findingsPath, { throwIfNoEntry: false });
  if (!st || !st.isFile()) {
    throw new TriageError(`no ${FINDINGS_FILE} in ${runDir}: run \`ariadne check\` first`);
  }
  const raw = readFileSync(findingsPath, 'utf8');
  let file: FindingsFile;
  try {
    file = parseFindingsFile(raw);
  } catch (e) {
    throw new TriageError(`${findingsPath}: ${(e as Error).message}`);
  }
  return { file, sha256: sha256(raw) };
}

/**
 * Applies the crawl-form triage rule to one member run folder. Reads graph.json, findings.json,
 * and hashes screenshot bytes only. Throws TriageError if findings.json is missing (unless researchFlagsMode).
 */
export function triageRunCrawl(runDir: string, config: TriageConfig, opts: CrawlTriageOptions = {}): { member: TriageCrawlMember; signIn: string | null } {
  const graph = readRegularGraph(runDir);
  const address = signInAddress(graph);
  const { id: run, target, viewport } = graph.snapshot;
  const { name: memberName, width: vw, height: vh } = viewport;
  const own = opts.byTarget ? opts.byTarget.get(target ?? '') : opts;
  if (own === undefined) throw new TriageError(`${runDir}: no overlay has this run's target ${target ?? '(none)'}`);
  const minLast = own.minLastFraction ?? DEFAULT_MIN_LAST_FRACTION;
  const cleanlinessLater = own.cleanlinessOnFlaggedLaterTiles === true;
  const researchMode = opts.researchFlagsMode === true;

  let findingsFile: FindingsFile | null = null;
  let findingsSha = sha256('research-flags-mode');
  if (!researchMode) {
    const f = readRegularFindings(runDir);
    findingsFile = f.file;
    findingsSha = f.sha256;
    if (findingsFile.run !== run) {
      throw new TriageError(`${join(runDir, FINDINGS_FILE)}: run ${findingsFile.run} does not match graph snapshot ${run}`);
    }
  }

  // Member explicitly not judged (e.g. ariadne-ui tablet: "no calibrated persona at tablet").
  const memberSkip = own.notJudgedMembers?.[memberName];
  if (memberSkip !== undefined) {
    const member: TriageCrawlMember = {
      run, target, member: { name: memberName, width: vw, height: vh }, findings_sha256: findingsSha,
      not_judged_reason: memberSkip,
      judged: [],
      not_judged: graph.states.map((s) => ({ state: s.id, reason: 'unjudged', detail: memberSkip })),
    };
    return { member, signIn: address };
  }

  // Index findings per state.
  const jcByState = new Map<string, QualityFinding[]>();
  const decByState = new Map<string, QualityFinding[]>();
  if (findingsFile !== null) {
    for (const f of findingsFile.findings) {
      const m = f.class === 'judge-confirms' ? jcByState : decByState;
      const list = m.get(f.state);
      if (list) list.push(f);
      else m.set(f.state, [f]);
    }
  }

  const order = new Map(graph.states.map((s, i) => [s.id, i]));
  const notJudged: TriageCrawlNotJudged[] = [];

  interface Candidate {
    s: State;
    path: string;
    imageSha: string;
    flags: FlagItem[];
    decisiveChecks: string[];
    maxTiles: number;
  }

  // Step 0 & 1: unjudged states (null / missing / bad size) and duplicate image bytes (same-image).
  const seenImage = new Map<string, string>(); // sha256 -> first state id
  const distinct: Candidate[] = [];
  for (const s of graph.states) {
    if (s.screenshot === null) {
      const note = (s as { screenshotNote?: string | null }).screenshotNote;
      notJudged.push({ state: s.id, reason: 'unjudged', detail: typeof note === 'string' && note ? note : 'no screenshot stored' });
      continue;
    }
    const shotAbs = screenshotPathInside(runDir, s.screenshot.path);
    if (shotAbs === null) {
      notJudged.push({ state: s.id, reason: 'unjudged', detail: 'the stored screenshot file is missing or outside the run folder' });
      continue;
    }
    if (!researchMode) {
      const why = notCutSizeReason(s.screenshot.width, s.screenshot.height, vw, vh);
      if (why !== null) {
        notJudged.push({ state: s.id, reason: 'unjudged', detail: why });
        continue;
      }
    }
    const imgSha = sha256(readFileSync(shotAbs));
    const earlier = seenImage.get(imgSha);
    if (earlier !== undefined) {
      notJudged.push({ state: s.id, reason: 'same-image', detail: `same image bytes as ${earlier}` });
      continue;
    }
    seenImage.set(imgSha, s.id);
    const flags: FlagItem[] = researchMode
      ? researchFlagsOf(s, vw, vh)
      : (jcByState.get(s.id) ?? []).map((f) => ({
          key: `${f.check}:${[...f.controls].sort().join(',')}`,
          check: f.check,
          tiles: f.tiles,
        }));
    const decChecks = [...new Set((decByState.get(s.id) ?? []).map((f) => f.check))].sort();
    const maxTiles = researchMode ? Number.MAX_SAFE_INTEGER : validTileCount(s.screenshot.height, vh, minLast);
    distinct.push({ s, path: routePath(s.route), imageSha: imgSha, flags, decisiveChecks: decChecks, maxTiles });
  }

  // Step 2: group by route path (query & fragment dropped) and sorted open dialogs.
  const groups = new Map<string, Candidate[]>();
  for (const c of distinct) {
    const key = `${c.path}|${[...(c.s.dialogs ?? [])].sort().join(',')}`;
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }

  const judgedMap = new Map<string, { c: Candidate; reason: TriageJudgedReason; tileIndices: Set<number> }>();
  const repOf = new Map<string, string>(); // state id -> representative state id

  const addJudged = (c: Candidate, reason: TriageJudgedReason, includeBelowFold: boolean): void => {
    const tiles = new Set<number>([0]);
    if (includeBelowFold) {
      for (const f of c.flags) {
        for (const t of f.tiles) {
          if (t >= 0 && t < c.maxTiles) tiles.add(t);
        }
      }
    }
    judgedMap.set(c.s.id, { c, reason, tileIndices: tiles });
  };

  // Step 2 & 3: representative per group, then extras carrying an uncovered judge-confirms flag.
  for (const list of groups.values()) {
    list.sort((a, b) => b.flags.length - a.flags.length || a.s.depth - b.s.depth || cmp(a.s.id, b.s.id));
    const rep = list[0]!;
    for (const x of list) repOf.set(x.s.id, rep.s.id);
    const covered = new Set(rep.flags.map((f) => f.key));
    addJudged(rep, 'representative', true);
    for (const x of list.slice(1)) {
      const fresh = x.flags.filter((f) => !covered.has(f.key));
      if (fresh.length === 0) continue;
      for (const f of fresh) covered.add(f.key);
      addJudged(x, 'flagged', true);
    }
  }

  // Step 4: seeded random share r (at least min per member, all when fewer) of distinct states left.
  const rest = distinct.filter((c) => !judgedMap.has(c.s.id));
  const randomN = rest.length === 0 ? 0 : Math.min(rest.length, Math.max(config.min, Math.ceil(config.r * rest.length)));
  const hashOf = (id: string): string => sha256(JSON.stringify([config.seed, id]));
  rest.sort((a, b) => cmp(hashOf(a.s.id), hashOf(b.s.id)) || cmp(a.s.id, b.s.id));
  for (const x of rest.slice(0, randomN)) {
    addJudged(x, 'random', !researchMode);
  }
  for (const x of rest.slice(randomN)) {
    const repId = repOf.get(x.s.id) ?? '';
    if (x.flags.length > 0) {
      notJudged.push({ state: x.s.id, reason: 'same-screen', detail: `same screen as ${repId}` });
    } else if (x.decisiveChecks.length > 0) {
      notJudged.push({
        state: x.s.id,
        reason: 'decided-by-code',
        detail: `decisive findings (${x.decisiveChecks.join(', ')}); same screen as ${repId}`,
      });
    } else {
      notJudged.push({ state: x.s.id, reason: 'not-sampled', detail: `not in random sample; same screen as ${repId}` });
    }
  }

  // Build deterministic judged & not_judged arrays in graph state order.
  const judged: TriageCrawlJudged[] = [...judgedMap.values()]
    .sort((a, b) => (order.get(a.c.s.id) ?? 0) - (order.get(b.c.s.id) ?? 0))
    .map(({ c, reason, tileIndices }) => {
      const flagChecks = [...new Set(c.flags.map((f) => f.check))].sort();
      const hasFlags = flagChecks.length > 0;
      const tiles: TriageTilePlan[] = [...tileIndices]
        .sort((a, b) => a - b)
        .map((index) => {
          if (index === 0) {
            const asked = ['hierarchy-density', 'cleanliness'];
            if (hasFlags) asked.push('readability');
            return { index, asked };
          }
          const asked = cleanlinessLater ? ['cleanliness', 'readability'] : ['readability'];
          return { index, asked };
        });
      return {
        state: c.s.id,
        path: c.path,
        reason,
        flags: flagChecks,
        image_sha256: c.imageSha,
        tiles,
      };
    });

  notJudged.sort((a, b) => (order.get(a.state) ?? 0) - (order.get(b.state) ?? 0));

  const member: TriageCrawlMember = {
    run, target, member: { name: memberName, width: vw, height: vh }, findings_sha256: findingsSha,
    judged, not_judged: notJudged,
  };
  return { member, signIn: address };
}

/** Runs crawl-form triage across one or more member run folders and validates the serialized JSON for SEC. */
export function triageCrawl(
  runDirs: readonly string[],
  opts: CrawlTriageOptions & { repoRoot?: string; config?: TriageConfig } = {},
): { file: TriageCrawlFile; text: string } {
  if (runDirs.length === 0) throw new TriageError('at least one run folder is required');
  const config = opts.config ?? readTriageConfig(opts.repoRoot);
  const members: TriageCrawlMember[] = [];
  const addresses: (string | null)[] = [];
  for (const dir of runDirs) {
    const res = triageRunCrawl(dir, config, opts);
    members.push(res.member);
    addresses.push(res.signIn);
  }
  const unused = [...(opts.byTarget?.keys() ?? [])].filter((t) => !members.some((m) => m.target === t));
  if (unused.length > 0) throw new TriageError(`overlay target(s) ${unused.join(', ')} match no run`);
  const file: TriageCrawlFile = {
    schema: TRIAGE_SCHEMA,
    kind: TRIAGE_KIND,
    form: 'crawl',
    rule: { r: config.r, min: config.min, seed_sha256: config.seed_sha256 },
    members,
  };
  const text = `${JSON.stringify(file, null, 2)}\n`;
  // [SEC] Scan against every member's sign-in address and general secret/query/cookie patterns.
  for (const addr of addresses) assertNoSecrets(text, addr, 'triage.json');
  if (addresses.length === 0) assertNoSecrets(text, null, 'triage.json');
  return { file, text };
}

// ---------- Capture-index form ----------

export interface EarlierImageEntry {
  size: string;
  view: string;
  page_state: string;
  asked: string[];
}

interface CaptureIndexImage {
  path: string;
  sha256: string;
  kind: string;
  view: string;
  page_state: string;
  size: string;
  condition: string;
  scroll_stop: number | null;
}

interface CaptureIndexDoc {
  schema: number;
  build_sha: string;
  sizes: Record<string, { width: number; height: number }>;
  images: CaptureIndexImage[];
}

interface KnownFailureC8 {
  schema?: number;
  family?: string;
  view?: string;
  check?: string;
  sizes?: unknown;
}

/** Reads C8 geometry/sweep known-failure files and returns readability flags per (view, size) plus a digest. */
function readReadabilityFlagsC8(knownFailuresDir: string): { flags: Map<string, Set<string>>; sha256: string } {
  const flags = new Map<string, Set<string>>();
  const hashParts: string[] = [];
  for (const family of ['geometry', 'sweep'] as const) {
    const sub = join(knownFailuresDir, family);
    if (!existsSync(sub)) continue;
    const files = readdirSync(sub).filter((n) => n.endsWith('.json')).sort();
    for (const name of files) {
      const full = join(sub, name);
      if (!lstatSync(full).isFile()) continue;
      const raw = readFileSync(full, 'utf8');
      hashParts.push(`${family}/${name}:${sha256(raw)}`);
      let doc: KnownFailureC8;
      try {
        doc = JSON.parse(raw) as KnownFailureC8;
      } catch {
        continue;
      }
      if (doc.schema !== 1 || doc.family !== family || typeof doc.view !== 'string' || typeof doc.check !== 'string' || !Array.isArray(doc.sizes)) {
        continue;
      }
      const triggersReadability =
        (family === 'geometry' && (doc.check === 'check-3' || doc.check === 'check-10'))
        || (family === 'sweep' && doc.check === 'check-7');
      if (!triggersReadability) continue;
      const flagId = `${family}:${doc.check}`;
      for (const sz of doc.sizes) {
        if (typeof sz !== 'string') continue;
        const k = `${doc.view}\0${sz}`;
        let set = flags.get(k);
        if (!set) {
          set = new Set<string>();
          flags.set(k, set);
        }
        set.add(flagId);
      }
    }
  }
  return { flags, sha256: sha256(hashParts.join('\n')) };
}

/** Extracts earlier (size, view, page_state, asked) pairs from either a Q4 capture-index file or a walk session.json. */
export function extractEarlierEntries(doc: unknown): EarlierImageEntry[] {
  if (!isMap(doc)) throw new TriageError('earlier list must be a JSON object');
  // Q4 capture-index triage file
  if (doc.kind === TRIAGE_KIND && doc.form === 'capture-index' && Array.isArray(doc.members)) {
    const out: EarlierImageEntry[] = [];
    for (const m of doc.members as TriageCaptureIndexMember[]) {
      const size = m.member?.name;
      if (typeof size !== 'string' || !Array.isArray(m.judged)) throw new TriageError('invalid --earlier capture-index member');
      for (const j of m.judged) {
        const asked = j.tiles?.[0]?.asked;
        if (typeof j.view !== 'string' || typeof j.page_state !== 'string' || !Array.isArray(asked) || !asked.every((c) => typeof c === 'string')) {
          throw new TriageError('invalid --earlier capture-index image key or criteria');
        }
        out.push({ size, view: j.view, page_state: j.page_state, asked: [...asked] });
      }
    }
    return out;
  }
  // Walk session.json with triage.judged
  if (isMap(doc.triage) && Array.isArray(doc.triage.judged)) {
    const out: EarlierImageEntry[] = [];
    for (const j of doc.triage.judged as Record<string, unknown>[]) {
      if (typeof j.size !== 'string' || typeof j.view !== 'string' || typeof j.page_state !== 'string' || !Array.isArray(j.asked) || !j.asked.every((c) => typeof c === 'string')) {
        throw new TriageError('invalid --earlier walk image key or criteria');
      }
      out.push({ size: j.size, view: j.view, page_state: j.page_state, asked: j.asked });
    }
    return out;
  }
  throw new TriageError('earlier list is neither a capture-index triage.json nor a triaged walk session.json');
}

export interface CaptureIndexTriageOptions {
  indexFile: string;
  knownFailuresDir?: string;
  viewsDir?: string;
  sizesPath?: string;
  sizes?: readonly string[];
  repoRoot?: string;
  config?: TriageConfig;
  earlier?: readonly EarlierImageEntry[];
  earlierFile?: string;
}

/**
 * Applies the capture-index form of the triage rule (AC4, decision 32):
 * Per size (default desktop, phone), selects each view's first C1 page state plus max(min, ceil(r * remaining))
 * by seeded SHA-256 hash; asks hierarchy-density and cleanliness on each, plus readability where a geometry
 * check-3/check-10 or sweep check-7 C8 file matches that view and size. Preserves at least every image key
 * and criterion of an earlier session's list when provided.
 */
export function triageCaptureIndex(opts: CaptureIndexTriageOptions): { file: TriageCaptureIndexFile; text: string } {
  const repoRoot = opts.repoRoot ?? REPO_ROOT;
  const config = opts.config ?? readTriageConfig(repoRoot);
  if (!existsSync(opts.indexFile) || !lstatSync(opts.indexFile).isFile()) {
    throw new TriageError(`capture index not found: ${opts.indexFile}`);
  }
  const indexRaw = readFileSync(opts.indexFile, 'utf8');
  let index: CaptureIndexDoc;
  try {
    index = JSON.parse(indexRaw) as CaptureIndexDoc;
  } catch (e) {
    throw new TriageError(`${opts.indexFile}: ${(e as Error).message}`);
  }
  if (!isMap(index) || index.schema !== 1 || typeof index.build_sha !== 'string' || !isMap(index.sizes) || !Array.isArray(index.images)) {
    throw new TriageError(`${opts.indexFile}: not a schema-1 capture index`);
  }
  const views = loadViews({ viewsDir: opts.viewsDir ?? VIEWS_DIR });
  const viewById = new Map<string, (typeof views)[number]>(views.map((v) => [v.id, v]));
  const viewOrder = new Map<string, number>(views.map((v, i) => [v.id, i]));
  const knownFailuresDir = opts.knownFailuresDir ?? join(repoRoot, 'ui', 'e2e', 'known-failures');
  const c8 = readReadabilityFlagsC8(knownFailuresDir);

  let earlierEntries: EarlierImageEntry[] = opts.earlier ? [...opts.earlier] : [];
  if (opts.earlierFile !== undefined) {
    if (!existsSync(opts.earlierFile) || !lstatSync(opts.earlierFile).isFile()) {
      throw new TriageError(`earlier list not found: ${opts.earlierFile}`);
    }
    earlierEntries = [...earlierEntries, ...extractEarlierEntries(JSON.parse(readFileSync(opts.earlierFile, 'utf8')))];
  }
  const earlierByKey = new Map<string, Set<string>>();
  for (const e of earlierEntries) {
    const k = `${e.size}\0${e.view}\0${e.page_state}`;
    let s = earlierByKey.get(k);
    if (!s) {
      s = new Set<string>();
      earlierByKey.set(k, s);
    }
    for (const c of e.asked) s.add(c);
  }

  const wantSizes = opts.sizes ?? ['desktop', 'phone'];
  const matchedEarlier = new Set<string>();
  const members: TriageCaptureIndexMember[] = [];

  for (const size of wantSizes) {
    const sz = index.sizes[size];
    if (!sz || typeof sz.width !== 'number' || typeof sz.height !== 'number') continue;
    const imgs = index.images.filter(
      (im) => im.kind === 'viewport' && (im.scroll_stop ?? 0) === 0 && im.condition === 'light' && im.size === size,
    );
    const byView = new Map<string, CaptureIndexImage[]>();
    for (const im of imgs) {
      const list = byView.get(im.view);
      if (list) list.push(im);
      else byView.set(im.view, [im]);
    }

    const repByView = new Map<string, CaptureIndexImage>();
    const rest: CaptureIndexImage[] = [];

    // Sort views in manifest order (unknown views after, alphabetically).
    const sortedViews = [...byView.keys()].sort((a, b) => (viewOrder.get(a) ?? 9999) - (viewOrder.get(b) ?? 9999) || cmp(a, b));
    for (const vid of sortedViews) {
      const list = byView.get(vid)!;
      const entry = viewById.get(vid);
      const stateOrder = entry ? Object.keys(entry.page_states) : [];
      const rankState = (ps: string): number => {
        const idx = stateOrder.indexOf(ps);
        return idx >= 0 ? idx : 9999;
      };
      list.sort((a, b) => rankState(a.page_state) - rankState(b.page_state) || cmp(a.page_state, b.page_state));
      const rep = list[0]!;
      repByView.set(vid, rep);
      for (const x of list.slice(1)) rest.push(x);
    }

    // Seeded random share of remaining page states.
    const randomN = rest.length === 0 ? 0 : Math.min(rest.length, Math.max(config.min, Math.ceil(config.r * rest.length)));
    const hashOf = (im: CaptureIndexImage): string => sha256(JSON.stringify([config.seed, im.view, im.page_state]));
    const restSorted = [...rest].sort((a, b) => cmp(hashOf(a), hashOf(b)) || cmp(a.view, b.view) || cmp(a.page_state, b.page_state));
    const randomKeys = new Set(restSorted.slice(0, randomN).map((im) => `${im.view}\0${im.page_state}`));

    const judged: TriageCaptureIndexJudged[] = [];
    const notJudged: TriageCaptureIndexNotJudged[] = [];

    for (const vid of sortedViews) {
      const list = byView.get(vid)!;
      const rep = repByView.get(vid)!;
      const c8Flags = [...(c8.flags.get(`${vid}\0${size}`) ?? [])].sort();
      const baseAsked = c8Flags.length > 0
        ? ['hierarchy-density', 'cleanliness', 'readability']
        : ['hierarchy-density', 'cleanliness'];

      for (const im of list) {
        const key = `${im.view}\0${im.page_state}`;
        const fullEarlierKey = `${size}\0${key}`;
        const earlierAsked = earlierByKey.get(fullEarlierKey);
        if (earlierAsked !== undefined) matchedEarlier.add(fullEarlierKey);
        const isRep = im.page_state === rep.page_state;
        const isRand = randomKeys.has(key);
        const isCarried = earlierAsked !== undefined;

        if (isRep || isRand || isCarried) {
          const reason: TriageJudgedReason = isRep ? 'representative' : isRand ? 'random' : 'baseline';
          const asked = sortCriteria([...baseAsked, ...(earlierAsked ?? [])]);
          judged.push({
            view: im.view,
            page_state: im.page_state,
            reason,
            flags: c8Flags,
            image_sha256: im.sha256,
            tiles: [{ index: 0, asked }],
          });
        } else {
          notJudged.push({
            view: im.view,
            page_state: im.page_state,
            reason: 'not-sampled',
            detail: `not in random sample; same view as ${vid}/${rep.page_state}`,
          });
        }
      }
    }

    members.push({
      run: index.build_sha,
      target: 'ariadne-ui',
      member: { name: size, width: sz.width, height: sz.height },
      findings_sha256: c8.sha256,
      judged,
      not_judged: notJudged,
    });
  }

  const missingEarlier = [...earlierByKey.keys()]
    .filter((k) => !matchedEarlier.has(k))
    .sort()
    .map((k) => k.split('\0').join('/'));
  if (missingEarlier.length > 0) {
    throw new TriageError(`--earlier contains image key(s) missing from the capture index: ${missingEarlier.join(', ')}`);
  }

  const file: TriageCaptureIndexFile = {
    schema: TRIAGE_SCHEMA,
    kind: TRIAGE_KIND,
    form: 'capture-index',
    build_sha: index.build_sha,
    index_sha256: sha256(indexRaw),
    rule: { r: config.r, min: config.min, seed_sha256: config.seed_sha256 },
    members,
  };
  const text = `${JSON.stringify(file, null, 2)}\n`;
  assertNoSecrets(text, null, 'triage.json');
  return { file, text };
}

// ---------- Parser and writer (Q4) ----------

/** Strict Q4 parser: refuses unknown schema, kind, or form. */
export function parseTriageFile(text: string): TriageFile {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new TriageError(`triage.json is not valid JSON: ${(e as Error).message}`);
  }
  if (!isMap(doc) || doc.schema !== TRIAGE_SCHEMA || doc.kind !== TRIAGE_KIND) {
    throw new TriageError(`not an ariadne triage file (schema ${JSON.stringify((doc as Record<string, unknown>)?.schema)}, kind ${JSON.stringify((doc as Record<string, unknown>)?.kind)})`);
  }
  if (doc.form !== 'crawl' && doc.form !== 'capture-index') {
    throw new TriageError(`unknown triage form ${JSON.stringify(doc.form)}`);
  }
  if (!isMap(doc.rule) || typeof doc.rule.r !== 'number' || typeof doc.rule.min !== 'number' || typeof doc.rule.seed_sha256 !== 'string') {
    throw new TriageError('triage.json rule must carry { r, min, seed_sha256 }');
  }
  if (!Array.isArray(doc.members)) throw new TriageError('triage.json members must be a list');
  return doc as unknown as TriageFile;
}

/**
 * Writes triage.json into a new or empty folder under `root` (default /pantheon/scratch/). `inputs` are the folders
 * the triage read: an --out that is, holds or lies in one of them is refused before anything is created.
 */
export function writeTriageFile(outDir: string, text: string, opts: { root?: string; inputs?: readonly string[] } = {}): string {
  const root = opts.root ?? TRIAGE_OUT_ROOT;
  if (hasParentComponent(outDir)) {
    throw new TriageError('--out must not hold a `..` component (after a link it names another folder than it reads as); nothing created');
  }
  if (!isAbsolute(outDir) || !resolve(outDir).startsWith(`${resolve(root)}${sep}`)) {
    throw new TriageError(`--out must be a folder under ${root}/`);
  }
  // Checked and written at one path: links in the existing part followed, before anything is created.
  const real = writeTarget(outDir);
  const realRoot = writeTarget(root);
  if (real === null || realRoot === null || !real.startsWith(`${realRoot}${sep}`)) {
    throw new TriageError(`--out must resolve under ${root}/`);
  }
  const overlapped = (opts.inputs ?? []).find((dir) => pathsOverlap(real, dir));
  if (overlapped !== undefined) {
    throw new TriageError(`--out overlaps the input folder ${overlapped}; nothing created`);
  }
  if (existsSync(real) && readdirSync(real).length > 0) {
    throw new TriageError('--out must be a new or empty folder');
  }
  mkdirSync(real, { recursive: true, mode: 0o700 });
  const realOut = realpathSync.native(real);
  if (!realOut.startsWith(`${realpathSync.native(root)}${sep}`)) {
    throw new TriageError(`--out must resolve under ${root}/`);
  }
  const target = join(realOut, TRIAGE_FILE);
  writeFileSync(target, text, { mode: 0o600, flag: 'wx' });
  return target;
}

/** The knobs of one overlay, or, for several (one per public site), of each under its own `target`. */
export function readOverlaysTriageOptions(overlayPaths: readonly string[]): CrawlTriageOptions {
  if (overlayPaths.length === 1) return readOverlayTriageOptions(overlayPaths[0]!);
  const byTarget = new Map<string, CrawlTriageOptions>();
  for (const path of overlayPaths) {
    const opts = readOverlayTriageOptions(path);
    const doc = readYaml(path);
    const target = isMap(doc) && typeof doc.target === 'string' ? doc.target : '';
    if (!target || byTarget.has(target)) throw new TriageError(`overlay ${path}: with several overlays, each needs a target of its own`);
    byTarget.set(target, opts);
  }
  return { byTarget };
}

/** Extracts triage-relevant knobs from a committed overlay YAML (no status check: dry triage can read drafts). */
export function readOverlayTriageOptions(overlayPath: string): CrawlTriageOptions {
  if (!existsSync(overlayPath) || !lstatSync(overlayPath).isFile()) {
    throw new TriageError(`overlay not found: ${overlayPath}`);
  }
  const doc = readYaml(overlayPath);
  if (!isMap(doc)) throw new TriageError(`overlay ${overlayPath}: expected a YAML mapping`);
  const opts: CrawlTriageOptions = {};
  if (isMap(doc.tiling) && typeof doc.tiling.min_last_fraction === "number") {
    const f = doc.tiling.min_last_fraction;
    if (!(f > 0 && f <= 1)) throw new TriageError(`overlay ${overlayPath}: tiling.min_last_fraction must be in (0, 1]`);
    opts.minLastFraction = f;
  }
  if (typeof doc.cleanliness_on_flagged_later_tiles === "boolean") {
    opts.cleanlinessOnFlaggedLaterTiles = doc.cleanliness_on_flagged_later_tiles;
  }
  if (isMap(doc.not_judged_members)) {
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(doc.not_judged_members)) {
      if (typeof v !== "string" || !v.trim()) {
        throw new TriageError(`overlay ${overlayPath}: not_judged_members.${k} must be a non-empty string`);
      }
      map[k] = v.trim();
    }
    opts.notJudgedMembers = map;
  }
  return opts;
}
