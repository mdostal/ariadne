// The flayr judging run of plan ui-quality-passes (story flayr-judge-once, planner decision 30): the projection and its
// options, the owner-gate record, the session over the tile mode of judge-session.ts, the flayr judging record, the
// flayr findings file and the report. Findings go to docs/runs/ under the flayr name, never to
// docs/ui-quality/findings.json or any Ariadne scorecard.
//
//   flayr-judge.ts project --tile-list <tile-list.json>
//       Prints the projection, the stop rules and the most the session may spend beyond the projection, and the ledger's
//       current total. Exit 0 when the plan total stays within the ceiling and the reservation fits the headroom; 5
//       (with the options) when it would pass the ceiling; 13 when the reservation does not fit. The reservation is
//       images x 1.5 x the measured cost per image (story ledger-reservation-rule, planner decision 32), which at the
//       committed settings always lies under the projection, so 5 comes first.
//   flayr-judge.ts select --tile-list <tile-list.json> --option <id>
//       Writes tile-list.<option>.json beside it: the tiles the owner's option keeps (first-tile, one-state-per-route,
//       members=<a,b>, joined with +). Fewer asks is a settings change (judge-settings.yaml), not a selection.
//   flayr-judge.ts gate --tile-list <file> --owner <name> --said-at <date> --wording <the owner's words> --option <id>
//       --recorded-by <name> --out <owner-gate.json>
//       Writes the owner-gate record (decision 30: no tile is sent before the owner's yes in so many words) as a new file
//       of this checkout, outside docs/ui-quality; it is committed before the session, which reads only a committed,
//       unchanged gate. It records the tile list's and the overlay's SHA-256, the projection, the reservation, the failure
//       allowance and the most beyond the projection. Refused over the ceiling (5) and when the reservation does not fit (13).
//   flayr-judge.ts session --tile-list <file> --triage <triage.json> [--gate <file>] --simman <worktree> --key-ref <entry> --session <name>
//       --out <folder> [--resume <session folder> [--rejudge-reason <text>]]
//       Prints the projection first, stops over the ceiling (5) or when the reservation does not fit (13), then runs the
//       tile mode of judge-session.ts with the committed rubric, overlay, calibration set and personas, and then
//       calibration-table.ts --recal on the session folder (the drift guard; it must exit 0). The story runs once: the
//       spend ledger refuses a fresh session while it holds any line of the story (R2-M1); only the run the ledger
//       names as the latest resumes; tiles paid for and not judged are judged again only with --rejudge-reason. While
//       one is left without a report the run exits 4, names it and publishes nothing.
//   flayr-judge.ts settle-dead --session <session folder>
//       For a run that died without settling (SIGKILL, out of memory, a reboot: progress.json and no session.json):
//       settles its open reservation from the folder (each invocation started at its report's measured usage, or at its
//       worst case), so the headroom is not held for good; it can then be resumed. Refused while the run or its judge
//       child lives (R2-m1, R2-m2).
//   flayr-judge.ts recover --run <run folder>
//       For a session that died while it published judged.json (the run folder holds judged.pending.json): finishes the
//       publication from its record, or undoes one that was never decided (judged-publish.ts). Spends nothing.
//   flayr-judge.ts publish --session <session folder>
//       For a tile session that holds a report of every image and never published (it died around its settlement, or
//       its publication failed): builds and publishes judged.json from its kept reports, after the same calibration check.
//       No key, no call, no reservation, no ledger line.
//   flayr-judge.ts report --session <final session folder> --tile-list <file> [--full-list <file>] --prep <file>
//       --docs <folder> --date <YYYY-MM-DD>
//       Writes <date>-<story>.record.json, .findings.json and .md under --docs (the story: flayr-full, decision 32).
//
// The projection (the story's criterion 3): tiles x asks x the measured cost per ask (judge-settings.yaml
// cost_per_image_usd over its asks), plus the calibration set once at the same rate, plus the failure allowance at the
// worst case: the invocations that may fail before the re-judge threshold (rejudge_unscored_fraction of the session's
// images, rounded up) each settled at asks x 4 attempts x max_cost_per_call_usd, as the ledger settles a failed
// invocation. It is printed with the ledger's current total, and so is the reservation the session makes up front
// (images x 1.5 x the measured cost per image, as every judge mode reserves) and whether that fits the headroom.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { canonicalJson } from '../../src/config.ts';
import { checkQuoted, FindingError } from './findings.ts';
import { recoverJudgedPublication } from './judged-publish.ts';
import {
  checkCommittedOverlay, checkGateShape, checkRuns, realBeyond, refuseParentComponent, selectTiles, writeTileList, FLAYR_STORY, FLAYR_TARGET, gateFigures, OVERLAY_REL, readOverlay, readTileList, routePath, rubricCriteria, TILE_ROOT,
  TILE_STORIES, tileStops, type Overlay, type OwnerGate, type Tile, type TileList,
} from './flayr-tiles.ts';
import { assertNoSecrets, parseTriageFile, TriageError, TriageSecError, type TriageFile } from '../../src/quality/triage.ts';
import { EXIT, Refusal, sha256 } from './instance.ts';
import {
  ATTEMPTS, CALIBRATION_SET_RATE_USD, ledgerSum, PRODUCTION as LEDGER_PRODUCTION, readLimits, REPO_ROOT, SIZE_RATES_USD, sizeRateUsd, STORY_STOP_LINES_USD,
  type LedgerPaths, type Limits,
} from './ledger.ts';
import { loadSet } from './make-calibration.ts';
import { escapeInline, readJudgeSettings, SETTINGS_REL, type JudgeSettings } from './scorecard.ts';

/** The story label of the one flayr run (flayr-full since planner decision 32, ruling 6). */
export const STORY = FLAYR_STORY;
/** session: the tile session ended but calibration-table.ts --recal on its folder did not exit 0 (the drift guard). */
export const EXIT_RECAL = 12;
/** project, gate, session: the worst-case reservation does not fit the headroom (review m1; checkpoint C2). */
export const EXIT_RESERVATION = 13;
export const SET_REL = 'scenarios/ui-quality/calibration/set.yaml';
export const RUBRIC_REL = 'scenarios/ui-quality/rubric.yaml';
export const PERSONA_RELS = ['scenarios/ui-quality/personas/desktop-operator.yaml', 'scenarios/ui-quality/personas/phone-check-in.yaml'];
/** Where an Ariadne record lives; the flayr outputs never resolve to one of these. */
export const ARIADNE_ONLY = ['docs/ui-quality/findings.json', 'docs/ui-quality'];

