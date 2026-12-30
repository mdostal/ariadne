// Contract J1: `tools-judge.json`, the UI-judge pass that runs dostal-tools on a stored crawl (docs/judge.md).
// Three parts, each checked, skipped or failed on its own:
// - compliance: dostal-tools' prelaunch-compliance-check (legal items R1-R20/E1-E10 and axe accessibility), from
//   its stable result (kind dostal-compliance-result, schema 1). Not legal advice; statuses are the tool's own.
// - motion: @dostal/motion-transitions' detectors over the stored graph. Options, never failures: the high-craft
//   transitions that are candidates on each screen, ranked by impact. Presence is "not-checked" from stored data.
//   Each option names its catalogue kind (catalogueKind) when the package's catalogue has one.
// - cta (optional; files written before it have none): dostal-tools' CTA check over the stored graph (kind
//   dostal-cta-result, schema 1). Suggestions: main actions whose label is generic, each with the tool's hint.
// No part is a finding of `ariadne check`, a gate or part of the score.
//
// Version rule (as Q1): a reader refuses an unknown schema or kind; fields added later are optional.
// Privacy: control names, evidence and URLs are scrubbed before writing (e-mail-shaped text and the sign-in address,
// with the @ in any encoded form, redacted; query strings dropped; C12 characters removed; 300-character cap, 600 for a
// CTA hint), and the writer refuses the file if anything secret-shaped is left (findings-format.ts).
import { homedir, tmpdir } from 'node:os';
import type { Graph } from '../model.ts';
import { addressPattern, credentialIn, EMAIL_PATTERN, EVIDENCE_MAX, FORBIDDEN_CHAR_GLOBAL, secretIn } from '../quality/findings-format.ts';
import type { MotionAuditLike, MotionOptionLike } from './dostal-tools.ts';

export const JUDGE_FILE = 'tools-judge.json';
export const JUDGE_SCHEMA = 1;
export const JUDGE_KIND = 'ariadne-tools-judge';
export const COMPLIANCE_KIND = 'dostal-compliance-result';
export const MOTION_KIND = 'dostal-motion-audit';
export const CTA_KIND = 'dostal-cta-result';
/** A CTA hint quotes the page's heading and section, so it may run past EVIDENCE_MAX; it is cut here instead. */
export const CTA_HINT_MAX = 600;
/** How many ranked motion options the file keeps (per-screen lists are kept whole). */
export const RANKED_MAX = 50;

export type PartStatus = 'checked' | 'skipped' | 'failed';

export interface ComplianceItem { id: string; label: string; category: 'legal' | 'accessibility'; status: string; evidence: string; url?: string }
export interface CompliancePart {
  status: PartStatus;
  reason?: string;
  url?: string;
  rendered?: boolean;
  tool_version?: string;
  counts?: Record<string, number>;
  items?: ComplianceItem[];
  axe?: { page: string | null; ran: boolean; violations: { id: string; impact: string | null; nodes: number }[] }[];
  notice?: string;
}

export interface JudgeOption {
  transition: string; name: string; impact: number; confidence: string; score: number; presence: string;
  controls: { key?: string; role: string; name: string }[]; matched: number; why: string; use: string;
  /** The transition's kind in the package's catalogue (e.g. solid-buttons); absent when it has none. */
  catalogueKind?: string;
}
export interface MotionPart {
  status: PartStatus;
  reason?: string;
  version?: string;
  detectors_version?: string;
  facts?: 'stored' | 'live';
  screens?: { state: string; path: string; options: JudgeOption[] }[];
  ranked?: (JudgeOption & { state: string; path: string })[];
  totals?: Record<string, { screens: number; controls: number; present: number }>;
}

export interface CtaAction { name: string; hint: string }
export interface CtaPart {
  status: PartStatus;
  reason?: string;
  tool_version?: string;
  /** The tool's notes, e.g. that it used its own rule on screens the primary-actions file did not cover. */
  note?: string;
  /** Screens with at least one flagged action. */
  screens?: { state: string; path: string; actions: CtaAction[] }[];
}

