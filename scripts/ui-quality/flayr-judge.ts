// The flayr judging run of plan ui-quality-passes (story flayr-judge-once, planner decision 30): the projection and its
// options, the owner-gate record, the session over the tile mode of judge-session.ts, the flayr judging record, the
// flayr findings file and the report. Findings go to docs/runs/ under the flayr name, never to
// docs/ui-quality/findings.json or any Ariadne scorecard.
//
//   flayr-judge.ts project --tile-list <tile-list.json>
//       Prints the projection and the ledger's current total. Exit 0 when the plan total stays within the ceiling,
//       5 (and the options with their tile counts and costs) when it would pass it.
//   flayr-judge.ts select --tile-list <tile-list.json> --option <id>
//       Writes tile-list.<option>.json beside it: the tiles the owner's option keeps (first-tile, one-state-per-route,
//       members=<a,b>, joined with +). Fewer asks is a settings change (judge-settings.yaml), not a selection.
//   flayr-judge.ts gate --tile-list <file> --owner <name> --said-at <date> --wording <the owner's words> --option <id>
//       --recorded-by <name> --out <owner-gate.json>
//       Writes the owner-gate record the tile session refuses to start without (decision 30: no tile is sent before
//       the owner's yes in so many words). Refused when the projection would pass the ceiling.
//   flayr-judge.ts session --tile-list <file> --gate <file> --simman <worktree> --key-ref <entry> --session <name>
//       --out <folder> [--resume <session folder> [--rejudge-reason <text>]]
//       Prints the projection first, stops (exit 5) over the ceiling, then runs the tile mode of judge-session.ts with
//       the committed rubric, overlay, calibration set and personas, and then calibration-table.ts --recal on the
//       session folder (the drift guard; it must exit 0).
//   flayr-judge.ts report --session <final session folder> --tile-list <file> [--full-list <file>] --prep <file>
//       --docs <folder> --date <YYYY-MM-DD>
//       Writes <date>-flayr-judge-once.record.json, .findings.json and .md under --docs.
//
// The projection (the story's criterion 3): tiles x asks x the measured cost per ask (judge-settings.yaml
// cost_per_image_usd over its asks), plus the calibration set once at the same rate, plus the failure allowance at the
// worst case: the invocations that may fail before the re-judge threshold (rejudge_unscored_fraction of the session's
// images, rounded up) each settled at asks x 4 attempts x max_cost_per_call_usd, as the ledger settles a failed
// invocation. It is printed with the ledger's current total, and so is the worst-case reservation the session must
// make up front (judge-session.ts reserves as walk mode does) and whether that fits the headroom.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { canonicalJson } from '../../src/config.ts';
import { checkQuoted, FindingError } from './findings.ts';
import {
  checkGateShape, FLAYR_TARGET, OVERLAY_REL, readTileList, TILE_ROOT, type OwnerGate, type Tile, type TileList,
} from './flayr-tiles.ts';
import { EXIT, Refusal, sha256 } from './instance.ts';
import { ATTEMPTS, ledgerSum, PRODUCTION as LEDGER_PRODUCTION, readLimits, REPO_ROOT, type LedgerPaths, type Limits } from './ledger.ts';
import { loadSet } from './make-calibration.ts';
import { escapeInline, readJudgeSettings, SETTINGS_REL, type JudgeSettings } from './scorecard.ts';

export const STORY = 'flayr-judge-once';
/** session: the tile session ended but calibration-table.ts --recal on its folder did not exit 0 (the drift guard). */
export const EXIT_RECAL = 12;
export const SET_REL = 'scenarios/ui-quality/calibration/set.yaml';
export const RUBRIC_REL = 'scenarios/ui-quality/rubric.yaml';
export const PERSONA_RELS = ['scenarios/ui-quality/personas/desktop-operator.yaml', 'scenarios/ui-quality/personas/phone-check-in.yaml'];
/** Where an Ariadne record lives; the flayr outputs never resolve to one of these. */
export const ARIADNE_ONLY = ['docs/ui-quality/findings.json', 'docs/ui-quality'];

export interface FlayrDeps { repoRoot: string; ledger: LedgerPaths; now: () => Date; say: (line: string) => void }
export const productionFlayrDeps = (): FlayrDeps => ({
  repoRoot: REPO_ROOT, ledger: LEDGER_PRODUCTION, now: () => new Date(), say: (l) => process.stdout.write(`${l}\n`),
});

const round2 = (n: number): number => Math.round(n * 100) / 100;
const usd = (n: number): string => n.toFixed(2);

// ------------------------------------------------------------------------------------------ the projection

