// The finding record of plan ui-quality-passes (contract C12; the id rule and this module: scorecard-builder).
//
// This file is the one place a finding gets its id, and the one module that reads and writes
// docs/ui-quality/findings.json. Only the two intake stories and final-grade-scorecard call the write
// functions; the scorecard builder only reads. Every function takes the file's path, so a test works on a
// temporary copy and never on docs/.
//
// The file: { "schema": 1, "findings": [ <record>, ... ] }, nothing else. A record has exactly these keys, in
// this order (FINDING_KEYS):
//   schema 1 · id · source · view · page_state · size · condition · persona · criterion · check · severity ·
//   region · text · image_sha256 · build_sha · confirmation · note · status · fix_story · triage_id · closed_by
//
// The id rule. id = "f-" + the first 12 hex characters of sha256(canonicalJson(content)), where content is
//   [source, view, page_state, size, condition, criterion ?? check, build_sha]
// with one more element for two kinds of record:
//   - a judge record appends its image_sha256 (required for judge records). The image fixes the scroll stop, so
//     two defects under one criterion at different stops of one view are two records (review of
//     scorecard-builder); two personas reporting one criterion on the same image still share one record.
//   - a record whose criterion and check are both null (the design-review and polish-audit sources) appends
//     [region, text], so two different audit defects on one view never share an id.
// Persona, severity and note are never hashed, and a judge record's text and region are not either: a re-judge
// writes new text every session, and status follows the key fields, never the text. addFinding keeps the
// first persona, text and region of a shared record and raises its severity to the higher of the two.
//
// Quoted data. `text`, `region` and `note` are quoted data: nothing here or in the builder reads them as an
// instruction, a path or a command. The character rule (SEC MOD-5, widened in review) applies on read and on
// every write: none of the three holds a control character (Unicode category Cc: U+0000 to U+001F and U+007F to
// U+009F, a newline included), a format character (category Cf: the bidirectional controls U+202A to U+202E and
// U+2066 to U+2069, the marks U+200E, U+200F and U+061C, the zero-width characters U+200B to U+200D, U+2060 to
// U+2064 and U+FEFF, the soft hyphen U+00AD, U+206A to U+206F, U+FFF9 to U+FFFB and the tag block U+E0000 to
// U+E007F among them), or the separators U+2028 and U+2029. Each of these can hide text from a person while a
// model still reads it. `note` is at most 300 characters. A record that breaks the rule is rejected with a
// message naming the record and the field.
//
// Values. source, status, confirmation and severity come from their lists below; view is one of the 18 C1
// ids; criterion is a C2 criterion id or null, check is check-1..check-11 or a dotted test id or null, and
// at most one of the two is set (a judge record needs a criterion, a check record a check). size is a C15 id
// and condition is light or dark for judge and check records; the report sources (design-review,
// polish-audit, visual-qa, tree, keyboard) may also carry size null, condition null or condition
// reduced-motion, which the audit reports use for defects no capture reproduces. A `fixed` record names its
// closed_by build; a `triaged` record names its triage_id.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { canonicalJson } from '../../src/config.ts';
import { VIEW_IDS } from './manifest.ts';

