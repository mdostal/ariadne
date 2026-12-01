// One-page report: which screens and flows most need simplifying, across one or more runs
// (e.g. a trial user and a paid user). Input is each run's measures.json (`ariadne measure`);
// output is a self-contained HTML page (no scripts or assets to fetch) plus a markdown copy.
// How the ranking works: docs/report.md.
import type { EpicConfig } from './config.ts';
import type { FlowMeasures, MeasuresReport, ScreenMeasures } from './measure.ts';

export interface ReportRun {
  /** Short label, e.g. "trial · desktop". */
  label: string;
  measures: MeasuresReport;
}

export interface ReportOptions {
  title: string;
  epics: EpicConfig[];
  /** Screens listed in the overall ranking. */
  topScreens: number;
  /** Screens listed per epic. */
  topPerEpic: number;
  /** Each main flow a screen sits on adds this fraction of its score to its priority. */
  flowWeight: number;
  /** Heaviest-screen score divided by this is added to a flow's typical steps for its priority. */
  heaviestDivisor: number;
  generatedAt?: string;
  /** Free-text notes shown under the title (what was crawled, what is missing). */
  notes: string[];
}

export const REPORT_DEFAULTS: Omit<ReportOptions, 'title' | 'epics'> = {
  topScreens: 15,
  topPerEpic: 5,
  flowWeight: 0.25,
  heaviestDivisor: 20,
  notes: [],
};

export interface RankedScreen {
  route: string;
  title: string;
  score: number;
  /** Main flows (by name) whose shortest or typical path, in any run, passes through this route. */
  flows: string[];
  priority: number;
  heavy: boolean;
  heavyReasons: string[];
  controls: number;
  words: number;
  fields: number;
  /** Labels of the runs where the route was seen, with the score in each. */
  runs: { label: string; score: number }[];
  epic: string | null;
}

export interface FlowRunCell {
  label: string;
  found: boolean;
  reason: string | null;
  shortest: number | null;
  typical: number | null;
  typicalCost: number | null;
  observed: number | null;
  heaviest: { route: string; title: string; score: number } | null;
  shortestPath: string[];
  typicalPath: string[];
}

export interface RankedFlow {
  name: string;
  description: string | null;
  epic: string | null;
  /** Worst run: typical steps (shortest when there is no typical) + heaviest score / heaviestDivisor. */
  priority: number;
  found: boolean;
  cells: FlowRunCell[];
}