export interface FlayrDeps { repoRoot: string; ledger: LedgerPaths; now: () => Date; say: (line: string) => void; /** Where session folders lie (publish); the runner's own when unset. */ scratchRoot?: string }
export const productionFlayrDeps = (): FlayrDeps => ({
  repoRoot: REPO_ROOT, ledger: LEDGER_PRODUCTION, now: () => new Date(), say: (l) => process.stdout.write(`${l}\n`),
});

const round2 = (n: number): number => Math.round(n * 100) / 100;
const usd = (n: number): string => n.toFixed(2);

// ------------------------------------------------------------------------------------------ the projection

export interface Rates {
  asks: number; perAsk: number; setImages: number; rejudgeFraction: number; costPerImage: number; maxCostPerCall: number; worstPerImage: (asks: number) => number;
}
/** The rates the projection uses, from judge-settings.yaml, spend-limits.json and set.yaml. */
export function rates(settings: JudgeSettings, limits: Limits, setImages: number): Rates {
  if (settings.cost_per_image_usd === null || !(settings.cost_per_image_usd > 0)) {
    throw new Refusal('no-measured-cost', `${SETTINGS_REL} records no measured cost_per_image_usd (calibration-run measures it)`);
  }
  return {
    asks: settings.asks, perAsk: settings.cost_per_image_usd / settings.asks, setImages, rejudgeFraction: settings.rejudge_unscored_fraction,
    costPerImage: settings.cost_per_image_usd, maxCostPerCall: limits.max_cost_per_call_usd,
    worstPerImage: (asks) => asks * ATTEMPTS * limits.max_cost_per_call_usd,
  };
}

export interface Projection {
  tiles: number; asks: number; tiles_usd: number; set_images: number; set_usd: number; allowance_images: number; allowance_usd: number;
  session_usd: number; ledger_usd: number; plan_usd: number; ceiling_usd: number; over: boolean;
  reservation_usd: number; reservation_fits: boolean; headroom_usd: number;
  /** [review M4] The most the chain may spend beyond session_usd (one invocation's worst case), and that bound. */
  max_beyond_usd: number; bound_usd: number;
}
/**
 * One projection (see the header): `tiles` judged at `asks`, the set once, the failure allowance, against the ledger.
 * The figures a gate binds are flayr-tiles.ts gateFigures', which the tile session recomputes.
 */
export function project(tiles: number, asks: number, r: Rates, ledger: number, limits: Limits): Projection {
  const f = gateFigures({ cost_per_image_usd: r.costPerImage, asks: r.asks, rejudge_unscored_fraction: r.rejudgeFraction }, limits.max_cost_per_call_usd, r.setImages, tiles, asks);
  const tilesUsd = tiles * f.per_image_usd;
  const setUsd = r.setImages * f.per_image_usd;
  const allowanceUsd = f.failure_allowance_images * f.worst_per_image_usd;
  const session = f.projection_usd;
  return {
    tiles, asks, tiles_usd: round2(tilesUsd), set_images: r.setImages, set_usd: round2(setUsd), allowance_images: f.failure_allowance_images, allowance_usd: round2(allowanceUsd),
    session_usd: session, ledger_usd: ledger, plan_usd: round2(ledger + session), ceiling_usd: limits.ceiling_usd, over: ledger + session > limits.ceiling_usd,
    reservation_usd: f.reservation_usd, reservation_fits: ledger + f.reservation_usd <= limits.ceiling_usd, headroom_usd: round2(limits.ceiling_usd - ledger),
    max_beyond_usd: f.max_beyond_projection_usd, bound_usd: round2(session + f.max_beyond_projection_usd),
  };
}

/** [review m1] Why no yes can be recorded and no session started for a list whose reservation does not fit, in words an operator can act on. */
export const reservationWords = (p: Projection): string =>
  `the session must reserve up front images x 1.5 x the measured cost per image (planner decision 32), USD ${usd(p.reservation_usd)}, and the ledger at USD ${p.ledger_usd.toFixed(6)} leaves only USD ${usd(p.headroom_usd)} under the USD ${p.ceiling_usd} ceiling. `
  + 'Choose a smaller option (the table below) or ask the owner';

// ------------------------------------------------------------------------------------------ options

export { selectTiles, realBeyond } from './flayr-tiles.ts';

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
    `  session (the projection):    USD ${usd(p.session_usd)}; plan total after it USD ${usd(p.plan_usd)}: ${p.over ? 'OVER the ceiling' : 'within the ceiling'}`,
    `  stop rules: the session stops, resumably, when ${p.allowance_images} invocations of the chain have failed (the allowance above) or 3 fail in a row, and never starts an invocation that could take the chain past USD ${usd(p.bound_usd)}`,
    `  the owner agrees to at most USD ${usd(p.max_beyond_usd)} beyond the projection (one invocation's worst case): USD ${usd(p.bound_usd)} in all`,
    `  reservation (images x 1.5 x the measured cost per image, up front; the session stops itself at it): USD ${usd(p.reservation_usd)}: ${p.reservation_fits ? 'fits the headroom' : `does NOT fit: ${reservationWords(p)}`}`,
  ];
  if (rows !== null) {
    lines.push('', 'options (tiles, cost of the session, plan total after it, within USD 100, reservation fits):',
      '| option | what | tiles | asks | session USD | plan USD | within | reservation fits |', '|---|---|---|---|---|---|---|---|');
    for (const o of rows) lines.push(`| ${o.option} | ${o.what} | ${o.tiles} | ${o.asks} | ${usd(o.p.session_usd)} | ${usd(o.p.plan_usd)} | ${o.p.over ? 'no' : 'yes'} | ${o.p.reservation_fits ? 'yes' : 'no'} |`);
  }
  return `${lines.join('\n')}\n`;
}

export { CALIBRATION_SET_RATE_USD, SIZE_RATES_USD, sizeRateUsd, STORY_STOP_LINES_USD };

export interface TriageMemberProjection {
  label: string;
  size: string;
  width: number;
  height: number;
  states_judged: number;
  states_not_judged: number;
  images: number;
  rate_usd: number;
  projected_usd: number;
}

export interface TriageProjection {
  triage_sha256: string;
  form: TriageFile['form'];
  story: string;
  stop_line_usd: number | null;
  asks: number;
  members: TriageMemberProjection[];
  images: number;
  images_usd: number;
  set_images: number;
  set_rate_usd: number;
  set_usd: number;
  expected_usd: number;
  over_stop_line: boolean;
  allowance_images: number;
  allowance_usd: number;
  session_with_allowance_usd: number;
  reservation_usd: number;
  reservation_fits: boolean;
  ledger_usd: number;
  plan_usd: number;
  ceiling_usd: number;
  headroom_usd: number;
  over_ceiling: boolean;
}

