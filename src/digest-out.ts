// Outputs for a MeasuresReport: a markdown digest and SQLite tables next to the graph tables.
// Columns: docs/graph-schema.md ("Measures tables").
import { DatabaseSync } from 'node:sqlite';
import { contrastCoverage, coverageText, type ContrastReport } from './contrast.ts';
import type { MeasuresReport, ScreenMeasures } from './digest.ts';

function esc(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function screenName(s: ScreenMeasures): string {
  const t = s.dialogs.length ? `${s.title} [dialog: ${s.dialogs.join(', ')}]` : s.title;
  return esc(t).slice(0, 70);
}

export function measuresMarkdown(r: MeasuresReport, top = 20, contrast?: ContrastReport | null): string {
  const L: string[] = [];
  const heavy = r.screens.filter((s) => s.heavy);
  const long = r.flows.filter((f) => f.long);
  L.push(`## Measures: ${r.target} / ${r.role} / ${r.viewport}`);
  L.push('');
  L.push(`- Snapshot: \`${r.snapshotId}\``);
  L.push(`- Screens (states): ${r.screens.length}; heavy: **${heavy.length}** (score >= ${r.config.thresholds.screen.score} or a measure over its threshold)`);
  L.push(`- Flows: ${r.flows.length}; found: ${r.flows.filter((f) => f.found).length}; long: **${long.length}**`);
  const withResult = r.flows.filter((f) => f.result !== null && f.result !== undefined);
  if (withResult.length) {
    const unmeasured = withResult.filter((f) => f.result!.status !== 'reached');
    L.push(`- Result goals: ${withResult.length}; reached: ${withResult.length - unmeasured.length}; not measurable: **${unmeasured.length}**${unmeasured.length ? ` (${unmeasured.map((f) => `${esc(f.name)}: ${f.result!.status}`).join(', ')})` : ''}`);
  }
  if (r.genericCtas) {
    const g = r.genericCtas;
    L.push(`- Generic CTA labels: **${g.total}** on ${g.screens} screen(s); look primary: ${g.primary}${g.total ? ` (${Object.entries(g.byLabel).map(([l, n]) => `${esc(l)} ${n}`).join(', ')})` : ''}`);
  }
  const lost = r.edgesNotRecorded ?? [];
  L.push(`- Dead ends: ${r.deadEnds.length}${lost.length ? `; edges not recorded: **${lost.length}** (explored, no edge recorded: not judged)` : ''}`);
  const lawFlagged = r.screens.filter((s) => s.uiLaws?.flags.length);
  const progressFlagged = r.flows.filter((f) => f.progress?.flagged);
  L.push(`- UI laws: screens flagged **${lawFlagged.length}**; long flows without progress shown: **${progressFlagged.length}** (reported, not scored)`);
  L.push(`- Contrast themes: ${r.contrastThemes.length ? r.contrastThemes.join(', ') : 'not audited (score leaves contrast out)'}`);
  L.push(`- Weights: ${Object.entries(r.config.weights).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  L.push('');

  const ranked = [...r.screens].sort((a, b) => b.score - a.score).slice(0, top);
  L.push(`### Top ${ranked.length} screens by complexity score`);
  L.push('');
  const themeCols = r.contrastThemes;
  L.push(`| # | Score | Route | Title / dialog | Controls (fold) | Words | Sections | Fields (req) | Depth | Modals | Links out | Generic CTAs | ${themeCols.map((t) => `Contrast ${t}`).join(' | ')}${themeCols.length ? ' | ' : ''}Top contributors | Heavy |`);
  L.push(`|---|---|---|---|---|---|---|---|---|---|---|---|${themeCols.map(() => '---|').join('')}---|---|`);
  ranked.forEach((s, i) => {
    const contrib = s.terms.slice(0, 3).map((t) => `${t.measure} ${t.points.toFixed(1)}`).join(', ');
    const tc = themeCols.map((t) => (s.contrast[t] ?? 'n/a')).join(' | ');
    L.push(
      `| ${i + 1} | ${s.score} | \`${esc(s.route)}\` | ${screenName(s)} | ${s.controls} (${s.controlsAboveFold}) | ${s.words}${s.wordsEstimated ? '~' : ''} | ${s.sections ?? 'n/a'} | ${s.fields} (${s.requiredFields}) | ${s.depth} | ${s.modals} | ${s.linksOut} | ${s.genericCtas ?? 'n/a'} | ${tc}${themeCols.length ? ' | ' : ''}${contrib} | ${s.heavy ? `**yes**: ${esc(s.heavyReasons.join('; '))}` : ''} |`,
    );
  });
  L.push('');

  if (r.flows.length) {
    L.push('### Flows');
    L.push('');
    L.push('| Flow | Found | Steps | Clicks | Typing fields | Screens | Branches | Dead ends | Long | Progress | Path |');
    L.push('|---|---|---|---|---|---|---|---|---|---|---|');
    for (const f of r.flows) {
      const path = f.found ? f.path.map((p) => `${esc(p.label)}${p.activated ? '' : ' (not pressed)'}`).join(' → ') : esc(f.reason ?? '');
      L.push(`| ${esc(f.name)} | ${f.found ? 'yes' : 'no'} | ${f.steps} | ${f.clicks} | ${f.typingFields} | ${f.screens} | ${f.branches} | ${f.deadEnds} | ${f.long ? `**yes**: ${esc(f.longReasons.join('; '))}` : ''} | ${progressCell(f)} | ${path.slice(0, 200)} |`);
    }
    L.push('');
  }

  if (r.contrastThemes.length) {
    const lawThemes = r.contrastThemes;
    const sampled = r.screens.filter((s) => lawThemes.some((t) => s.uiLaws?.colourShare[t]));
    L.push('### UI laws');
    L.push('');
    const c = r.config.laws;
    L.push(`Reported, not scored. Primary actions: filled actions in the first viewport at WCAG ${c.primaryMinRatio}:1 or more against their surround (target ${c.primaryActionsTarget}); standout: the top one's ratio vs the next action's. Colours: the top three of the first viewport; accent: coloured clusters beyond the top two (flagged over ${pct(c.accentMaxShare)}). docs/measures.md "UI laws".`);
    L.push('');
    if (!sampled.length) {
      L.push('No UI-law samples in the contrast report (re-run `ariadne contrast` with contrast.uiLaws on).');
      L.push('');
    } else {
      const order = [...sampled].sort((a, b) => (b.uiLaws.flags.length - a.uiLaws.flags.length) || (b.score - a.score)).slice(0, top);
      L.push('| Route | Title / dialog | Theme | Primary actions | Standout | Top 3 colours | Accent | Flags |');
      L.push('|---|---|---|---|---|---|---|---|');
      for (const s of order) {
        for (const t of lawThemes) {
          const pa = s.uiLaws.primaryActions[t];
          const cs = s.uiLaws.colourShare[t];
          if (!pa && !cs) continue;
          const flags = s.uiLaws.flags.filter((x) => x.split(' ')[1] === t);
          L.push(`| \`${esc(s.route)}\` | ${screenName(s)} | ${t} | ${pa ? `${pa.count}${pa.actions.length ? `: ${pa.actions.slice(0, 3).map((a) => esc(a.name).slice(0, 30)).join(', ')}` : ''}` : 'n/a'} | ${pa?.standout ? `${pa.standout.ratio} vs ${pa.standout.nextRatio}` : ''} | ${cs ? cs.top.map((x) => `${x.hex} ${pct(x.share)}`).join(', ') : 'n/a'} | ${cs ? pct(cs.accent) : 'n/a'} | ${flags.length ? `**${esc(flags.join('; '))}**` : ''} |`);
        }
      }
      L.push('');
    }
  }

  if (withResult.length) {
    L.push('### Result goals');
    L.push('');
    L.push('Steps count the final press. Result ms: press to result; to result ms: flow start to result, without Ariadne\'s polite pauses (its settle waits are in it). docs/measures.md "Result goals".');
    L.push('');
    L.push('| Flow | Status | Steps | Result ms | To result ms | Signal | Pressed | Why not |');
    L.push('|---|---|---|---|---|---|---|---|');
    for (const f of withResult) {
      const x = f.result!;
      const ok = x.status === 'reached';
      L.push(`| ${esc(f.name)} | ${ok ? 'reached' : `**${x.status}**`} | ${f.steps} | ${x.resultMs ?? ''} | ${x.timeToResultMs ?? ''} | ${x.signal ? esc(`${x.signal}${x.detail ? `: ${x.detail}` : ''}`).slice(0, 80) : ''} | ${x.pressed ? esc(x.pressed).slice(0, 60) : ''} | ${ok ? '' : esc(x.reason ?? '').slice(0, 200)} |`);
    }
    L.push('');
  }

  const ctaScreens = r.screens.filter((s) => s.genericCtaFlags?.length);
  if (ctaScreens.length) {
    L.push('### Generic CTA labels');
    L.push('');
    L.push(`Buttons and links whose whole label is generic. ${esc(ctaScreens[0].genericCtaFlags[0].suggestion)} docs/measures.md "Generic CTA labels".`);
    L.push('');
    L.push('| Route | Title / dialog | Label | Role | Looks primary | Selector |');
    L.push('|---|---|---|---|---|---|');
    const rows = ctaScreens.flatMap((s) => s.genericCtaFlags.map((f) => ({ s, f })))
      .sort((a, b) => Number(b.f.primary === true) - Number(a.f.primary === true));
    for (const { s, f } of rows.slice(0, top)) {
      L.push(`| \`${esc(s.route)}\` | ${screenName(s)} | ${esc(f.label).slice(0, 60)} | ${f.role} | ${f.primary === null ? 'n/a' : f.primary ? '**yes**' : 'no'} | \`${esc(f.selector).slice(0, 80)}\` |`);
    }
    if (rows.length > top) L.push(`| | | ${rows.length - top} more in measures.json | | | |`);
    L.push('');
  }

  if (r.deadEnds.length) {
    const byId = new Map(r.screens.map((s) => [s.stateId, s]));
    L.push('### Dead ends (explored, no way forward but Back)');
    L.push('');
    for (const id of r.deadEnds.slice(0, top)) {
      const s = byId.get(id);
      L.push(`- \`${s ? esc(s.route) : '?'}\` ${s ? screenName(s) : ''} (\`${id}\`)`);
    }
    L.push('');
  }

  if (lost.length) {
    const byId = new Map(r.screens.map((s) => [s.stateId, s]));
    L.push('### Edges not recorded (explored, no edge recorded: not dead ends)');
    L.push('');
    for (const id of lost.slice(0, top)) {
      const s = byId.get(id);
      L.push(`- \`${s ? esc(s.route) : '?'}\` ${s ? screenName(s) : ''} (\`${id}\`): ${esc(s?.edgesNotRecorded ?? '')}`);
    }
    L.push('');
  }

  if (contrast) {
    const worst: { route: string; theme: string; target: string; fg: string | null; bg: string | null; ratio: number | null; required: number | null; apca: number | null }[] = [];
    const routeOf = new Map(r.screens.map((s) => [s.stateId, s.route]));
    const statusCount: Record<string, number> = {};
    for (const [id, themes] of Object.entries(contrast.states)) {
      for (const [theme, res] of Object.entries(themes)) {
        statusCount[`${theme}:${res.status}`] = (statusCount[`${theme}:${res.status}`] ?? 0) + 1;
        for (const n of res.nodes) worst.push({ route: routeOf.get(id) ?? id, theme, ...n });
      }
    }
    L.push('### Contrast');
    L.push('');
    L.push(`- Coverage: ${coverageText(contrastCoverage(r.screens.map((s) => s.stateId), contrast))}`);
    L.push(`- Audit status per theme: ${Object.entries(statusCount).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}`);
    L.push('');
    worst.sort((a, b) => (a.ratio ?? 99) - (b.ratio ?? 99));
    if (worst.length) {
      L.push('| Theme | Route | Element | Fg | Bg | WCAG ratio (needs) | APCA Lc |');
      L.push('|---|---|---|---|---|---|---|');
      for (const w of worst.slice(0, top)) {
        L.push(`| ${w.theme} | \`${esc(w.route)}\` | \`${esc(w.target).slice(0, 60)}\` | ${w.fg ?? ''} | ${w.bg ?? ''} | ${w.ratio ?? '?'} (${w.required ?? '?'}) | ${w.apca ?? '?'} |`);
      }
      L.push('');
    }
  }
  return L.join('\n');
}

function pct(share: number): string {
  return `${Math.round(share * 100)}%`;
}

function progressCell(f: MeasuresReport['flows'][number]): string {
  const p = f.progress;
  if (!p) return '';
  if (!p.required) return `not needed (<= ${p.minSteps} steps)`;
  if (p.flagged) return `**missing** on ${p.missing.length}/${p.checked.length}`;
  if (p.unknown.length) return `unknown on ${p.unknown.length}/${p.checked.length} (old snapshot)`;
  return `shown (${p.checked.length}/${p.checked.length})`;
}

const MEASURES_SQL = `
DROP TABLE IF EXISTS screen_measures;
DROP TABLE IF EXISTS flow_measures;
DROP TABLE IF EXISTS contrast_failures;
CREATE TABLE screen_measures (
  snapshot_id TEXT NOT NULL, state_id TEXT NOT NULL, route TEXT, score REAL NOT NULL, heavy INTEGER NOT NULL,
  heavy_reasons_json TEXT, controls INTEGER, controls_above_fold INTEGER, controls_hidden INTEGER, words INTEGER,
  words_estimated INTEGER, sections INTEGER, fields INTEGER, required_fields INTEGER, optional_fields INTEGER,
  depth INTEGER, modals INTEGER, links_out INTEGER, contrast_json TEXT, contrast_failures INTEGER, dead_end INTEGER,
  terms_json TEXT, generic_ctas INTEGER, generic_ctas_json TEXT, ui_laws_json TEXT, ui_law_flags_json TEXT, PRIMARY KEY (snapshot_id, state_id)
);
CREATE TABLE flow_measures (
  snapshot_id TEXT NOT NULL, name TEXT NOT NULL, found INTEGER NOT NULL, reason TEXT, steps INTEGER, clicks INTEGER,
  typing_fields INTEGER, screens INTEGER, branches INTEGER, dead_ends INTEGER, long INTEGER, long_reasons_json TEXT,
  path_json TEXT, result_status TEXT, result_ms INTEGER, time_to_result_ms INTEGER, result_json TEXT, progress_json TEXT, progress_flagged INTEGER, PRIMARY KEY (snapshot_id, name)
);
CREATE TABLE contrast_failures (
  snapshot_id TEXT NOT NULL, state_id TEXT NOT NULL, theme TEXT NOT NULL, target TEXT, html TEXT,
  x INTEGER, y INTEGER, width INTEGER, height INTEGER, fg TEXT, bg TEXT, ratio REAL, required REAL, apca REAL
);
`;

/** Adds (replaces) the measures tables in an existing graph.sqlite. */
export function writeMeasuresSqlite(r: MeasuresReport, path: string, contrast?: ContrastReport | null): void {
  const db = new DatabaseSync(path);
  try {
    db.exec(MEASURES_SQL);
    db.exec('BEGIN');
    const s = db.prepare(`INSERT INTO screen_measures VALUES (${Array(26).fill('?').join(',')})`);
    for (const m of r.screens) {
      s.run(
        r.snapshotId, m.stateId, m.route, m.score, m.heavy ? 1 : 0, JSON.stringify(m.heavyReasons), m.controls,
        m.controlsAboveFold, m.controlsHidden, m.words, m.wordsEstimated ? 1 : 0, m.sections, m.fields, m.requiredFields,
        m.optionalFields, m.depth, m.modals, m.linksOut, JSON.stringify(m.contrast), m.contrastFailures,
        m.deadEnd ? 1 : 0, JSON.stringify(m.terms), m.genericCtas ?? 0, JSON.stringify(m.genericCtaFlags ?? []),
        m.uiLaws ? JSON.stringify(m.uiLaws) : null, JSON.stringify(m.uiLaws?.flags ?? []),
      );
    }
    const f = db.prepare(`INSERT INTO flow_measures VALUES (${Array(19).fill('?').join(',')})`);
    for (const m of r.flows) {
      f.run(
        r.snapshotId, m.name, m.found ? 1 : 0, m.reason, m.steps, m.clicks, m.typingFields, m.screens, m.branches,
        m.deadEnds, m.long ? 1 : 0, JSON.stringify(m.longReasons), JSON.stringify(m.path),
        m.resultStatus ?? 'route-only', m.result?.resultMs ?? null, m.result?.timeToResultMs ?? null, m.result ? JSON.stringify(m.result) : null,
        m.progress ? JSON.stringify(m.progress) : null, m.progress ? (m.progress.flagged ? 1 : 0) : null,
      );
    }
    if (contrast) {
      const c = db.prepare(`INSERT INTO contrast_failures VALUES (${Array(14).fill('?').join(',')})`);
      for (const [id, themes] of Object.entries(contrast.states)) {
        for (const [theme, res] of Object.entries(themes)) {
          for (const n of res.nodes) {
            c.run(r.snapshotId, id, theme, n.target, n.html, n.box?.x ?? null, n.box?.y ?? null, n.box?.width ?? null,
              n.box?.height ?? null, n.fg, n.bg, n.ratio, n.required, n.apca);
          }
        }
      }
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}