export const FINDING_KEYS = [
  'schema', 'id', 'source', 'view', 'page_state', 'size', 'condition', 'persona', 'criterion', 'check', 'severity',
  'region', 'text', 'image_sha256', 'build_sha', 'confirmation', 'note', 'status', 'fix_story', 'triage_id', 'closed_by',
] as const;
export const FILE_KEYS = ['schema', 'findings'] as const;
export const SOURCES = ['judge', 'check', 'design-review', 'polish-audit', 'visual-qa', 'tree', 'keyboard'] as const;
export const STATUSES = ['open', 'fixed', 'triaged', 'rejected'] as const;
export const CONFIRMATIONS = ['none', 'check', 'agent'] as const;
export const SEVERITIES = ['blocker', 'major', 'minor'] as const;
/** C2's fixed criterion ids. */
export const CRITERIA = ['clarity', 'findability', 'hierarchy-density', 'cleanliness', 'readability', 'touch-comfort', 'feedback-recovery'] as const;
/** C15 size ids. */
export const SIZE_IDS = ['desktop', 'desktop-suite', 'phone', 'tablet', 'tablet-landscape', 'half-window', 'reflow', 'zoom'] as const;
/** Capture conditions (C5), and the extra condition the audit reports use for defects no capture shows. */
export const CONDITIONS = ['light', 'dark'] as const;
export const REPORT_CONDITIONS = ['light', 'dark', 'reduced-motion'] as const;
/** Sources whose records come from a captured image or a check run at a size, in a light or dark scheme. */
const IMAGE_SOURCES: readonly string[] = ['judge', 'check'];
export const NOTE_MAX = 300;
/** No findings file larger than this is read. */
export const MAX_FINDINGS_BYTES = 8 * 1024 * 1024;

export type Source = (typeof SOURCES)[number];
export type Status = (typeof STATUSES)[number];
export type Confirmation = (typeof CONFIRMATIONS)[number];
export type Severity = (typeof SEVERITIES)[number];

export interface FindingRecord {
  schema: 1;
  id: string;
  source: Source;
  view: string;
  page_state: string;
  size: string | null;
  condition: string | null;
  persona: string | null;
  criterion: string | null;
  check: string | null;
  severity: Severity;
  region: string;
  text: string;
  image_sha256: string | null;
  build_sha: string;
  confirmation: Confirmation;
  note: string | null;
  status: Status;
  fix_story: string | null;
  triage_id: string | null;
  closed_by: string | null;
}

/** The fields the id is computed from. */
export type FindingContent = Pick<FindingRecord, 'source' | 'view' | 'page_state' | 'size' | 'condition' | 'criterion' | 'check' | 'build_sha' | 'region' | 'text' | 'image_sha256'>;

/** A record the file or a caller gave that breaks C12, naming the record (by id or position) and the reason. */
export class FindingError extends Error {
  constructor(readonly record: string, readonly reason: string) {
    super(`finding ${record}: ${reason}`);
    this.name = 'FindingError';
  }
}

