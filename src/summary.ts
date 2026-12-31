// Human-readable snapshot summary: counts and the heaviest screens. Committed to docs/runs/.
import type { Graph, RiskKind } from './model.ts';
import { judgeMarkdown, type MeasuresLike, type ToolsJudgeFile } from './judge/tools-judge.ts';
import { signInAddress } from './quality/findings.ts';

export interface Summary {
  states: number;
  explored: number;
  routes: number;
  dialogsStates: number;
  edges: number;
  activatedEdges: number;
  inferredEdges: number;
  blockedEdges: number;
  blockedByRisk: Partial<Record<RiskKind, number>>;
  budgetEdges: number;
  controls: number;
  maxDepth: number;
  heaviest: { id: string; route: string; title: string; dialogs: string[]; controls: number; visible: number; folded: number; hidden: number; risky: number; depth: number }[];
  /** Dead-click counting: states that read as an error screen, with the performed edges that led there. */
  errorScreens: { id: string; route: string; title: string; why: string; from: { state: string; route: string; action: string }[] }[];
}

/**
 * Dead-click counting: the words of an error screen in a state's title or headings (a 404, a 500, a
 * framework error boundary). Matched on title and headings only, never body text, so a page that talks
 * about errors is not one.
 */
export const ERROR_SCREEN = /\b(404|500|page not found|this page could not be found|something went wrong|application error|internal server error|unexpected error)\b/i;