export interface Rates { asks: number; perAsk: number; setImages: number; rejudgeFraction: number; worstPerImage: (asks: number) => number }
/** The rates the projection uses, from judge-settings.yaml, spend-limits.json and set.yaml. */
export function rates(settings: JudgeSettings, limits: Limits, setImages: number): Rates {
  if (settings.cost_per_image_usd === null || !(settings.cost_per_image_usd > 0)) {
    throw new Refusal('no-measured-cost', `${SETTINGS_REL} records no measured cost_per_image_usd (calibration-run measures it)`);
  }
  return {
    asks: settings.asks, perAsk: settings.cost_per_image_usd / settings.asks, setImages, rejudgeFraction: settings.rejudge_unscored_fraction,
    worstPerImage: (asks) => asks * ATTEMPTS * limits.max_cost_per_call_usd,
  };
}

export interface Projection {
  tiles: number; asks: number; tiles_usd: number; set_images: number; set_usd: number; allowance_images: number; allowance_usd: number;
  session_usd: number; ledger_usd: number; plan_usd: number; ceiling_usd: number; over: boolean;
  reservation_usd: number; reservation_fits: boolean; headroom_usd: number;
}
/** One projection (see the header): `tiles` judged at `asks`, the set once, the failure allowance, against the ledger. */
export function project(tiles: number, asks: number, r: Rates, ledger: number, limits: Limits): Projection {
  const image = asks * r.perAsk;
  const images = tiles + r.setImages;
  const allowanceImages = Math.ceil(r.rejudgeFraction * images);
  const tilesUsd = tiles * image;
  const setUsd = r.setImages * image;
  const allowanceUsd = allowanceImages * r.worstPerImage(asks);
  const session = tilesUsd + setUsd + allowanceUsd;
  const reservation = images * r.worstPerImage(asks);
  return {
    tiles, asks, tiles_usd: round2(tilesUsd), set_images: r.setImages, set_usd: round2(setUsd), allowance_images: allowanceImages, allowance_usd: round2(allowanceUsd),
    session_usd: round2(session), ledger_usd: ledger, plan_usd: round2(ledger + session), ceiling_usd: limits.ceiling_usd, over: ledger + session > limits.ceiling_usd,
    reservation_usd: round2(reservation), reservation_fits: ledger + reservation <= limits.ceiling_usd, headroom_usd: round2(limits.ceiling_usd - ledger),
  };
}

// ------------------------------------------------------------------------------------------ options

/** The tiles an option keeps. Ids: all, first-tile, one-state-per-route, members=<a,b>; joined with +. */
export function selectTiles(tiles: readonly Tile[], option: string): Tile[] {
  if (option === 'all') return [...tiles];
  let out = [...tiles];
  for (const part of option.split('+')) {
    if (part === 'first-tile') out = out.filter((t) => t.tile_index === 0);
    else if (part === 'one-state-per-route') {
      const first = new Map<string, string>();
      for (const t of tiles) {
        const k = `${t.member}\u0000${t.route}`;
        if (!first.has(k)) first.set(k, t.state_id);
      }
      out = out.filter((t) => first.get(`${t.member}\u0000${t.route}`) === t.state_id);
    } else if (part.startsWith('members=')) {
      const keep = new Set(part.slice('members='.length).split(',').filter(Boolean));
      const known = new Set(tiles.map((t) => t.member));
      if (keep.size === 0 || [...keep].some((m) => !known.has(m))) throw new Refusal('usage', `option ${part}: name members of the list (${[...known].join(', ')})`, EXIT.usage);
      out = out.filter((t) => keep.has(t.member));
    } else if (part === 'asks-3') {
      throw new Refusal('usage', 'fewer asks is a change to judge-settings.yaml (asks: 3; not calibrated at three asks), not a tile selection', EXIT.usage);
    } else {
      throw new Refusal('usage', `unknown option ${part} (all, first-tile, one-state-per-route, members=<a,b>, joined with +)`, EXIT.usage);
    }
  }
  return out;
}

export interface OptionRow { option: string; what: string; tiles: number; asks: number; p: Projection }
/** The options the story names, with real counts and costs: first tile per state, fewer asks, fewer members, one state per route, and their combinations. */
export function optionRows(list: TileList, r: Rates, ledger: number, limits: Limits): OptionRow[] {
  const members = [...new Set(list.tiles.map((t) => t.member))];
  const subsets: string[][] = [];
  for (let mask = 1; mask < (1 << members.length) - 1; mask++) subsets.push(members.filter((_, i) => mask & (1 << i)));
  const ids: [string, string][] = [
    ['all', 'every listed tile'],
    ['first-tile', 'first tile per state'],
    ['one-state-per-route', 'one state per route (the first the crawl stored), all its tiles'],
    ['one-state-per-route+first-tile', 'one state per route, its first tile'],
    ...subsets.map((s): [string, string] => [`members=${s.join(',')}`, `fewer members: ${s.join(' and ')}`]),
    ...subsets.map((s): [string, string] => [`first-tile+members=${s.join(',')}`, `first tile per state, ${s.join(' and ')}`]),
    ...subsets.map((s): [string, string] => [`one-state-per-route+first-tile+members=${s.join(',')}`, `one state per route, first tile, ${s.join(' and ')}`]),
  ];
  const rows: OptionRow[] = [];
  for (const [id, what] of ids) {
    const n = selectTiles(list.tiles, id).length;
    rows.push({ option: id, what, tiles: n, asks: r.asks, p: project(n, r.asks, r, ledger, limits) });
    // Fewer asks: the same tiles at three asks (the floor: min_valid_asks 3), a settings change.
    if (r.asks > 3) rows.push({ option: `${id}+asks-3`, what: `${what}, at 3 asks (judge-settings.yaml change; not calibrated at 3)`, tiles: n, asks: 3, p: project(n, 3, r, ledger, limits) });
  }
  return rows;
}