const ID_RE = /^f-[0-9a-f]{12}$/;
const SHA_RE = /^[0-9a-f]{7,40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const NAME_RE = /^[a-z][a-z0-9-]*$/;
const CHECK_RE = /^(check-(?:[1-9]|1[01])|[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+)$/;
const TRIAGE_RE = /^t-\d+$/;
/** Control (Cc) and format (Cf) characters, and the line and paragraph separators (SEC MOD-5, widened in review). */
export const FORBIDDEN_CHAR = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const RANK: Record<Severity, number> = { blocker: 3, major: 2, minor: 1 };

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const codePoint = (ch: string): string => `U+${(ch.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0')}`;

/** The id of a finding: "f-" + 12 hex of sha256(canonicalJson(the content fields)). See the header. */
export function findingId(c: FindingContent): string {
  const content: unknown[] = [c.source, c.view, c.page_state, c.size, c.condition, c.criterion ?? c.check, c.build_sha];
  if (c.source === 'judge') content.push(c.image_sha256);
  if (c.criterion === null && c.check === null) content.push([c.region, c.text]);
  return `f-${createHash('sha256').update(canonicalJson(content)).digest('hex').slice(0, 12)}`;
}

/** Throws unless `value` passes the character rule for `field` (SEC MOD-5). */
export function checkQuoted(record: string, field: 'text' | 'region' | 'note', value: string): void {
  const m = value.match(FORBIDDEN_CHAR);
  if (m) throw new FindingError(record, `${field} holds the character ${codePoint(m[0])} (a control, format or separator character, which can hide text)`);
  const length = [...value].length;
  if (field === 'note' && length > NOTE_MAX) throw new FindingError(record, `note is ${length} characters, over the ${NOTE_MAX}-character limit`);
}

/** How a record is named in a message: its id when it has a well-formed one, and its position. */
function nameOf(v: unknown, index: number | null): string {
  const id = isMap(v) && typeof v.id === 'string' && ID_RE.test(v.id) ? v.id : null;
  if (id && index !== null) return `${id} (record ${index})`;
  return id ?? (index !== null ? `record ${index}` : 'record');
}

/**
 * Validates one record against C12 and the id rule (its id must equal findingId of its content). Returns
 * the record with its keys in FINDING_KEYS order. `index` names the record by position in messages.
 */
export function validateFinding(v: unknown, index: number | null = null): FindingRecord {
  const who = nameOf(v, index);
  const fail = (why: string): never => { throw new FindingError(who, why); };
  if (!isMap(v)) return fail('is not an object');
  for (const k of Object.keys(v)) if (!(FINDING_KEYS as readonly string[]).includes(k)) fail(`unknown key "${k}"`);
  for (const k of FINDING_KEYS) if (!(k in v)) fail(`missing key "${k}"`);
  if (v.schema !== 1) fail(`unknown schema ${JSON.stringify(v.schema)}; this reader knows schema 1`);
  if (typeof v.id !== 'string' || !ID_RE.test(v.id)) fail('id is not "f-" followed by 12 hexadecimal characters');
  if (!oneOf(SOURCES, v.source)) fail(`source ${JSON.stringify(v.source)} is not one of ${SOURCES.join(', ')}`);
  if (!oneOf(VIEW_IDS, v.view)) fail(`view ${JSON.stringify(v.view)} is not a C1 view id`);
  if (typeof v.page_state !== 'string' || !NAME_RE.test(v.page_state)) fail('page_state is not a page-state name');
  const imageSource = IMAGE_SOURCES.includes(v.source as string);
  if (!(oneOf(SIZE_IDS, v.size) || (v.size === null && !imageSource))) fail(`size ${JSON.stringify(v.size)} is not a C15 size id${imageSource ? '' : ' or null'}`);
  if (!(oneOf(imageSource ? CONDITIONS : REPORT_CONDITIONS, v.condition) || (v.condition === null && !imageSource))) {
    fail(`condition ${JSON.stringify(v.condition)} is not ${imageSource ? 'light or dark' : 'light, dark, reduced-motion or null'}`);
  }
  if (!(v.persona === null || (typeof v.persona === 'string' && NAME_RE.test(v.persona)))) fail('persona is not a persona id or null');
  if (!(v.criterion === null || oneOf(CRITERIA, v.criterion))) fail(`criterion ${JSON.stringify(v.criterion)} is not a C2 criterion id or null`);
  if (!(v.check === null || (typeof v.check === 'string' && CHECK_RE.test(v.check)))) fail(`check ${JSON.stringify(v.check)} is not check-1..check-11, a test id or null`);
  if (v.criterion !== null && v.check !== null) fail('criterion and check are both set; one of them is null');
  if (v.source === 'judge' && v.criterion === null) fail('a judge finding names its criterion');
  if (v.source === 'judge' && v.image_sha256 === null) fail('a judge finding names the SHA-256 of its image');
  if (v.source === 'check' && v.check === null) fail('a check finding names its check');
  if (!oneOf(SEVERITIES, v.severity)) fail(`severity ${JSON.stringify(v.severity)} is not blocker, major or minor`);
  if (typeof v.region !== 'string') fail('region is not a string');
  if (typeof v.text !== 'string') fail('text is not a string');
  if (!(v.note === null || typeof v.note === 'string')) fail('note is not a string or null');
  checkQuoted(who, 'region', v.region as string);
  checkQuoted(who, 'text', v.text as string);
  if (v.note !== null) checkQuoted(who, 'note', v.note as string);
  if (!(v.image_sha256 === null || (typeof v.image_sha256 === 'string' && SHA256_RE.test(v.image_sha256)))) fail('image_sha256 is not a SHA-256 or null');
  if (typeof v.build_sha !== 'string' || !SHA_RE.test(v.build_sha)) fail('build_sha is not a commit SHA');
  if (!oneOf(CONFIRMATIONS, v.confirmation)) fail(`confirmation ${JSON.stringify(v.confirmation)} is not one of ${CONFIRMATIONS.join(', ')}`);
  if (!oneOf(STATUSES, v.status)) fail(`status ${JSON.stringify(v.status)} is not one of ${STATUSES.join(', ')}`);
  if (!(v.fix_story === null || (typeof v.fix_story === 'string' && NAME_RE.test(v.fix_story)))) fail('fix_story is not a story id or null');
  if (!(v.triage_id === null || (typeof v.triage_id === 'string' && TRIAGE_RE.test(v.triage_id)))) fail('triage_id is not a triage id (t-<n>) or null');
  if (!(v.closed_by === null || (typeof v.closed_by === 'string' && SHA_RE.test(v.closed_by)))) fail('closed_by is not a commit SHA or null');
  if (v.status === 'fixed' && v.closed_by === null) fail('status fixed needs closed_by, the build at which it was closed');
  if (v.status === 'triaged' && v.triage_id === null) fail('status triaged needs a triage_id');
  const rec = Object.fromEntries(FINDING_KEYS.map((k) => [k, v[k]])) as unknown as FindingRecord;
  const want = findingId(rec);
  if (rec.id !== want) fail(`id is not the id of its content (${want}); ids come only from findingId`);
  return rec;
}

/** Validates a parsed findings file: { schema: 1, findings: [...] }, every record valid, no id twice. */
export function validateFindingsFile(doc: unknown, file = 'findings file'): FindingRecord[] {
  if (!isMap(doc)) throw new FindingError(file, 'is not an object');
  for (const k of Object.keys(doc)) if (!(FILE_KEYS as readonly string[]).includes(k)) throw new FindingError(file, `unknown key "${k}"`);
  if (doc.schema !== 1) throw new FindingError(file, `unknown schema ${JSON.stringify(doc.schema)}; this reader knows schema 1`);
  if (!Array.isArray(doc.findings)) throw new FindingError(file, 'findings is not a list');
  const seen = new Map<string, number>();
  return doc.findings.map((r, i) => {
    const rec = validateFinding(r, i);
    const first = seen.get(rec.id);
    if (first !== undefined) throw new FindingError(`${rec.id} (record ${i})`, `has the same id as record ${first}`);
    seen.set(rec.id, i);
    return rec;
  });
}

/** Reads a regular file of at most `max` bytes, opened once (no stat-then-read race). */
export function readBoundedText(path: string, max: number): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${basename(path)} is not a regular file`);
    const buf = Buffer.alloc(max + 1);
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, null);
      if (n === 0) break;
      got += n;
    }
    if (got > max) throw new Error(`${basename(path)} is over the ${max}-byte limit`);
    return buf.subarray(0, got).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** Reads and validates a findings file. A missing file is refused: a mistyped path never reads as "no findings". */
export function readFindings(path: string): FindingRecord[] {
  if (!existsSync(path)) throw new FindingError(basename(path), `does not exist (${path}); a missing findings file is never read as an empty one`);
  let doc: unknown;
  try {
    doc = JSON.parse(readBoundedText(path, MAX_FINDINGS_BYTES));
  } catch (e) {
    throw new FindingError(basename(path), `not readable as JSON: ${(e as Error).message.slice(0, 200)}`);
  }
  return validateFindingsFile(doc, basename(path));
}

/** The file's text: fixed key order, two-space indent, a final newline. */
export function serializeFindings(records: readonly FindingRecord[]): string {
  const ordered = records.map((r) => Object.fromEntries(FINDING_KEYS.map((k) => [k, r[k]])));
  return `${JSON.stringify({ schema: 1, findings: ordered }, null, 2)}\n`;
}

/** Validates every record and writes the file atomically (a temporary file in the same folder, then rename). */
export function writeFindings(path: string, records: readonly FindingRecord[]): void {
  const text = serializeFindings(records);
  validateFindingsFile(JSON.parse(text), basename(path));
  const tmp = join(dirname(path), `.${basename(path)}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    writeFileSync(tmp, text, { flag: 'wx' });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** A new finding as a caller gives it: content and data fields; the module sets id, confirmation, status. */
export interface NewFinding {
  source: Source;
  view: string;
  page_state: string;
  size: string | null;
  condition: string | null;
  persona: string | null;
  criterion: string | null;
  check: string | null;
  severity: Severity;
  region: string;
  text: string;
  image_sha256: string | null;
  build_sha: string;
  note?: string | null;
  fix_story?: string | null;
}

/**
 * Adds a finding with confirmation `none` and status `open`, its id from findingId. When a record with that
 * id exists, the existing record is kept (its persona, text, region and note) and its severity is raised to
 * the higher of the two; nothing else changes. A missing file is created. Returns the id and whether a record
 * was added.
 */
export function addFinding(path: string, f: NewFinding): { id: string; added: boolean } {
  // The one place a missing file is an empty list: the first intake creates the file.
  const records = existsSync(path) ? readFindings(path) : [];
  const rec = validateFinding({
    schema: 1, id: findingId(f), source: f.source, view: f.view, page_state: f.page_state, size: f.size,
    condition: f.condition, persona: f.persona, criterion: f.criterion, check: f.check, severity: f.severity,
    region: f.region, text: f.text, image_sha256: f.image_sha256, build_sha: f.build_sha, confirmation: 'none',
    note: f.note ?? null, status: 'open', fix_story: f.fix_story ?? null, triage_id: null, closed_by: null,
  });
  const at = records.findIndex((r) => r.id === rec.id);
  if (at >= 0) {
    if (RANK[rec.severity] > RANK[records[at].severity]) {
      records[at] = { ...records[at], severity: rec.severity };
      writeFindings(path, records);
    }
    return { id: rec.id, added: false };
  }
  writeFindings(path, [...records, rec]);
  return { id: rec.id, added: true };
}

function update(path: string, id: string, change: (r: FindingRecord) => FindingRecord): FindingRecord {
  const records = readFindings(path);
  const at = records.findIndex((r) => r.id === id);
  if (at < 0) throw new FindingError(id, `no record with this id in ${basename(path)}`);
  const next = validateFinding(change(records[at]));
  records[at] = next;
  writeFindings(path, records);
  return next;
}

/** Sets a record's confirmation and the confirming agent's note (kept also when the agent answers rejected). */
export function setConfirmation(path: string, id: string, confirmation: Confirmation, note: string | null): FindingRecord {
  return update(path, id, (r) => ({ ...r, confirmation, note }));
}

/** Sets a record's status and, where given, fix_story, triage_id and closed_by. Status follows the key fields only. */
export function setStatus(
  path: string,
  id: string,
  s: { status: Status; fix_story?: string | null; triage_id?: string | null; closed_by?: string | null },
): FindingRecord {
  return update(path, id, (r) => ({
    ...r,
    status: s.status,
    fix_story: s.fix_story === undefined ? r.fix_story : s.fix_story,
    triage_id: s.triage_id === undefined ? r.triage_id : s.triage_id,
    closed_by: s.closed_by === undefined ? r.closed_by : s.closed_by,
  }));
}

/** True when a finding holds a view's gate: open, blocker or major, confirmed by a check or the agent. */
export function blocksGate(r: FindingRecord): boolean {
  return r.status === 'open' && (r.severity === 'blocker' || r.severity === 'major') && (r.confirmation === 'check' || r.confirmation === 'agent');
}