/** Projects a Q4 triage.json (crawl or capture-index form) at calibration.md 10.1 rates and decision 32 stop lines. Makes no call. */
export function projectTriage(
  triage: TriageFile,
  triageSha: string,
  story: string,
  asks: number,
  r: Rates,
  ledger: number,
  limits: Limits,
): TriageProjection {
  const scale = asks / 5;
  const members: TriageMemberProjection[] = [];
  if (triage.form === 'crawl') {
    for (const m of triage.members) {
      const images = m.judged.reduce((acc, j) => acc + j.tiles.length, 0);
      const rate = sizeRateUsd(m.member.name, m.member.width);
      const cost = images * rate * scale;
      members.push({
        label: `${m.run} (${m.member.name})`,
        size: m.member.name,
        width: m.member.width,
        height: m.member.height,
        states_judged: m.judged.length,
        states_not_judged: m.not_judged.length,
        images,
        rate_usd: rate,
        projected_usd: round2(cost),
      });
    }
  } else {
    for (const m of triage.members) {
      const images = m.judged.reduce((acc, j) => acc + Math.max(1, j.tiles.length), 0);
      const rate = sizeRateUsd(m.member.name, m.member.width);
      const cost = images * rate * scale;
      members.push({
        label: `${m.member.name} (${m.member.width}x${m.member.height})`,
        size: m.member.name,
        width: m.member.width,
        height: m.member.height,
        states_judged: m.judged.length,
        states_not_judged: m.not_judged.length,
        images,
        rate_usd: rate,
        projected_usd: round2(cost),
      });
    }
  }
  const images = members.reduce((a, m) => a + m.images, 0);
  const rawImagesUsd = members.reduce((a, m) => a + m.images * m.rate_usd * scale, 0);
  const setImages = r.setImages;
  const setRate = CALIBRATION_SET_RATE_USD;
  const rawSetUsd = setImages * setRate * scale;
  const expectedUsd = round2(rawImagesUsd + rawSetUsd);
  const f = gateFigures(
    { cost_per_image_usd: r.costPerImage, asks: r.asks, rejudge_unscored_fraction: r.rejudgeFraction },
    limits.max_cost_per_call_usd,
    setImages,
    images,
    asks,
  );
  const allowanceUsd = round2(f.failure_allowance_images * f.worst_per_image_usd);
  const withAllowance = round2(expectedUsd + allowanceUsd);
  const stopLine = Object.hasOwn(STORY_STOP_LINES_USD, story) ? STORY_STOP_LINES_USD[story]! : null;
  const planUsd = round2(ledger + withAllowance);
  return {
    triage_sha256: triageSha,
    form: triage.form,
    story,
    stop_line_usd: stopLine,
    asks,
    members,
    images,
    images_usd: round2(rawImagesUsd),
    set_images: setImages,
    set_rate_usd: setRate,
    set_usd: round2(rawSetUsd),
    expected_usd: expectedUsd,
    over_stop_line: stopLine !== null && expectedUsd > stopLine + 1e-9,
    allowance_images: f.failure_allowance_images,
    allowance_usd: allowanceUsd,
    session_with_allowance_usd: withAllowance,
    reservation_usd: f.reservation_usd,
    reservation_fits: ledger + f.reservation_usd <= limits.ceiling_usd + 1e-9,
    ledger_usd: ledger,
    plan_usd: planUsd,
    ceiling_usd: limits.ceiling_usd,
    headroom_usd: round2(limits.ceiling_usd - ledger),
    over_ceiling: ledger + withAllowance > limits.ceiling_usd + 1e-9,
  };
}

