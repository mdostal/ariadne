// The scorecard builder of plan ui-quality-passes (contract C13, the tool half; story scorecard-builder). The
// three grade stories run it and own the files it writes; this file writes no scorecard of its own.
//
//   node --import tsx scripts/ui-quality/scorecard.ts --kind baseline|regrade|final --build <sha>
//     --current <C4 folder>        (repeatable) the current session's judge reports, judge-*.json at any depth
//     [--baseline <C4 folder>]     (repeatable) the baseline reports re-judged in the same session
//     [--index <index.json>]       (repeatable) the capture index (C5) of each build
//     [--checks <sha>=<folder>]    (repeatable) the known-failure folder (C8, ui/e2e/known-failures) at that build
//     [--suite <suite.json>]       (repeatable) a browser-suite record (below), one per build
//     [--settings <file>]          judge settings (C10); default scenarios/ui-quality/judge-settings.yaml
//     [--budgets <file>]           performance budgets (C11); default scripts/perf/budgets.json when it exists
//     [--findings <file>]          the findings file (C12); default docs/ui-quality/findings.json. Required for
//                                  regrade and final; a path that does not exist is refused, never read as empty
//     [--measured <file>]          measured values beside readability and touch-comfort cells (below)
//     [--upstream <file>]          upstream changes (below)
//     [--out <folder>]             default docs/ui-quality; writes scorecard-<kind>.md and scorecard-<kind>.json
// Run it through scripts/env.sh. Spend to date is the ledger sum from scripts/ui-quality/ledger.ts (the host
// ledger, under its lock); the builder never adds ledger lines up itself and never appends one. It calls no
// model and holds no key. View entries come only through scripts/ui-quality/manifest.ts; YAML is parsed only by
// its readYaml; findings are read only through scripts/ui-quality/findings.ts.
//
// The gate (planner decision 5, locked decision 3). Per view: `met`, `leftovers` or `not-evaluated`.
//   - not-evaluated: no suite record for the build, a suite record that did not hold, no known-failure folder
//     for the build, a budget the view's C1 entry lists that has no row in the budgets file, or a suite record
//     that does not cover the view: every check of its C1 entry at every size it runs at (C9 check_sizes, else
//     the entry's sizes), every test, and every asserted budget (a row whose value is null is reported, not
//     asserted, and needs no coverage).
//   - otherwise, with the suite green at the build, the failing checks are exactly the C8 files present for
//     the view in that folder ("<check>@<size>" for each listed size); the gate is `met` when there are none
//     and the view has no open finding at blocker or major with confirmation `check` or `agent`; else
//     `leftovers`. The gate reads severity and confirmation from C12 and never a score.
// Scores advise. A cell is keyed by view, page state, persona, criterion and condition; across scroll stops it
// reports the lowest per-image median, that image's range and its stop. Nothing is averaged or summed, no
// score is compared with a line, and no score reaches a gate. A cell with no scored image prints "unscored"
// (median null in the JSON). A paired cell has `changed` and `direction` by the change rule of the judge
// settings, "medians differ and ranges do not overlap"; ranges overlap when they share any value, an endpoint
// included. Direction is better when the current median is higher, worse when lower, none otherwise.
//
// Quoted data. Finding text, region and note (C4 and C12), upstream summaries and measured-value labels are
// data. The Markdown prints finding text, region, note and upstream summaries only inside block quotes, escaped
// so that markup shows as characters; the JSON holds them as plain strings. No other part of the scorecard is
// built from them, and none of them is read as an instruction, a path or a command.
//
// Judge reports. For kinds regrade and final every report needs counted_findings, a scroll stop and a build
// SHA; the draft shape of judge-session.ts (none of those) is read only for a baseline, and the header counts
// each draft case. A scored cell under min_valid_asks valid asks is refused. A report whose model.reported is not
// the settings' judge.reported_version is refused (for kinds regrade and final, one that reports no model too).
// Report folders are walked without following links.
//
// Graded sessions (calibration-run review rounds 2 and 3). Every folder that holds a judge report must hold the
// session.json judge-session.ts wrote beside it, and that record must say: kind `grade` and mode walk (set mode is
// calibration and proof mode a proof: never a grade; view mode holds no set), a calibration_set with entries (the set
// re-judged in the same session), settings_source the settings file (not flags) and settings equal to its model,
// temperature, thinking and asks, no `interrupted`, `stopped` or `discarded`, and exit 0 (a session with a failed image
// lacks its cells). It lists its reports with a SHA-256 each (`reports`, `report_sha256`): only listed reports are
// graded, and a folder with an unlisted judge-*.json, a listed report missing or a listed report whose SHA-256 differs
// is refused. Beside it, recal.json (written by `calibration-table.ts --recal`, format `calibration` below) must name
// the session, hold the SHA-256 of this session.json and of each set report (recomputed here), hold
// max_status_changes equal to the settings' recal_tolerance with status_changes within it, name as reference_session
// the session of the committed scenarios/ui-quality/calibration/reference.json, be inside tolerance, and record that
// usable_if still holds on the re-judged set (bar_holds; C10 as amended by the planner's ruling of review round 3).
// The set's own reports (judge-<set id>.json, listed in calibration_set) are not cells of the grade and are skipped.
// Each report's request must be the settings' request (temperature, thinking, max_output_tokens, structured_output),
// its model.requested the settings' model and each cell hold one score per ask of the settings. The header shows the
// current session's recal.json result; there is no --calibration input.
//
// Formats this story fixes (each `schema: 1`, unknown keys and schemas rejected; producers in outline C13):
//   suite record   { schema, build_sha, recorded, configs: [ { config, held } ],
//                    covered: [ { view, checks: ["check-<n>@<size>"], tests: ["<test or budget id>"] } ] }:
//                  the browser suite at a build and what it ran per view; it held when every config held.
//   calibration    { schema, session, bar_holds, status_changes, inside_tolerance, max_status_changes,
//                    reference_session, session_sha256, set_reports: { <file>: <sha256> } [, changes, bar_why_not] }
//                  (recal.json from calibration-table.ts --recal)
//   measured       { schema, values: [ { view, page_state, size, condition, name, value } ] }
//   upstream       { schema, changes: [ { sha, summary } ] }
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { C8_FAMILIES, readFamily, type KnownFailure } from '../../test/known-failures.ts';
import { blocksGate, CRITERIA, FORBIDDEN_CHAR, readBoundedText, readFindings, SEVERITIES, SIZE_IDS, type FindingRecord } from './findings.ts';
import { ledgerSum, PRODUCTION, type LedgerPaths } from './ledger.ts';
import {
  BUDGETS_PATH, describe as describeValue, loadSizes, loadThresholds, loadViews, MANIFEST_DIR, readYaml, REPO_ROOT, sizesForCheck, THRESHOLDS_PATH, VIEW_IDS,
  type SizesTable, type Thresholds, type ViewEntry,
} from './manifest.ts';

export const KINDS = ['baseline', 'regrade', 'final'] as const;
export type ScorecardKind = (typeof KINDS)[number];
/** The one change rule the builder knows (C10). Settings that name another are refused. */
export const CHANGE_RULE = 'medians differ and ranges do not overlap';
export const SETTINGS_PATH = join(MANIFEST_DIR, 'judge-settings.yaml');
export const FINDINGS_PATH = join(REPO_ROOT, 'docs', 'ui-quality', 'findings.json');
export const OUT_DIR = join(REPO_ROOT, 'docs', 'ui-quality');
/** Criteria whose cells carry the measured values (C13). */
export const MEASURED_CRITERIA = ['readability', 'touch-comfort'] as const;
export const NOT_YET_MEASURED = 'not yet measured';
export const EMULATION_ONLY = 'emulation only';
export const NOT_THIS_EPIC = "not this epic's change";
/** No JSON input larger than this is read. */
export const MAX_INPUT_BYTES = 4 * 1024 * 1024;