export function renderProjection(list: TileList, listSha: string, p: Projection, rows: OptionRow[] | null): string {
  const lines = [
    `flayr-judge projection for tile list ${listSha.slice(0, 12)} (${list.tiles.length} tiles, cap ${list.cap}${list.selected ? `, option ${list.selected.option}` : ''}; ${list.unjudged.length} states unjudged)`,
    `  ledger total now:            USD ${p.ledger_usd.toFixed(6)} (ceiling USD ${p.ceiling_usd}, headroom USD ${usd(p.headroom_usd)})`,
    `  tiles x asks x cost per ask: ${p.tiles} x ${p.asks} = USD ${usd(p.tiles_usd)}`,
    `  calibration set once:        ${p.set_images} images = USD ${usd(p.set_usd)}`,
    `  failures at the worst case:  ${p.allowance_images} images x USD ${usd(p.allowance_images ? p.allowance_usd / p.allowance_images : 0)} = USD ${usd(p.allowance_usd)}`,
    `  session:                     USD ${usd(p.session_usd)}; plan total after it USD ${usd(p.plan_usd)}: ${p.over ? 'OVER the ceiling' : 'within the ceiling'}`,
    `  reservation (worst case, up front, as walk mode reserves): USD ${usd(p.reservation_usd)}: ${p.reservation_fits ? 'fits the headroom' : 'does NOT fit the headroom (calibration.md 10.5: the reservation rule waits on the owner at checkpoint C2)'}`,
  ];
  if (rows !== null) {
    lines.push('', 'options (tiles, cost of the session, plan total after it, within USD 100, reservation fits):',
      '| option | what | tiles | asks | session USD | plan USD | within | reservation fits |', '|---|---|---|---|---|---|---|---|');
    for (const o of rows) lines.push(`| ${o.option} | ${o.what} | ${o.tiles} | ${o.asks} | ${usd(o.p.session_usd)} | ${usd(o.p.plan_usd)} | ${o.p.over ? 'no' : 'yes'} | ${o.p.reservation_fits ? 'yes' : 'no'} |`);
  }
  return `${lines.join('\n')}\n`;
}

/** The projection of a tile list, from the committed settings and limits and the host ledger (read under its lock). */
export function projectList(file: string, deps: FlayrDeps): { list: TileList; sha: string; r: Rates; ledger: number; limits: Limits; p: Projection } {
  const { list, sha256: sha } = readTileList(file);
  const settings = readJudgeSettings(join(deps.repoRoot, SETTINGS_REL));
  const limits = readLimits(deps.repoRoot);
  const r = rates(settings, limits, loadSet(join(deps.repoRoot, SET_REL)).entries.length);
  const ledger = ledgerSum(deps.ledger);
  return { list, sha, r, ledger, limits, p: project(list.tiles.length, r.asks, r, ledger, limits) };
}

// ------------------------------------------------------------------------------------------ the owner gate record

export interface GateInput { owner: string; saidAt: string; wording: string; option: string; recordedBy: string }
/** The owner-gate record for a tile list (decision 30). Refused when the projection passes the ceiling. */
export function makeGate(file: string, g: GateInput, deps: FlayrDeps): OwnerGate {
  const { list, sha, p } = projectList(file, deps);
  if (p.over) throw new Refusal('over-ceiling', `the projection takes the plan total to USD ${usd(p.plan_usd)}, over USD ${p.ceiling_usd}: no yes can be recorded for it`, EXIT.ceiling);
  const chosen = list.selected?.option ?? 'all';
  if (g.option !== chosen) throw new Refusal('gate-other-option', `the tile list is option ${chosen}; the gate names ${g.option}`);
  return checkGateShape({
    schema: 1, kind: 'flayr-owner-gate', owner: g.owner, said_at: g.saidAt, wording: g.wording, option: g.option, tile_list_sha256: sha,
    tiles: list.tiles.length, projection_usd: p.session_usd, recorded_by: g.recordedBy, recorded_at: deps.now().toISOString(),
  });
}

// ------------------------------------------------------------------------------------------ findings and the record

export interface FlayrFinding {
  id: string; target: typeof FLAYR_TARGET; source: 'judge'; member: string; route: string; state_id: string; tile_id: string; tile_index: number;
  persona: string; criterion: string; severity: 'blocker' | 'major'; asks: number[]; region: string; text: string;
  tile_path: string; tile_sha256: string; source_image: string; source_image_sha256: string; pin_commit: string; status: 'open';
}