export interface ReportModel {
  title: string;
  generatedAt: string;
  notes: string[];
  runs: { label: string; role: string; viewport: string; snapshotId: string; screens: number; flowsFound: number; flows: number }[];
  screens: RankedScreen[];
  flows: RankedFlow[];
  epics: { id: string; name: string; screens: RankedScreen[]; flows: RankedFlow[] }[];
  options: ReportOptions;
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export function epicFor(route: string, epics: EpicConfig[]): string | null {
  for (const e of epics) if (e.routes.some((r) => new RegExp(r, 'i').test(route))) return e.id;
  return null;
}

function pathLabels(f: FlowMeasures | undefined): string[] {
  if (!f?.found) return [];
  return f.path.map((p) => (p.activated ? p.label : `${p.label} (mapped, not pressed)`));
}

function pathRoutes(m: MeasuresReport, f: FlowMeasures | undefined): string[] {
  if (!f?.found) return [];
  const byId = new Map(m.screens.map((s) => [s.stateId, s.route]));
  return f.states.map((id) => byId.get(id)).filter((r): r is string => !!r);
}

export function buildReport(runs: ReportRun[], opts: Partial<ReportOptions> & { title: string; epics: EpicConfig[] }): ReportModel {
  const o: ReportOptions = { ...REPORT_DEFAULTS, ...opts };
  // Flows first: the screens they pass through get a priority boost.
  const flowNames: string[] = [];
  for (const r of runs) for (const f of r.measures.flows) if (!flowNames.includes(f.name)) flowNames.push(f.name);
  const routeFlows = new Map<string, Set<string>>();
  const flows: RankedFlow[] = flowNames.map((name) => {
    let description: string | null = null;
    let epic: string | null = null;
    const cells: FlowRunCell[] = runs.map((r) => {
      const f = r.measures.flows.find((x) => x.name === name);
      description ??= f?.description ?? null;
      epic ??= f?.epic ?? null;
      const t = f?.typical;
      for (const route of [...pathRoutes(r.measures, f), ...pathRoutes(r.measures, t)]) {
        if (!routeFlows.has(route)) routeFlows.set(route, new Set());
        routeFlows.get(route)!.add(name);
      }
      const heavy = [f?.heaviest, t?.heaviest].filter((h): h is NonNullable<typeof h> => !!h).sort((a, b) => b.score - a.score)[0] ?? null;
      return {
        label: r.label,
        found: !!f?.found,
        reason: f ? f.reason : 'flow not in this run’s config',
        shortest: f?.found ? f.steps : null,
        typical: t?.found ? t.steps : null,
        typicalCost: t?.found ? round(t.cost) : null,
        observed: f?.observedMedianSteps ?? null,
        heaviest: heavy ? { route: heavy.route, title: heavy.title, score: round(heavy.score) } : null,
        shortestPath: pathLabels(f),
        typicalPath: pathLabels(t),
      };
    });
    const found = cells.some((c) => c.found);
    const priority = Math.max(
      0,
      ...cells.filter((c) => c.found).map((c) => (c.typical ?? c.shortest ?? 0) + (c.heaviest ? c.heaviest.score / o.heaviestDivisor : 0)),
    );
    return { name, description, epic, priority: round(priority), found, cells };
  });
  // Unreachable flows first (the crawl could not get there at all), then by priority.
  flows.sort((a, b) => Number(a.found) - Number(b.found) || b.priority - a.priority || a.name.localeCompare(b.name));

  // Screens: one row per route, the heaviest state of that route across runs.
  const byRoute = new Map<string, { best: ScreenMeasures; runs: { label: string; score: number }[] }>();
  for (const r of runs) {
    const perRun = new Map<string, ScreenMeasures>();
    for (const s of r.measures.screens) {
      const cur = perRun.get(s.route);
      if (!cur || s.score > cur.score) perRun.set(s.route, s);
    }
    for (const [route, s] of perRun) {
      const e = byRoute.get(route);
      if (!e) byRoute.set(route, { best: s, runs: [{ label: r.label, score: round(s.score) }] });
      else {
        e.runs.push({ label: r.label, score: round(s.score) });
        if (s.score > e.best.score) e.best = s;
      }
    }
  }
  const screens: RankedScreen[] = [...byRoute.entries()].map(([route, { best, runs: seen }]) => {
    const fl = [...(routeFlows.get(route) ?? [])].sort();
    return {
      route,
      title: best.title,
      score: round(best.score),
      flows: fl,
      priority: round(best.score * (1 + o.flowWeight * fl.length)),
      heavy: best.heavy,
      heavyReasons: best.heavyReasons,
      controls: best.controls,
      words: best.words,
      fields: best.fields,
      runs: seen,
      epic: epicFor(route, o.epics),
    };
  });
  screens.sort((a, b) => b.priority - a.priority || b.score - a.score || a.route.localeCompare(b.route));

  return {
    title: o.title,
    generatedAt: o.generatedAt ?? new Date().toISOString(),
    notes: o.notes,
    runs: runs.map((r) => ({
      label: r.label,
      role: r.measures.role,
      viewport: r.measures.viewport,
      snapshotId: r.measures.snapshotId,
      screens: r.measures.screens.length,
      flowsFound: r.measures.flows.filter((f) => f.found).length,
      flows: r.measures.flows.length,
    })),
    screens: screens.slice(0, o.topScreens),
    flows,
    epics: o.epics.map((e) => ({
      id: e.id,
      name: e.name,
      screens: screens.filter((s) => s.epic === e.id).slice(0, o.topPerEpic),
      flows: flows.filter((f) => f.epic === e.id),
    })),
    options: o,
  };
}

// ---------- output ----------

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const mdEsc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const num = (n: number | null) => (n === null ? '—' : String(n));

function stepsBar(c: FlowRunCell, max: number): string {
  // Two thin bars on one axis: crawl minimum (series 1) and typical (series 2). Observed median is
  // text until PostHog data exists; a value would get the third series slot.
  const w = (n: number | null) => (n === null || max === 0 ? 0 : Math.max(2, (n / max) * 100));
  const bar = (cls: string, n: number | null, name: string) =>
    n === null ? '' : `<span class="bar ${cls}" style="width:${w(n).toFixed(1)}%" title="${esc(name)}: ${n} steps"></span>`;
  return `<div class="bars" role="img" aria-label="${esc(`${c.label}: shortest ${num(c.shortest)}, typical ${num(c.typical)}, observed ${c.observed ?? 'not yet'}`)}">${bar('s1', c.shortest, 'Shortest (crawl minimum)')}${bar('s2', c.typical, 'Typical path')}</div>`;
}

const CSS = `
:root{--surface:#fcfcfb;--ink:#0b0b0b;--ink2:#52514e;--rule:#e4e3df;--s1:#2a78d6;--s2:#eb6834;--warn:#b54708}
@media (prefers-color-scheme:dark){:root{--surface:#1a1a19;--ink:#f0efec;--ink2:#c3c2b7;--rule:#383835;--s1:#3987e5;--s2:#d95926;--warn:#f79009}}
*{box-sizing:border-box}body{margin:0;background:var(--surface);color:var(--ink);font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px;border-top:1px solid var(--rule);padding-top:16px}
h3{font-size:15px;margin:18px 0 6px}.muted{color:var(--ink2)}table{border-collapse:collapse;width:100%;margin:6px 0}
th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--rule);vertical-align:top}th{font-weight:600;color:var(--ink2);font-size:12px}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}code{font-size:12px}.nw{white-space:nowrap}
.bars{display:flex;flex-direction:column;gap:2px;min-width:120px}.bar{display:block;height:6px;border-radius:0 4px 4px 0}
.s1{background:var(--s1)}.s2{background:var(--s2)}.key{display:inline-block;width:10px;height:10px;border-radius:2px;margin:0 4px 0 12px;vertical-align:-1px}
.flag{color:var(--warn);font-weight:600}details{margin:2px 0}summary{cursor:pointer;color:var(--ink2)}ol.path{margin:4px 0 4px 18px;padding:0}
ul.notes{margin:8px 0 0 18px;padding:0}
`;

function flowsTableHtml(flows: RankedFlow[]): string {
  if (!flows.length) return '<p class="muted">No flows.</p>';
  const max = Math.max(1, ...flows.flatMap((f) => f.cells.flatMap((c) => [c.shortest ?? 0, c.typical ?? 0, c.observed ?? 0])));
  const rows = flows.map((f, i) => {
    const cells = f.cells.map((c) => {
      const head = `<td class="nw">${esc(c.label)}</td>`;
      if (!c.found) return `${head}<td colspan="5"><span class="flag">not reached</span> <span class="muted">${esc(c.reason ?? '')}</span></td>`;
      const paths = `<details><summary>paths</summary><b>Shortest</b><ol class="path">${c.shortestPath.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>${
        c.typicalPath.length ? `<b>Typical</b><ol class="path">${c.typicalPath.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>` : ''}</details>`;
      return `${head}<td class="n">${num(c.shortest)}</td><td class="n">${num(c.typical)}</td><td class="n">${c.observed ?? '<span class="muted">not yet</span>'}</td><td>${stepsBar(c, max)}${paths}</td><td>${
        c.heaviest ? `<code>${esc(c.heaviest.route)}</code> <span class="muted nw">score ${c.heaviest.score}</span>` : '—'}</td>`;
    });
    const span = f.cells.length;
    const lead = `<td rowspan="${span}" class="n">${i + 1}</td><td rowspan="${span}"><b>${esc(f.name)}</b>${f.epic ? ` <span class="muted">${esc(f.epic)}</span>` : ''}<div class="muted">${esc(f.description ?? '')}</div></td><td rowspan="${span}" class="n">${f.found ? f.priority : '<span class="flag">—</span>'}</td>`;
    return cells.map((c, j) => `<tr>${j === 0 ? lead : ''}${c}</tr>`).join('');
  });
  return `<table><thead><tr><th class="n">#</th><th>Flow</th><th class="n">Priority</th><th>Run</th><th class="n">Shortest</th><th class="n">Typical</th><th class="n">Observed median</th><th>Steps</th><th>Heaviest screen</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function screensTableHtml(screens: RankedScreen[]): string {
  if (!screens.length) return '<p class="muted">No screens.</p>';
  const rows = screens.map((s, i) => `<tr><td class="n">${i + 1}</td><td><code>${esc(s.route)}</code><div class="muted">${esc(s.title)}</div></td><td class="n">${s.priority}</td><td class="n">${s.score}${s.heavy ? ' <span class="flag" title="' + esc(s.heavyReasons.join(', ')) + '">heavy</span>' : ''}</td><td class="n">${s.controls}</td><td class="n">${s.words}</td><td class="n">${s.fields}</td><td>${s.flows.length ? esc(s.flows.join(', ')) : '<span class="muted">—</span>'}</td><td>${esc(s.epic ?? '—')}</td><td class="muted">${esc(s.runs.map((r) => `${r.label} ${r.score}`).join(' · '))}</td></tr>`);
  return `<table><thead><tr><th class="n">#</th><th>Screen</th><th class="n">Priority</th><th class="n">Score</th><th class="n">Controls</th><th class="n">Words</th><th class="n">Fields</th><th>On main flows</th><th>Epic</th><th>Runs</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

export function reportHtml(m: ReportModel): string {
  const runs = m.runs.map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(r.role)}</td><td>${esc(r.viewport)}</td><td class="n">${r.screens}</td><td class="n">${r.flowsFound}/${r.flows}</td><td><code>${esc(r.snapshotId)}</code></td></tr>`).join('');
  const epics = m.epics.map((e) => `<h3>${esc(e.id)} · ${esc(e.name)}</h3>${flowsTableHtml(e.flows)}${screensTableHtml(e.screens)}`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.title)}</title><style>${CSS}</style></head><body><main>
<h1>${esc(m.title)}</h1><div class="muted">Generated ${esc(m.generatedAt)} by Ariadne. Steps are clicks/keys from each run's start screen; risky final controls are mapped, never pressed.</div>
${m.notes.length ? `<ul class="notes">${m.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
<h2>Runs</h2><table><thead><tr><th>Run</th><th>Role</th><th>Viewport</th><th class="n">Screens</th><th class="n">Flows found</th><th>Snapshot</th></tr></thead><tbody>${runs}</tbody></table>
<h2>Flows that most need simplifying</h2><div class="muted">Priority = typical steps (shortest if no typical) + heaviest screen score ÷ ${m.options.heaviestDivisor}, worst run. Flows the crawl could not reach come first.<span class="key s1"></span>Shortest (crawl minimum)<span class="key s2"></span>Typical path · Observed median: from PostHog, not yet.</div>
${flowsTableHtml(m.flows)}
<h2>Screens that most need simplifying</h2><div class="muted">Priority = complexity score × (1 + ${m.options.flowWeight} × main flows through the screen). Score: docs/measures.md.</div>
${screensTableHtml(m.screens)}
<h2>By epic</h2>${epics || '<p class="muted">No epics configured.</p>'}
</main></body></html>
`;
}

function flowsTableMd(flows: RankedFlow[]): string[] {
  if (!flows.length) return ['No flows.'];
  const out = ['| # | Flow | Epic | Priority | Run | Shortest | Typical | Observed median | Heaviest screen |', '|---|---|---|---|---|---|---|---|---|'];
  flows.forEach((f, i) => {
    for (const c of f.cells) {
      out.push(`| ${i + 1} | ${mdEsc(f.name)} | ${f.epic ?? '—'} | ${f.found ? f.priority : '—'} | ${mdEsc(c.label)} | ${c.found ? num(c.shortest) : `not reached: ${mdEsc(c.reason ?? '')}`} | ${num(c.typical)} | ${c.observed ?? 'not yet'} | ${c.heaviest ? `\`${mdEsc(c.heaviest.route)}\` ${c.heaviest.score}` : '—'} |`);
    }
  });
  return out;
}

function screensTableMd(screens: RankedScreen[]): string[] {
  if (!screens.length) return ['No screens.'];
  const out = ['| # | Screen | Priority | Score | Controls | Words | Fields | On main flows | Epic |', '|---|---|---|---|---|---|---|---|---|'];
  screens.forEach((s, i) => out.push(`| ${i + 1} | \`${mdEsc(s.route)}\` ${mdEsc(s.title)} | ${s.priority} | ${s.score}${s.heavy ? ' (heavy)' : ''} | ${s.controls} | ${s.words} | ${s.fields} | ${mdEsc(s.flows.join(', ') || '—')} | ${s.epic ?? '—'} |`));
  return out;
}

export function reportMarkdown(m: ReportModel): string {
  const out = [`# ${m.title}`, '', `Generated ${m.generatedAt} by Ariadne (\`ariadne report\`). Steps count from each run's start screen; risky final controls are mapped, never pressed.`, ''];
  for (const n of m.notes) out.push(`- ${n}`);
  if (m.notes.length) out.push('');
  out.push('## Runs', '', '| Run | Role | Viewport | Screens | Flows found | Snapshot |', '|---|---|---|---|---|---|');
  for (const r of m.runs) out.push(`| ${mdEsc(r.label)} | ${r.role} | ${r.viewport} | ${r.screens} | ${r.flowsFound}/${r.flows} | \`${r.snapshotId}\` |`);
  out.push('', '## Flows that most need simplifying', '', `Priority = typical steps (shortest if none) + heaviest screen score ÷ ${m.options.heaviestDivisor}, worst run; unreachable flows first. Observed median comes from PostHog later.`, '', ...flowsTableMd(m.flows));
  out.push('', '### Paths', '');
  for (const f of m.flows) {
    for (const c of f.cells) {
      if (!c.found) continue;
      out.push(`- **${mdEsc(f.name)}** (${mdEsc(c.label)}): shortest ${c.shortestPath.map(mdEsc).join(' → ')}${c.typicalPath.length ? `; typical ${c.typicalPath.map(mdEsc).join(' → ')}` : ''}`);
    }
  }
  out.push('', '## Screens that most need simplifying', '', `Priority = score × (1 + ${m.options.flowWeight} × main flows through the screen).`, '', ...screensTableMd(m.screens));
  out.push('', '## By epic');
  for (const e of m.epics) out.push('', `### ${e.id} · ${e.name}`, '', ...flowsTableMd(e.flows), '', ...screensTableMd(e.screens));
  out.push('');
  return out.join('\n');
}
