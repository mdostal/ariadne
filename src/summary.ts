// Human-readable snapshot summary: counts and the heaviest screens. Committed to docs/runs/.
import type { Graph, RiskKind } from './model.ts';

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
  };
}

function esc(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function summaryMarkdown(g: Graph, top = 20): string {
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
    ['Actions failed', s.stats.actionsFailed],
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
  return lines.join('\n');
}