export function renderTriageProjection(tp: TriageProjection): string {
  const lines = [
    `triage projection for ${tp.story} (${tp.form}, triage ${tp.triage_sha256.slice(0, 12)}, asks ${tp.asks}; no model call):`,
    '  member / size | viewport | judged | not_judged | images | rate (5 asks) | projected USD',
  ];
  for (const m of tp.members) {
    lines.push(`  ${m.label} | ${m.width}x${m.height} | ${m.states_judged} | ${m.states_not_judged} | ${m.images} | USD ${m.rate_usd.toFixed(4)} | USD ${usd(m.projected_usd)}`);
  }
  lines.push(
    `  triaged images total:        ${tp.images} images (asks ${tp.asks} / 5) = USD ${usd(tp.images_usd)}`,
    `  calibration set once:        ${tp.set_images} images x USD ${tp.set_rate_usd.toFixed(6)} = USD ${usd(tp.set_usd)}`,
    `  projected session (expected):USD ${usd(tp.expected_usd)}${tp.stop_line_usd === null ? '' : ` (decision 32 stop line USD ${usd(tp.stop_line_usd)}: ${tp.over_stop_line ? 'OVER stop line' : 'within stop line'})`}`,
    `  failure allowance:           ${tp.allowance_images} images at worst case = USD ${usd(tp.allowance_usd)} (session with allowance USD ${usd(tp.session_with_allowance_usd)})`,
    `  reservation (images x 1.5 x measured): USD ${usd(tp.reservation_usd)} (${tp.images + tp.set_images} images total): ${tp.reservation_fits ? 'fits headroom' : 'DOES NOT FIT headroom'}`,
    `  ledger total now:            USD ${tp.ledger_usd.toFixed(6)} (ceiling USD ${tp.ceiling_usd}, headroom USD ${usd(tp.headroom_usd)}; plan total after allowance USD ${usd(tp.plan_usd)})`,
  );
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
/**
 * The owner-gate record for a tile list (decision 30), binding the list, the committed and confirmed overlay, the
 * projection, the reservation and the stop figures. Refused when the projection passes the ceiling or the reservation
 * does not fit (review m1): a yes is never recorded for a session that cannot start.
 */
export function makeGate(file: string, g: GateInput, deps: FlayrDeps): OwnerGate {
  const { list, sha, p } = projectList(file, deps);
  if (p.over) throw new Refusal('over-ceiling', `the projection takes the plan total to USD ${usd(p.plan_usd)}, over USD ${p.ceiling_usd}: no yes can be recorded for it`, EXIT.ceiling);
  if (!p.reservation_fits) throw new Refusal('reservation-does-not-fit', `no yes can be recorded for this list: ${reservationWords(p)}`, EXIT_RESERVATION);
  const chosen = list.selected?.option ?? 'all';
  if (g.option !== chosen) throw new Refusal('gate-other-option', `the tile list is option ${chosen}; the gate names ${g.option}`);
  const { sha256: overlaySha } = checkCommittedOverlay(deps.repoRoot, join(deps.repoRoot, OVERLAY_REL), rubricCriteria(join(deps.repoRoot, RUBRIC_REL)));
  return checkGateShape({
    schema: 1, kind: 'flayr-owner-gate', owner: g.owner, said_at: g.saidAt, wording: g.wording, option: g.option, tile_list_sha256: sha,
    tiles: list.tiles.length, overlay_sha256: overlaySha, projection_usd: p.session_usd, reservation_usd: p.reservation_usd,
    failure_allowance_images: p.allowance_images, max_beyond_projection_usd: p.max_beyond_usd, recorded_by: g.recordedBy, recorded_at: deps.now().toISOString(),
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
 * [target, source, view, page_state, size, condition, criterion, build_sha, image_sha256] with the route's path (no query) as view, the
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
      target: 'flayr' as const, source: 'judge' as const, member: tile.member, route: routePath(tile.route), state_id: tile.state_id, tile_id: tile.id,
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
  session_id?: string; story?: string; mode?: string; kind?: string; exit?: number; reports?: string[]; report_sha256?: Record<string, string>; reported_model?: string | null;
  simman_sha?: string; settled?: { usd?: number }; settings_source?: { sha256?: string }; rubric_hash?: string; invocations?: { label?: string; applied?: string }[];
  tiles?: { list_sha256?: string; gate?: OwnerGate; gate_sha256?: string; overlay_sha256?: string; flayr_rubric_hash?: string; resumed_from?: string | null; rejudge?: { reason: string; labels: string[]; usd?: number } | null; left_failed?: string[]; failed_total?: number };
  stopped?: unknown; interrupted?: unknown; drift_precheck?: unknown;
}
/** A run's record: its session.json, or for a run that died, its progress journal with what settle-dead settled. */
function readDoc(dir: string): SessionDoc {
  if (existsSync(join(dir, 'session.json'))) return JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')) as SessionDoc;
  const j = JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')) as SessionDoc & { running?: { usd?: number } };
  let usdSettled = j.running?.usd;
  try {
    usdSettled = (JSON.parse(readFileSync(join(dir, 'settled-from-journal.json'), 'utf8')) as { usd?: number }).usd ?? usdSettled;
  } catch {
    // not settled from the journal: the journal's running total is what was charged
  }
  return { ...j, settled: { usd: usdSettled }, exit: undefined, stopped: 'killed: no session.json (read from its progress journal)' };
}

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
  // [review n4] Compared after links: a link into docs/ui-quality is refused as the folder itself is.
  const realDocs = realBeyond(docs);
  for (const a of ARIADNE_ONLY) {
    const ariadne = realBeyond(join(deps.repoRoot, a));
    if (realDocs === ariadne || realDocs.startsWith(`${ariadne}${sep}`)) throw new Refusal('ariadne-record', `--docs must not be ${a}: flayr findings stay apart from Ariadne's`, EXIT.usage);
  }
  const { list, sha256: listSha } = readTileList(i.tileList);
  const full = i.fullList ? readTileList(i.fullList) : null;
  const chain = sessionChain(resolve(i.session));
  const last = chain[chain.length - 1]!;
  const doc = last.doc;
  if (chain.some(({ doc: part }) => part.tiles?.list_sha256 !== listSha)) throw new Refusal('other-list', 'the session chain judged another tile list');
  if (full && full.sha256 !== (list.selected?.from_sha256 ?? listSha)) throw new Refusal('other-list', 'the full list does not match the session selection');
  const allowedStory = (story?: string) => story === undefined || story === STORY || story === 'flayr-judge-once';
  if (chain.some(({ doc: part }) => !allowedStory(part.story)) || (list.eligibility ?? 'signed-in') !== 'signed-in' ||
      (list.target ?? FLAYR_TARGET) !== FLAYR_TARGET || !list.pin ||
      list.runs.some((r) => (r.target ?? FLAYR_TARGET) !== FLAYR_TARGET || (r.eligibility ?? 'signed-in') !== 'signed-in')) {
    throw new Refusal('wrong-target', 'flayr reporting requires a signed-in flayr session and tile list');
  }
  const verifiedRuns = checkRuns(list.runs.map((r) => r.dir), { repoRoot: deps.repoRoot, requireCommittedPublicTargets: true });
  if (verifiedRuns.some((r, i) => r.target !== FLAYR_TARGET || r.eligibility !== 'signed-in' ||
      r.pin?.deploymentId !== list.pin?.deploymentId || r.pin?.commit !== list.pin?.commit ||
      r.snapshot_id !== list.runs[i]!.snapshot_id || r.member !== list.runs[i]!.member)) {
    throw new Refusal('wrong-target', 'the run evidence does not match this pinned flayr list');
  }
  const recalPath = join(last.dir, 'recal.json');
  const recal = existsSync(recalPath) ? JSON.parse(readFileSync(recalPath, 'utf8')) as { status_changes: number; inside_tolerance: boolean; bar_holds: boolean; max_status_changes: number } : null;
  const prep = readFileSync(i.prep, 'utf8').trim();
  const overlayFile = join(deps.repoRoot, OVERLAY_REL);
  const overlayDigest = sha256(readFileSync(overlayFile));
  if (chain.some(({ doc: part }) => part.tiles?.overlay_sha256 !== overlayDigest)) throw new Refusal('overlay-changed', `${OVERLAY_REL} is not the overlay the session judged with`);
  const rubricFile = join(deps.repoRoot, RUBRIC_REL);
  const criteria = rubricCriteria(rubricFile);
  const overlay = readOverlay(overlayFile, criteria);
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
    findings.push(...tileFindings(t, c4, list.root, list.pin?.commit ?? 'none'));
  }
  for (const [label, c4] of byLabel) if (label.startsWith('judge-cal-') && c4.model?.reported) models.add(c4.model.reported);
  const spend = chain.map((c) => ({ session_id: c.doc.session_id ?? null, dir: c.dir, usd: c.doc.settled?.usd ?? null, rejudge: c.doc.tiles?.rejudge ?? null, exit: c.doc.exit ?? null, stop_rule: (c.doc as { stop_rule?: string }).stop_rule ?? null }));
  const total = spend.reduce((a, s) => a + (s.usd ?? 0), 0);
  // [owner, 2026-12-02] A re-judge's spend is reported apart: the invocations judged again under a recorded reason.
  const rejudgeUsd = spend.reduce((a, s) => a + (s.rejudge?.usd ?? 0), 0);
  const rejudges = spend.filter((s) => s.rejudge !== null).map((s) => ({ session_id: s.session_id, reason: s.rejudge!.reason, labels: s.rejudge!.labels, usd: s.rejudge!.usd ?? 0 }));
  // [decision 31, review n5] States per route path (query text dropped), by member.
  const perPath = new Map<string, Map<string, number>>();
  for (const st of [...new Map([...list.tiles.map((t) => [`${t.member}\u0000${t.state_id}`, t] as const)]).values(), ...list.unjudged]) {
    const m = perPath.get(routePath(st.route)) ?? new Map<string, number>();
    m.set(st.member, (m.get(st.member) ?? 0) + 1);
    perPath.set(routePath(st.route), m);
  }
  const stops = tileStops(rubricFile, overlay);
  const asked = [...new Set(Object.values(overlay.applicability).flat())];
  const notAsked = criteria.filter((c) => !asked.includes(c)).map((c) => ({ criterion: c, why: NOT_JUDGED_WHY[c] ?? 'not in the overlay\'s applicability' }));
  const firstOnly = asked.filter((c) => stops.get(c) === 'first');
  let ledgerAfter: number | null = null;
  try {
    ledgerAfter = ledgerSum(deps.ledger);
  } catch {
    ledgerAfter = null;
  }
  const notSelected = full ? full.list.tiles.filter((t) => !list.tiles.some((x) => x.id === t.id)) : [];
  const dropped = droppedStrips(full ? full.list.tiles : list.tiles);
  const stem = `${i.date}-${STORY}`;
  const findingsFile = join(docs, `${stem}.findings.json`);
  const recordFile = join(docs, `${stem}.record.json`);
  const reportFile = join(docs, `${stem}.md`);
  const record: Record<string, unknown> = {
    schema: 1, kind: 'flayr-judging-record', story: STORY, target: FLAYR_TARGET, made_at: deps.now().toISOString(),
    pin: list.pin ? { ...list.pin } : null, members: list.runs.map((r) => ({ member: r.member, snapshot_id: r.snapshot_id, run: r.dir, viewport: r.viewport, states: r.states, with_image: r.with_image, unjudged: r.unjudged, run_files_sha256: r.files_sha256, unchanged: r.unchanged })),
    tile_list: { file: realpathSync(i.tileList), sha256: listSha, cap: list.cap, min_last_fraction: list.min_last_fraction, option: list.selected?.option ?? 'all', from_sha256: list.selected?.from_sha256 ?? null, tiles: list.tiles.length },
    gate: doc.tiles?.gate ?? null, gate_sha256: doc.tiles?.gate_sha256 ?? null,
    judge: { reported_models: [...models].sort(), simman_sha: doc.simman_sha ?? null, prompt_hashes: [...prompts].sort(), rubric_hash: doc.rubric_hash ?? null, flayr_rubric_hash: doc.tiles?.flayr_rubric_hash ?? null, settings_sha256: doc.settings_source?.sha256 ?? null, overlay_sha256: doc.tiles?.overlay_sha256 ?? null },
    drift_guard: recal === null ? { recal: 'missing' } : { recal_exit: !recal.inside_tolerance ? 5 : !recal.bar_holds ? 6 : 0, status_changes: recal.status_changes, max_status_changes: recal.max_status_changes, inside_tolerance: recal.inside_tolerance, bar_holds: recal.bar_holds },
    metric: { name: 'ui_quality.flayr.images_judged', judged, listed: list.tiles.length, ratio: list.tiles.length ? Number((judged / list.tiles.length).toFixed(4)) : 0 },
    counts: { findings: findings.length, unscored_cells: unscored.length, tiles_not_judged: notJudged.length, states_unjudged: list.unjudged.length, tiles_not_selected: notSelected.length },
    states_per_path: Object.fromEntries([...perPath.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, m]) => [k, Object.fromEntries(m)])),
    criteria: { asked, first_tile_only: firstOnly, not_judged: notAsked },
    tiling_uncovered: dropped,
    spend: { sessions: spend, total_usd: Number(total.toFixed(6)), rejudge_usd: Number(rejudgeUsd.toFixed(6)), rejudges, ledger_total_after: ledgerAfter },
    findings_file: findingsFile, report_file: reportFile,
  };
  const outputs: [string, string][] = [
    [findingsFile, `${JSON.stringify({ schema: 1, target: FLAYR_TARGET, findings }, null, 2)}\n`],
    [recordFile, `${JSON.stringify(record, null, 2)}\n`],
    [reportFile, renderReport({ record, list, findings, unscored, notJudged, notSelected, dropped, prep, models: [...models], recal })],
  ];
  // [SEC, review 2, finding 4] A session that Q3 refused still keeps its reports, and the report reads them: everything
  // rendered, and the text as it was before Markdown escaping, passes the same scan before any file or folder is made.
  const scanned: [string, string][] = [...outputs.map(([f, text]): [string, string] => [basename(f), text]), ['the prep note', prep]];
  try {
    for (const [what, text] of scanned) for (const run of verifiedRuns) assertNoSecrets(text, run.sign_in_address, what);
  } catch (e) {
    if (e instanceof TriageSecError) throw new Refusal('sec-refused', e.message);
    throw e;
  }
  mkdirSync(docs, { recursive: true });
  for (const [file, text] of outputs) writeFileSync(file, text, { flag: 'wx' });
  return { record: recordFile, findings: findingsFile, report: reportFile, recordDoc: record };
}