/** Why `s` reads as an error screen (the matching title or heading), or null. */
export function errorScreenWhy(s: Pick<Graph['states'][number], 'title' | 'headings'>): string | null {
  for (const t of [s.title, ...s.headings]) {
    if (t && ERROR_SCREEN.test(t)) return t.replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  return null;
}

export function summarize(g: Graph, top = 20): Summary {
  const blockedByRisk: Partial<Record<RiskKind, number>> = {};
  for (const e of g.edges) if (!e.activated && e.risk) blockedByRisk[e.risk] = (blockedByRisk[e.risk] ?? 0) + 1;
  const heaviest = g.states
    .map((s) => ({
      id: s.id,
      route: s.route,
      title: s.title,
      dialogs: s.dialogs,
      controls: s.controls.length,
      visible: s.controls.filter((c) => c.visibility === 'visible').length,
      folded: s.controls.filter((c) => c.visibility === 'folded').length,
      hidden: s.controls.filter((c) => c.visibility === 'hidden').length,
      risky: s.controls.filter((c) => c.risk).length,
      depth: s.depth,
    }))
    .sort((a, b) => b.controls - a.controls || a.route.localeCompare(b.route))
    .slice(0, top);
  const byId = new Map(g.states.map((st) => [st.id, st]));
  const errorScreens = g.states.flatMap((st) => {
    const why = errorScreenWhy(st);
    if (why === null) return [];
    const from = g.edges
      .filter((e) => e.activated && e.to === st.id && e.from !== st.id)
      .map((e) => ({ state: e.from, route: byId.get(e.from)?.route ?? '?', action: e.label }));
    return [{ id: st.id, route: st.route, title: st.title, why, from }];
  });
  return {
    states: g.states.length,
    explored: g.states.filter((s) => s.explored).length,
    routes: new Set(g.states.map((s) => s.route)).size,
    dialogsStates: g.states.filter((s) => s.dialogs.length > 0).length,
    edges: g.edges.length,
    activatedEdges: g.edges.filter((e) => e.activated).length,
    inferredEdges: g.edges.filter((e) => e.note === 'inferred-from-href').length,
    blockedEdges: g.edges.filter((e) => !e.activated && e.risk).length,
    blockedByRisk,
    budgetEdges: g.edges.filter((e) => e.note?.startsWith('budget:')).length,
    controls: g.states.reduce((n, s) => n + s.controls.length, 0),
    maxDepth: g.states.reduce((n, s) => Math.max(n, s.depth), 0),
    heaviest,
    errorScreens,
  };
}

function esc(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

/**
 * The run summary. With `judge` (tools-judge.json, `ariadne judge`) it adds the compliance result, the motion
 * options and the calls to action after the dead clicks and error screens; `measures` (measures.json) gives the
 * last its primary-action counts.
 */
export function summaryMarkdown(g: Graph, top = 20, judge: ToolsJudgeFile | null = null, measures: MeasuresLike | null = null): string {
  const s = g.snapshot;
  const m = summarize(g, top);
  const lines: string[] = [];
  lines.push(`## ${s.target} / ${s.role} / ${s.viewport.name} (${s.viewport.width}x${s.viewport.height})`);
  lines.push('');
  lines.push(`- Snapshot: \`${s.id}\``);
  lines.push(`- Start URL: ${s.startUrl}`);
  lines.push(`- App version: ${s.appVersion ?? 'unknown'}`);
  lines.push(`- Started: ${s.startedAt}; finished: ${s.finishedAt ?? 'n/a'}; elapsed ${s.stats.elapsedSec}s`);
  lines.push(`- Status: **${s.status}**${s.stopReason ? ` (${s.stopReason})` : ''}`);
  lines.push(`- Budget: ${Object.entries(s.budget).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  lines.push('');
  lines.push('| Metric | Count |');
  lines.push('|---|---|');
  const rows: [string, number][] = [
    ['States (screens + modals/menus/tabs)', m.states],
    ['States fully explored', m.explored],
    ['Distinct routes', m.routes],
    ['States with an open dialog', m.dialogsStates],
    ['Max discovery depth (min hops found)', m.maxDepth],
    ['Controls recorded (all states)', m.controls],
    ['Edges', m.edges],
    ['Edges performed', m.activatedEdges],
    ['Edges inferred from a known link target', m.inferredEdges],
    ['Edges mapped but never pressed (risky)', m.blockedEdges],
    ...Object.entries(m.blockedByRisk).map(([k, v]) => [`  of which ${k}`, v] as [string, number]),
    ['Edges not followed (budget)', m.budgetEdges],
    ['Actions performed', s.stats.actionsPerformed],
    ['Actions failed (dead clicks: the control was on top and the click did not go through)', s.stats.actionsFailed],
    ['Actions not pressed: another element covered the control (not dead clicks)', s.stats.actionsCovered ?? 0],
    ['Error screens reached (404, 500, error boundary)', m.errorScreens.length],
    ['Performed actions that led to an error screen (dead clicks)', m.errorScreens.reduce((n, e) => n + e.from.length, 0)],
    ['Replays', s.stats.replays],
    ['Unreachable states', s.stats.unreachableStates],
    ['Near-duplicate merges', s.stats.nearDuplicateMerges],
    ['Requests blocked (analytics, mutations)', s.stats.blockedRequests],
  ];
  for (const [k, v] of rows) lines.push(`| ${k} | ${v} |`);
  lines.push('');
  lines.push(`### Top ${m.heaviest.length} heaviest screens by control count`);
  lines.push('');
  lines.push('| # | Route | Title / dialog | Controls | Visible | Folded | Hidden | Risky | Discovery depth (min hops found) | State |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  m.heaviest.forEach((h, i) => {
    const t = h.dialogs.length ? `${h.title} [dialog: ${h.dialogs.join(', ')}]` : h.title;
    lines.push(`| ${i + 1} | \`${esc(h.route)}\` | ${esc(t).slice(0, 80)} | ${h.controls} | ${h.visible} | ${h.folded} | ${h.hidden} | ${h.risky} | ${h.depth} | \`${h.id}\` |`);
  });
  lines.push('');
  const failed = s.stats.failedActionLog ?? [];
  if (failed.length > 0) {
    lines.push(`### Dead clicks: failed actions (${s.stats.actionsFailed}${failed.length < s.stats.actionsFailed ? `, first ${failed.length} listed` : ''})`);
    lines.push('');
    lines.push('| # | Route | Action | Why | State |');
    lines.push('|---|---|---|---|---|');
    failed.forEach((f, i) => lines.push(`| ${i + 1} | \`${esc(f.route)}\` | ${esc(f.action).slice(0, 80)} | ${esc(f.message).slice(0, 120)} | \`${f.stateId}\` |`));
    lines.push('');
  }
  if (m.errorScreens.length > 0) {
    lines.push(`### Error screens (${m.errorScreens.length})`);
    lines.push('');
    lines.push('| # | Route | Reads | Reached from | State |');
    lines.push('|---|---|---|---|---|');
    m.errorScreens.forEach((e, i) => {
      const from = e.from.length ? e.from.map((f) => `\`${esc(f.route)}\` ${esc(f.action)}`).join('; ') : '(entry URL only)';
      lines.push(`| ${i + 1} | \`${esc(e.route)}\` | ${esc(e.why)} | ${from.slice(0, 200)} | \`${e.id}\` |`);
    });
    lines.push('');
  }
  const covered = s.stats.coveredActionLog ?? [];
  if (covered.length > 0) {
    // Grouped by what covered them: one open panel usually covers many controls.
    const groups = new Map<string, { n: number; routes: Set<string> }>();
    for (const c of covered) {
      const k = c.coveredBy ?? '?';
      const g0 = groups.get(k) ?? { n: 0, routes: new Set<string>() };
      g0.n++;
      g0.routes.add(c.route);
      groups.set(k, g0);
    }
    lines.push(`### Covered, not pressed (${s.stats.actionsCovered ?? covered.length}; not dead clicks)`);
    lines.push('');
    lines.push('| Covered by | Clicks | Routes |');
    lines.push('|---|---|---|');
    for (const [k, v] of [...groups].sort((a, b) => b[1].n - a[1].n)) lines.push(`| ${esc(k).slice(0, 100)} | ${v.n} | ${[...v.routes].map((r) => `\`${esc(r)}\``).join(', ').slice(0, 200)} |`);
    lines.push('');
  }
  if (judge) lines.push(judgeMarkdown(judge, 15, measures, signInAddress(g)));
  return lines.join('\n');
}
