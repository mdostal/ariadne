// The viewer's read-only projection of Q1 and Q3. Only fields used by the viewer leave this module.
import { closeSync, fstatSync, readFileSync } from 'node:fs';
import type { Box } from '../model.ts';
import { EVIDENCE_MAX, FINDINGS_FILE, FINDINGS_KIND, FINDINGS_SCHEMA, FORBIDDEN_CHAR_GLOBAL, secretIn } from '../quality/findings-format.ts';
import { isFileIn, isSnapshotId, isStateId, NotFoundError, openIn, whyUnopenedIn } from './validate.ts';

import type { Finding, Findings, JudgedState, JudgedTile, Judgement, QualityArtifact, RunQuality } from '../quality/viewer-types.ts';

// The reader hides what each file's writer refuses to write, and nothing more: a control or a link named
// "Password:" is ordinary evidence. findings.json: secretIn (src/quality/findings.ts). judged.json: secretIn
// and these credential patterns, a copy of assertNoSecrets in src/quality/triage.ts (story triage-and-judge).
const JUDGED_CREDENTIALS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i,
  /\bAuthorization\s*:\s*\S+/i,
  /\bsk-ant-[A-Za-z0-9_-]{10,}/i,
  /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/,
  /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/,
  /\bAIza[0-9A-Za-z_-]{20,}/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /\b(?:password|passwd|api_key|access_token|refresh_token|client_secret)\s*[:=]\s*[^\s"',}]+/i,
];

type Refuses = (text: string) => boolean;
const inFindings: Refuses = (text) => secretIn(text, null) !== null;
const inJudged: Refuses = (text) => inFindings(text) || JUDGED_CREDENTIALS.some((pattern) => pattern.test(text));