/**
 * The id rule of findings.ts with a target field: "f-" + the first 12 hex of sha256(canonicalJson(content)), content
 * [target, source, view, page_state, size, condition, criterion, build_sha, image_sha256] with the route as view, the
 * state id as page state, the member as size, no condition (stored screenshots), the pin's commit as the build and the
 * tile's SHA-256 as the image. Text, region, persona and severity are never hashed.
 */
export function flayrFindingId(f: Pick<FlayrFinding, 'target' | 'source' | 'route' | 'state_id' | 'member' | 'criterion' | 'pin_commit' | 'tile_sha256'>): string {
  const content = [f.target, f.source, f.route, f.state_id, f.member, null, f.criterion, f.pin_commit, f.tile_sha256];
  return `f-${createHash('sha256').update(canonicalJson(content)).digest('hex').slice(0, 12)}`;
}

type C4 = { cells?: { criterion: string; status: string; median: number | null }[]; findings?: { ask: number; criterion: string; severity: string; region: string; text: string }[];
  counted_findings?: { criterion: string; severity: string; asks: number[] }[]; persona?: string; model?: { reported?: string | null }; prompt_hash?: string; rubric_hash?: string };

/** The counted (confirmed by the asks' majority) blocker and major findings of one tile report. */
export function tileFindings(tile: Tile, c4: C4, root: string, pinCommit: string): FlayrFinding[] {
  const out: FlayrFinding[] = [];
  for (const cf of c4.counted_findings ?? []) {
    if (cf.severity !== 'blocker' && cf.severity !== 'major') continue;
    const said = (c4.findings ?? []).filter((f) => f.criterion === cf.criterion && cf.asks.includes(f.ask)).sort((a, b) => a.ask - b.ask)[0];
    const region = said?.region ?? '';
    const text = said?.text ?? '';
    const base = {
      target: 'flayr' as const, source: 'judge' as const, member: tile.member, route: tile.route, state_id: tile.state_id, tile_id: tile.id,
      tile_index: tile.tile_index, persona: c4.persona ?? '', criterion: cf.criterion, severity: cf.severity as 'blocker' | 'major', asks: [...cf.asks], region, text,
      tile_path: join(root, tile.path), tile_sha256: tile.sha256, source_image: tile.source.path, source_image_sha256: tile.source.sha256, pin_commit: pinCommit, status: 'open' as const,
    };
    const id = flayrFindingId(base);
    // C12's character rule on text and region (the C4 reader has checked them already; a write checks again).
    try {
      checkQuoted(id, 'text', text);
      checkQuoted(id, 'region', region);
    } catch (e) {
      throw new Refusal('finding-characters', (e as FindingError).message, EXIT.failed);
    }
    out.push({ id, ...base });
  }
  return out;
}

interface SessionDoc {
  session_id?: string; mode?: string; kind?: string; exit?: number; reports?: string[]; report_sha256?: Record<string, string>; reported_model?: string | null;
  simman_sha?: string; settled?: { usd?: number }; settings_source?: { sha256?: string }; rubric_hash?: string; invocations?: { label?: string; applied?: string }[];
  tiles?: { list_sha256?: string; gate?: OwnerGate; gate_sha256?: string; overlay_sha256?: string; flayr_rubric_hash?: string; resumed_from?: string | null; rejudge?: { reason: string; labels: string[] } | null; left_failed?: string[] };
  stopped?: unknown; interrupted?: unknown; drift_precheck?: unknown;
}
const readDoc = (dir: string): SessionDoc => JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')) as SessionDoc;

/** The chain of runs of one resumed session, oldest first, each with its spend (a re-judge run's spend kept apart). */
export function sessionChain(finalDir: string): { dir: string; doc: SessionDoc }[] {
  const chain: { dir: string; doc: SessionDoc }[] = [];
  let dir: string | null = finalDir;
  const seen = new Set<string>();
  while (dir !== null) {
    if (seen.has(dir)) throw new Refusal('bad-chain', 'the resume chain loops');
    seen.add(dir);
    const doc = readDoc(dir);
    if (doc.mode !== 'tiles' || doc.kind !== 'tiles') throw new Refusal('not-a-tile-session', `${basename(dir)} is not a tile session (mode and kind tiles)`);
    chain.unshift({ dir, doc });
    dir = doc.tiles?.resumed_from ?? null;
  }
  return chain;
}

export interface ReportInput { session: string; tileList: string; fullList: string | null; prep: string; docs: string; date: string }

