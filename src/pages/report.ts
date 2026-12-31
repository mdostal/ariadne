// What `ariadne pages` says about its measurements: the findings, the figures and the report text.
import type { PagesConfig } from './config.ts';
import type { Moving, PageRow } from './measure.ts';

export const PAGES_REPORT_KIND = 'ariadne-pages';
export const PAGES_REPORT_VERSION = 1;
/** Style writes or frames with a canvas drawn in the last second that count as endless script motion. */
export const LOOP_COUNT = 10;
export const MAX_LAYOUT_SHIFT = 0.1;

export type FindingKind =
  | 'load' | 'page-error' | 'overflow' | 'contrast' | 'contrast-pixels'
  | 'reduced-motion' | 'reduced-loop' | 'reduced-smooth-scroll' | 'layout-shift';

export interface Finding {
  kind: FindingKind;
  page: string;
  on: string;
  detail: string;
  /** Where it was seen, e.g. "390 light". */
  at: string[];
  /** Why a person accepted it, or null: an open finding fails the report. */
  accepted: string | null;
}

export interface PagesReport {
  kind: typeof PAGES_REPORT_KIND;
  version: number;
  repo: string;
  measuredAt: string;
  /** The commit measured, and whether the checkout had uncommitted changes. */
  commit: string | null;
  dirty: boolean;
  ok: boolean;
  /** The --only text of a partial run, else null. A partial run is no report of the repo. */
  partial: string | null;
  widths: number[];
  schemes: string[];
  pages: string[];
  leftOut: { page: string; why: string }[];
  contrast: { checked: number; failures: number; undecided: number; undecidedPass: number; undecidedFail: number; undecidedOpen: number };
  motion: {
    onLoad: number;
    onScroll: number;
    onClick: number;
    longestTransitionMs: number;
    longestAnimationMs: number;
    endlessLoops: number;
    reducedMoving: number;
    reducedEndless: number;
  };
  /** Pages with the same background in light and dark: they have one theme, whatever the visitor asked for. */
  oneTheme: string[];
  findings: Finding[];
  rows: PageRow[];
}

export const pageId = (r: Pick<PageRow, 'site' | 'page'>): string => `${r.site}/${r.page.replace(/^\//, '')}`;
const atOf = (r: PageRow): string => `${r.width} ${r.scheme}`;

/** Script motion that never ends: a canvas repainted every frame, or elements restyled all the time. */
export const scriptLoop = (r: PageRow): boolean =>
  r.motion !== null && (r.motion.styleWrites >= LOOP_COUNT || (r.motion.canvas && r.motion.paints >= LOOP_COUNT));

/** With reduced motion, a movement that lasts one frame or less is a jump, which is what was asked for. */
const stillMoves = (m: Moving): boolean => m.moves && (m.endless || (m.end ?? 0) > 20);

export function findingsOf(rows: PageRow[], reviewed: PagesConfig['reviewed'] = []): Finding[] {
  const out = new Map<string, Finding>();
  const add = (r: PageRow, kind: FindingKind, on: string, detail: string): void => {
    const page = pageId(r);
    const key = [kind, page, on].join('|');
    const old = out.get(key);
    if (old) {
      if (!old.at.includes(atOf(r))) old.at.push(atOf(r));
      return;
    }
    const why = reviewed.find((v) => v.kind === kind && kind !== 'contrast' && (v.page === '*' || v.page === page) && (v.on === '*' || on.includes(v.on)))?.why ?? null;
    out.set(key, { kind, page, on, detail, at: [atOf(r)], accepted: why });
  };
  for (const r of rows) {
    if (r.loadError) add(r, 'load', r.path, r.loadError);
    for (const e of r.errors) add(r, 'page-error', 'script', e);
    if (r.overflow > 0) add(r, 'overflow', 'page', `scrolls sideways by ${r.overflow} px`);
    for (const f of r.contrast?.failures ?? []) add(r, 'contrast', f.on, `"${f.text}" ${f.fg} on ${f.bg}: ${f.ratio}, needs ${f.required}`);
    for (const f of r.contrast?.undecidedFail ?? []) add(r, 'contrast-pixels', f.on, `"${f.text}": ${f.ratio} against the pixels behind it, needs ${f.required}`);
    if (!r.motion) continue;
    if (r.motion.layoutShift > MAX_LAYOUT_SHIFT) add(r, 'layout-shift', 'page', `layout shift ${r.motion.layoutShift}, at most ${MAX_LAYOUT_SHIFT}`);
    if (r.motionPreference !== 'reduce') continue;
    for (const m of r.motion.seen) {
      if (m.endless) add(r, 'reduced-loop', m.on, `${m.kind} ${m.name} never ends with reduced motion`);
      else if (stillMoves(m)) add(r, 'reduced-motion', m.on, `${m.kind} ${m.name} still moves for ${m.end} ms with reduced motion (${m.phase})`);
    }
    if (scriptLoop(r)) add(r, 'reduced-loop', 'script', 'a script keeps moving things with reduced motion');
    if (r.motion.declared.smoothScroll) add(r, 'reduced-smooth-scroll', 'html', 'scroll-behavior is smooth with reduced motion');
  }
  return [...out.values()];
}