const code = (s: string): string => `\`${s.replace(/`/g, '')}\``;

/** One state's page px that no tile covers, and why. */
export interface DroppedStrip { member: string; state_id: string; route: string; px: number; listed: number; tiles_in_state: number; why: 'cap' | 'remainder' }

/**
 * [review round 2, n3] Per state, the page px below its last tile in the full list that no tile covers. A state whose
 * tiles were cut by the cap (fewer listed than it gives) is `cap`; a state whose every tile is listed but whose last
 * part is under min_last_fraction of a viewport is `remainder`. Tiles left out by the owner's option are counted apart.
 */
export function droppedStrips(tiles: readonly Tile[]): DroppedStrip[] {
  const by = new Map<string, Tile[]>();
  for (const t of tiles) {
    const k = `${t.member}\u0000${t.state_id}`;
    by.set(k, [...(by.get(k) ?? []), t]);
  }
  const out: DroppedStrip[] = [];
  for (const ts of by.values()) {
    const t = ts[0]!;
    if (t.uncovered_below_px <= 0) continue;
    out.push({ member: t.member, state_id: t.state_id, route: routePath(t.route), px: t.uncovered_below_px, listed: ts.length, tiles_in_state: t.tiles_in_state, why: ts.length < t.tiles_in_state ? 'cap' : 'remainder' });
  }
  return out.sort((a, b) => a.member.localeCompare(b.member) || a.state_id.localeCompare(b.state_id));
}