/** The record, the findings file and the report (written under --docs; never an Ariadne file). Returns their paths. */
export function writeReport(i: ReportInput, deps: FlayrDeps): { record: string; findings: string; report: string; recordDoc: Record<string, unknown> } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.date)) throw new Refusal('usage', '--date is YYYY-MM-DD', EXIT.usage);
  const docs = resolve(i.docs);
  for (const a of ARIADNE_ONLY) {
    const ariadne = join(deps.repoRoot, a);
    if (docs === ariadne || docs.startsWith(`${ariadne}${sep}`)) throw new Refusal('ariadne-record', `--docs must not be ${a}: flayr findings stay apart from Ariadne's`, EXIT.usage);
  }
  const { list, sha256: listSha } = readTileList(i.tileList);
  const full = i.fullList ? readTileList(i.fullList) : null;
  const chain = sessionChain(resolve(i.session));
  const last = chain[chain.length - 1]!;
  const doc = last.doc;
  if (doc.tiles?.list_sha256 !== listSha) throw new Refusal('other-list', 'the session judged another tile list');
  const recalPath = join(last.dir, 'recal.json');
  const recal = existsSync(recalPath) ? JSON.parse(readFileSync(recalPath, 'utf8')) as { status_changes: number; inside_tolerance: boolean; bar_holds: boolean; max_status_changes: number } : null;
  const prep = readFileSync(i.prep, 'utf8').trim();
  // Reports: only those session.json lists, each with its recorded SHA-256.
  const byLabel = new Map<string, C4>();
  for (const name of doc.reports ?? []) {
    const f = join(last.dir, name);
    if (sha256(readFileSync(f)) !== doc.report_sha256?.[name]) throw new Refusal('report-changed', `${name}: its SHA-256 is not the one session.json records`);
    byLabel.set(name.replace(/\.json$/, ''), JSON.parse(readFileSync(f, 'utf8')) as C4);
  }
  const findings: FlayrFinding[] = [];
  const unscored: { tile: string; criterion: string }[] = [];
  const notJudged: Tile[] = [];
  let judged = 0;
  const models = new Set<string>();
  const prompts = new Set<string>();
  for (const t of list.tiles) {
    const c4 = byLabel.get(`tile-${t.id}`);
    if (!c4) {
      notJudged.push(t);
      continue;
    }
    judged++;
    if (c4.model?.reported) models.add(c4.model.reported);
    if (c4.prompt_hash) prompts.add(c4.prompt_hash);
    for (const c of c4.cells ?? []) if (c.status !== 'scored') unscored.push({ tile: t.id, criterion: c.criterion });
    findings.push(...tileFindings(t, c4, list.root, list.pin.commit));
  }
  for (const [label, c4] of byLabel) if (label.startsWith('judge-cal-') && c4.model?.reported) models.add(c4.model.reported);
  const spend = chain.map((c) => ({ session_id: c.doc.session_id ?? null, dir: c.dir, usd: c.doc.settled?.usd ?? null, rejudge: c.doc.tiles?.rejudge ?? null, exit: c.doc.exit ?? null }));
  const total = spend.reduce((a, s) => a + (s.usd ?? 0), 0);
  const rejudgeUsd = spend.filter((s) => s.rejudge !== null).reduce((a, s) => a + (s.usd ?? 0), 0);
  let ledgerAfter: number | null = null;
  try {
    ledgerAfter = ledgerSum(deps.ledger);
  } catch {
    ledgerAfter = null;
  }
  const notSelected = full ? full.list.tiles.filter((t) => !list.tiles.some((x) => x.id === t.id)) : [];
  const stem = `${i.date}-${STORY}`;
  mkdirSync(docs, { recursive: true });
  const findingsFile = join(docs, `${stem}.findings.json`);
  const recordFile = join(docs, `${stem}.record.json`);
  const reportFile = join(docs, `${stem}.md`);
  const record: Record<string, unknown> = {
    schema: 1, kind: 'flayr-judging-record', story: STORY, target: FLAYR_TARGET, made_at: deps.now().toISOString(),
    pin: list.pin, members: list.runs.map((r) => ({ member: r.member, snapshot_id: r.snapshot_id, run: r.dir, viewport: r.viewport, states: r.states, with_image: r.with_image, unjudged: r.unjudged, run_files_sha256: r.files_sha256, unchanged: r.unchanged })),
    tile_list: { file: realpathSync(i.tileList), sha256: listSha, cap: list.cap, min_last_fraction: list.min_last_fraction, option: list.selected?.option ?? 'all', from_sha256: list.selected?.from_sha256 ?? null, tiles: list.tiles.length },
    gate: doc.tiles?.gate ?? null, gate_sha256: doc.tiles?.gate_sha256 ?? null,
    judge: { reported_models: [...models].sort(), simman_sha: doc.simman_sha ?? null, prompt_hashes: [...prompts].sort(), rubric_hash: doc.rubric_hash ?? null, flayr_rubric_hash: doc.tiles?.flayr_rubric_hash ?? null, settings_sha256: doc.settings_source?.sha256 ?? null, overlay_sha256: doc.tiles?.overlay_sha256 ?? null },
    drift_guard: recal === null ? { recal: 'missing' } : { recal_exit: !recal.inside_tolerance ? 5 : !recal.bar_holds ? 6 : 0, status_changes: recal.status_changes, max_status_changes: recal.max_status_changes, inside_tolerance: recal.inside_tolerance, bar_holds: recal.bar_holds },
    metric: { name: 'ui_quality.flayr.images_judged', judged, listed: list.tiles.length, ratio: list.tiles.length ? Number((judged / list.tiles.length).toFixed(4)) : 0 },
    counts: { findings: findings.length, unscored_cells: unscored.length, tiles_not_judged: notJudged.length, states_unjudged: list.unjudged.length, tiles_not_selected: notSelected.length },
    spend: { sessions: spend, total_usd: Number(total.toFixed(6)), rejudge_usd: Number(rejudgeUsd.toFixed(6)), ledger_total_after: ledgerAfter },
    findings_file: findingsFile, report_file: reportFile,
  };
  writeFileSync(findingsFile, `${JSON.stringify({ schema: 1, target: FLAYR_TARGET, findings }, null, 2)}\n`, { flag: 'wx' });
  writeFileSync(recordFile, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' });
  writeFileSync(reportFile, renderReport({ record, list, findings, unscored, notJudged, notSelected, prep, models: [...models], recal }), { flag: 'wx' });
  return { record: recordFile, findings: findingsFile, report: reportFile, recordDoc: record };
}