const names = (rows: PageRow[], keep: (m: Moving) => boolean): Set<string> =>
  new Set(rows.flatMap((r) => (r.motion?.seen ?? []).filter(keep).map((m) => `${pageId(r)}|${m.kind}|${m.name}|${m.on}`)));

export function buildReport(config: PagesConfig, rows: PageRow[], meta: { measuredAt: string; commit: string | null; dirty: boolean; widths: number[]; schemes: string[]; partial?: string | null }): PagesReport {
  const findings = findingsOf(rows, config.reviewed);
  const full = rows.filter((r) => r.motionPreference !== 'reduce');
  const reduced = rows.filter((r) => r.motionPreference === 'reduce');
  const sum = (f: (c: NonNullable<PageRow['contrast']>) => number): number => rows.reduce((n, r) => n + (r.contrast ? f(r.contrast) : 0), 0);
  const max = (xs: number[]): number => xs.reduce((a, b) => Math.max(a, b), 0);
  return {
    kind: PAGES_REPORT_KIND,
    version: PAGES_REPORT_VERSION,
    repo: config.repo,
    measuredAt: meta.measuredAt,
    commit: meta.commit,
    dirty: meta.dirty,
    ok: rows.length > 0 && findings.every((f) => f.accepted !== null),
    partial: meta.partial ?? null,
    widths: meta.widths,
    schemes: meta.schemes,
    pages: [...new Set(rows.map(pageId))],
    leftOut: config.leftOut,
    contrast: {
      checked: sum((c) => c.checked),
      failures: sum((c) => c.failures.length),
      undecided: sum((c) => c.undecidedPass + c.undecidedFail.length + c.undecidedOpen.length),
      undecidedPass: sum((c) => c.undecidedPass),
      undecidedFail: sum((c) => c.undecidedFail.length),
      undecidedOpen: sum((c) => c.undecidedOpen.length),
    },
    motion: {
      onLoad: names(full, (m) => m.phase === 'load').size,
      onScroll: names(full, (m) => m.phase === 'scroll').size,
      onClick: names(full, (m) => m.phase === 'click').size,
      longestTransitionMs: max(full.map((r) => r.motion?.declared.longest?.ms ?? 0)),
      longestAnimationMs: max(full.flatMap((r) => (r.motion?.seen ?? []).filter((m) => !m.endless).map((m) => m.end ?? 0))),
      endlessLoops: names(full, (m) => m.endless).size + new Set(full.filter(scriptLoop).map(pageId)).size,
      reducedMoving: findings.filter((f) => f.kind === 'reduced-motion').length,
      reducedEndless: findings.filter((f) => f.kind === 'reduced-loop').length,
    },
    oneTheme: [...new Set(rows.map(pageId))].filter((p) => new Set(reduced.filter((r) => pageId(r) === p && r.motion).map((r) => r.motion!.declared.background)).size === 1),
    findings,
    rows,
  };
}

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').replace(/</g, '&lt;');

function movesText(rows: PageRow[], phase: Moving['phase']): string {
  const by = new Map<string, Moving>();
  for (const m of rows.flatMap((r) => r.motion?.seen ?? [])) {
    if (m.phase !== phase) continue;
    const k = `${m.name}|${m.duration}`;
    const old = by.get(k);
    if (!old || m.count > old.count) by.set(k, m);
  }
  const all = [...by.values()].sort((a, b) => Number(b.endless) - Number(a.endless) || (b.end ?? 0) - (a.end ?? 0));
  const text = all.slice(0, 4).map((m) => `\`${m.name}\` on \`${cell(m.on)}\`${m.count > 1 ? ` ×${m.count}` : ''}, ${m.endless ? `endless, ${m.duration} ms a turn` : `${m.end} ms`}`);
  return text.length ? text.join('; ') + (all.length > 4 ? `; ${all.length - 4} more` : '') : 'nothing';
}

