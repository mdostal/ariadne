// Contract J1: `tools-judge.json`, the UI-judge pass that runs dostal-tools on a stored crawl (docs/judge.md).
// Two parts, each checked, skipped or failed on its own:
// - compliance: dostal-tools' prelaunch-compliance-check (legal items R1-R20/E1-E10 and axe accessibility), from
//   its stable result (kind dostal-compliance-result, schema 1). Not legal advice; statuses are the tool's own.
// - motion: @dostal/motion-transitions' detectors over the stored graph. Options, never failures: the high-craft
//   transitions that are candidates on each screen, ranked by impact. Presence is "not-checked" from stored data.
// Neither part is a finding of `ariadne check`, a gate or part of the score.
//
// Version rule (as Q1): a reader refuses an unknown schema or kind; fields added later are optional.
// Privacy: control names, evidence and URLs are scrubbed before writing (e-mail-shaped text and the sign-in
// address redacted, query strings dropped, C12 characters removed, 300-character cap), and the writer refuses the
// file if anything secret-shaped is left (findings-format.ts).
import type { Graph } from '../model.ts';
import { credentialIn, EVIDENCE_MAX, FORBIDDEN_CHAR_GLOBAL, secretIn } from '../quality/findings-format.ts';
import type { MotionAuditLike, MotionOptionLike } from './dostal-tools.ts';

export const JUDGE_FILE = 'tools-judge.json';
export const JUDGE_SCHEMA = 1;
export const JUDGE_KIND = 'ariadne-tools-judge';
export const COMPLIANCE_KIND = 'dostal-compliance-result';
export const MOTION_KIND = 'dostal-motion-audit';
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

export interface ToolsJudgeFile {
  schema: 1;
  kind: typeof JUDGE_KIND;
  run: string;
  target: string;
  member: { name: string; width: number; height: number };
  dostal_tools: { repo: string; ref: string; head: string | null; pinned: boolean } | null;
  compliance: CompliancePart;
  motion: MotionPart;
}

export class JudgeRefused extends Error {}

const EMAIL_GLOBAL = /[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}/gi;

/** Text safe to write: no sign-in address or e-mail-shaped text, no query strings, no C12 characters, capped. */
export function scrub(text: unknown, address: string | null, max = EVIDENCE_MAX): string {
  let s = String(text ?? '');
  if (address) s = s.split(address).join('<redacted>');
  s = s.replace(EMAIL_GLOBAL, '<redacted>');
  s = s.replace(/(https?:\/\/[^\s?#"'<>]*)[?#][^\s"'<>)]*/g, '$1');
  s = s.replace(/\?[^\s?=&#]+=[^\s]*/g, '');
  s = s.replace(/set-cookie/gi, 'set cookie').replace(/\bcookie(\s*)[:=]/gi, 'cookie$1-').replace(/__session\w*|__clerk\w*/g, '<cookie>');
  s = s.replace(FORBIDDEN_CHAR_GLOBAL, ' ').replace(/\s+/g, ' ').trim();
  return [...s].length > max ? [...s].slice(0, max - 1).join('') + '…' : s;
}

/** A route with its query and fragment dropped (as findings.json `path`). */
export function pathOf(route: string): string {
  return route.split(/[?#]/)[0] || '/';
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

function judgeOption(o: MotionOptionLike, address: string | null): JudgeOption {
  return {
    transition: scrub(o.transition, null, 40), name: scrub(o.name, null, 60), impact: Number(o.impact) || 0,
    confidence: scrub(o.confidence, null, 8), score: Number(o.score) || 0, presence: scrub(o.presence, null, 12),
    controls: (o.controls ?? []).map((c) => ({ ...(c.key ? { key: scrub(c.key, address, 120) } : {}), role: scrub(c.role, null, 40), name: scrub(c.name, address, 60) })),
    matched: Number(o.matched) || 0, why: scrub(o.why, null), use: scrub(o.use, null),
  };
}

/** The motion part from a dostal-motion-audit (schema 1) over this graph. Refuses another kind or schema. */
export function motionPart(audit: MotionAuditLike, g: Graph, address: string | null): MotionPart {
  if (!audit || audit.kind !== MOTION_KIND || audit.schema !== 1) throw new JudgeRefused(`motion audit is not ${MOTION_KIND} schema 1`);
  const routeOf = new Map(g.states.map((s) => [s.id, pathOf(s.route)]));
  const screens = audit.screens
    .filter((s) => s.options.length > 0)
    .map((s) => ({ state: s.screen, path: routeOf.get(s.screen) ?? pathOf(s.route ?? '/'), options: s.options.map((o) => judgeOption(o, address)) }));
  const ranked = audit.ranked.slice(0, RANKED_MAX).map((o) => ({ ...judgeOption(o, address), state: o.screen, path: routeOf.get(o.screen) ?? pathOf(o.route ?? '/') }));
  return { status: 'checked', version: audit.version, detectors_version: audit.detectors_version, facts: audit.facts, screens, ranked, totals: audit.totals };
}

/** The file's text (2-space JSON, final newline). Refuses it when anything secret-shaped is left. */
export function judgeJson(f: ToolsJudgeFile, address: string | null): string {
  const text = JSON.stringify(f, null, 2) + '\n';
  const kind = secretIn(text.replace(/<redacted>/g, ''), address) ?? credentialIn(text);
  // A query is only refused inside a value that is a URL or path; prose question marks are fine (secretIn's rule).
  if (kind) throw new JudgeRefused(`${JUDGE_FILE} for ${f.run} would hold ${kind}; nothing written`);
  return text;
}

/** Reads a tools-judge.json text. Refuses another schema or kind. */
export function parseJudge(text: string): ToolsJudgeFile {
  const j = JSON.parse(text) as Partial<ToolsJudgeFile>;
  if (j.schema !== JUDGE_SCHEMA || j.kind !== JUDGE_KIND) throw new JudgeRefused(`not ${JUDGE_KIND} schema ${JUDGE_SCHEMA}`);
  if (!j.compliance || !j.motion) throw new JudgeRefused('compliance and motion parts are required');
  return j as ToolsJudgeFile;
}

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The report sections (beside dead clicks in `ariadne summarize`, and parity). */
export function judgeMarkdown(j: ToolsJudgeFile, top = 15): string {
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
  return lines.join('\n');
}