const code = (s: string): string => `\`${s.replace(/`/g, '')}\``;

/** The report (Markdown). Finding text and region are quoted data: escaped, one line each, in block quotes. */
export function renderReport(o: {
  record: Record<string, unknown>; list: TileList; findings: FlayrFinding[]; unscored: { tile: string; criterion: string }[]; notJudged: Tile[]; notSelected: Tile[];
  prep: string; models: string[]; recal: { status_changes: number; inside_tolerance: boolean; bar_holds: boolean } | null;
}): string {
  const r = o.record as { pin: TileList['pin']; spend: { total_usd: number; rejudge_usd: number; ledger_total_after: number | null }; judge: Record<string, unknown>; gate: OwnerGate | null; metric: { judged: number; listed: number; ratio: number }; tile_list: { option: string; cap: number } };
  const L: string[] = [];
  L.push(`# flayr judged once: the signed-in crawl of the pinned preview`, '');
  L.push('## What this judge can and cannot tell', '');
  L.push('The calibrated judge is a **detector of gross defects**: content cut off, overlapping controls, sideways overflow, chrome',
    'filling the first screen. Its scores are nearly binary. It is **not a grader of moderate quality**: a screen with no finding',
    'here is not thereby good, and two screens with different scores are not ranked by them. Routes are not ranked by score in',
    'this report. Findings below are the ones a majority of its five asks agreed on (counted findings) at blocker or major.', '',
    'Tiles stand for scroll stops but are cut from a full-page image: a sticky header shows once (tile 0), not on every stop; a',
    'last partial tile is padded below the page with the page\'s bottom-left colour. The pin runs on its own backend with seeded',
    'sample data, so some screens show sample or empty data that a real account would not (see the preparation below).', '');
  L.push('## What was judged', '');
  L.push(`- Pin: ${code(r.pin.repo)} PR #${r.pin.pr}, commit ${code(r.pin.commit)}, deployment ${code(r.pin.deploymentId)} (${code(r.pin.environment)}), ${code(r.pin.url)}`);
  for (const m of o.list.runs) L.push(`- Member ${code(m.member)} (${m.viewport.width}x${m.viewport.height}): snapshot ${code(m.snapshot_id)}, ${m.states} states, ${m.with_image} with an image, ${m.unjudged} unjudged; run folder unchanged: ${m.unchanged ? 'yes' : 'NO'}`);
  L.push(`- Tile list: cap ${r.tile_list.cap} per state, option ${code(r.tile_list.option)}; ${r.metric.judged} of ${r.metric.listed} tiles judged (ratio ${r.metric.ratio})`);
  if (r.gate) L.push(`- Owner's yes: ${escapeInline(r.gate.owner)}, ${code(r.gate.said_at)}, option ${code(r.gate.option)}: "${escapeInline(r.gate.wording)}"`);
  L.push('', '## How the pin\'s backend was prepared', '', o.prep, '');
  L.push('## The judge', '');
  L.push(`- Reported model: ${o.models.length ? o.models.map(code).join(', ') : 'none'}; SimMan ${code(String(r.judge.simman_sha ?? 'unknown'))}; prompt ${((r.judge.prompt_hashes as string[]) ?? []).map((h) => code(h.slice(0, 12))).join(', ') || 'none'}`);
  L.push(`- Settings ${code(String(r.judge.settings_sha256 ?? '').slice(0, 12))}, overlay ${code(String(r.judge.overlay_sha256 ?? '').slice(0, 12))}, flayr rubric ${code(String(r.judge.flayr_rubric_hash ?? '').slice(0, 12))}`);
  L.push(`- Drift guard (calibration-table.ts --recal on the session): ${o.recal === null ? '**missing**' : `${o.recal.status_changes} status changes, ${o.recal.inside_tolerance ? 'inside' : '**outside**'} the tolerance, usable_if ${o.recal.bar_holds ? 'holds' : '**does not hold**'}`}`);
  L.push(`- Spend: USD ${r.spend.total_usd.toFixed(6)} in all${r.spend.rejudge_usd > 0 ? `, of which USD ${r.spend.rejudge_usd.toFixed(6)} re-judged after a recorded judge failure` : ''}; ledger total after: ${r.spend.ledger_total_after === null ? 'not read' : `USD ${r.spend.ledger_total_after.toFixed(6)}`}`, '');
  L.push('## Counted blocker and major findings, by route and member', '');
  if (o.findings.length === 0) L.push('None.', '');
  const routes = [...new Set(o.findings.map((f) => f.route))].sort();
  for (const route of routes) {
    L.push(`### ${code(route)}`, '');
    for (const f of o.findings.filter((x) => x.route === route).sort((a, b) => a.member.localeCompare(b.member) || a.tile_id.localeCompare(b.tile_id) || a.criterion.localeCompare(b.criterion))) {
      L.push(`- ${code(f.id)} ${f.severity} on ${code(f.criterion)}, ${code(f.member)}, state ${code(f.state_id)} tile ${f.tile_index} (asks ${f.asks.join(', ')})`);
      L.push(`  tile ${code(f.tile_path)}; source ${code(f.source_image)}`, '');
      L.push(`  > region: ${escapeInline(f.region)}`, '  >', `  > text: ${escapeInline(f.text)}`, '');
    }
  }
  L.push('## Unscored cells', '');
  L.push(o.unscored.length ? o.unscored.map((u) => `- ${code(u.tile)} ${code(u.criterion)}`).join('\n') : 'None.', '');
  L.push('## Tiles listed but not judged (no report kept)', '');
  L.push(o.notJudged.length ? o.notJudged.map((t) => `- ${code(t.id)} (${code(t.route)})`).join('\n') : 'None.', '');
  L.push('## States not judged', '');
  L.push(o.list.unjudged.length ? o.list.unjudged.map((u) => `- ${code(u.member)} ${code(u.state_id)} ${code(u.route)}: ${escapeInline(u.note)}`).join('\n') : 'None.', '');
  if (o.notSelected.length) L.push('', `${o.notSelected.length} tiles of the full list were left out by the owner's option ${code(r.tile_list.option)}.`, '');
  const wide = o.list.tiles.filter((t) => t.wider_than_viewport);
  const padded = o.list.tiles.filter((t) => t.padded_px > 0);
  L.push('## Notes from the tiling', '');
  L.push(`- ${padded.length} tiles are padded below the page (a last partial tile).`);
  L.push(`- ${wide.length} tiles come from a page wider than the viewport (the tile shows the left viewport-wide window; the overflow itself is a deterministic finding, not the judge's).${wide.length ? ` States: ${[...new Set(wide.map((t) => `${t.member} ${t.state_id}`))].map(code).join(', ')}` : ''}`);
  return `${L.join('\n')}\n`;
}

