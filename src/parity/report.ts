// The markdown of a parity check: what is gone first, then what moved, then the counts per area.
import type { Feature } from './model.ts';
import type { LiveReport } from './live.ts';
import type { Check, Result } from './register.ts';

const code = (s: string): string => `\`${s.replace(/`/g, "'")}\``;
const at = (f: { file: string; line: number }): string => code(`${f.file}:${f.line}`);
const pages = (routes: string[]): string => (routes.length === 0 ? '' : ` on ${routes.slice(0, 2).map(code).join(', ')}${routes.length > 2 ? ` and ${routes.length - 2} more` : ''}`);

const WHAT: Record<Feature['kind'], string> = { page: 'page', door: 'way in to', call: 'server call', control: 'control', choices: 'choices' };

function failure(r: Result): string {
  const f = r.feature;
  const why =
    r.status === 'rewired'
      ? `still there (${at(r.now!)}) but no longer leads to ${r.lost.map(code).join(', ')}`
      : f.kind === 'choices'
        ? `no longer offered: ${r.lost.map(code).join(', ')}`
        : r.lost.length
          ? r.lost.join(', ')
          : f.kind === 'door'
            ? 'no link, menu or redirect leads there any more'
            : f.kind === 'call'
              ? 'nothing a page shows calls it any more'
              : 'not found';
  return `- ${code(f.id)} ${WHAT[f.kind]} **${f.name}**${f.kind === 'control' || f.kind === 'choices' ? pages(f.routes) : ''}: ${why}. Was ${at(f)} in ${code(f.symbol)}${f.calls.length && r.status === 'missing' ? `, calling ${f.calls.slice(0, 3).map(code).join(', ')}` : ''}.`;
}

export function headline(c: Check): string {
  const n = c.counts;
  return `parity ${c.passed ? 'PASS' : 'FAIL'}: ${n.failing} unexplained of ${c.register.features} features; ${n.same} same, ${n.renamed} renamed, ${n.moved} moved, ${n.signedOff} signed off, ${n.fewerPages} on fewer pages, ${n.notJudged} not judged, ${n.added} new`;
}

export function parityMarkdown(c: Check, opts: { title?: string; top?: number; live?: LiveReport } = {}): string {
  const top = opts.top ?? 200;
  const out = [`# ${opts.title ?? `Feature parity: ${c.register.name}`}`, '', `**${headline(c)}**`, ''];
  out.push(`Register from ${code(c.register.commit?.slice(0, 12) ?? 'no commit')}, checked against ${code(c.commit?.slice(0, 12) ?? 'no commit')}${c.dirty ? ' with uncommitted changes' : ''}${Object.keys(c.assumed).length ? `, with ${Object.entries(c.assumed).map(([k, v]) => code(`${k} = ${v}`)).join(', ')}` : ''}.`, '');
  const section = (title: string, lines: string[], max = top): void => {
    if (!lines.length) return;
    out.push(`## ${title} (${lines.length})`, '', ...lines.slice(0, max), ...(lines.length > max ? [`- … and ${lines.length - max} more (all in the JSON)`] : []), '');
  };
  const order = ['page', 'door', 'call', 'control', 'choices'];
  const failing = c.results.filter((r) => r.fails).sort((a, b) => order.indexOf(a.feature.kind) - order.indexOf(b.feature.kind) || (a.feature.file < b.feature.file ? -1 : 1));
  section('Gone, and nobody signed it off', failing.map(failure));
  section('Decisions to fix', c.decisionProblems.map((d) => `- ${d}`));
  section('Imports that could not be followed: what is behind them was not checked', c.unresolved.map((u) => `- ${code(u)}`));
  // One line per component and page, not per button.
  const fewer = new Map<string, number>();
  for (const r of c.results) for (const p of r.decision ? [] : r.lostPages) {
    const k = `${code(r.feature.symbol)} (${code(r.feature.file)}) is no longer on ${code(p)}`;
    fewer.set(k, (fewer.get(k) ?? 0) + 1);
  }
  section('Still there, but not on every page it was on', [...fewer].map(([k, n]) => `- ${k}: ${n} feature${n === 1 ? '' : 's'}`));
  section('Leads to fewer server calls than before', c.results.filter((r) => r.lost.length && !r.fails && !r.decision && r.now && r.feature.kind === 'control' && r.status !== 'rewired').map((r) => `- ${code(r.feature.id)} **${r.feature.name}**: ${r.lost.map(code).join(', ')}`));
  section('Code no page reaches any more', c.orphaned.map((f) => `- ${code(f)}`));
  section('Signed off', c.results.filter((r) => r.decision).map((r) => `- ${code(r.feature.id)} **${r.feature.name}**: ${r.decision!.status}${r.decision!.into ? ` into ${code(Object.values(r.decision!.into).join(' '))}` : ''}, ${r.decision!.by}: ${r.decision!.reason}`));
  section('Moved', c.results.filter((r) => r.status === 'moved' && r.feature.kind !== 'choices').map((r) => `- ${code(r.feature.id)} **${r.feature.name}**${r.now ? `: ${at(r.feature)} to ${at(r.now)}` : ''}`), 100);
  section('Renamed', c.results.filter((r) => r.status === 'renamed').map((r) => `- ${code(r.feature.id)} "${r.feature.labels[0] ?? ''}" is now "${r.now!.labels[0] ?? ''}"`), 100);
  if (opts.live) {
    const l = opts.live;
    out.push('## Seen live', '', `${l.pagesSeen.length} of ${l.pagesSeen.length + l.pagesNotSeen.length} pages crawled. Of the named controls on those pages, ${l.seen} were on screen and ${l.notSeen} were not (data, plan or a closed panel can hide one).`, '');
    section('On screen in the baseline crawl, not in this one', l.gone.map((r) => `- ${code(r.feature.id)} **${r.feature.name}**${pages(r.feature.routes)}`));
  }
  const areas = new Map<string, { total: number; failing: number; moved: number }>();
  for (const r of c.results) {
    const a = r.feature.area ?? r.feature.id.split('.')[0];
    const v = areas.get(a) ?? { total: 0, failing: 0, moved: 0 };
    v.total++;
    if (r.fails) v.failing++;
    if (r.status === 'moved') v.moved++;
    areas.set(a, v);
  }
  out.push('## By area', '', '| Area | Features | Unexplained | Moved |', '|---|---|---|---|');
  for (const [a, v] of [...areas].sort((x, y) => y[1].failing - x[1].failing || y[1].total - x[1].total)) out.push(`| ${a} | ${v.total} | ${v.failing} | ${v.moved} |`);
  return `${out.join('\n')}\n`;
}