export interface ToolsJudgeFile {
  schema: 1;
  kind: typeof JUDGE_KIND;
  run: string;
  target: string;
  member: { name: string; width: number; height: number };
  dostal_tools: { repo: string; ref: string; head: string | null; pinned: boolean } | null;
  compliance: CompliancePart;
  motion: MotionPart;
  /** Absent in files written before the CTA check was wired in. */
  cta?: CtaPart;
}

/** What the summary reads of measures.json (`ariadne digest`); every field may be missing in an older file. */
export interface MeasuresLike {
  contrastThemes?: string[];
  config?: { laws?: { primaryMinRatio?: number; primaryActionsTarget?: number } };
  screens?: { stateId?: string; route?: string; uiLaws?: { primaryActions?: Record<string, { count?: number } | null> } }[];
}

export class JudgeRefused extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** EMAIL_PATTERN, every match: its @ may be in any form of AT_SIGN (%40, %2540, &#64;, &#x40;, &commat;, fullwidth). */
const EMAIL_GLOBAL = new RegExp(EMAIL_PATTERN.source, 'gi');

const lastPart = (p: string) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cap = (s: string, max: number) => ([...s].length > max ? [...s].slice(0, max - 1).join('') + '…' : s);

/** The sign-in address and every e-mail-shaped string in `s` replaced by `<redacted>` (the first step of scrub). */
function redactEmails(s: string, address: string | null): string {
  return (address ? s.replace(addressPattern(address, 'gi'), '<redacted>') : s).replace(EMAIL_GLOBAL, '<redacted>');
}

/**
 * Text safe to write: no sign-in address (in any letter case, as secretIn checks it) or e-mail-shaped text, with the @
 * in any of its forms (findings-format.ts AT_SIGN: %40, %2540, &#64;, &#x40;, &commat;, fullwidth), no query strings,
 * no C12 characters, capped.
 */
export function scrub(text: unknown, address: string | null, max = EVIDENCE_MAX): string {
  let s = redactEmails(String(text ?? ''), address);
  s = s.replace(/(https?:\/\/[^\s?#"'<>]*)[?#][^\s"'<>)]*/g, '$1');
  s = s.replace(/\?[^\s?=&#]+=[^\s]*/g, '');
  s = s.replace(/set-cookie/gi, 'set cookie').replace(/\bcookie(\s*)[:=]/gi, 'cookie$1-').replace(/__session\w*|__clerk\w*/g, '<cookie>');
  s = s.replace(FORBIDDEN_CHAR_GLOBAL, ' ').replace(/\s+/g, ' ').trim();
  return cap(s, max);
}

/** A route with its query and fragment dropped (as findings.json `path`). */
export function pathOf(route: string): string {
  return route.split(/[?#]/)[0] || '/';
}

/**
 * A route made fit to print: query and fragment dropped, then each `/` segment scrubbed on its own (so an e-mail in
 * one segment gives `/u/<redacted>/home`, not `<redacted>/home`), capped at 200 characters. The # of a numeric
 * character reference (`&#64;`, `&#x40;`) does not start the fragment, so an e-mail whose @ is written that way is
 * redacted whole instead of being cut to a part of the address.
 */
export function scrubPath(route: string, address: string | null): string {
  const bare = route.split(/\?|(?<!&)#|#(?![0-9]+;|x[0-9a-f]+;)/i)[0] || '/';
  return cap(bare.split('/').map((seg) => scrub(seg, address, 200)).join('/'), 200);
}

/** The compliance part from a result-v1 document. Refuses another kind or schema. */
export function compliancePart(result: unknown, url: string, address: string | null): CompliancePart {
  const r = result as { kind?: unknown; schema?: unknown; tool_version?: unknown; legal_notice?: unknown; sites?: unknown };
  if (!r || r.kind !== COMPLIANCE_KIND || r.schema !== 1 || !Array.isArray(r.sites) || r.sites.length === 0) {
    throw new JudgeRefused(`compliance result is not ${COMPLIANCE_KIND} schema 1`);
  }
  const s = r.sites[0] as Record<string, unknown>;
  const items = (Array.isArray(s.items) ? s.items : []).map((i: Record<string, unknown>): ComplianceItem => {
    const out: ComplianceItem = {
      id: scrub(i.id, address, 8), label: scrub(i.label, address, 80),
      category: i.category === 'accessibility' ? 'accessibility' : 'legal',
      status: scrub(i.status, address, 16), evidence: scrub(i.evidence, address),
    };
    if (typeof i.url === 'string' && i.url) out.url = scrub(i.url, address, 200);
    return out;
  });
  const axe = (Array.isArray(s.axe) ? s.axe : []).map((a: Record<string, unknown>) => ({
    page: typeof a.page === 'string' ? scrub(a.page, address, 200) : null,
    ran: Boolean(a.ran),
    violations: (Array.isArray(a.violations) ? a.violations : []).map((v: Record<string, unknown>) => ({
      id: scrub(v.id, address, 80), impact: typeof v.impact === 'string' ? v.impact : null, nodes: Number(v.nodes) || 0,
    })),
  }));
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries((s.counts ?? {}) as Record<string, unknown>)) counts[scrub(k, null, 16)] = Number(v) || 0;
  return {
    status: 'checked', url: scrub(url, address, 200), rendered: Boolean(s.rendered), tool_version: scrub(r.tool_version, null, 20),
    counts, items, axe, notice: scrub(r.legal_notice, null),
  };
}

function judgeOption(o: MotionOptionLike, address: string | null, kinds: Record<string, string>): JudgeOption {
  const kind = Object.hasOwn(kinds, o.transition) ? kinds[o.transition] : undefined;
  return {
    transition: scrub(o.transition, null, 40), name: scrub(o.name, address, 60), impact: Number(o.impact) || 0,
    confidence: scrub(o.confidence, null, 8), score: Number(o.score) || 0, presence: scrub(o.presence, null, 12),
    controls: (o.controls ?? []).map((c) => ({ ...(c.key ? { key: scrub(c.key, address, 120) } : {}), role: scrub(c.role, null, 40), name: scrub(c.name, address, 60) })),
    matched: Number(o.matched) || 0, why: scrub(o.why, address), use: scrub(o.use, address),
    ...(kind ? { catalogueKind: scrub(kind, null, 40) } : {}),
  };
}

/**
 * The motion part from a dostal-motion-audit (schema 1) over this graph. Refuses another kind or schema. `kinds`
 * (transition id to catalogue kind, MotionModule.kinds) adds catalogueKind to each option that has one.
 */
export function motionPart(audit: MotionAuditLike, g: Graph, address: string | null, kinds: Record<string, string> = {}): MotionPart {
  if (!audit || audit.kind !== MOTION_KIND || audit.schema !== 1) throw new JudgeRefused(`motion audit is not ${MOTION_KIND} schema 1`);
  // The path follows the J1 path rule (scrubPath), as the cta part's does; the state id is scrubbed too.
  const routeOf = new Map(g.states.map((s) => [s.id, s.route]));
  const where = (screen: string, route: string | undefined) => ({ state: scrub(screen, address, 120), path: scrubPath(routeOf.get(screen) ?? route ?? '/', address) });
  const screens = audit.screens
    .filter((s) => s.options.length > 0)
    .map((s) => ({ ...where(s.screen, s.route), options: s.options.map((o) => judgeOption(o, address, kinds)) }));
  const ranked = audit.ranked.slice(0, RANKED_MAX).map((o) => ({ ...judgeOption(o, address, kinds), ...where(o.screen, o.route) }));
  return { status: 'checked', version: audit.version, detectors_version: audit.detectors_version, facts: audit.facts, screens, ranked, totals: audit.totals };
}

/**
 * The cta part from a dostal-cta-result (schema 1) over this graph. Mapped, not passed through: each screen becomes
 * { state (the screen id), path (the graph's route for that state, else the tool's, without query or fragment),
 * actions: [ { name, hint } ] }, and screens with nothing flagged are left out. Refuses another kind or schema, and
 * broken output (a screen without a string id or a findings list, a finding without a string name and hint, notes or
 * tool_version of another type): nothing is coerced. The note is made like a failure reason (failReason, with `roots`,
 * the run folder and the checkout), so a path in it is cut to its last part.
 */
export function ctaPart(result: unknown, g: Graph, address: string | null, roots: readonly (string | null | undefined)[] = []): CtaPart {
  const r = (result && typeof result === 'object' ? result : {}) as { kind?: unknown; schema?: unknown; tool_version?: unknown; screens?: unknown; notes?: unknown };
  if (r.kind !== CTA_KIND || r.schema !== 1 || !Array.isArray(r.screens)) {
    throw new JudgeRefused(`CTA result is not ${CTA_KIND} schema 1 (kind ${scrub(r.kind, address, 40) || 'none'}, schema ${scrub(r.schema, address, 10) || 'none'})`);
  }
  // Broken output is refused, never coerced (the part is then failed): the message names the field, not its value.
  const broken = (what: string) => new JudgeRefused(`CTA result is broken: ${what}`);
  if (r.tool_version !== undefined && typeof r.tool_version !== 'string') throw broken('tool_version is not a string');
  if (r.notes !== undefined && !(Array.isArray(r.notes) && r.notes.every((n) => typeof n === 'string'))) throw broken('notes is not a list of strings');
  const routeOf = new Map(g.states.map((s) => [s.id, s.route]));
  const screens = (r.screens as unknown[]).flatMap((s, i) => {
    const at = `screen ${i + 1}`;
    if (!isObject(s)) throw broken(`${at} is not an object`);
    if (typeof s.id !== 'string') throw broken(`${at} has no string id`);
    if (s.route !== undefined && s.route !== null && typeof s.route !== 'string') throw broken(`${at} route is not a string`);
    if (!Array.isArray(s.findings)) throw broken(`${at} findings is not a list`);
    const actions = s.findings.map((f: unknown, j: number) => {
      if (!isObject(f) || typeof f.name !== 'string' || typeof f.hint !== 'string') throw broken(`${at} finding ${j + 1} needs a string name and hint`);
      return { name: scrub(f.name, address), hint: scrub(f.hint, address, CTA_HINT_MAX) };
    });
    if (!actions.length) return [];
    const route = routeOf.get(s.id) ?? (typeof s.route === 'string' ? s.route : '/');
    return [{ state: scrub(s.id, address, 120), path: scrubPath(route, address), actions }];
  });
  const notes = ((r.notes ?? []) as string[]).filter((n) => n.trim());
  return {
    status: 'checked',
    ...(typeof r.tool_version === 'string' ? { tool_version: scrub(r.tool_version, null, 20) } : {}),
    // The tool's notes may name files (the graph, the primary file): cut like a failure reason, with the same roots.
    ...(notes.length ? { note: failReason(notes.join(' '), address, roots) } : {}),
    screens,
  };
}


/**
 * A tool's error text made fit for `reason`: every path cut to its last part (a run folder, temp path or home folder
 * can name the target or the user), then scrubbed and capped at 300 characters. In order: file:// URLs (Node names a
 * crashed script that way); the known folders in `roots` (the run folder, the checkout) and always TMPDIR and the
 * home folder, matched literally so a folder with spaces is cut too; ~/ paths; other absolute paths; Windows paths.
 */
export function failReason(message: string, address: string | null, roots: readonly (string | null | undefined)[] = []): string {
  let s = message.replace(/file:\/\/[^\s'"()]*/g, lastPart);
  const known = [...new Set([...roots, tmpdir(), homedir()].filter((r): r is string => typeof r === 'string').map((r) => r.replace(/\/+$/, '')).filter((r) => r.length > 1))]
    .sort((x, y) => y.length - x.length);
  for (const r of known) {
    s = s.replace(new RegExp(`${reEscape(r)}((?:/[^\\s/:'"()]+)*)(?![^\\s/:'"()])`, 'g'), (_m, rest: string) => (rest ? lastPart(rest) : '…'));
  }
  s = s.replace(/(?<![\w.~-])~(?:\/[^\s/:'"()]+)+/g, lastPart);
  s = s.replace(/(?<![\w:/.~-])(?:\/[^\s/:'"()]+)+\/([^\s/:'"()]+)/g, '$1');
  s = s.replace(/(?<![\w])[A-Za-z]:\\(?:[^\s\\:'"()]+\\)*([^\s\\:'"()]+)/g, '$1');
  return scrub(s, address);
}

/**
 * The cta part as the writer will take it. The CTA check never fails judge: when any of the part's text is still
 * secret- or credential-shaped after the scrub (the check judgeJson makes), the part becomes failed with the field
 * named, e.g. "hint text could not be cleaned", and the rest of the file is written as it is.
 */
export function ctaWritable(k: CtaPart, address: string | null): CtaPart {
  const unclean = (v: unknown) => {
    if (v === undefined) return false;
    const t = JSON.stringify(v, null, 2);
    return Boolean(secretIn(t.replace(/<redacted>/g, ''), address) ?? credentialIn(t));
  };
  const fields: [string, unknown][] = [
    ['reason', k.reason], ['tool_version', k.tool_version], ['note', k.note],
    ...(k.screens ?? []).flatMap((s): [string, unknown][] => [['state', s.state], ['path', s.path], ...s.actions.flatMap((a): [string, unknown][] => [['name', a.name], ['hint', a.hint]])]),
  ];
  const bad = fields.find(([, v]) => unclean(v))?.[0] ?? (unclean(k) ? 'cta' : null);
  return bad ? { status: 'failed', reason: `${bad} text could not be cleaned` } : k;
}

/** The file's text (2-space JSON, final newline). Refuses it when anything secret-shaped is left. */
export function judgeJson(f: ToolsJudgeFile, address: string | null): string {
  const text = JSON.stringify(f, null, 2) + '\n';
  const kind = secretIn(text.replace(/<redacted>/g, ''), address) ?? credentialIn(text);
  // A query is only refused inside a value that is a URL or path; prose question marks are fine (secretIn's rule).
  if (kind) throw new JudgeRefused(`${JUDGE_FILE} for ${f.run} would hold ${kind}; nothing written`);
  return text;
}


const PART_STATUSES: readonly unknown[] = ['checked', 'skipped', 'failed'] satisfies PartStatus[];
const stringOrAbsent = (v: unknown) => v === undefined || typeof v === 'string';

/**
 * What the summary needs of an optional cta part: a status of checked, skipped or failed; reason, note and
 * tool_version strings when present; and screens (if any) whose actions it can print.
 */
function ctaShapeOk(k: unknown): boolean {
  if (!isObject(k) || !PART_STATUSES.includes(k.status)) return false;
  if (!stringOrAbsent(k.reason) || !stringOrAbsent(k.note) || !stringOrAbsent(k.tool_version)) return false;
  if (k.screens === undefined) return true;
  return Array.isArray(k.screens) && k.screens.every((x) => isObject(x) && typeof x.state === 'string' && typeof x.path === 'string'
    && Array.isArray(x.actions) && x.actions.every((a) => isObject(a) && typeof a.name === 'string' && typeof a.hint === 'string'));
}

/** Reads a tools-judge.json text. Refuses another schema or kind, and a cta part of another shape. */
export function parseJudge(text: string): ToolsJudgeFile {
  const j = JSON.parse(text) as Partial<ToolsJudgeFile>;
  if (j.schema !== JUDGE_SCHEMA || j.kind !== JUDGE_KIND) throw new JudgeRefused(`not ${JUDGE_KIND} schema ${JUDGE_SCHEMA}`);
  if (!j.compliance || !j.motion) throw new JudgeRefused('compliance and motion parts are required');
  if (j.cta !== undefined && !ctaShapeOk(j.cta)) throw new JudgeRefused(`not ${JUDGE_KIND} schema ${JUDGE_SCHEMA}: the cta part has an unsupported shape`);
  return j as ToolsJudgeFile;
}

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/**
 * "More than one primary action" as measures.json counted it (PANT-3229), one entry per screen with a sample:
 * `\`/\` light 2, dark 1`. Null when measures.json is absent or predates the UI laws. Never re-measured here.
 * A route follows the J1 path rule (scrubPath: no query or fragment, e-mail and the sign-in address redacted, 200
 * characters), and the line is left out when anything secret-shaped is still in it.
 */
function primaryCounts(m: MeasuresLike | null, top: number, address: string | null): string | null {
  if (!m || !Array.isArray(m.screens)) return null;
  const entries: string[] = [];
  for (const s of m.screens) {
    const pa = s?.uiLaws?.primaryActions;
    if (!pa || typeof pa !== 'object') continue;
    const themes = Array.isArray(m.contrastThemes) && m.contrastThemes.length ? m.contrastThemes : Object.keys(pa);
    const per = themes.filter((t) => typeof pa[t]?.count === 'number').map((t) => `${t} ${pa[t]!.count}`);
    if (per.length) entries.push(`\`${esc(scrubPath(String(s.route ?? s.stateId ?? '?'), address))}\` ${per.join(', ')}`);
  }
  if (!entries.length) return null;
  const laws = m.config?.laws ?? {};
  const more = entries.length > top ? `; ${entries.length - top} more in measures.json` : '';
  const line = `Primary-styled actions per screen, from measures.json (PANT-3229; filled at WCAG ${esc(String(laws.primaryMinRatio ?? '?'))}:1 or more against the surround, target ${esc(String(laws.primaryActionsTarget ?? '?'))}; not re-measured here): ${entries.slice(0, top).join('; ')}${more}.`;
  // The scrub's own marker is taken out first so it is not read as an e-mail fragment.
  // Any secret- or credential-shaped text left after the scrub drops the whole line.
  const leaked = secretIn(line.replace(/<redacted>/g, ''), address) ?? credentialIn(line);
  return leaked ? null : line;
}

/** The "Calls to action (suggestions)" section. */
function ctaMarkdown(k: CtaPart | undefined, measures: MeasuresLike | null, top: number, address: string | null): string[] {
  const lines = ['### Calls to action (suggestions)', ''];
  if (!k) {
    lines.push('The CTA check was not run: this tools-judge.json has no cta part (it was written before the check was wired in; run `ariadne judge` again).');
  } else if (k.status !== 'checked') {
    lines.push(`CTA check ${k.status}: ${k.reason ?? ''}`);
  } else {
    const rows = (k.screens ?? []).flatMap((s) => s.actions.map((a) => ({ ...a, state: s.state, path: s.path })));
    lines.push(`Main actions with a generic label, one that would fit any button and says nothing of the result (dostal-tools cta-check ${k.tool_version ?? '?'}, over the stored graph). Suggestions, not failures.`);
    lines.push('');
    if (!rows.length) lines.push('No main action on any screen has a generic label.');
    else {
      lines.push('| Route | State | Action | Hint |');
      lines.push('|---|---|---|---|');
      for (const a of rows.slice(0, top)) lines.push(`| \`${esc(a.path)}\` | ${esc(a.state)} | ${esc(a.name)} | ${esc(a.hint)} |`);
      if (rows.length > top) lines.push('', `${rows.length - top} more in tools-judge.json.`);
    }
    if (k.note) lines.push('', `Note: ${k.note}`);
    const counts = primaryCounts(measures, top, address);
    if (counts) lines.push('', counts);
  }
  lines.push('');
  return lines;
}

/**
 * The report sections (beside dead clicks in `ariadne summarize`, and parity). `measures` (measures.json beside the
 * run, when there is one) gives the CTA section its primary-action counts; `address` (the run's sign-in address) is
 * redacted from the routes those counts name.
 */
export function judgeMarkdown(j: ToolsJudgeFile, top = 15, measures: MeasuresLike | null = null, address: string | null = null): string {
  const lines: string[] = [];
  const dt = j.dostal_tools;
  const ref = dt ? `dostal-tools-internal \`${dt.ref.slice(0, 7)}\`${dt.pinned ? '' : ` (checkout at \`${(dt.head ?? 'unknown').slice(0, 7)}\`, not the pin)`}` : 'dostal-tools not available';
  const c = j.compliance;
  lines.push(`### Compliance: legal and accessibility (${ref}, prelaunch-compliance-check; not legal advice)`);
  lines.push('');
  if (c.status !== 'checked') {
    lines.push(`Compliance ${c.status}: ${c.reason ?? ''}`);
  } else {
    const n = c.counts ?? {};
    lines.push(`- Checked: ${c.url} (rendered in a browser: ${c.rendered ? 'yes' : 'no, so nothing is reported not found'})`);
    lines.push(`- found ${n.found ?? 0}, not found ${n.not_found ?? 0}, issues ${n.issues ?? 0}, needs a person ${n.needs_human ?? 0}, n/a ${n['n/a'] ?? 0}`);
    const gaps = (c.items ?? []).filter((i) => i.status === 'not_found' || i.status === 'issues');
    if (gaps.length) {
      lines.push('');
      lines.push('| Item | Kind | Status | Evidence |');
      lines.push('|---|---|---|---|');
      for (const i of gaps) lines.push(`| ${i.id} ${esc(i.label)} | ${i.category} | ${i.status} | ${esc(i.evidence).slice(0, 180)}${i.url ? ` (${esc(i.url)})` : ''} |`);
    }
    const human = (c.items ?? []).filter((i) => i.status === 'needs_human').map((i) => `${i.id} ${i.label}`);
    if (human.length) lines.push('', `Needs a person: ${human.join(', ')}.`);
  }
  lines.push('');
  const m = j.motion;
  lines.push(`### Motion options: missing high-craft transitions (suggestions, not failures; ${dt ? '@dostal/motion-transitions ' + (m.version ?? '?') + ', detectors ' + (m.detectors_version ?? '?') : 'not available'})`);
  lines.push('');
  if (m.status !== 'checked') {
    lines.push(`Motion audit ${m.status}: ${m.reason ?? ''}`);
  } else if (!(m.ranked ?? []).length) {
    lines.push('No candidates on any screen.');
  } else {
    lines.push(`From stored crawl data: presence is ${m.facts === 'live' ? 'checked' : 'not checked (a transition may already be built)'}. Ranked by impact x confidence.`);
    lines.push('');
    lines.push('| # | Transition | Route | Impact | Controls | Why | Use |');
    lines.push('|---|---|---|---|---|---|---|');
    // One row per (transition, route): the same screen crawled in several states shows once.
    const seen = new Set<string>();
    let i = 0;
    for (const o of m.ranked ?? []) {
      const k = `${o.transition}\u0000${o.path}`;
      if (seen.has(k) || i >= top) continue;
      seen.add(k);
      i++;
      const ctl = o.controls.map((x) => x.name || x.role).join('; ') + (o.matched > o.controls.length ? ` (${o.matched} in all)` : '');
      lines.push(`| ${i} | ${esc(o.name)} | \`${esc(o.path)}\` | ${o.impact} | ${esc(ctl).slice(0, 90)} | ${esc(o.why)} | ${esc(o.use).slice(0, 90)} |`);
    }
    const totals = Object.entries(m.totals ?? {}).filter(([, t]) => t.screens > 0).sort((a, b) => b[1].screens - a[1].screens);
    if (totals.length) lines.push('', `Screens with each option: ${totals.map(([k, t]) => `${k} ${t.screens}`).join(', ')}.`);
  }
  lines.push('');
  lines.push(...ctaMarkdown(j.cta, measures, top, address));
  return lines.join('\n');
}