export function reportText(r: PagesReport, notes = ''): string {
  const open = r.findings.filter((f) => f.accepted === null);
  const accepted = r.findings.filter((f) => f.accepted !== null);
  const line = (f: Finding): string => `| ${f.kind} | ${cell(f.page)} | \`${cell(f.on)}\` | ${cell(f.detail)} | ${f.at.join(', ')} |`;
  const head = '| Finding | Page | On | What | Where |\n|---|---|---|---|---|\n';
  const contrast = r.pages.map((p) => {
    const cells = r.widths.flatMap((w) => r.schemes.map((s) => {
      const c = r.rows.find((x) => pageId(x) === p && x.width === w && x.scheme === s && x.contrast)?.contrast;
      return c ? `${c.failures.length + c.undecidedFail.length} of ${c.checked}` : 'not measured';
    }));
    return `| ${cell(p)} | ${cells.join(' | ')} |`;
  });
  const motion = r.pages.map((p) => {
    const mine = r.rows.filter((x) => pageId(x) === p);
    const full = mine.filter((x) => x.motionPreference !== 'reduce');
    const red = mine.filter((x) => x.motionPreference === 'reduce');
    const longest = full.map((x) => x.motion?.declared.longest).filter((x) => !!x).sort((a, b) => b.ms - a.ms)[0];
    const loops = [...new Set(full.flatMap((x) => x.motion?.seen ?? []).filter((m) => m.endless).map((m) => `\`${m.name}\``)), ...(full.some(scriptLoop) ? ['script'] : [])];
    const left = [...new Set(red.flatMap((x) => x.motion?.seen ?? []).filter((m) => m.endless || (m.end ?? 0) > 20).map((m) => `\`${m.name}\` ${m.endless ? 'endless' : `${m.end} ms`}${m.moves ? '' : ' (fade)'}`))];
    if (red.some(scriptLoop)) left.push('script loop');
    const later = [movesText(full, 'scroll'), movesText(full, 'click')].filter((x) => x !== 'nothing').join('; ') || 'nothing';
    const shift = Math.max(0, ...full.map((x) => x.motion?.layoutShift ?? 0));
    return `| ${cell(p)} | ${movesText(full, 'load')} | ${later} | ${longest ? `${longest.ms} ms, \`${longest.property}\` on \`${cell(longest.on)}\`` : 'none'} | ${loops.join(', ') || 'none'} | ${shift} | ${left.slice(0, 4).join('; ') || 'nothing'} |`;
  });
  const notRead = [...new Set(r.rows.flatMap((x) => (x.contrast?.undecidedOpen ?? []).map((f) => `${cell(pageId(x))}, \`${cell(f.on)}\`: "${cell(f.text)}"`)))];
  const c = r.contrast, m = r.motion;
  return `# ${r.repo}: contrast and motion, every page

Measured ${r.measuredAt.slice(0, 10)} at commit \`${r.commit?.slice(0, 12) ?? 'unknown'}\`${r.dirty ? ' with uncommitted changes' : ''}, with \`ariadne pages\`.

${r.partial ? `**Partial run: only pages matching "${cell(r.partial)}".** ` : ''}**${r.ok ? 'Passes' : `Fails: ${open.length} open finding${open.length === 1 ? '' : 's'}`}.** ${r.pages.length} page${r.pages.length === 1 ? '' : 's'}, ${r.widths.join(' and ')} px wide, ${r.schemes.join(' and ')}.

| Figure | Value |
|---|---|
| Text checked for contrast | ${c.checked} |
| Contrast failures | ${c.failures} |
| Text over pictures or gradients | ${c.undecided}: ${c.undecidedPass} pass against the pixels behind, ${c.undecidedFail} fail, ${c.undecidedOpen} not readable by the tool |
| Things that move on load | ${m.onLoad} |
| Longest animation | ${m.longestAnimationMs} ms |
| Longest transition | ${m.longestTransitionMs} ms |
| Endless loops | ${m.endlessLoops} |
| Left with reduced motion | ${m.reducedMoving} movement${m.reducedMoving === 1 ? '' : 's'}, ${m.reducedEndless} endless loop${m.reducedEndless === 1 ? '' : 's'} |
${r.oneTheme.length ? `\nOne theme only (same background in light and dark): ${r.oneTheme.map(cell).join(', ')}.\n` : ''}${notes ? `\n${notes.trim()}\n` : ''}
## Open findings

${open.length ? head + open.map(line).join('\n') : 'None.'}

${notRead.length ? `## Text the tool could not read\n\nCheck these by eye.\n\n${notRead.map((x) => `- ${x}`).join('\n')}\n\n` : ''}${accepted.length ? `## Looked at and accepted\n\n${accepted.map((f) => `- **${f.kind}**, ${f.page}, \`${cell(f.on)}\` (${f.at.join(', ')}): ${cell(f.detail)}. ${f.accepted}`).join('\n')}\n\n` : ''}## Contrast

Failing text of all text checked, by width and theme.

| Page | ${r.widths.flatMap((w) => r.schemes.map((s) => `${w} ${s}`)).join(' | ')} |
|---|${r.widths.flatMap(() => r.schemes.map(() => '---|')).join('')}
${contrast.join('\n')}

## Motion

| Page | Moves on load | On scroll or click | Longest transition | Endless loops | Layout shift | Left with reduced motion |
|---|---|---|---|---|---|---|
${motion.join('\n')}

${r.leftOut.length ? `## Left out\n\n${r.leftOut.map((l) => `- ${l.page}: ${l.why}`).join('\n')}\n\n` : ''}## How it was measured

Each page was loaded in Chromium. Contrast is axe-core's WCAG 2 rule with reduced motion, after scrolling the whole page. Where axe can't decide, because a picture or gradient is behind the text, the tool compares the text colour with the pixels behind the letters. Motion was watched on every frame from the start of the load, then while scrolling, then for one second at rest. These are measurements, not an Ariadne score. The figures for every page are in \`results.json\`.
`;
}