function qualityText(value: unknown, refuses: Refuses): string {
  if (typeof value !== 'string') throw new Error('Invalid text');
  // Make invisible characters visible as text. Check both forms so a control cannot split a secret.
  const stripped = value.replace(FORBIDDEN_CHAR_GLOBAL, '');
  if (refuses(value) || refuses(stripped)) return '[private text omitted]';
  const escaped = value.replace(FORBIDDEN_CHAR_GLOBAL, (c) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase()}}`);
  // The writer's limit counts code points, so a clip never splits a surrogate pair.
  const points = [...escaped];
  return points.length <= EVIDENCE_MAX ? escaped : `${points.slice(0, EVIDENCE_MAX - 1).join('')}…`;
}

function pathOnly(value: unknown, refuses: Refuses): string {
  if (typeof value !== 'string') throw new Error('Invalid path');
  if (/^https?:\/\//i.test(value)) {
    try { return qualityText(new URL(value).pathname, refuses); } catch { return '/'; }
  }
  const path = value.split(/[?#]/, 1)[0];
  return path.startsWith('/') && !path.startsWith('//') ? qualityText(path, refuses) : '/';
}

type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid record');
  return value as RecordValue;
}
function list(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error('Invalid list');
  return value;
}
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid number');
  return value;
}
function count(value: unknown): number {
  const n = number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid count');
  return n;
}
function label(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value)) throw new Error('Invalid identifier');
  return value;
}
function stateId(value: unknown): string {
  if (!isStateId(value)) throw new Error('Invalid state id');
  return value;
}
function box(value: unknown): Box {
  const { x, y, width, height } = record(value);
  return { x: number(x), y: number(y), width: number(width), height: number(height) };
}

function parseFindings(doc: RecordValue): Findings {
  const findings = list(doc.findings).map((value): Finding => {
    const row = record(value);
    if (row.class !== 'decisive' && row.class !== 'judge-confirms') throw new Error('Unknown finding class');
    return {
      state: stateId(row.state), path: pathOnly(row.path, inFindings), check: label(row.check), class: row.class,
      severity: label(row.severity), boxes: list(row.boxes).map(box), evidence: qualityText(row.evidence, inFindings),
    };
  });
  const undecided = Object.entries(record(doc.undecided)).flatMap(([check, facts]) =>
    Object.entries(record(facts)).map(([fact, n]) => ({ check: label(check), fact: label(fact), count: count(n) })));
  return { findings, undecided };
}

function parseTile(value: unknown): JudgedTile {
  const row = record(value);
  if (row.aligned !== 'top' && row.aligned !== 'bottom') throw new Error('Unknown tile alignment');
  return {
    index: count(row.index), y: count(row.y), aligned: row.aligned, asked: list(row.asked).map(label),
    cells: list(row.cells).map((value) => {
      const { criterion, median, range, status } = record(value);
      const bounds = range === null ? null : list(range);
      return {
        criterion: label(criterion), median: median === null ? null : number(median),
        range: bounds === null ? null : [number(bounds[0]), number(bounds[1])], status: label(status),
      };
    }),
    counted: list(row.counted).map((value) => {
      const { criterion, severity, region, text } = record(value);
      return { criterion: label(criterion), severity: label(severity), region: qualityText(region, inJudged), text: qualityText(text, inJudged) };
    }),
  };
}

function parseJudgement(doc: RecordValue): Judgement {
  const model = record(doc.model);
  const date = typeof doc.judged_at === 'string' && Number.isFinite(Date.parse(doc.judged_at)) ? new Date(doc.judged_at).toISOString() : '';
  return {
    states: list(doc.states).map((value): JudgedState => {
      const { state, path, reason, flags, tiles } = record(value);
      if (reason !== 'representative' && reason !== 'flagged' && reason !== 'random') throw new Error('Unknown judging reason');
      return { state: stateId(state), path: pathOnly(path, inJudged), reason, flags: list(flags).map(label), tiles: list(tiles).map(parseTile) };
    }),
    notJudged: list(doc.not_judged).map((value) => {
      const { state, reason, detail } = record(value);
      return { state: stateId(state), reason: label(reason), detail: detail == null ? '' : qualityText(detail, inJudged) };
    }),
    criteriaNotJudged: list(doc.criteria_not_judged).map((value) => {
      const { criterion, reason } = record(value);
      return { criterion: label(criterion), reason: qualityText(reason, inJudged) };
    }),
    sessionId: qualityText(doc.session_id, inJudged), model: qualityText(model.reported || model.model, inJudged), date,
    spend: number(doc.spend_usd), images: count(doc.images),
  };
}

type Cached<T> = { identity: string; result: QualityArtifact<T> };
const findingsCache = new Map<string, Cached<Findings>>();
const judgementCache = new Map<string, Cached<Judgement>>();

function readArtifact<T>(
  root: string, id: string, file: string, schema: number, kind: string,
  parse: (doc: RecordValue) => T, cache: Map<string, Cached<T>>,
): QualityArtifact<T> {
  const refused = (reason: string): QualityArtifact<T> => ({ status: 'refused', message: `${file}: ${reason}` });
  try {
    const fd = openIn(root, id, file);
    if (fd === null) {
      const why = whyUnopenedIn(root, id, file);
      return why === null ? { status: 'missing' } : refused(`unreadable, ${why}`);
    }
    try {
      const st = fstatSync(fd, { bigint: true });
      const identity = `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
      const key = `${root}/${id}`;
      const hit = cache.get(key);
      if (hit?.identity === identity) return structuredClone(hit.result);

      let result: QualityArtifact<T>;
      try {
        const doc = record(JSON.parse(readFileSync(fd, 'utf8')));
        if (doc.schema !== schema) result = refused('unsupported schema');
        else if (doc.kind !== kind) result = refused('unsupported kind');
        else if (doc.run !== id) result = refused('belongs to a different run');
        else result = { status: 'available', data: parse(doc) };
      } catch {
        // Parser errors may contain input bytes. Only describe the failure.
        result = refused('invalid JSON or file contents');
      }
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(key, { identity, result });
      return structuredClone(result);
    } finally {
      closeSync(fd);
    }
  } catch {
    return refused('could not safely read this file');
  }
}

/** Read only the two quality artifacts for a known member of this runs root. */
export function loadRunQualityIn(root: string, id: string): RunQuality {
  // Refuse the member directory before opening either artifact, following the other artifact readers.
  try {
    if (!isSnapshotId(id) || (!isFileIn(root, id, 'graph.json') && !isFileIn(root, id, 'checkpoint.json'))) throw new NotFoundError();
  } catch {
    throw new NotFoundError('No readable snapshot for quality results');
  }
  return {
    findings: readArtifact(root, id, FINDINGS_FILE, FINDINGS_SCHEMA, FINDINGS_KIND, parseFindings, findingsCache),
    judgement: readArtifact(root, id, 'judged.json', 1, 'ariadne-judged-states', parseJudgement, judgementCache),
  };
}
