// The findings file of `ariadne check` (contract Q1, story check-stored-rules): one findings.json per
// member run folder, beside graph.json. This module builds it from the rules' output: content-derived
// ids, viewport tiles, the C12 character rule on evidence, and the SEC scan that refuses a finding
// carrying query text, an email-shaped string, the run's sign-in address or a cookie name. Pure: the
// CLI (src/quality/cli.ts) reads and writes the files.
//
// Version rule (Q1): a reader refuses an unknown schema or kind; a field added later is optional with a
// default. Readers: viewer-findings, triage-and-judge, check-live-rules (which writes facts
// "stored+live" with the same shape).
import { createHash } from 'node:crypto';
import type { Box, Graph } from '../model.ts';
import type { CheckId, FindingClass, FindingSeverity, RuleOutput } from './rules.ts';

export const FINDINGS_SCHEMA = 1;
export const FINDINGS_KIND = 'ariadne-quality-findings';
export const FINDINGS_FILE = 'findings.json';

/**
 * The C12 character rule (scripts/ui-quality/findings.ts FORBIDDEN_CHAR and NOTE_MAX; a test pins the
 * two together): no control (Cc) or format (Cf) character and no U+2028 or U+2029 in evidence, which is
 * at most EVIDENCE_MAX characters.
 */
export const FORBIDDEN_CHAR = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
/** FORBIDDEN_CHAR for replace(): every match. */
export const FORBIDDEN_CHAR_GLOBAL = new RegExp(FORBIDDEN_CHAR.source, 'gu');
export const EVIDENCE_MAX = 300;