// ------------------------------------------------------------------------------------------ CLI

export const USAGE = `usage: flayr-judge.ts project --tile-list <file>
       flayr-judge.ts select --tile-list <file> --option <id>
       flayr-judge.ts gate --tile-list <file> --owner <name> --said-at <date> --wording <text> --option <id> --recorded-by <name> --out <file>
       flayr-judge.ts session --tile-list <file> --gate <file> --simman <worktree> --key-ref <entry> --session <name> --out <folder> [--resume <folder> [--rejudge-reason <text>]]
       flayr-judge.ts report --session <folder> --tile-list <file> [--full-list <file>] --prep <file> --docs <folder> --date <YYYY-MM-DD>`;

export async function main(argv: readonly string[], deps: FlayrDeps = productionFlayrDeps()): Promise<number> {
  const [cmd, ...rest] = argv;
  let v: Record<string, string | undefined>;
  try {
    v = parseArgs({
      args: rest, strict: true, allowPositionals: false,
      options: Object.fromEntries(['tile-list', 'option', 'owner', 'said-at', 'wording', 'recorded-by', 'out', 'gate', 'simman', 'key-ref', 'session', 'resume', 'rejudge-reason', 'full-list', 'prep', 'docs', 'date'].map((k) => [k, { type: 'string' as const }])),
    }).values as Record<string, string | undefined>;
  } catch (e) {
    deps.say(`${(e as Error).message}\n${USAGE}`);
    return EXIT.usage;
  }
  const need = (...ks: string[]): void => {
    const missing = ks.filter((k) => !v[k]);
    if (missing.length) throw new Refusal('usage', `${cmd} needs --${missing.join(', --')}\n${USAGE}`, EXIT.usage);
  };
  try {
    if (cmd === 'project') {
      need('tile-list');
      const { list, sha, r, ledger, limits, p } = projectList(resolve(v['tile-list']!), deps);
      deps.say(renderProjection(list, sha, p, p.over || !p.reservation_fits ? optionRows(list, r, ledger, limits) : null).trimEnd());
      if (p.over) {
        deps.say(`stopped: the plan total would pass USD ${limits.ceiling_usd}; the owner chooses an option (flayr-judge.ts select) or a different ceiling`);
        return EXIT.ceiling;
      }
      return EXIT.ok;
    }
    if (cmd === 'select') {
      need('tile-list', 'option');
      const file = resolve(v['tile-list']!);
      const { list, sha256: sha } = readTileList(file);
      if (list.selected) throw new Refusal('usage', 'select from the full tile list, not from a selection', EXIT.usage);
      const kept = selectTiles(list.tiles, v.option!);
      const out = join(dirname(file), `tile-list.${v.option!.replace(/[^a-z0-9-]+/gi, '_')}.json`);
      const sel: TileList = { ...list, tiles: kept, selected: { option: v.option!, from_sha256: sha } };
      writeFileSync(out, `${JSON.stringify(sel, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      deps.say(`${out}: ${kept.length} of ${list.tiles.length} tiles (option ${v.option}); sha256 ${sha256(readFileSync(out))}`);
      return EXIT.ok;
    }
    if (cmd === 'gate') {
      need('tile-list', 'owner', 'said-at', 'wording', 'option', 'recorded-by', 'out');
      const out = resolve(v.out!);
      if (!out.startsWith(`${TILE_ROOT}${sep}`)) throw new Refusal('usage', `--out must be under ${TILE_ROOT}/`, EXIT.usage);
      const g = makeGate(resolve(v['tile-list']!), { owner: v.owner!, saidAt: v['said-at']!, wording: v.wording!, option: v.option!, recordedBy: v['recorded-by']! }, deps);
      writeFileSync(out, `${JSON.stringify(g, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      deps.say(`${out}: owner's yes recorded for tile list ${g.tile_list_sha256.slice(0, 12)} (${g.tiles} tiles, projected USD ${usd(g.projection_usd)})`);
      return EXIT.ok;
    }
    if (cmd === 'session') {
      need('tile-list', 'gate', 'simman', 'key-ref', 'session', 'out');
      const { list, sha, p } = projectList(resolve(v['tile-list']!), deps);
      deps.say(renderProjection(list, sha, p, null).trimEnd());
      if (p.over) {
        deps.say('stopped before any call: the plan total would pass the ceiling');
        return EXIT.ceiling;
      }
      const js = await import('./judge-session.ts');
      const jdeps = js.productionDeps();
      process.umask(0o077);
      if (!js.disableOwnCoreDumps(jdeps)) jdeps.say('could not set this process\'s core-file limit to 0; no key will be resolved');
      js.installSignalHandlers();
      const R = (rel: string): string => join(deps.repoRoot, rel);
      const args = ['--tiles', resolve(v['tile-list']!), '--gate', resolve(v.gate!), '--overlay', R(OVERLAY_REL), '--set', R(SET_REL), '--personas', PERSONA_RELS.map(R).join(','),
        '--simman', resolve(v.simman!), '--rubric', R(RUBRIC_REL), '--provider', readJudgeSettings(R(SETTINGS_REL)).judge.provider, '--key-ref', v['key-ref']!,
        '--story', STORY, '--session', v.session!, '--out', resolve(v.out!),
        ...(v.resume ? ['--resume', resolve(v.resume)] : []), ...(v['rejudge-reason'] ? ['--rejudge-reason', v['rejudge-reason']] : [])];
      const res = await js.runJudgeSession(js.parseJudgeArgs(args), jdeps);
      deps.say(`tile session: exit ${res.code}${res.sessionDir ? `, ${res.sessionDir}` : ''}`);
      if (res.code !== EXIT.ok || res.sessionDir === null) return res.code;
      const { recalMain } = await import('./calibration-table.ts');
      const recal = recalMain(res.sessionDir, {});
      deps.say(`drift guard: calibration-table.ts --recal exit ${recal}${recal === 0 ? '' : ' (the session\'s findings are not to be reported as the calibrated judge\'s)'}`);
      return recal === 0 ? EXIT.ok : EXIT_RECAL;
    }
    if (cmd === 'report') {
      need('session', 'tile-list', 'prep', 'docs', 'date');
      const w = writeReport({ session: v.session!, tileList: v['tile-list']!, fullList: v['full-list'] ?? null, prep: v.prep!, docs: v.docs!, date: v.date! }, deps);
      deps.say(`wrote ${w.record}, ${w.findings}, ${w.report}`);
      return EXIT.ok;
    }
    throw new Refusal('usage', USAGE, EXIT.usage);
  } catch (e) {
    if (e instanceof Refusal) {
      deps.say(`flayr-judge: ${e.message}`);
      return e.code;
    }
    deps.say(`flayr-judge: failed: ${(e as Error).message}`);
    return EXIT.failed;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, () => { process.exitCode = EXIT.failed; });
}