const SHA_RE = /^[0-9a-f]{7,40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const NAME_RE = /^[a-z][a-z0-9-]*$/;

/** An input file that breaks its contract, naming the file and the reason. */
export class InputError extends Error {
  constructor(readonly file: string, readonly reason: string) {
    super(`${file}: ${reason}`);
    this.name = 'InputError';
  }
}

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => Number.isInteger(v);
const shown = (path: string): string => {
  const rel = relative(REPO_ROOT, path);
  return rel.startsWith('..') || rel === '' ? path : rel.split(sep).join('/');
};

/** Checks keys: no unknown key, every required key present; `optional` keys may be absent. */
function keys(file: string, where: string, o: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): void {
  const at = where ? ` in ${where}` : '';
  for (const k of Object.keys(o)) if (!required.includes(k) && !optional.includes(k)) throw new InputError(file, `unknown key "${k}"${at}`);
  for (const k of required) if (!(k in o)) throw new InputError(file, `missing key "${k}"${at}`);
}

function schemaOne(file: string, o: Record<string, unknown>): void {
  if (o.schema !== 1) throw new InputError(file, `unknown schema ${describeValue(o.schema)}; this reader knows schema 1`);
}

function readJson(path: string): unknown {
  const file = shown(path);
  let text: string;
  try {
    text = readBoundedText(path, MAX_INPUT_BYTES);
  } catch (e) {
    throw new InputError(file, `cannot be read: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message.slice(0, 120)}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new InputError(file, `not valid JSON: ${(e as Error).message.slice(0, 200)}`);
  }
}

// ------------------------------------------------------------------------------------------ C4 judge report

export interface C4Cell {
  criterion: string;
  scores: (number | null)[];
  median: number | null;
  range: [number, number] | null;
  valid_asks: number;
  status: 'scored' | 'unscored';
}
export interface C4Finding { ask: number; criterion: string; severity: string; region: string; text: string }
export interface C4Counted { criterion: string; severity: string; asks: number[] }
export interface JudgeReport {
  file: string;
  session: string;
  judged_at: string;
  images: { role: string; path: string; sha256: string }[];
  view: string;
  page_state: string;
  context: { size: string | null; scroll_stop: number | null; condition: string | null; build_sha: string | null };
  persona: string;
  persona_hash: string | null;
  simman_sha: string | null;
  prompt_hash: string | null;
  rubric_hash: string | null;
  model: { requested: string | null; reported: string | null };
  /** The request as the judge recorded it (C4), or null for a draft report without one. */
  request: Record<string, unknown> | null;
  cells: C4Cell[];
  findings: C4Finding[];
  counted_findings: C4Counted[];
  /** False when the report has no counted_findings key (the draft shape); then counted_findings is []. */
  counted_findings_present: boolean;
}

/** What a reader of judge reports allows: the draft shape (kinds other than regrade and final) and min_valid_asks. */
export interface ReportRules { allowDraft: boolean; minValidAsks: number }

const C4_KEYS = ['schema', 'session', 'judged_at', 'images', 'view', 'page_state', 'context', 'persona', 'persona_hash', 'simman_sha', 'prompt_hash', 'rubric_hash', 'model', 'request', 'cells', 'findings', 'usage'] as const;
/** Optional keys: session_id (the draft runner adds it) and counted_findings (absent from the draft, default []). */
const C4_OPTIONAL = ['session_id', 'counted_findings'] as const;

const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

/** The median rule of C4: the lower of the two middle values for an even count. */
export function lowerMedian(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
}

/**
 * Parses and validates one C4 report. The draft shape (no counted_findings, a null scroll stop or build SHA) is
 * accepted only when `rules.allowDraft`; a scored cell needs at least `rules.minValidAsks` valid asks.
 */
export function parseJudgeReport(doc: unknown, path: string, views: ReadonlyMap<string, ViewEntry>, rules: ReportRules): JudgeReport {
  const file = shown(path);
  const fail = (why: string): never => { throw new InputError(file, why); };
  if (!isMap(doc)) return fail('is not an object');
  keys(file, '', doc, C4_KEYS, C4_OPTIONAL);
  schemaOne(file, doc);
  if (typeof doc.session !== 'string' || !doc.session) fail('session is not a name');
  if (typeof doc.judged_at !== 'string' || Number.isNaN(Date.parse(doc.judged_at))) fail('judged_at is not a timestamp');
  if (!Array.isArray(doc.images) || doc.images.length === 0) fail('images is not a non-empty list');
  const images = (doc.images as unknown[]).map((im, i) => {
    if (!isMap(im)) return fail(`image ${i} is not an object`);
    keys(file, `image ${i}`, im, ['role', 'path', 'sha256']);
    if (!['subject', 'before', 'after'].includes(im.role as string)) fail(`image ${i} role is not subject, before or after`);
    if (typeof im.path !== 'string' || typeof im.sha256 !== 'string' || !SHA256_RE.test(im.sha256)) fail(`image ${i} needs a path and a SHA-256`);
    return { role: im.role as string, path: im.path as string, sha256: im.sha256 as string };
  });
  const entry = views.get(doc.view as string);
  if (!entry) return fail(`view ${describeValue(doc.view)} is not a C1 view id`);
  if (typeof doc.page_state !== 'string' || !(doc.page_state in entry.page_states)) fail(`page_state ${describeValue(doc.page_state)} is not a page state of ${entry.id}`);
  const ctx = doc.context;
  if (!isMap(ctx)) return fail('context is not an object');
  keys(file, 'context', ctx, ['size', 'scroll_stop', 'condition', 'build_sha']);
  if (!(ctx.size === null || (SIZE_IDS as readonly unknown[]).includes(ctx.size))) fail(`context.size ${describeValue(ctx.size)} is not a C15 size id`);
  if (!(ctx.scroll_stop === null || (isInt(ctx.scroll_stop) && ctx.scroll_stop >= 0 && ctx.scroll_stop < entry.scroll_stops.length))) {
    fail(`context.scroll_stop ${describeValue(ctx.scroll_stop)} is not a stop index of ${entry.id}`);
  }
  if (!(ctx.condition === null || ctx.condition === 'light' || ctx.condition === 'dark')) fail('context.condition is not light or dark');
  if (!(ctx.build_sha === null || (typeof ctx.build_sha === 'string' && SHA_RE.test(ctx.build_sha)))) fail('context.build_sha is not a commit SHA');
  if (!rules.allowDraft) {
    if (ctx.build_sha === null) fail('context.build_sha is null; a regrade or final scorecard needs the build of every report');
    if (ctx.scroll_stop === null) fail('context.scroll_stop is null; a regrade or final scorecard needs the stop of every report');
    if (!('counted_findings' in doc)) fail('has no counted_findings; a regrade or final scorecard needs them');
  }
  if (typeof doc.persona !== 'string' || !NAME_RE.test(doc.persona)) fail('persona is not a persona id');
  for (const k of ['persona_hash', 'simman_sha', 'prompt_hash', 'rubric_hash'] as const) if (!strOrNull(doc[k])) fail(`${k} is not a string or null`);
  const model = doc.model;
  if (!isMap(model)) return fail('model is not an object');
  keys(file, 'model', model, ['requested', 'reported']);
  if (!strOrNull(model.requested) || !strOrNull(model.reported)) fail('model.requested and model.reported are strings or null');
  if (!(doc.request === null || isMap(doc.request))) fail('request is not an object');
  if (isMap(doc.request)) keys(file, 'request', doc.request, ['temperature', 'thinking', 'max_output_tokens', 'structured_output']);
  if (!(doc.usage === null || isMap(doc.usage))) fail('usage is not an object');
  if (isMap(doc.usage)) keys(file, 'usage', doc.usage, ['calls', 'retries', 'input_tokens', 'output_tokens']);
  if (!Array.isArray(doc.cells)) return fail('cells is not a list');
  const seen = new Set<string>();
  const cells = (doc.cells as unknown[]).map((c, i): C4Cell => {
    const where = `cell ${i}`;
    if (!isMap(c)) return fail(`${where} is not an object`);
    keys(file, where, c, ['criterion', 'scores', 'median', 'range', 'valid_asks', 'status']);
    if (!(CRITERIA as readonly unknown[]).includes(c.criterion)) fail(`${where} criterion ${describeValue(c.criterion)} is not a C2 criterion id`);
    if (seen.has(c.criterion as string)) fail(`${where} repeats the criterion ${c.criterion as string}`);
    seen.add(c.criterion as string);
    if (!Array.isArray(c.scores) || !c.scores.every((s) => s === null || (isInt(s) && s >= 1 && s <= 5))) fail(`${where} scores is not a list of 1 to 5 or null`);
    const valid = (c.scores as (number | null)[]).filter((s): s is number => s !== null);
    if (!isInt(c.valid_asks) || c.valid_asks !== valid.length) fail(`${where} valid_asks is not the number of valid scores`);
    if (c.status === 'unscored') {
      // A reply that is not strict JSON is never turned into a number: an unscored cell carries no median.
      if (c.median !== null || c.range !== null) fail(`${where} is unscored but carries a median or a range`);
      return { criterion: c.criterion as string, scores: c.scores as (number | null)[], median: null, range: null, valid_asks: c.valid_asks as number, status: 'unscored' };
    }
    if (c.status !== 'scored') return fail(`${where} status is not scored or unscored`);
    if (valid.length === 0) fail(`${where} is scored with no valid ask`);
    if (valid.length < rules.minValidAsks) fail(`${where} is scored with ${valid.length} valid asks, under min_valid_asks ${rules.minValidAsks}`);
    const r = c.range;
    if (!isInt(c.median) || !Array.isArray(r) || r.length !== 2 || !isInt(r[0]) || !isInt(r[1])) return fail(`${where} needs an integer median and a range [lo, hi]`);
    if (c.median !== lowerMedian(valid)) fail(`${where} median is not the median of its valid scores`);
    if (r[0] !== Math.min(...valid) || r[1] !== Math.max(...valid)) fail(`${where} range is not the lowest and highest valid score`);
    return { criterion: c.criterion as string, scores: c.scores as (number | null)[], median: c.median, range: [r[0], r[1]], valid_asks: c.valid_asks as number, status: 'scored' };
  });
  if (!Array.isArray(doc.findings)) return fail('findings is not a list');
  const findings = (doc.findings as unknown[]).map((f, i): C4Finding => {
    const where = `finding ${i}`;
    if (!isMap(f)) return fail(`${where} is not an object`);
    keys(file, where, f, ['ask', 'criterion', 'severity', 'region', 'text']);
    if (!isInt(f.ask) || f.ask < 0) fail(`${where} ask is not an ask index`);
    if (!(CRITERIA as readonly unknown[]).includes(f.criterion)) fail(`${where} criterion is not a C2 criterion id`);
    if (!(SEVERITIES as readonly unknown[]).includes(f.severity)) fail(`${where} severity is not blocker, major or minor`);
    if (typeof f.region !== 'string' || typeof f.text !== 'string') fail(`${where} region and text are strings`);
    return { ask: f.ask as number, criterion: f.criterion as string, severity: f.severity as string, region: f.region as string, text: f.text as string };
  });
  const countedRaw = doc.counted_findings ?? [];
  if (!Array.isArray(countedRaw)) return fail('counted_findings is not a list');
  const counted = countedRaw.map((f, i): C4Counted => {
    const where = `counted finding ${i}`;
    if (!isMap(f)) return fail(`${where} is not an object`);
    keys(file, where, f, ['criterion', 'severity', 'asks']);
    if (!(CRITERIA as readonly unknown[]).includes(f.criterion)) fail(`${where} criterion is not a C2 criterion id`);
    if (!(SEVERITIES as readonly unknown[]).includes(f.severity)) fail(`${where} severity is not blocker, major or minor`);
    if (!Array.isArray(f.asks) || !f.asks.every((a) => isInt(a) && a >= 0)) fail(`${where} asks is not a list of ask indexes`);
    return { criterion: f.criterion as string, severity: f.severity as string, asks: f.asks as number[] };
  });
  return {
    file, session: doc.session as string, judged_at: doc.judged_at as string, images, view: entry.id, page_state: doc.page_state as string,
    context: { size: ctx.size as string | null, scroll_stop: ctx.scroll_stop as number | null, condition: ctx.condition as string | null, build_sha: ctx.build_sha as string | null },
    persona: doc.persona as string, persona_hash: doc.persona_hash as string | null, simman_sha: doc.simman_sha as string | null,
    prompt_hash: doc.prompt_hash as string | null, rubric_hash: doc.rubric_hash as string | null,
    model: { requested: model.requested as string | null, reported: model.reported as string | null },
    request: isMap(doc.request) ? doc.request : null, cells, findings, counted_findings: counted,
    counted_findings_present: 'counted_findings' in doc,
  };
}

/** Every judge-*.json under `dir`, at any depth, in path order. A symbolic link anywhere below is refused. */
export function judgeReportFiles(dir: string): string[] {
  if (!existsSync(dir) || !lstatSync(dir).isDirectory()) throw new InputError(shown(dir), 'is not a folder of judge reports (a link is refused)');
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) throw new InputError(shown(p), 'is a symbolic link; the report folders are read without following links');
      if (st.isDirectory()) walk(p);
      else if (st.isFile() && /^judge-.*\.json$/.test(name)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

export function readJudgeReports(dirs: readonly string[], views: ReadonlyMap<string, ViewEntry>, rules: ReportRules): JudgeReport[] {
  return dirs.flatMap((d) => judgeReportFiles(d)).map((f) => parseJudgeReport(readJson(f), f, views, rules));
}

// ------------------------------------------------------------------------------------------ C8, suite record

/** The C8 files of every family under `root` (the folder that holds the family folders). */
export function readKnownFailures(root: string): KnownFailure[] {
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new InputError(shown(root), 'is not a known-failure folder');
  for (const name of readdirSync(root)) {
    if (!(C8_FAMILIES as readonly string[]).includes(name)) throw new InputError(shown(join(root, name)), 'is not a known-failure family folder');
  }
  return C8_FAMILIES.flatMap((family) => {
    try {
      return [...readFamily(family, root).values()].map(({ file: _file, ...kf }) => kf);
    } catch (e) {
      throw new InputError(shown(join(root, family)), (e as Error).message);
    }
  });
}

/** What a suite run covered for one view: each "<check>@<size>" it ran, and each test id (and asserted budget id). */
export interface SuiteCoverage { view: string; checks: string[]; tests: string[] }
export interface SuiteRecord {
  file: string; build_sha: string; recorded: string; configs: { config: string; held: boolean }[]; held: boolean;
  covered: Map<string, { checks: Set<string>; tests: Set<string> }>;
}

const COVERED_CHECK_RE = /^check-(?:[1-9]|1[01])@[a-z][a-z0-9-]*$/;
const TEST_ID_RE = /^[a-z][a-z0-9.-]*$/;

export function readSuiteRecord(path: string): SuiteRecord {
  const file = shown(path);
  const doc = readJson(path);
  if (!isMap(doc)) throw new InputError(file, 'is not an object');
  keys(file, '', doc, ['schema', 'build_sha', 'recorded', 'configs', 'covered']);
  schemaOne(file, doc);
  if (typeof doc.build_sha !== 'string' || !SHA_RE.test(doc.build_sha)) throw new InputError(file, 'build_sha is not a commit SHA');
  if (typeof doc.recorded !== 'string' || Number.isNaN(Date.parse(doc.recorded))) throw new InputError(file, 'recorded is not a timestamp');
  if (!Array.isArray(doc.configs) || doc.configs.length === 0) throw new InputError(file, 'configs is not a non-empty list');
  const configs = doc.configs.map((c, i) => {
    if (!isMap(c)) throw new InputError(file, `config ${i} is not an object`);
    keys(file, `config ${i}`, c, ['config', 'held']);
    if (typeof c.config !== 'string' || !c.config || typeof c.held !== 'boolean') throw new InputError(file, `config ${i} needs a config path and held true or false`);
    return { config: c.config, held: c.held };
  });
  if (!Array.isArray(doc.covered)) throw new InputError(file, 'covered is not a list');
  const covered = new Map<string, { checks: Set<string>; tests: Set<string> }>();
  doc.covered.forEach((c, i) => {
    const where = `covered ${i}`;
    if (!isMap(c)) throw new InputError(file, `${where} is not an object`);
    keys(file, where, c, ['view', 'checks', 'tests']);
    if (typeof c.view !== 'string' || !(VIEW_IDS as readonly string[]).includes(c.view)) throw new InputError(file, `${where} view ${describeValue(c.view)} is not a C1 view id`);
    if (covered.has(c.view)) throw new InputError(file, `${where} lists the view ${c.view} a second time`);
    if (!Array.isArray(c.checks) || !c.checks.every((x) => typeof x === 'string' && COVERED_CHECK_RE.test(x))) throw new InputError(file, `${where} checks is not a list of "check-<n>@<size>"`);
    if (!Array.isArray(c.tests) || !c.tests.every((x) => typeof x === 'string' && TEST_ID_RE.test(x))) throw new InputError(file, `${where} tests is not a list of test ids`);
    covered.set(c.view, { checks: new Set(c.checks as string[]), tests: new Set(c.tests as string[]) });
  });
  return { file, build_sha: doc.build_sha, recorded: doc.recorded, configs, held: configs.every((c) => c.held), covered };
}

/**
 * What a suite run must cover for a view's gate to be evaluated: each check of the C1 entry at each size it runs
 * at (C9's check_sizes, else the entry's sizes), each test of the entry, and each asserted budget row of the entry.
 */
export function requiredCoverage(entry: ViewEntry, thresholds: Thresholds | null, budgets: readonly BudgetRow[] | null): SuiteCoverage {
  return {
    view: entry.id,
    checks: entry.checks.flatMap((n) => sizesForCheck(entry, n, thresholds).map((size) => `check-${n}@${size}`)),
    tests: [...entry.tests, ...entry.budgets.filter((id) => budgets?.some((b) => b.id === id && isAsserted(b)))],
  };
}

// ------------------------------------------------------------------------------------------ C10, C11

export interface JudgeSettings {
  file: string;
  judge: { provider: string; model: string; reported_version: string };
  request: Record<string, unknown>;
  asks: number;
  retries: number;
  min_valid_asks: number;
  rejudge_unscored_fraction: number;
  change_rule: string;
  usable_if: Record<string, unknown>;
  recal_tolerance: { max_status_changes: number };
  on_model_version_change: string;
  prices: Record<string, unknown>;
  cost_per_image_usd: number | null;
}

const SETTINGS_KEYS = ['schema', 'judge', 'request', 'asks', 'retries', 'min_valid_asks', 'rejudge_unscored_fraction', 'change_rule', 'usable_if', 'recal_tolerance', 'on_model_version_change', 'prices', 'cost_per_image_usd'] as const;

/** Reads judge-settings.yaml (C10) with the loader's YAML rules. Refuses a change rule other than CHANGE_RULE. */
export function readJudgeSettings(path: string): JudgeSettings {
  const file = shown(path);
  let doc: unknown;
  try {
    doc = readYaml(path);
  } catch (e) {
    throw new InputError(file, (e as Error).message);
  }
  if (!isMap(doc)) throw new InputError(file, 'is not a mapping');
  keys(file, '', doc, SETTINGS_KEYS);
  schemaOne(file, doc);
  const judge = doc.judge;
  if (!isMap(judge)) throw new InputError(file, 'judge is not a mapping');
  keys(file, 'judge', judge, ['provider', 'model', 'reported_version']);
  for (const k of ['provider', 'model', 'reported_version'] as const) if (typeof judge[k] !== 'string') throw new InputError(file, `judge.${k} is not a string`);
  if (!isMap(doc.request)) throw new InputError(file, 'request is not a mapping');
  keys(file, 'request', doc.request, ['temperature', 'thinking', 'max_output_tokens', 'structured_output']);
  for (const k of ['asks', 'retries', 'min_valid_asks'] as const) if (!isInt(doc[k]) || (doc[k] as number) < 0) throw new InputError(file, `${k} is not a count`);
  if (typeof doc.rejudge_unscored_fraction !== 'number') throw new InputError(file, 'rejudge_unscored_fraction is not a number');
  if (doc.change_rule !== CHANGE_RULE) throw new InputError(file, `change_rule ${describeValue(doc.change_rule)} is not a rule this builder knows ("${CHANGE_RULE}")`);
  if (!isMap(doc.usable_if)) throw new InputError(file, 'usable_if is not a mapping');
  const tol = doc.recal_tolerance;
  if (!isMap(tol)) throw new InputError(file, 'recal_tolerance is not a mapping');
  keys(file, 'recal_tolerance', tol, ['max_status_changes']);
  if (!isInt(tol.max_status_changes)) throw new InputError(file, 'recal_tolerance.max_status_changes is not a count');
  if (typeof doc.on_model_version_change !== 'string') throw new InputError(file, 'on_model_version_change is not a string');
  if (!isMap(doc.prices)) throw new InputError(file, 'prices is not a mapping');
  if (!(doc.cost_per_image_usd === null || typeof doc.cost_per_image_usd === 'number')) throw new InputError(file, 'cost_per_image_usd is not a number or null');
  return {
    file, judge: judge as JudgeSettings['judge'], request: doc.request, asks: doc.asks as number, retries: doc.retries as number,
    min_valid_asks: doc.min_valid_asks as number, rejudge_unscored_fraction: doc.rejudge_unscored_fraction, change_rule: doc.change_rule,
    usable_if: doc.usable_if, recal_tolerance: { max_status_changes: tol.max_status_changes }, on_model_version_change: doc.on_model_version_change,
    prices: doc.prices, cost_per_image_usd: doc.cost_per_image_usd as number | null,
  };
}

export interface BudgetRow { id: string; metric: string; view: string; comparator: string; value?: number | null; reference?: string; factor?: number; seed: string; at_states: number | null; asserted_in: string | null }

/** Reads scripts/perf/budgets.json (C11). Each row has `value` or `reference` (with an optional `factor`). */
export function readBudgets(path: string): BudgetRow[] {
  const file = shown(path);
  const doc = readJson(path);
  if (!isMap(doc)) throw new InputError(file, 'is not an object');
  keys(file, '', doc, ['schema', 'budgets']);
  schemaOne(file, doc);
  if (!Array.isArray(doc.budgets)) throw new InputError(file, 'budgets is not a list');
  const ids = new Set<string>();
  return doc.budgets.map((b, i): BudgetRow => {
    const where = `budget ${i}`;
    if (!isMap(b)) throw new InputError(file, `${where} is not an object`);
    keys(file, where, b, ['id', 'metric', 'view', 'comparator', 'seed', 'at_states', 'asserted_in'], ['value', 'reference', 'factor']);
    if (typeof b.id !== 'string' || !NAME_RE.test(b.id) || ids.has(b.id)) throw new InputError(file, `${where} id is not a unique budget id`);
    ids.add(b.id);
    if (('value' in b) === ('reference' in b)) throw new InputError(file, `${where} needs exactly one of value and reference`);
    if ('factor' in b && !('reference' in b)) throw new InputError(file, `${where} has a factor without a reference`);
    if ('value' in b && !(b.value === null || typeof b.value === 'number')) throw new InputError(file, `${where} value is not a number or null`);
    if ('reference' in b && typeof b.reference !== 'string') throw new InputError(file, `${where} reference is not a string`);
    if ('factor' in b && typeof b.factor !== 'number') throw new InputError(file, `${where} factor is not a number`);
    for (const k of ['metric', 'view', 'comparator', 'seed'] as const) if (typeof b[k] !== 'string') throw new InputError(file, `${where} ${k} is not a string`);
    if (!(b.at_states === null || isInt(b.at_states))) throw new InputError(file, `${where} at_states is not a count or null`);
    if (!strOrNull(b.asserted_in)) throw new InputError(file, `${where} asserted_in is not a path or null`);
    return b as unknown as BudgetRow;
  });
}

/** A budget row is asserted unless its value is null (C11: such a row is reported, not asserted). */
export const isAsserted = (b: BudgetRow): boolean => !('value' in b) || b.value !== null;

// ------------------------------------------------------------------------------------------ optional inputs

/** The recalibration result as the scorecard header shows it. */
export interface CalibrationResult { session: string; bar_holds: boolean; status_changes: number; inside_tolerance: boolean }

/** recal.json as calibration-table.ts --recal writes it (review round 3, findings G and I: the binding fields). */
export interface RecalRecord extends CalibrationResult {
  max_status_changes: number; reference_session: string; session_sha256: string; set_reports: Record<string, string>;
}

export function readCalibration(path: string): RecalRecord {
  const file = shown(path);
  const doc = readJson(path);
  if (!isMap(doc)) throw new InputError(file, 'is not an object');
  keys(file, '', doc, ['schema', 'session', 'bar_holds', 'status_changes', 'inside_tolerance', 'max_status_changes', 'reference_session', 'session_sha256', 'set_reports'], ['changes', 'bar_why_not']);
  schemaOne(file, doc);
  if (typeof doc.session !== 'string' || typeof doc.bar_holds !== 'boolean' || !isInt(doc.status_changes) || typeof doc.inside_tolerance !== 'boolean') {
    throw new InputError(file, 'needs session, bar_holds, status_changes and inside_tolerance');
  }
  if (!isInt(doc.max_status_changes) || typeof doc.reference_session !== 'string') throw new InputError(file, 'needs max_status_changes (a count) and reference_session (a session id)');
  if (typeof doc.session_sha256 !== 'string' || !SHA256_RE.test(doc.session_sha256)) throw new InputError(file, 'session_sha256 is not a SHA-256');
  const sr = doc.set_reports;
  if (!isMap(sr) || !Object.values(sr).every((h) => typeof h === 'string' && SHA256_RE.test(h))) throw new InputError(file, 'set_reports is not a map of report file to SHA-256');
  return {
    session: doc.session, bar_holds: doc.bar_holds, status_changes: doc.status_changes, inside_tolerance: doc.inside_tolerance,
    max_status_changes: doc.max_status_changes, reference_session: doc.reference_session, session_sha256: doc.session_sha256, set_reports: sr as Record<string, string>,
  };
}

/** The file `calibration-table.ts --recal` writes beside a session's session.json. */
export const RECAL_FILE = 'recal.json';
export const SESSION_FILE = 'session.json';
/** The settings file a graded session must have read (judge-session.ts SETTINGS_REL). */
export const SETTINGS_REL = 'scenarios/ui-quality/judge-settings.yaml';
/** The committed reference the recalibration compares with (C10; calibration-table.ts --recal reads only this file). */
export const REFERENCE_REL = 'scenarios/ui-quality/calibration/reference.json';
export const REFERENCE_PATH = join(REPO_ROOT, REFERENCE_REL);
const REPORT_NAME_RE = /^judge-.*\.json$/;
const fileSha256 = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** The session_id of a reference.json (the session the reference was made from). */
export function readReferenceSession(path: string): string {
  const doc = readJson(path);
  if (!isMap(doc) || typeof doc.session_id !== 'string' || !doc.session_id) throw new InputError(shown(path), 'has no session_id');
  return doc.session_id;
}

export const NOT_ASKED_LABEL = 'not asked (decision 32)';

export interface SessionTriageNotAsked { criterion: string; reason: string }
export interface SessionTriageEntry {
  view: string;
  page_state: string;
  persona: string;
  size: string;
  asked: string[];
  not_asked: SessionTriageNotAsked[];
}
export interface GradedSession {
  dir: string;
  session_id: string;
  set_reports: string[];
  reports: string[];
  recal: CalibrationResult;
  triage?: { judged: SessionTriageEntry[] };
}

/**
 * [calibration-run review round 2, findings A, B, F; recalibration check] The session.json and recal.json of a folder
 * of judge reports, as a grade needs them (see the header). Throws an InputError naming the file and the reason.
 */
export function readGradedSession(dir: string, settings: JudgeSettings, referencePath: string = REFERENCE_PATH): GradedSession {
  const recordPath = join(dir, SESSION_FILE);
  const file = shown(recordPath);
  if (!existsSync(recordPath)) throw new InputError(file, 'is missing: a folder of judge reports must be a judge-session.ts session folder with its session.json');
  const doc = readJson(recordPath);
  if (!isMap(doc)) throw new InputError(file, 'is not an object');
  schemaOne(file, doc);
  if (typeof doc.session_id !== 'string' || !doc.session_id) throw new InputError(file, 'has no session_id');
  if (doc.interrupted !== undefined) throw new InputError(file, `records an interrupted session (${describeValue(doc.interrupted)}); its reports are no grade`);
  if (doc.stopped !== undefined) throw new InputError(file, 'records a session that stopped before its end; its reports are no grade');
  if (doc.discarded !== undefined) throw new InputError(file, 'records a discarded session; its reports are no grade');
  // [review round 3, finding H] A session that ended with a failed image (exit 4) lacks that image's cells.
  if (doc.exit !== 0) throw new InputError(file, `records exit ${describeValue(doc.exit)}, not 0: a session with a failed image is no grade (its cells are missing)`);
  if (doc.kind !== 'grade' || doc.mode !== 'walk') {
    throw new InputError(file, `is a session of kind ${describeValue(doc.kind)} in mode ${describeValue(doc.mode)}, not a grade (kind grade, walk mode); set-mode calibration, view and proof sessions are never graded`);
  }
  const set = doc.calibration_set;
  if (!isMap(set) || !Array.isArray(set.entries) || set.entries.length === 0 || !set.entries.every((e) => typeof e === 'string' && /^cal-\d{2,}$/.test(e))) {
    throw new InputError(file, 'holds no calibration_set: a graded session re-judges the calibration set in the same session');
  }
  const src = doc.settings_source;
  if (!isMap(src) || src.file !== SETTINGS_REL || typeof src.sha256 !== 'string' || !SHA256_RE.test(src.sha256)) {
    throw new InputError(file, `did not take its judge settings from ${SETTINGS_REL}`);
  }
  const want = { model: settings.judge.model, temperature: settings.request.temperature ?? null, thinking: settings.request.thinking ?? null, asks: settings.asks };
  const got = isMap(doc.settings) ? doc.settings : {};
  const asText = (v: unknown): unknown => (typeof v === 'number' ? String(v) : v);
  for (const k of ['model', 'temperature', 'thinking', 'asks'] as const) {
    const a = k === 'asks' ? got[k] : asText(got[k]);
    const b = k === 'asks' ? want[k] : asText(want[k]);
    if (a !== b) throw new InputError(file, `settings.${k} ${describeValue(got[k])} is not ${describeValue(want[k])} of ${settings.file}`);
  }
  // [review round 3, finding I] The reports are the ones session.json lists, each with the SHA-256 it was written with.
  const listed = doc.reports;
  const hashes = doc.report_sha256;
  if (!Array.isArray(listed) || !listed.every((f) => typeof f === 'string' && REPORT_NAME_RE.test(f) && basename(f) === f) || new Set(listed).size !== listed.length
    || !isMap(hashes) || JSON.stringify(Object.keys(hashes).sort()) !== JSON.stringify([...listed].sort())
    || !Object.values(hashes).every((h) => typeof h === 'string' && SHA256_RE.test(h))) {
    throw new InputError(file, 'does not list its reports with a SHA-256 each (reports and report_sha256)');
  }
  const names = listed as string[];
  for (const f of readdirSync(dir).filter((x) => REPORT_NAME_RE.test(x))) {
    if (!names.includes(f)) throw new InputError(shown(join(dir, f)), `is not a report of the session: ${SESSION_FILE} does not list it`);
  }
  for (const f of names) {
    const p = join(dir, f);
    if (!existsSync(p)) throw new InputError(shown(p), `is listed in ${SESSION_FILE} but missing`);
    if (fileSha256(p) !== (hashes as Record<string, string>)[f]) throw new InputError(shown(p), `its SHA-256 is not the one ${SESSION_FILE} records: the report changed after the session`);
  }
  const setReports = (set.entries as string[]).map((id) => `judge-${id}.json`);
  for (const f of setReports) if (!names.includes(f)) throw new InputError(file, `does not list the set report ${f}`);
  const recalPath = join(dir, RECAL_FILE);
  const rfile = shown(recalPath);
  if (!existsSync(recalPath)) throw new InputError(rfile, 'is missing: run calibration-table.ts --recal on the session; a graded session needs a passing recalibration result');
  const recal = readCalibration(recalPath);
  if (recal.session !== doc.session_id) throw new InputError(rfile, `names the session ${recal.session}, not ${doc.session_id}`);
  // [finding I] recal.json is bound to this session.json and to the set reports it read, recomputed here.
  if (recal.session_sha256 !== fileSha256(recordPath)) throw new InputError(rfile, `was made from another ${SESSION_FILE} (its session_sha256 differs): run --recal again`);
  if (JSON.stringify(Object.keys(recal.set_reports).sort()) !== JSON.stringify([...setReports].sort())) throw new InputError(rfile, 'set_reports does not name exactly the set reports of the session');
  for (const f of setReports) {
    if (recal.set_reports[f] !== fileSha256(join(dir, f))) throw new InputError(rfile, `was made from another ${f} (its SHA-256 differs): run --recal again`);
  }
  // [finding G] The tolerance is the settings file's and the reference the committed one, whatever --recal was given.
  const max = settings.recal_tolerance.max_status_changes;
  if (recal.max_status_changes !== max) throw new InputError(rfile, `max_status_changes ${recal.max_status_changes} is not the ${max} of ${settings.file}`);
  const refSession = readReferenceSession(referencePath);
  if (recal.reference_session !== refSession) throw new InputError(rfile, `reference_session ${recal.reference_session} is not ${refSession} of ${shown(referencePath)}`);
  if (!recal.inside_tolerance || recal.status_changes > max) throw new InputError(rfile, `is outside the recalibration tolerance (${recal.status_changes} status changes, at most ${max})`);
  // [planner ruling, C10 amended] The re-judged set must still meet usable_if.
  if (!recal.bar_holds) throw new InputError(rfile, 'records that usable_if no longer holds on the re-judged calibration set: the session judges like a model this plan would not choose');
  const header: CalibrationResult = { session: recal.session, bar_holds: recal.bar_holds, status_changes: recal.status_changes, inside_tolerance: recal.inside_tolerance };
  let triage: GradedSession['triage'];
  if (isMap(doc.triage) && Array.isArray(doc.triage.judged)) {
    const judged: SessionTriageEntry[] = [];
    for (const raw of doc.triage.judged) {
      if (!isMap(raw) || typeof raw.view !== 'string' || typeof raw.page_state !== 'string' || typeof raw.persona !== 'string' || typeof raw.size !== 'string') continue;
      const asked = Array.isArray(raw.asked) ? raw.asked.filter((x): x is string => typeof x === 'string') : [];
      const not_asked: SessionTriageNotAsked[] = [];
      if (Array.isArray(raw.not_asked)) {
        for (const na of raw.not_asked) {
          if (isMap(na) && typeof na.criterion === 'string') {
            not_asked.push({ criterion: na.criterion, reason: typeof na.reason === 'string' ? na.reason : NOT_ASKED_LABEL });
          }
        }
      }
      judged.push({ view: raw.view, page_state: raw.page_state, persona: raw.persona, size: raw.size, asked, not_asked });
    }
    triage = { judged };
  }
  return { dir, session_id: doc.session_id, set_reports: setReports, reports: names, recal: header, ...(triage ? { triage } : {}) };
}

/**
 * The judge reports of the given folders that make a grade: each folder's session checked by readGradedSession, the
 * set's own reports left out. Returns the report files and the sessions read.
 */
export function gradedReportFiles(dirs: readonly string[], settings: JudgeSettings, referencePath: string = REFERENCE_PATH): { files: string[]; sessions: GradedSession[] } {
  const all = dirs.flatMap((d) => judgeReportFiles(d));
  const sessions = new Map<string, GradedSession>();
  for (const d of new Set(all.map((f) => dirname(f)))) sessions.set(d, readGradedSession(d, settings, referencePath));
  // [review round 3, finding I] Only the reports session.json lists (readGradedSession refused any other), less the set's.
  const files = all.filter((f) => {
    const g = sessions.get(dirname(f));
    return g !== undefined && g.reports.includes(basename(f)) && !g.set_reports.includes(basename(f));
  });
  return { files, sessions: [...sessions.values()] };
}

/** [round 2, finding B] A report judged with other settings than the calibrated ones is refused, naming the field. */
export function checkReportSettings(r: JudgeReport, request: Record<string, unknown> | null, settings: JudgeSettings): void {
  if (r.model.requested !== settings.judge.model) throw new InputError(r.file, `requested the model ${r.model.requested ?? 'none'}, not ${settings.judge.model} of ${settings.file}`);
  if (request === null) throw new InputError(r.file, 'records no request; a grade needs the calibrated request');
  for (const k of ['temperature', 'thinking', 'max_output_tokens', 'structured_output'] as const) {
    if ((request[k] ?? null) !== (settings.request[k] ?? null)) throw new InputError(r.file, `request.${k} ${describeValue(request[k])} is not ${describeValue(settings.request[k])} of ${settings.file}`);
  }
  for (const c of r.cells) {
    if (c.scores.length !== settings.asks) throw new InputError(r.file, `cell ${c.criterion} holds ${c.scores.length} asks, not the ${settings.asks} of ${settings.file}`);
  }
}

export interface MeasuredValue { view: string; page_state: string; size: string; condition: string; name: string; value: number | string }

export function readMeasured(path: string): MeasuredValue[] {
  const file = shown(path);
  const doc = readJson(path);
  if (!isMap(doc)) throw new InputError(file, 'is not an object');
  keys(file, '', doc, ['schema', 'values']);
  schemaOne(file, doc);
  if (!Array.isArray(doc.values)) throw new InputError(file, 'values is not a list');
  return doc.values.map((v, i) => {
    if (!isMap(v)) throw new InputError(file, `value ${i} is not an object`);
    keys(file, `value ${i}`, v, ['view', 'page_state', 'size', 'condition', 'name', 'value']);
    for (const k of ['view', 'page_state', 'size', 'condition', 'name'] as const) if (typeof v[k] !== 'string') throw new InputError(file, `value ${i} ${k} is not a string`);
    if (!(typeof v.value === 'number' || typeof v.value === 'string')) throw new InputError(file, `value ${i} value is not a number or a string`);
    return v as unknown as MeasuredValue;
  });
}

export interface UpstreamChange { sha: string; summary: string }

export function readUpstream(path: string): UpstreamChange[] {
  const file = shown(path);
  const doc = readJson(path);
  if (!isMap(doc)) throw new InputError(file, 'is not an object');
  keys(file, '', doc, ['schema', 'changes']);
  schemaOne(file, doc);
  if (!Array.isArray(doc.changes)) throw new InputError(file, 'changes is not a list');
  return doc.changes.map((c, i) => {
    if (!isMap(c)) throw new InputError(file, `change ${i} is not an object`);
    keys(file, `change ${i}`, c, ['sha', 'summary']);
    if (typeof c.sha !== 'string' || !SHA_RE.test(c.sha) || typeof c.summary !== 'string') throw new InputError(file, `change ${i} needs a commit SHA and a summary`);
    return { sha: c.sha, summary: c.summary };
  });
}

export interface CaptureIndexInfo { file: string; build_sha: string | null; seed_id: string | null; simman_sha: string | null }

/** The header fields of a capture index (C5; its owner, capture-route-views, validates the rest). */
export function readCaptureIndex(path: string): CaptureIndexInfo {
  const file = shown(path);
  const doc = readJson(path);
  if (!isMap(doc)) throw new InputError(file, 'is not an object');
  schemaOne(file, doc);
  for (const k of ['build_sha', 'seed_id', 'simman_sha'] as const) if (!(k in doc) || !strOrNull(doc[k])) throw new InputError(file, `${k} is missing or not a string or null`);
  return { file, build_sha: doc.build_sha as string | null, seed_id: doc.seed_id as string | null, simman_sha: doc.simman_sha as string | null };
}

// ------------------------------------------------------------------------------------------ the gate

export type Gate = 'met' | 'leftovers' | 'not-evaluated';

/** Check results at one build: its suite record and its known-failure files, each null when not given. */
export interface BuildChecks { sha: string; suite: SuiteRecord | null; failures: KnownFailure[] | null }

export interface ViewGate { gate: Gate; failing: string[]; blocking: string[]; reason: string | null }

/**
 * A view's gate. It takes the view's C1 entry, the check results at the build, the findings (C12), the budget
 * rows (C11) and the check sizes of the thresholds file (C9), and nothing else: no score can reach it.
 */
export function decideGate(
  entry: ViewEntry,
  checks: BuildChecks,
  findings: readonly FindingRecord[],
  budgets: readonly BudgetRow[] | null,
  thresholds: Thresholds | null,
): ViewGate {
  const notEvaluated = (reason: string): ViewGate => ({ gate: 'not-evaluated', failing: [], blocking: [], reason });
  if (checks.suite === null) return notEvaluated(`no browser-suite record at ${checks.sha}`);
  if (!checks.suite.held) return notEvaluated(`the browser suite did not hold at ${checks.sha}`);
  if (checks.failures === null) return notEvaluated(`no known-failure folder was given for ${checks.sha}`);
  const missing = entry.budgets.filter((id) => !budgets?.some((b) => b.id === id));
  if (missing.length > 0) return notEvaluated(`budget ${missing.join(', ')} has no row in the budgets file`);
  const need = requiredCoverage(entry, thresholds, budgets);
  const ran = checks.suite.covered.get(entry.id);
  const uncovered = [...need.checks.filter((c) => !ran?.checks.has(c)), ...need.tests.filter((t) => !ran?.tests.has(t))];
  if (uncovered.length > 0) {
    const shownList = uncovered.length > 6 ? `${uncovered.slice(0, 6).join(', ')} and ${uncovered.length - 6} more` : uncovered.join(', ');
    return notEvaluated(`the suite record at ${checks.sha} does not cover ${shownList}`);
  }
  const failing = [...new Set(checks.failures.filter((kf) => kf.view === entry.id).flatMap((kf) => kf.sizes.map((s) => `${kf.check}@${s}`)))].sort();
  const blocking = findings.filter((f) => f.view === entry.id && blocksGate(f)).map((f) => f.id).sort();
  return { gate: failing.length === 0 && blocking.length === 0 ? 'met' : 'leftovers', failing, blocking, reason: null };
}

// ------------------------------------------------------------------------------------------ cells

/** One side of a cell: the image with the lowest median across scroll stops, unscored, or not-asked (decision 32). */
export interface CellSide {
  status: 'scored' | 'unscored' | 'not-asked';
  median: number | null;
  range: [number, number] | null;
  stop: number | null;
  size: string | null;
  image_sha256: string | null;
  /** Stops whose image this criterion left unscored, while another stop was scored. */
  unscored_stops: (number | null)[];
  /** Set when status is 'not-asked': why the triage rule did not ask this criterion (decision 32). */
  note?: string;
}
export type Direction = 'better' | 'worse' | 'none';
export interface Cell {
  page_state: string;
  persona: string;
  criterion: string;
  condition: string | null;
  baseline: CellSide | null;
  current: CellSide;
  changed: boolean | null;
  direction: Direction | null;
  /** Readability and touch-comfort only: the measured values, or NOT_YET_MEASURED. Null for other criteria. */
  measured: { name: string; value: number | string }[] | typeof NOT_YET_MEASURED | null;
}

/** The JSON key of a cell: view, page state, persona, criterion and condition. */
export const cellKey = (view: string, pageState: string, persona: string, criterion: string, condition: string | null): string =>
  JSON.stringify([view, pageState, persona, criterion, condition]);

interface PerImage { report: JudgeReport; cell: C4Cell }

/** Across scroll stops: the lowest per-image median, that image's range and stop. Nothing is averaged. */
export function pickSide(images: readonly PerImage[]): CellSide {
  const scored = images.filter((i) => i.cell.status === 'scored');
  const unscoredStops = images.filter((i) => i.cell.status === 'unscored').map((i) => i.report.context.scroll_stop);
  if (scored.length === 0) {
    const first = images[0];
    return { status: 'unscored', median: null, range: null, stop: null, size: first?.report.context.size ?? null, image_sha256: null, unscored_stops: unscoredStops };
  }
  const stopOf = (i: PerImage) => i.report.context.scroll_stop ?? -1;
  const low = [...scored].sort((a, b) => (a.cell.median as number) - (b.cell.median as number) || stopOf(a) - stopOf(b))[0];
  return {
    status: 'scored', median: low.cell.median, range: low.cell.range, stop: low.report.context.scroll_stop, size: low.report.context.size,
    image_sha256: low.report.images.find((im) => im.role === 'subject')?.sha256 ?? low.report.images[0].sha256, unscored_stops: unscoredStops,
  };
}

/** Two ranges overlap when they share any value, an endpoint included. */
export const rangesOverlap = (a: readonly [number, number], b: readonly [number, number]): boolean => a[0] <= b[1] && b[0] <= a[1];

/** The change rule of C10: medians differ and ranges do not overlap. Null when either side is unscored. */
export function applyChangeRule(
  baseline: Pick<CellSide, 'median' | 'range'>,
  current: Pick<CellSide, 'median' | 'range'>,
  rule: string = CHANGE_RULE,
): { changed: boolean; direction: Direction } | null {
  if (rule !== CHANGE_RULE) throw new Error(`unknown change rule "${rule}"; this builder knows "${CHANGE_RULE}"`);
  if (baseline.median === null || current.median === null || baseline.range === null || current.range === null) return null;
  const changed = baseline.median !== current.median && !rangesOverlap(baseline.range, current.range);
  const direction: Direction = !changed ? 'none' : current.median > baseline.median ? 'better' : 'worse';
  return { changed, direction };
}

/** Groups reports into per-key image lists; a later re-judge of the same image replaces the earlier one. */
function groupCells(reports: readonly JudgeReport[]): Map<string, PerImage[]> {
  const latest = new Map<string, PerImage>();
  for (const report of reports) {
    for (const cell of report.cells) {
      const image = JSON.stringify([cellKey(report.view, report.page_state, report.persona, cell.criterion, report.context.condition), report.context.size, report.context.scroll_stop]);
      const prev = latest.get(image);
      const t = Date.parse(report.judged_at);
      const tPrev = prev ? Date.parse(prev.report.judged_at) : -Infinity;
      if (prev && tPrev === t) throw new InputError(report.file, `judges the same image and criterion as ${prev.report.file} at the same time`);
      if (t > tPrev) latest.set(image, { report, cell });
    }
  }
  const out = new Map<string, PerImage[]>();
  for (const pi of latest.values()) {
    const k = cellKey(pi.report.view, pi.report.page_state, pi.report.persona, pi.cell.criterion, pi.report.context.condition);
    out.set(k, [...(out.get(k) ?? []), pi]);
  }
  for (const list of out.values()) list.sort((a, b) => (a.report.context.scroll_stop ?? -1) - (b.report.context.scroll_stop ?? -1));
  return out;
}

// ------------------------------------------------------------------------------------------ build

export interface ScorecardInputs {
  kind: ScorecardKind;
  /** The current build: the gate reads the check results at this SHA. */
  buildSha: string;
  current: string[];
  baseline?: string[];
  indexes?: string[];
  /** The known-failure folder at each build SHA. */
  checks?: { sha: string; dir: string }[];
  suites?: string[];
  settings?: string;
  /**
   * The reference.json whose session_id each recal.json must name (tests only; no flag): default the committed
   * scenarios/ui-quality/calibration/reference.json. [calibration-run review round 3, finding J] There is no
   * --calibration input: the result is read only from each session's own recal.json.
   */
  reference?: string;
  budgets?: string;
  /**
   * The findings file (C12). Required for kinds regrade and final, and it must exist whenever it is given: a
   * missing file is refused, never read as "no findings". The command line passes docs/ui-quality/findings.json
   * when --findings is left out (for baseline only when that file exists).
   */
  findings?: string;
  measured?: string;
  upstream?: string;
  ledger?: LedgerPaths;
  /** The manifest's views folder, sizes table and thresholds file (default: the committed ones). */
  manifest?: { viewsDir?: string; sizesPath?: string; thresholdsPath?: string };
}

export interface ViewRecord {
  view: string;
  gate: Gate;
  failing: string[];
  blocking_findings: string[];
  reason: string | null;
  budgets: { id: string; asserted: boolean | null; asserted_in: string | null }[];
  cells: Cell[];
}

export interface CountedFinding {
  view: string; page_state: string; persona: string; size: string | null; condition: string | null; stop: number | null;
  criterion: string; severity: string; asks: number[]; image_sha256: string; build_sha: string | null;
  regions: string[];
}

export interface Scorecard {
  schema: 1;
  kind: ScorecardKind;
  header: {
    build_shas: { current: string; baseline: string[]; reports: string[] };
    seed_ids: string[];
    simman_shas: { capture: string[]; judge: string[] };
    prompt_hashes: string[];
    rubric_hashes: string[];
    persona_hashes: { persona: string; hashes: string[] }[];
    model_reported: string[];
    judge_settings: Omit<JudgeSettings, 'file'>;
    suite_runs: { build_sha: string; held: boolean | null; recorded: string | null; configs: { config: string; held: boolean }[] }[];
    sizes_tested: { id: string; width: number; height: number; scale: number; touch: boolean }[];
    sizes_note: typeof EMULATION_ONLY;
    spend_to_date_usd: number;
    upstream_changes: { sha: string; summary: string; label: typeof NOT_THIS_EPIC }[];
    calibration_rejudge: CalibrationResult | null;
    cells: number;
    unscored_cells: number;
    not_asked_cells: number;
    cells_with_an_unscored_stop: number;
    /** The findings file read (null for a baseline built with none) and its record count. */
    findings_file: { path: string | null; records: number };
    /** Reports in the draft C4 shape (accepted for baseline only): no counted_findings, a null stop, a null build. */
    draft_reports: { no_counted_findings: number; null_stop: number; null_build_sha: number };
  };
  views: ViewRecord[];
  findings: FindingRecord[];
  counted_findings: CountedFinding[];
  triage_ids: string[];
}

const uniq = <T>(xs: Iterable<T>): T[] => [...new Set(xs)];
const present = <T>(x: T | null | undefined): x is T => x !== null && x !== undefined;

/** Builds the scorecard in memory. Reads its inputs; writes nothing. */
export function buildScorecard(inp: ScorecardInputs): Scorecard {
  if (!(KINDS as readonly string[]).includes(inp.kind)) throw new Error(`--kind must be one of ${KINDS.join(', ')}`);
  if (!SHA_RE.test(inp.buildSha)) throw new Error('the build SHA is not a commit SHA');
  const sizes: SizesTable = loadSizes(inp.manifest?.sizesPath);
  const entries = loadViews({ viewsDir: inp.manifest?.viewsDir, sizes });
  const views = new Map(entries.map((e) => [e.id as string, e]));
  const thresholds = loadThresholds(inp.manifest?.thresholdsPath ?? THRESHOLDS_PATH);
  const settings = readJudgeSettings(inp.settings ?? SETTINGS_PATH);
  const strict = inp.kind === 'regrade' || inp.kind === 'final';
  const rules: ReportRules = { allowDraft: !strict, minValidAsks: settings.min_valid_asks };
  // [round 2, findings A, B, F; recalibration check] Only reports of graded sessions, the set's own reports left out.
  const graded = gradedReportFiles(inp.current, settings, inp.reference);
  const gradedBase = gradedReportFiles(inp.baseline ?? [], settings, inp.reference);
  const current = graded.files.map((f) => parseJudgeReport(readJson(f), f, views, rules));
  const baseline = gradedBase.files.map((f) => parseJudgeReport(readJson(f), f, views, rules));
  for (const r of current) {
    if (r.context.build_sha !== null && r.context.build_sha !== inp.buildSha) throw new InputError(r.file, `is a report of build ${r.context.build_sha}, not the current build ${inp.buildSha}`);
  }
  // [calibration-run review, finding 3] Every report is the calibrated judge's: a reported model other than the
  // settings' reported_version is refused (for kinds regrade and final, a report that names none is refused too).
  for (const r of [...current, ...baseline]) {
    const got = r.model.reported;
    if (got === null ? strict : got !== settings.judge.reported_version) {
      throw new InputError(r.file, `is a report of model ${got === null ? 'none reported' : got}, not the calibrated judge ${settings.judge.reported_version} of ${settings.file}`);
    }
    checkReportSettings(r, r.request, settings);
  }
  const budgetsPath = inp.budgets ?? (existsSync(BUDGETS_PATH) ? BUDGETS_PATH : undefined);
  const budgets = budgetsPath ? readBudgets(budgetsPath) : null;
  if (inp.findings === undefined && strict) throw new Error(`a findings file is required for a ${inp.kind} scorecard (--findings)`);
  if (inp.findings !== undefined && !existsSync(inp.findings)) throw new InputError(shown(inp.findings), 'does not exist; a missing findings file is never read as "no findings"');
  let findings: FindingRecord[] = [];
  if (inp.findings !== undefined) {
    try {
      findings = readFindings(inp.findings);
    } catch (e) {
      throw new InputError(shown(inp.findings), (e as Error).message);
    }
  }
  const suites = (inp.suites ?? []).map(readSuiteRecord);
  const indexes = (inp.indexes ?? []).map(readCaptureIndex);
  const measured = inp.measured ? readMeasured(inp.measured) : null;
  const upstream = inp.upstream ? readUpstream(inp.upstream) : [];
  // The current session's recalibration result, from its own recal.json (checked by readGradedSession).
  const calibration = graded.sessions[0]?.recal ?? null;
  const spend = ledgerSum(inp.ledger ?? PRODUCTION);

  const suiteAt = (sha: string): SuiteRecord | null => {
    const at = suites.filter((s) => s.build_sha === sha);
    if (at.length > 1) throw new InputError(at[1].file, `is a second suite record for ${sha}`);
    return at[0] ?? null;
  };
  const checksAt = (sha: string): KnownFailure[] | null => {
    const dirs = (inp.checks ?? []).filter((c) => c.sha === sha);
    if (dirs.length > 1) throw new Error(`two known-failure folders were given for ${sha}`);
    return dirs.length ? readKnownFailures(dirs[0].dir) : null;
  };
  const buildChecks: BuildChecks = { sha: inp.buildSha, suite: suiteAt(inp.buildSha), failures: checksAt(inp.buildSha) };

  const cur = groupCells(current);
  const base = groupCells(baseline);
  const measuredFor = (view: string, pageState: string, side: CellSide, condition: string | null): Cell['measured'] => {
    if (measured === null) return NOT_YET_MEASURED;
    const hits = measured.filter((m) => m.view === view && m.page_state === pageState && m.size === side.size && m.condition === (condition ?? 'light'));
    return hits.length ? hits.map((m) => ({ name: m.name, value: m.value })) : NOT_YET_MEASURED;
  };

  const notAskedByView = new Map<string, { page_state: string; persona: string; criterion: string; size: string; reason: string }[]>();
  const seenNotAsked = new Set<string>();
  for (const sess of graded.sessions) {
    for (const j of sess.triage?.judged ?? []) {
      for (const na of j.not_asked) {
        const k = cellKey(j.view, j.page_state, j.persona, na.criterion, 'light');
        if (cur.has(k) || seenNotAsked.has(k)) continue;
        seenNotAsked.add(k);
        notAskedByView.set(j.view, [...(notAskedByView.get(j.view) ?? []), { page_state: j.page_state, persona: j.persona, criterion: na.criterion, size: j.size, reason: na.reason }]);
      }
    }
  }
  // [triage-and-judge review F8] Retain baseline omission metadata so a criterion omitted in baseline and newly asked
  // in current (or omitted on both sides) reports baseline "not asked (decision 32)" rather than "no baseline".
  const baseNotAskedByKey = new Map<string, { size: string; reason: string }>();
  for (const sess of gradedBase.sessions) {
    for (const j of sess.triage?.judged ?? []) {
      for (const na of j.not_asked) {
        const k = cellKey(j.view, j.page_state, j.persona, na.criterion, 'light');
        if (base.has(k) || baseNotAskedByKey.has(k)) continue;
        baseNotAskedByKey.set(k, { size: j.size, reason: na.reason || NOT_ASKED_LABEL });
      }
    }
  }
  const baselineSideFor = (k: string): CellSide | null => {
    const baseImages = base.get(k);
    if (baseImages) return pickSide(baseImages);
    const bna = baseNotAskedByKey.get(k);
    if (!bna) return null;
    return {
      status: 'not-asked', median: null, range: null, stop: 0, size: bna.size, image_sha256: null, unscored_stops: [],
      note: bna.reason,
    };
  };

  let unscored = 0;
  let notAsked = 0;
  let partlyUnscored = 0;
  const records: ViewRecord[] = entries.map((entry) => {
    const g = decideGate(entry, buildChecks, findings, budgets, thresholds);
    const cells: Cell[] = [];
    for (const [k, images] of cur) {
      const [view, pageState, persona, criterion, condition] = JSON.parse(k) as [string, string, string, string, string | null];
      if (view !== entry.id) continue;
      const side = pickSide(images);
      const baseSide = baselineSideFor(k);
      const cmp = baseSide ? applyChangeRule(baseSide, side, settings.change_rule) : null;
      if (side.status === 'unscored') unscored++;
      else if (side.unscored_stops.length > 0) partlyUnscored++;
      cells.push({
        page_state: pageState, persona, criterion, condition, baseline: baseSide, current: side,
        changed: cmp?.changed ?? null, direction: cmp?.direction ?? null,
        measured: (MEASURED_CRITERIA as readonly string[]).includes(criterion) ? measuredFor(view, pageState, side, condition) : null,
      });
    }
    for (const na of notAskedByView.get(entry.id) ?? []) {
      const k = cellKey(entry.id, na.page_state, na.persona, na.criterion, 'light');
      const baseSide = baselineSideFor(k);
      const side: CellSide = {
        status: 'not-asked', median: null, range: null, stop: 0, size: na.size, image_sha256: null, unscored_stops: [],
        note: na.reason || NOT_ASKED_LABEL,
      };
      notAsked++;
      cells.push({
        page_state: na.page_state, persona: na.persona, criterion: na.criterion, condition: 'light',
        baseline: baseSide, current: side, changed: null, direction: null,
        measured: (MEASURED_CRITERIA as readonly string[]).includes(na.criterion) ? measuredFor(entry.id, na.page_state, side, 'light') : null,
      });
    }
    cells.sort((a, b) => cellKey(entry.id, a.page_state, a.persona, a.criterion, a.condition).localeCompare(cellKey(entry.id, b.page_state, b.persona, b.criterion, b.condition)));
    const budgetRows = entry.budgets.map((id) => {
      const row = budgets?.find((b) => b.id === id);
      return { id, asserted: row ? isAsserted(row) : null, asserted_in: row?.asserted_in ?? null };
    });
    return { view: entry.id, gate: g.gate, failing: g.failing, blocking_findings: g.blocking, reason: g.reason, budgets: budgetRows, cells };
  });

  const counted: CountedFinding[] = current.flatMap((r) => r.counted_findings.map((c) => ({
    view: r.view, page_state: r.page_state, persona: r.persona, size: r.context.size, condition: r.context.condition, stop: r.context.scroll_stop,
    criterion: c.criterion, severity: c.severity, asks: c.asks, image_sha256: r.images.find((im) => im.role === 'subject')?.sha256 ?? r.images[0].sha256,
    build_sha: r.context.build_sha,
    regions: uniq(r.findings.filter((f) => f.criterion === c.criterion && c.asks.includes(f.ask)).map((f) => f.region)),
  })));

  const reportBuilds = uniq([...current, ...baseline].map((r) => r.context.build_sha).filter(present)).sort();
  const baselineBuilds = uniq([...baseline.map((r) => r.context.build_sha), ...indexes.map((i) => i.build_sha)].filter(present).filter((s) => s !== inp.buildSha)).sort();
  const allBuilds = uniq([inp.buildSha, ...baselineBuilds, ...reportBuilds]);
  const personaHashes = new Map<string, Set<string>>();
  for (const r of [...current, ...baseline]) if (r.persona_hash) personaHashes.set(r.persona, (personaHashes.get(r.persona) ?? new Set()).add(r.persona_hash));
  const sizeIds = uniq([...current, ...baseline].map((r) => r.context.size).filter(present)).sort();
  const { file: _settingsFile, ...settingsOut } = settings;

  return {
    schema: 1,
    kind: inp.kind,
    header: {
      build_shas: { current: inp.buildSha, baseline: baselineBuilds, reports: reportBuilds },
      seed_ids: uniq(indexes.map((i) => i.seed_id).filter(present)).sort(),
      simman_shas: {
        capture: uniq(indexes.map((i) => i.simman_sha).filter(present)).sort(),
        judge: uniq([...current, ...baseline].map((r) => r.simman_sha).filter(present)).sort(),
      },
      prompt_hashes: uniq([...current, ...baseline].map((r) => r.prompt_hash).filter(present)).sort(),
      rubric_hashes: uniq([...current, ...baseline].map((r) => r.rubric_hash).filter(present)).sort(),
      persona_hashes: [...personaHashes].sort(([a], [b]) => a.localeCompare(b)).map(([persona, h]) => ({ persona, hashes: [...h].sort() })),
      model_reported: uniq([...current, ...baseline].map((r) => r.model.reported).filter(present)).sort(),
      judge_settings: settingsOut,
      suite_runs: allBuilds.map((sha) => {
        const s = suiteAt(sha);
        return { build_sha: sha, held: s ? s.held : null, recorded: s?.recorded ?? null, configs: s?.configs ?? [] };
      }),
      sizes_tested: sizeIds.map((id) => ({ id, ...sizes[id] })),
      sizes_note: EMULATION_ONLY,
      spend_to_date_usd: spend,
      upstream_changes: upstream.map((u) => ({ ...u, label: NOT_THIS_EPIC })),
      calibration_rejudge: calibration,
      cells: records.reduce((n, v) => n + v.cells.length, 0),
      unscored_cells: unscored,
      not_asked_cells: notAsked,
      cells_with_an_unscored_stop: partlyUnscored,
      findings_file: { path: inp.findings === undefined ? null : shown(inp.findings), records: findings.length },
      draft_reports: {
        no_counted_findings: [...current, ...baseline].filter((r) => !r.counted_findings_present).length,
        null_stop: [...current, ...baseline].filter((r) => r.context.scroll_stop === null).length,
        null_build_sha: [...current, ...baseline].filter((r) => r.context.build_sha === null).length,
      },
    },
    views: records,
    findings,
    counted_findings: counted,
    triage_ids: uniq(findings.map((f) => f.triage_id).filter(present)).sort(),
  };
}

// ------------------------------------------------------------------------------------------ Markdown

/** The characters findings.ts refuses in quoted data (SEC MOD-5), matched everywhere in a string. */
const HIDDEN = new RegExp(FORBIDDEN_CHAR.source, 'gu');
/** Control, format and separator characters shown as their code points, so none acts on the text. */
const showControls = (s: string): string => s.replace(HIDDEN, (ch) => `U+${(ch.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0')}`);

/**
 * Escapes text for inline Markdown so that markup shows as characters: HTML is entity-escaped, the
 * punctuation that starts emphasis, code, links, images, headings and table cells is backslash-escaped, and
 * the "@" of an e-mail address, the ":" of a URL scheme and the "." after "www" are put in their own code span,
 * which splits the text so that no autolink (GFM's extended URL, www and e-mail autolinks) can form.
 */
export function escapeInline(s: string): string {
  return showControls(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]()#!|~]/g, (ch) => `\\${ch}`)
    .replace(/@/g, '`@`')
    .replace(/:(?=\/\/)/g, '`:`')
    .replace(/\b(www)\./gi, '$1`.`');
}

/** A block quote of quoted data: one line, prefixed "> ", escaped. The only form finding text takes. */
export function quoteBlock(label: string, s: string): string {
  return `> ${label}: ${escapeInline(s)}`;
}

/** A code span of a value read from an input: no backtick, controls shown, a table pipe escaped. */
const code = (s: string): string => `\`${showControls(s).replace(/`/g, '').replace(/\|/g, '\\|')}\``;
const list = (xs: readonly string[], none = 'none recorded'): string => (xs.length ? xs.map(code).join(', ') : none);

function sideText(s: CellSide | null, what: string): string {
  if (s === null) return `no ${what}`;
  if (s.status === 'not-asked') return s.note ?? NOT_ASKED_LABEL;
  if (s.status === 'unscored') return 'unscored';
  const r = s.range as [number, number];
  const extra = s.unscored_stops.length ? `; stop ${s.unscored_stops.map((x) => x ?? 'n/a').join(', ')} unscored` : '';
  return `${s.median} [${r[0]} to ${r[1]}] at stop ${s.stop ?? 'n/a'}${extra}`;
}

/** A paired value, or why there is none: no baseline cell, or a pair with one side unscored. */
function pairText(c: Cell, value: string | null): string {
  if (value !== null) return value;
  if (c.current.status === 'not-asked' || c.baseline?.status === 'not-asked') return NOT_ASKED_LABEL;
  return c.baseline === null ? 'no pair' : 'unscored on one side';
}

function measuredText(m: Cell['measured']): string {
  if (m === null) return 'n/a for this criterion';
  if (m === NOT_YET_MEASURED) return NOT_YET_MEASURED;
  return m.map((x) => `${escapeInline(x.name)} ${escapeInline(String(x.value))}`).join('; ');
}

function gateText(kind: ScorecardKind, v: ViewRecord): string {
  if (kind === 'final' && v.gate === 'met') return 'gate met';
  if (kind === 'final' && v.gate === 'leftovers') return 'ended with leftovers';
  return v.gate;
}

/** Renders the scorecard as Markdown. Finding text, region, note and upstream summaries appear only in block quotes. */
export function renderMarkdown(sc: Scorecard): string {
  const h = sc.header;
  const s = h.judge_settings;
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);
  add(
    `# Scorecard: ${sc.kind}`,
    '',
    'Built by `scripts/ui-quality/scorecard.ts`. The gate is the deterministic checks and tests plus no open confirmed blocker or',
    'major finding (planner decision 5). Scores advise: each cell is the lowest per-image median across scroll stops, with its',
    'range and stop. No score is combined with another, compared with a line or used by a gate.',
    '',
    '## Header',
    '',
    '| Field | Value |',
    '|---|---|',
    `| Build SHAs | current ${code(h.build_shas.current)}; baseline ${list(h.build_shas.baseline)}; in the judge reports ${list(h.build_shas.reports)} |`,
    `| Seed id | ${list(h.seed_ids)} |`,
    `| SimMan SHA, capture | ${list(h.simman_shas.capture)} |`,
    `| SimMan SHA, judging | ${list(h.simman_shas.judge)} |`,
    `| Prompt hash | ${list(h.prompt_hashes)} |`,
    `| Rubric hash | ${list(h.rubric_hashes)} |`,
    `| Persona hashes | ${h.persona_hashes.length ? h.persona_hashes.map((p) => `${code(p.persona)} ${list(p.hashes)}`).join('; ') : 'none recorded'} |`,
    `| Reported model version | ${h.model_reported.length ? h.model_reported.map(code).join(', ') : 'none recorded'} |`,
    `| Judge settings | provider ${code(s.judge.provider)}, model ${code(s.judge.model)}, reported version ${code(s.judge.reported_version)}; asks ${s.asks}; retries ${s.retries}; valid asks at least ${s.min_valid_asks}; re-judge when the unscored share is over ${s.rejudge_unscored_fraction}; change rule "${s.change_rule}"; recalibration tolerance ${s.recal_tolerance.max_status_changes} status changes; on a model version change: ${code(s.on_model_version_change)}; cost per image ${s.cost_per_image_usd === null ? 'not measured yet' : `USD ${s.cost_per_image_usd}`} |`,
    ...h.suite_runs.map((r) => `| Browser suite at ${code(r.build_sha)} | ${r.held === null ? 'no suite record' : `${r.held ? 'held' : 'did not hold'} (recorded ${code(r.recorded as string)}; ${r.configs.map((c) => `${code(c.config)} ${c.held ? 'held' : 'did not hold'}`).join(', ')})`} |`),
    `| Sizes tested (${EMULATION_ONLY}) | ${h.sizes_tested.length ? h.sizes_tested.map((z) => `${code(z.id)} ${z.width}x${z.height} at ${z.scale}x, ${z.touch ? 'touch' : 'mouse'}`).join('; ') : 'none'}; ${EMULATION_ONLY} |`,
    `| Spend to date | USD ${h.spend_to_date_usd} (the ledger sum) |`,
    `| Calibration re-judge | ${h.calibration_rejudge === null ? 'not re-judged in this session' : `${h.calibration_rejudge.inside_tolerance ? 'inside tolerance' : 'outside tolerance'}; bar ${h.calibration_rejudge.bar_holds ? 'holds' : 'does not hold'}; status changes ${h.calibration_rejudge.status_changes} (session ${code(h.calibration_rejudge.session)})`} |`,
    `| Cells | ${h.cells} |`,
    `| Unscored cells | ${h.unscored_cells} unscored; ${h.cells_with_an_unscored_stop} more with an unscored stop |`,
    ...(h.not_asked_cells > 0 ? [`| Not asked cells | ${h.not_asked_cells} (${NOT_ASKED_LABEL}) |`] : []),
    `| Findings file | ${h.findings_file.path === null ? 'none given (baseline); no finding can hold a gate' : `${code(h.findings_file.path)}, ${h.findings_file.records} records`} |`,
    `| Draft judge reports | ${h.draft_reports.no_counted_findings} without counted_findings; ${h.draft_reports.null_stop} with no scroll stop; ${h.draft_reports.null_build_sha} with no build SHA |`,
    `| Upstream changes | ${h.upstream_changes.length} (${NOT_THIS_EPIC}; listed below) |`,
    '',
    `### Upstream changes (${NOT_THIS_EPIC})`,
    '',
  );
  if (h.upstream_changes.length === 0) add('None recorded.', '');
  for (const u of h.upstream_changes) add(`- ${code(u.sha)}: ${NOT_THIS_EPIC}`, '', quoteBlock('summary', u.summary), '');
  add('## Gates', '', '| View | Gate | Failing | Open confirmed findings | Budgets | Why not evaluated |', '|---|---|---|---|---|---|');
  for (const v of sc.views) {
    const budgets = v.budgets.length ? v.budgets.map((b) => `${code(b.id)} ${b.asserted === null ? 'no row' : b.asserted ? 'asserted' : 'reported, not asserted'}`).join('; ') : 'none';
    add(`| ${code(v.view)} | ${gateText(sc.kind, v)} | ${list(v.failing, 'none')} | ${list(v.blocking_findings, 'none')} | ${budgets} | ${v.reason === null ? 'n/a' : escapeInline(v.reason)} |`);
  }
  add('', '## Cells', '');
  for (const v of sc.views) {
    if (v.cells.length === 0) continue;
    add(`### ${v.view}`, '', '| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const c of v.cells) {
      add(`| ${c.page_state} | ${c.persona} | ${c.criterion} | ${c.condition ?? 'n/a'} | ${c.current.size ?? 'n/a'} | ${sideText(c.baseline, 'baseline')} | ${sideText(c.current, 'current')} | ${pairText(c, c.changed === null ? null : c.changed ? 'yes' : 'no')} | ${pairText(c, c.direction)} | ${measuredText(c.measured)} |`);
    }
    add('');
  }
  add('## Counted findings from the judge reports (C4)', '');
  if (sc.counted_findings.length === 0) add('None.', '');
  for (const c of sc.counted_findings) {
    add(`- ${code(c.view)} ${c.page_state}, ${c.persona}, ${c.size ?? 'n/a'}, ${c.condition ?? 'n/a'}, stop ${c.stop ?? 'n/a'}: ${c.criterion} ${c.severity} in asks ${c.asks.join(', ')}; image ${code(c.image_sha256)}`, '');
    for (const r of c.regions) add(quoteBlock('region', r));
    if (c.regions.length) add('');
  }
  add('## Findings (C12)', '');
  if (sc.findings.length === 0) add('None.', '');
  for (const f of sc.findings) {
    add(
      `- ${code(f.id)}: ${f.source}, ${code(f.view)} ${f.page_state}, size ${f.size ?? 'n/a'}, condition ${f.condition ?? 'n/a'}, ${f.criterion ?? f.check ?? 'no criterion or check'}, ${f.severity}, confirmation ${f.confirmation}, status ${f.status}, fix story ${f.fix_story ?? 'none'}, triage ${f.triage_id ?? 'none'}`,
      '',
      quoteBlock('region', f.region),
      '>',
      quoteBlock('text', f.text),
      ...(f.note === null ? [] : ['>', quoteBlock('note', f.note)]),
      '',
    );
  }
  add('## Triage ids', '', sc.triage_ids.length ? sc.triage_ids.map(code).join(', ') : 'None.', '');
  return `${out.join('\n')}\n`;
}

/** Writes scorecard-<kind>.md and scorecard-<kind>.json into `outDir`. Returns the two paths. */
export function writeScorecard(sc: Scorecard, outDir: string = OUT_DIR): { md: string; json: string } {
  mkdirSync(outDir, { recursive: true });
  const md = join(outDir, `scorecard-${sc.kind}.md`);
  const json = join(outDir, `scorecard-${sc.kind}.json`);
  writeFileSync(md, renderMarkdown(sc));
  writeFileSync(json, `${JSON.stringify(sc, null, 2)}\n`);
  return { md, json };
}

// ------------------------------------------------------------------------------------------ command

export const USAGE = `usage: scorecard.ts --kind baseline|regrade|final --build <sha> --current <dir> [--current <dir> ...]
  [--baseline <dir>] [--index <index.json>] [--checks <sha>=<dir>] [--suite <file>] [--settings <file>]
  [--budgets <file>] [--findings <file>] [--measured <file>] [--upstream <file>] [--out <dir>]`;

export function parseArgs(argv: readonly string[]): ScorecardInputs & { out: string } {
  const inp: ScorecardInputs & { out: string } = { kind: 'baseline', buildSha: '', current: [], baseline: [], indexes: [], checks: [], suites: [], out: OUT_DIR };
  let kind: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const val = argv[i + 1];
    if (val === undefined || val.startsWith('--')) throw new Error(`${flag} needs a value\n${USAGE}`);
    i++;
    switch (flag) {
      case '--kind': kind = val; break;
      case '--build': inp.buildSha = val; break;
      case '--current': inp.current.push(resolve(val)); break;
      case '--baseline': inp.baseline?.push(resolve(val)); break;
      case '--index': inp.indexes?.push(resolve(val)); break;
      case '--checks': {
        const at = val.indexOf('=');
        if (at < 1) throw new Error(`--checks takes <sha>=<folder>\n${USAGE}`);
        inp.checks?.push({ sha: val.slice(0, at), dir: resolve(val.slice(at + 1)) });
        break;
      }
      case '--suite': inp.suites?.push(resolve(val)); break;
      case '--settings': inp.settings = resolve(val); break;
      case '--budgets': inp.budgets = resolve(val); break;
      case '--findings': inp.findings = resolve(val); break;
      case '--measured': inp.measured = resolve(val); break;
      case '--upstream': inp.upstream = resolve(val); break;
      case '--out': inp.out = resolve(val); break;
      default: throw new Error(`unknown option ${flag}\n${USAGE}`);
    }
  }
  if (kind === null || !(KINDS as readonly string[]).includes(kind)) throw new Error(`--kind must be one of ${KINDS.join(', ')}\n${USAGE}`);
  inp.kind = kind as ScorecardKind;
  if (!inp.buildSha) throw new Error(`--build is required\n${USAGE}`);
  if (inp.current.length === 0) throw new Error(`--current is required\n${USAGE}`);
  // The committed findings file is the default: always for regrade and final (where a missing file is refused),
  // and for baseline only when it exists.
  if (inp.findings === undefined && (inp.kind !== 'baseline' || existsSync(FINDINGS_PATH))) inp.findings = FINDINGS_PATH;
  return inp;
}

export function main(argv: readonly string[]): number {
  try {
    const inp = parseArgs(argv);
    const paths = writeScorecard(buildScorecard(inp), inp.out);
    process.stdout.write(`wrote ${shown(paths.md)} and ${shown(paths.json)}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`scorecard: ${(e as Error).message}\n`);
    return 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