/** SEC: query text, a `?` followed by a parameter name and `=`. A question mark in prose ("Need help?") is not one. */
export const QUERY_PATTERN = /\?[^\s?=&#]+=/;
/** SEC: an email-shaped string. */
export const EMAIL_PATTERN = /[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}/i;
/** SEC: a cookie header or a session cookie name (a "Cookie settings" button is not one). */
export const COOKIE_PATTERN = /set-cookie|\bcookie\s*[:=]|__session|__clerk/i;

export interface QualityFinding {
  id: string;
  state: string;
  path: string;
  check: CheckId;
  class: FindingClass;
  severity: FindingSeverity;
  boxes: Box[];
  tiles: number[];
  controls: string[];
  evidence: string;
}

export interface FindingsFile {
  schema: typeof FINDINGS_SCHEMA;
  kind: typeof FINDINGS_KIND;
  rules_version: string;
  run: string;
  target: string;
  member: { name: string; width: number; height: number };
  signed_in: boolean;
  facts: 'stored' | 'stored+live';
  findings: QualityFinding[];
  undecided: Record<string, Record<string, number>>;
  excluded: { state: string; check: string; reason: string }[];
}

/** A finding the writer will not write. Nothing is written for the run (the CLI exits non-zero). */
export class FindingsRefused extends Error {}

/** q-<12 hex of sha256(target, run, state, check, sorted control keys)>. */
export function findingId(target: string, run: string, state: string, check: string, controls: readonly string[]): string {
  const h = createHash('sha256').update(JSON.stringify([target, run, state, check, [...controls].sort()])).digest('hex');
  return `q-${h.slice(0, 12)}`;
}

/** The viewport tile of a box: floor of its top over the viewport height (never below 0). */
export function tileOf(box: Pick<Box, 'y'>, viewportHeight: number): number {
  return Math.max(0, Math.floor(box.y / viewportHeight));
}

/** The run's sign-in address, read in memory only (snapshot.signIn, written by the signed-in crawler); never written. */
export function signInAddress(g: Graph): string | null {
  const email = (g.snapshot as { signIn?: { email?: unknown } | null }).signIn?.email;
  return typeof email === 'string' && email.trim() !== '' ? email.trim() : null;
}

/** Why `text` may not be written, or null. Names the kind of secret only, never the text. */
export function secretIn(text: string, address: string | null): string | null {
  if (address !== null && text.toLowerCase().includes(address.toLowerCase())) return 'the sign-in address';
  if (EMAIL_PATTERN.test(text)) return 'an email-shaped string';
  if (QUERY_PATTERN.test(text)) return 'query text';
  if (COOKIE_PATTERN.test(text)) return 'a cookie name';
  return null;
}

/** Evidence within EVIDENCE_MAX characters (code points). */
function clip(evidence: string): string {
  const cps = [...evidence];
  return cps.length <= EVIDENCE_MAX ? evidence : `${cps.slice(0, EVIDENCE_MAX - 1).join('')}…`;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The Q1 file for graph `g` from the rules' output. Findings are sorted by state (graph order), check,
 * control keys and evidence, so the same run always gives the same bytes. Throws FindingsRefused when a
 * finding carries a secret (SEC) or breaks the C12 character rule.
 */
export function buildFindingsFile(g: Graph, out: RuleOutput, rulesVersion: string): FindingsFile {
  const { id: run, target, viewport } = g.snapshot;
  const order = new Map(g.states.map((s, i) => [s.id, i]));
  const address = signInAddress(g);
  const ids = new Set<string>();
  const findings: QualityFinding[] = [...out.findings]
    .sort((a, b) => (order.get(a.state) ?? 0) - (order.get(b.state) ?? 0) || cmp(a.check, b.check)
      || cmp(JSON.stringify([...a.controls].sort()), JSON.stringify([...b.controls].sort())) || cmp(a.evidence, b.evidence))
    .map((f) => {
      const where = `state ${f.state}, check ${f.check}`;
      for (const text of [f.evidence, f.path, ...f.controls]) {
        const why = secretIn(text, address);
        if (why !== null) throw new FindingsRefused(`a finding (${where}) holds ${why}; nothing written`);
      }
      const evidence = clip(f.evidence);
      if (FORBIDDEN_CHAR.test(evidence)) throw new FindingsRefused(`a finding (${where}) breaks the C12 character rule; nothing written`);
      const id = findingId(target, run, f.state, f.check, f.controls);
      if (ids.has(id)) throw new FindingsRefused(`two findings share the id ${id} (${where}); nothing written`);
      ids.add(id);
      const boxes = f.boxes.map(({ x, y, width, height }) => ({ x, y, width, height }));
      return {
        id, state: f.state, path: f.path, check: f.check, class: f.class, severity: f.severity,
        boxes, tiles: boxes.map((b) => tileOf(b, viewport.height)), controls: [...f.controls].sort(), evidence,
      };
    });
  const undecided: FindingsFile['undecided'] = {};
  for (const check of Object.keys(out.undecided).sort()) {
    const facts = out.undecided[check as CheckId]!;
    undecided[check] = Object.fromEntries(Object.keys(facts).sort().map((k) => [k, facts[k]]));
  }
  const excluded = [...out.excluded]
    .sort((a, b) => (order.get(a.state) ?? 0) - (order.get(b.state) ?? 0) || cmp(a.check, b.check) || cmp(a.reason, b.reason))
    .map(({ state, check, reason }) => ({ state, check, reason }));
  return {
    schema: FINDINGS_SCHEMA, kind: FINDINGS_KIND, rules_version: rulesVersion, run, target,
    member: { name: viewport.name, width: viewport.width, height: viewport.height },
    signed_in: address !== null, facts: 'stored', findings, undecided, excluded,
  };
}

/** The file's text. A last scan refuses it if the sign-in address appears anywhere in it. */
export function findingsJson(file: FindingsFile, address: string | null): string {
  const text = `${JSON.stringify(file, null, 2)}\n`;
  if (address !== null && text.toLowerCase().includes(address.toLowerCase())) throw new FindingsRefused('the findings hold the sign-in address; nothing written');
  return text;
}

/** Reader side of the version rule: refuses an unknown schema or kind. */
export function parseFindingsFile(text: string): FindingsFile {
  const doc = JSON.parse(text) as Partial<FindingsFile> | null;
  if (doc?.schema !== FINDINGS_SCHEMA || doc.kind !== FINDINGS_KIND) {
    throw new Error(`not an ariadne findings file (schema ${JSON.stringify(doc?.schema)}, kind ${JSON.stringify(doc?.kind)})`);
  }
  return doc as FindingsFile;
}