/** Why a criterion of rubric.yaml is not asked of flayr tiles (decision 31 and the overlay draft's reasons). */
export const NOT_JUDGED_WHY: Readonly<Record<string, string>> = {
  clarity: 'no calibrated catch or false-alarm rate (no seeded kind in the calibration set)',
  findability: 'judged against a task per screen; one view id for every flayr route gives no task, and the model would be choosing it',
  'touch-comfort': 'not calibrated on phone or tablet images (no clean touch-screen image in the set); small targets are measured, not judged (decision 31)',
  'feedback-recovery': 'needs a before and after pair; stored crawl states are single screens',
};

/** The report (Markdown). Finding text and region are quoted data: escaped, one line each, in block quotes. Routes are paths only. */
export function renderReport(o: {
  record: Record<string, unknown>; list: TileList; findings: FlayrFinding[]; unscored: { tile: string; criterion: string }[]; notJudged: Tile[]; notSelected: Tile[]; dropped?: DroppedStrip[];
  prep: string; models: string[]; recal: { status_changes: number; inside_tolerance: boolean; bar_holds: boolean } | null;
}): string {
  const r = o.record as {
    pin: TileList['pin']; spend: { total_usd: number; rejudge_usd: number; rejudges: { session_id: string | null; reason: string; labels: string[]; usd: number }[]; ledger_total_after: number | null };
    judge: Record<string, unknown>; gate: OwnerGate | null; metric: { judged: number; listed: number; ratio: number }; tile_list: { option: string; cap: number; min_last_fraction: number };
    states_per_path: Record<string, Record<string, number>>; criteria: { asked: string[]; first_tile_only: string[]; not_judged: { criterion: string; why: string }[] };
  };
  const L: string[] = [];
  L.push(`# flayr judged once: the signed-in crawl of the pinned preview`, '');
  L.push('## What this judge can and cannot tell', '');
  L.push('The calibrated judge is a **detector of gross defects**: content cut off, overlapping controls, sideways overflow, chrome',
    'filling the first screen. Its scores are nearly binary. It is **not a grader of moderate quality**: a screen with no finding',
    'here is not thereby good, and two screens with different scores are not ranked by them. Routes are not ranked by score in',
    'this report. Findings below are the ones a majority of its five asks agreed on (counted findings) at blocker or major.', '',
    'It was **calibrated with Ariadne\'s own personas and views** (desktop-operator and phone-check-in on Ariadne\'s screens), not',
    'with flayr\'s: the calibration covers the model, the settings and rubric.yaml\'s criteria, not the flayr personas or the',
    'flayr screens judged here (decision 31).', '',
    'Tiles stand for scroll stops and are cut from a full-page image: a sticky header shows once (tile 0), not on every stop.',
    'Tiles are never padded: the last one is cut aligned to the bottom of the page and overlaps the tile before it; a remainder',
    `under ${r.tile_list.min_last_fraction} of a viewport gives no tile. Every tile after the first starts with a row cut by the tile edge, so`,
    `${r.criteria.first_tile_only.map(code).join(' and ') || 'no criterion'} ${r.criteria.first_tile_only.length === 1 ? 'is' : 'are'} asked on tile 0 only. The pin runs on its own backend with seeded sample data,`,
    'so some screens show sample or empty data that a real account would not (see the preparation below).', '');
  L.push('## What was judged', '');
  if (r.pin) L.push(`- Pin: ${code(r.pin.repo)} PR #${r.pin.pr}, branch ${code(r.pin.branch)}, commit ${code(r.pin.commit)}, deployment ${code(r.pin.deploymentId)} (${code(r.pin.environment)}), recorded ${code(r.pin.recordedAt)}, ${code(r.pin.url)}`);
  for (const m of o.list.runs) L.push(`- Member ${code(m.member)} (${m.viewport.width}x${m.viewport.height}): snapshot ${code(m.snapshot_id)}, ${m.states} states, ${m.with_image} with an image cut, ${m.unjudged} unjudged; run folder unchanged: ${m.unchanged ? 'yes' : 'NO'}`);
  L.push(`- Tile list: cap ${r.tile_list.cap} per state, min_last_fraction ${r.tile_list.min_last_fraction}, option ${code(r.tile_list.option)}; ${r.metric.judged} of ${r.metric.listed} tiles judged (ratio ${r.metric.ratio})`);
  L.push(`- Criteria asked: ${r.criteria.asked.map(code).join(', ')}${r.criteria.first_tile_only.length ? ` (on tile 0 only: ${r.criteria.first_tile_only.map(code).join(', ')})` : ''}`);
  if (r.gate) L.push(`- Owner's yes: ${escapeInline(r.gate.owner)}, ${code(r.gate.said_at)}, option ${code(r.gate.option)}: "${escapeInline(r.gate.wording)}"; projection USD ${usd(r.gate.projection_usd)}, at most USD ${usd(r.gate.max_beyond_projection_usd)} beyond it`);
  L.push('', '## Not judged, and why', '');
  L.push(r.criteria.not_judged.length ? r.criteria.not_judged.map((n) => `- ${code(n.criterion)}: ${escapeInline(n.why)}`).join('\n') : 'None.', '');
  L.push('## How the pin\'s backend was prepared', '', o.prep, '');
  L.push('## The judge', '');
  L.push(`- Reported model: ${o.models.length ? o.models.map(code).join(', ') : 'none'}; SimMan ${code(String(r.judge.simman_sha ?? 'unknown'))}; prompt ${((r.judge.prompt_hashes as string[]) ?? []).map((h) => code(h.slice(0, 12))).join(', ') || 'none'}`);
  L.push(`- Settings ${code(String(r.judge.settings_sha256 ?? '').slice(0, 12))}, overlay ${code(String(r.judge.overlay_sha256 ?? '').slice(0, 12))}, flayr rubric ${code(String(r.judge.flayr_rubric_hash ?? '').slice(0, 12))}`);
  L.push(`- Drift guard (calibration-table.ts --recal on the session): ${o.recal === null ? '**missing**' : `${o.recal.status_changes} status changes, ${o.recal.inside_tolerance ? 'inside' : '**outside**'} the tolerance, usable_if ${o.recal.bar_holds ? 'holds' : '**does not hold**'}`}`);
  L.push(`- Spend: USD ${r.spend.total_usd.toFixed(6)} in all; ledger total after: ${r.spend.ledger_total_after === null ? 'not read' : `USD ${r.spend.ledger_total_after.toFixed(6)}`}`);
  L.push(`- Re-judged after a recorded judge failure: ${r.spend.rejudges.length === 0 ? 'none' : `USD ${r.spend.rejudge_usd.toFixed(6)}, apart from the rest`}`);
  for (const j of r.spend.rejudges) L.push(`  - ${code(j.session_id ?? '')}: ${j.labels.length} invocation(s), USD ${j.usd.toFixed(6)}; reason: "${escapeInline(j.reason)}"`);
  L.push('');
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
  L.push('## States per route path', '');
  L.push('Query text is dropped from every route in this report and the findings file; states that share a path are counted together.', '');
  L.push('| path | ' + o.list.runs.map((m) => m.member).join(' | ') + ' |', '|---|' + o.list.runs.map(() => '---|').join(''));
  for (const [path, m] of Object.entries(r.states_per_path)) L.push(`| ${code(path)} | ${o.list.runs.map((x) => m[x.member] ?? 0).join(' | ')} |`);
  L.push('');
  L.push('## Unscored cells', '');
  L.push(o.unscored.length ? o.unscored.map((u) => `- ${code(u.tile)} ${code(u.criterion)}`).join('\n') : 'None.', '');
  L.push('## Tiles listed but not judged (no report kept)', '');
  L.push(o.notJudged.length ? o.notJudged.map((t) => `- ${code(t.id)} (${code(routePath(t.route))})`).join('\n') : 'None.', '');
  L.push('## States not judged', '');
  L.push(o.list.unjudged.length ? o.list.unjudged.map((u) => `- ${code(u.member)} ${code(u.state_id)} ${code(routePath(u.route))}: ${escapeInline(u.note)}`).join('\n') : 'None.', '');
  if (o.notSelected.length) L.push('', `${o.notSelected.length} tiles of the full list were left out by the owner's option ${code(r.tile_list.option)}.`, '');
  const bottom = o.list.tiles.filter((t) => t.aligned === 'bottom');
  const dropped = o.dropped ?? droppedStrips(o.list.tiles);
  const capped = dropped.filter((d) => d.why === 'cap');
  const remainders = dropped.filter((d) => d.why === 'remainder');
  L.push('## Notes from the tiling', '');
  L.push(`- ${bottom.length} tiles are cut aligned to the bottom of their page (the last scroll stop), overlapping the tile before by ${bottom.length ? `${Math.min(...bottom.map((t) => t.overlap_px))} to ${Math.max(...bottom.map((t) => t.overlap_px))}` : 0} px.`);
  L.push(`- ${dropped.length} states have page below their last listed tile that no tile covers: ${capped.length} cut by the cap, ${remainders.length} with a remainder under min_last_fraction.`, '');
  L.push('### Page below the cap (tiles cut by the cap)', '');
  L.push(capped.length ? capped.map((d) => `- ${code(d.member)} ${code(d.state_id)} ${code(d.route)}: ${d.px} px not covered; ${d.listed} of ${d.tiles_in_state} tiles listed`).join('\n') : 'None.', '');
  L.push('### Remainders dropped (under min_last_fraction of a viewport)', '');
  L.push(remainders.length ? remainders.map((d) => `- ${code(d.member)} ${code(d.state_id)} ${code(d.route)}: ${d.px} px dropped strip; all ${d.listed} tiles listed`).join('\n') : 'None.', '');
  return `${L.join('\n')}\n`;
}

// ------------------------------------------------------------------------------------------ CLI

export const USAGE = `usage: flayr-judge.ts project (--tile-list <file> | --triage <triage.json> [--story <label>] [--asks <n>])
       flayr-judge.ts select --tile-list <file> --option <id>
       flayr-judge.ts gate --tile-list <file> --owner <name> --said-at <date> --wording <text> --option <id> --recorded-by <name> --out <file>
       flayr-judge.ts session --tile-list <file> --triage <triage.json> [--gate <file>] --simman <worktree> --key-ref <entry> --session <name> --out <folder> [--resume <folder> [--rejudge-reason <text>]]
       flayr-judge.ts settle-dead --session <folder>
       flayr-judge.ts recover --run <run folder>
       flayr-judge.ts publish --session <folder>
       flayr-judge.ts report --session <folder> --tile-list <file> [--full-list <file>] --prep <file> --docs <folder> --date <YYYY-MM-DD>`;

export async function main(argv: readonly string[], deps: FlayrDeps = productionFlayrDeps()): Promise<number> {
  const [cmd, ...rest] = argv;
  let v: Record<string, string | undefined>;
  try {
    v = parseArgs({
      args: rest, strict: true, allowPositionals: false,
      options: Object.fromEntries(['tile-list', 'triage', 'story', 'asks', 'overlay', 'run', 'option', 'owner', 'said-at', 'wording', 'recorded-by', 'out', 'gate', 'simman', 'key-ref', 'session', 'resume', 'rejudge-reason', 'full-list', 'prep', 'docs', 'date'].map((k) => [k, { type: 'string' as const }])),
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
      if (v.triage) {
        const triagePath = resolve(v.triage);
        let raw: string;
        try {
          raw = readFileSync(triagePath, 'utf8');
        } catch {
          throw new Refusal('bad-triage', `triage file ${triagePath} is missing or unreadable`);
        }
        let parsed: TriageFile;
        try {
          parsed = parseTriageFile(raw);
        } catch (e) {
          throw new Refusal('bad-triage', e instanceof TriageError ? e.message : (e as Error).message);
        }
        const story = v.story ?? (parsed.form === 'capture-index' ? 'baseline-first-grade' : STORY);
        const limits = readLimits(deps.repoRoot);
        const r = rates(readJudgeSettings(join(deps.repoRoot, SETTINGS_REL)), limits, loadSet(join(deps.repoRoot, SET_REL)).entries.length);
        const asks = v.asks === undefined ? r.asks : Number(v.asks);
        if (!Number.isInteger(asks) || asks < 1 || asks > 20) throw new Refusal('usage', '--asks must be an integer 1..20', EXIT.usage);
        const ledger = ledgerSum(deps.ledger);
        const tp = projectTriage(parsed, sha256(raw), story, asks, r, ledger, limits);
        deps.say(renderTriageProjection(tp).trimEnd());
        if (tp.over_ceiling) {
          deps.say(`stopped: the plan total would pass USD ${limits.ceiling_usd}`);
          return EXIT.ceiling;
        }
        if (!tp.reservation_fits) {
          deps.say(`stopped: reservation USD ${usd(tp.reservation_usd)} exceeds headroom USD ${usd(tp.headroom_usd)}`);
          return EXIT_RESERVATION;
        }
        return EXIT.ok;
      }
      need('tile-list');
      const { list, sha, r, ledger, limits, p } = projectList(resolve(v['tile-list']!), deps);
      deps.say(renderProjection(list, sha, p, p.over || !p.reservation_fits ? optionRows(list, r, ledger, limits) : null).trimEnd());
      if (p.over) {
        deps.say(`stopped: the plan total would pass USD ${limits.ceiling_usd}; the owner chooses an option (flayr-judge.ts select) or a different ceiling`);
        return EXIT.ceiling;
      }
      if (!p.reservation_fits) {
        deps.say(`stopped: ${reservationWords(p)}`);
        return EXIT_RESERVATION;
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
      const runs = checkRuns(list.runs.map((r) => r.dir), { repoRoot: deps.repoRoot });
      writeTileList(out, sel, runs.map((r) => r.sign_in_address));
      deps.say(`${out}: ${kept.length} of ${list.tiles.length} tiles (option ${v.option}); sha256 ${sha256(readFileSync(out))}`);
      return EXIT.ok;
    }
    if (cmd === 'gate') {
      need('tile-list', 'owner', 'said-at', 'wording', 'option', 'recorded-by', 'out');
      // [review M1] The gate is a committed file of this checkout (the session checks it is unchanged at HEAD), never in
      // docs/ui-quality, never through a link out of the checkout.
      const out = realBeyond(v.out!);
      const root = realBeyond(deps.repoRoot);
      const ui = realBeyond(join(deps.repoRoot, 'docs', 'ui-quality'));
      if (!out.startsWith(`${root}${sep}`) || out === ui || out.startsWith(`${ui}${sep}`) || out.includes(`${sep}.git${sep}`)) {
        throw new Refusal('usage', `--out must be a new file in this checkout (${deps.repoRoot}), outside docs/ui-quality: the session reads only a committed gate`, EXIT.usage);
      }
      const g = makeGate(resolve(v['tile-list']!), { owner: v.owner!, saidAt: v['said-at']!, wording: v.wording!, option: v.option!, recordedBy: v['recorded-by']! }, deps);
      writeFileSync(out, `${JSON.stringify(g, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      deps.say(`${out}: owner's yes recorded for tile list ${g.tile_list_sha256.slice(0, 12)} (${g.tiles} tiles, projected USD ${usd(g.projection_usd)}, at most USD ${usd(g.max_beyond_projection_usd)} beyond it); commit it before the session, which refuses a gate that is not committed and unchanged`);
      return EXIT.ok;
    }
    if (cmd === 'session') {
      const story = v.story ?? STORY;
      if (!(TILE_STORIES as readonly string[]).includes(story)) {
        throw new Refusal('usage', `session --story must be one of ${TILE_STORIES.join(', ')}`, EXIT.usage);
      }
      if (story === STORY) need('tile-list', 'triage', 'gate', 'simman', 'key-ref', 'session', 'out');
      else need('tile-list', 'triage', 'simman', 'key-ref', 'session', 'out');
      const { list, sha, p } = projectList(resolve(v['tile-list']!), deps);
      // [triage-and-judge review F1] Reject class/story mismatch before invoking judge-session.
      refuseParentComponent(v.out!, '--out');
      const listElig = list.eligibility ?? 'signed-in';
      const expectedStory = listElig === 'signed-in' ? STORY : listElig === 'ariadne-ui' ? 'e2e-self-grade' : 'e2e-public-sample';
      if (story !== expectedStory) {
        throw new Refusal('story-class-mismatch', `tile list eligibility ${listElig} requires --story ${expectedStory}, got ${story}`);
      }
      deps.say(renderProjection(list, sha, p, null).trimEnd());
      if (p.over) {
        deps.say('stopped before any call: the plan total would pass the ceiling');
        return EXIT.ceiling;
      }
      if (!v.resume && !p.reservation_fits) {
        deps.say(`stopped before any call: ${reservationWords(p)}`);
        return EXIT_RESERVATION;
      }
      const js = await import('./judge-session.ts');
      const jdeps = js.productionDeps();
      process.umask(0o077);
      if (!js.disableOwnCoreDumps(jdeps)) jdeps.say('could not set this process\'s core-file limit to 0; no key will be resolved');
      js.installSignalHandlers();
      const R = (rel: string): string => join(deps.repoRoot, rel);
      const overlayArg = v.overlay ? v.overlay.split(',').map((f) => resolve(f)).join(',') : R(OVERLAY_REL);
      const args = ['--tiles', resolve(v['tile-list']!), ...(v.gate ? ['--gate', resolve(v.gate)] : []), '--overlay', overlayArg, '--set', R(SET_REL), '--personas', PERSONA_RELS.map(R).join(','),
        '--simman', resolve(v.simman!), '--rubric', R(RUBRIC_REL), '--provider', readJudgeSettings(R(SETTINGS_REL)).judge.provider, '--key-ref', v['key-ref']!,
        '--story', story, '--session', v.session!, '--out', resolve(v.out!),
        ...(v.triage ? ['--triage', resolve(v.triage)] : []),
        ...(v.resume ? ['--resume', resolve(v.resume)] : []), ...(v['rejudge-reason'] ? ['--rejudge-reason', v['rejudge-reason']] : [])];
      const res = await js.runJudgeSession(js.parseJudgeArgs(args), jdeps);
      deps.say(`tile session: exit ${res.code}${res.sessionDir ? `, ${res.sessionDir}` : ''}`);
      return res.code;
    }
    if (cmd === 'recover') {
      need('run');
      const done = recoverJudgedPublication(resolve(v.run!));
      deps.say(`${resolve(v.run!)}: ${done === 'none' ? 'no unfinished publication of judged.json' : `the unfinished publication was ${done}`}`);
      return EXIT.ok;
    }
    if (cmd === 'publish') {
      need('session');
      const js = await import('./judge-session.ts');
      process.umask(0o077);
      const done = await js.publishCompletedSession(resolve(v.session!), {
        repoRoot: deps.repoRoot, ledger: deps.ledger, scratchRoot: deps.scratchRoot ?? js.productionDeps().scratchRoot, say: deps.say, now: deps.now,
      });
      deps.say(`published ${done.sessionDir} without a call: ${done.judged.join(', ')}`);
      return EXIT.ok;
    }
    if (cmd === 'settle-dead') {
      need('session');
      const js = await import('./judge-session.ts');
      const r = js.settleDeadSession(resolve(v.session!), deps.ledger);
      deps.say(`settled the dead session ${r.session_id} from its folder: USD ${r.usd.toFixed(6)} (${r.lines.length} ledger lines; its journal said ${r.journal_usd === null ? 'nothing' : `USD ${r.journal_usd.toFixed(6)}`}); its reservation is released and it can be resumed with --resume ${resolve(v.session!)}`);
      return EXIT.ok;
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
