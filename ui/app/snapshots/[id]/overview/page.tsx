// /snapshots/[id]/overview: the App overview (G1 brief, item 6, wireframe frame v6; ui-app-overview).
//
// One crawl-set member's app block from scores.json (C2), read through loadScores (C3/C11): the app
// ScoredSubject (complexity, families), the app leaves as stat tiles (raw value, unit and range,
// coverage badge, calibration word), the coverage counts across states with the partial-crawl notice
// of rule (g), and "Completeness by feature": app.completenessByFeature joined with the names in
// features.json (loadFeatures, C7); with "Per viewport" on, one column group per member from the set's
// scores-set.json featureCompleteness (loadSetScores, C11), labelled by the member's viewportName.
//
// Reads only through @/lib/read. Nothing here computes a leaf, a score, a family or a coverage class:
// the tiles print what scores.json holds, the calibration words and the "k of n" figures come from the
// read-time tree (familiesCounted, leavesCounted), and whether scores-set.json still matches its
// members comes from listCrawlSets (CrawlSetSummary.scoresSetStale). The display arithmetic, all of it:
// - raw values rounded to two decimals (toFixed(2)), and the share of states also as a whole percent;
// - the coverage line and the partial notice count the states of scores.json by the coverage class
//   measure recorded for each (no class is derived here);
// - the completeness ratio the story pins, complete / (complete + partial + unexplored), 0 when a
//   feature counts no state, shown as a whole percent;
// - the row order: ascending ratio, then name; per viewport, ascending by the lowest ratio over the
//   members that have the feature.
// Nothing is written.
//
// The tiles follow the leaf registry's app-level leaves (LEAF_REGISTRY), so a leaf a later story
// registers at level 'app' gets its tile without a layout change. URL parameters: curves (a listed
// curves name, 'current' or 'none') and per ('viewport'); anything else is ignored, never echoed.
// Feature names and route prefixes are crawled text: React text nodes only. No crawled URL is shown.
import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import {
  familiesCounted, isSetId, isSnapshotId, LEAF_REGISTRY, leavesCounted, listCrawlSets, listCurves, loadFeatures, loadGraph, loadScores, loadSetScores,
  loadSetViewports, NoScoresError, NotFoundError, UnsupportedFeaturesError, UnsupportedScoresError,
  type CoverageCounts, type CurvesSelection, type FamilyId, type FeaturesFile, type LeafDef, type LeafValue, type LoadedScores, type ScoredFamily,
  type ScoredLeaf, type SetScoresFile, type SetViewports, type SnapshotGraph,
} from "@/lib/read";
import { formatTime, plural, text } from "@/lib/format";
import { CoverageLabel, StaleBadge } from "../../../components/Badges";
import { NoValue, ScorePill, ScoreScale } from "../../../components/ScoreScale";
import "./overview.css";
import { BackLink } from "@/app/components/BackLink";
import { SnapshotTabs } from "@/app/components/SnapshotTabs";
import { ReturnFocus } from "@/app/components/ReturnFocus";
import { MeasureButton } from "@/app/components/MeasureButton";
import { activeMeasureJobFor } from "@/lib/measure";
import { hasMotionOffer } from "@/lib/motion-offer";

export const dynamic = "force-dynamic";
// The page's own title (polish-non-motion): the view and the ids it shows, checked, never the query string;
// 'Not found · Ariadne' when the page is the 404, decided by the page's own first read.
export async function generateMetadata({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }): Promise<Metadata> {
  const { id } = await params;
  if (!isSnapshotId(id)) return { title: "Not found · Ariadne" };
  // The page's own reads, in its order: the scores (shared through React cache), the graph only without them.
  const curves = pickCurves(first((await searchParams).curves), readCurves());
  const found = scoresOf(id, curves as CurvesSelection).kind === "ok" || readGraph(id) !== null;
  return { title: found ? `App overview · ${id} · Ariadne` : "Not found · Ariadne" };
}

type SearchParams = Record<string, string | string[] | undefined>;
type Coverage = keyof CoverageCounts;

const COVERAGES: readonly Coverage[] = ["complete", "partial", "unexplored"];
/** The app-level leaves, in the order the wireframe shows them; a leaf registered later follows in registry order. */
const TILE_ORDER = ["connectivity.compactness", "connectivity.stratum", "levels.shareAtLevelK"];
const APP_LEAVES: LeafDef[] = LEAF_REGISTRY.leaves
  .filter((d) => d.level === "app")
  .sort((a, b) => rank(a.id) - rank(b.id));
function rank(id: string): number {
  const i = TILE_ORDER.indexOf(id);
  return i === -1 ? TILE_ORDER.length : i;
}
/** The families that have an app-level leaf, in registry order: the App complexity tile's lines. */
const APP_FAMILIES: FamilyId[] = [...new Set(LEAF_REGISTRY.leaves.filter((d) => d.level === "app").map((d) => d.family))];
const REASON_TEXT: Record<string, string> = {
  uncalibrated: "not yet calibrated",
  "failed-leaf": "failed leaf",
  "no-applicable-leaves": "no applicable leaves",
};

const capitalised = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const shortName = (leafId: string): string => leafId.slice(leafId.indexOf(".") + 1);
/** A tile's label. levels.shareAtLevelK names the k of the measure config it was measured with. */
function leafLabel(leafId: string, levelsK: number | null): string {
  if (leafId === "connectivity.compactness") return "Compactness";
  if (leafId === "connectivity.stratum") return "Stratum";
  if (leafId === "levels.shareAtLevelK") return `Share of states at levels >= ${levelsK ?? "k"}`;
  return capitalised(shortName(leafId));
}
const rangeOf = (d: LeafDef): string | null => (d.bounds ? `${d.bounds[0]}–${d.bounds[1]}` : null);
const percent = (ratio: number): string => `${Math.round(ratio * 100)} %`;

// ---------- URL state ----------

interface View {
  /** 'current', 'none' or a listed curves name (validated). */
  curves: string;
  perViewport: boolean;
}

const first = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);

function queryOf(v: View, over: Partial<View> = {}): string {
  const p = { ...v, ...over };
  const q = new URLSearchParams();
  if (p.curves !== "current") q.set("curves", p.curves);
  if (p.perViewport) q.set("per", "viewport");
  const s = q.toString();
  return s ? `?${s}` : "";
}

const overviewPath = (id: string): string => `/snapshots/${encodeURIComponent(id)}/overview`;

// ---------- reading ----------

type ScoresRead =
  | { kind: "ok"; scored: LoadedScores; curvesFailed: boolean }
  | { kind: "not-measured" }
  | { kind: "unsupported" }
  | { kind: "unavailable" }
  /** loadScores refused the id itself: the graph decides between 404 and "unavailable". */
  | { kind: "refused" };

/** loadScores under the selected curves; when the curves cannot be read, again with none (the values show uncalibrated). */
function readScores(id: string, curves: CurvesSelection): ScoresRead {
  const attempt = (sel: CurvesSelection, curvesFailed: boolean): ScoresRead => {
    try {
      return { kind: "ok", scored: loadScores(id, { curves: sel }), curvesFailed };
    } catch (e) {
      if (e instanceof NoScoresError) return { kind: "not-measured" };
      if (e instanceof UnsupportedScoresError) return { kind: "unsupported" };
      return { kind: e instanceof NotFoundError ? "refused" : "unavailable" };
    }
  };
  const tried = attempt(curves, false);
  if (curves === "none" || tried.kind === "ok" || tried.kind === "not-measured" || tried.kind === "unsupported") return tried;
  return attempt("none", true);
}
/** The scores of a snapshot, read once per request: the title and the page share them (React cache). */
const scoresOf = cache(readScores);
/** The curves a request asks for, when they exist; else the current ones. */
const pickCurves = (raw: string | undefined, list: { names: { name: string }[] }): string =>
  raw === "none" || raw === "current" || list.names.some((c) => c.name === raw) ? (raw as string) : "current";

function readGraph(id: string): { kind: "ok"; graph: SnapshotGraph } | { kind: "unreadable" } | null {
  try {
    return { kind: "ok", graph: loadGraph(id) };
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    return { kind: "unreadable" };
  }
}

function readCurves(): { names: { name: string; current: boolean }[]; unavailable: boolean } {
  try {
    return { names: listCurves(), unavailable: false };
  } catch {
    return { names: [], unavailable: true };
  }
}

function readSet(setId: unknown): SetViewports | null {
  if (!isSetId(setId)) return null;
  try {
    return loadSetViewports(setId);
  } catch {
    return null;
  }
}

type FeaturesRead = { kind: "ok"; file: FeaturesFile | null } | { kind: "unsupported" } | { kind: "unreadable" };

function readFeatures(id: string): FeaturesRead {
  try {
    return { kind: "ok", file: loadFeatures(id) };
  } catch (e) {
    return { kind: e instanceof UnsupportedFeaturesError ? "unsupported" : "unreadable" };
  }
}

type SetScoresRead = { kind: "ok"; file: SetScoresFile } | { kind: "not-measured" } | { kind: "unreadable" };

function readSetScores(setId: string): SetScoresRead {
  try {
    return { kind: "ok", file: loadSetScores(setId) };
  } catch (e) {
    return { kind: e instanceof NoScoresError ? "not-measured" : "unreadable" };
  }
}

/**
 * Whether crawl set `setId`'s scores-set.json no longer matches its members (a member's graph.json or
 * scores.json hash differs from the one the set measure recorded): CrawlSetSummary.scoresSetStale, the
 * read library's check, the one the "Stale scores" set badge uses. null when the set cannot be listed.
 */
function setScoresStale(setId: string): boolean | null {
  try {
    const s = listCrawlSets().find((x) => x.readable && x.id === setId);
    return s && s.readable ? s.scoresSetStale : null;
  } catch {
    return null;
  }
}

// ---------- figures ----------

/** The scored app leaf for `leafId` (its calibration and score under the selected curves). */
function scoredAppLeaf(scored: LoadedScores, leafId: string): ScoredLeaf | undefined {
  for (const f of scored.app.families) {
    const l = f.leaves.find((x) => x.id === `${leafId}@app`);
    if (l) return l;
  }
  return undefined;
}

/** The raw app leaf from scores.json, or undefined when this file has none (the leaf is newer: "not measured"). */
function rawAppLeaf(scored: LoadedScores, leafId: string): LeafValue | undefined {
  const leaves = scored.raw.app?.leaves as Record<string, LeafValue | undefined> | undefined;
  const v = leaves?.[leafId];
  return v && typeof v === "object" ? v : undefined;
}

const asCoverage = (v: unknown): Coverage | null => (COVERAGES.includes(v as Coverage) ? (v as Coverage) : null);

function Calibration({ leaf }: { leaf: ScoredLeaf | undefined }) {
  if (!leaf || leaf.calibration === "n/a") return null;
  if (leaf.calibration === "calibrated") {
    // Anchored, but no score: the leaf failed during measure (rule (c): "failed", never "uncalibrated").
    if (typeof leaf.score !== "number") {
      return (
        <span data-calibration="failed">
          <NoValue>failed</NoValue>
        </span>
      );
    }
    return (
      <span className="tile-line" data-calibration="calibrated">
        <ScorePill score={leaf.score} /> score
      </span>
    );
  }
  return <span data-calibration="uncalibrated">uncalibrated</span>;
}

function LeafTile({ def, scored }: { def: LeafDef; scored: LoadedScores }) {
  const levelsK = typeof scored.raw.measureConfig?.levelsK === "number" ? scored.raw.measureConfig.levelsK : null;
  const raw = rawAppLeaf(scored, def.id);
  const leaf = scoredAppLeaf(scored, def.id);
  const range = rangeOf(def);
  const coverage = asCoverage(raw?.coverage);
  const value = raw?.status === "ok" && typeof raw.value === "number" && Number.isFinite(raw.value) ? raw.value : null;
  const words = !raw ? "not measured" : raw.status === "n/a" ? "n/a (not counted)" : "failed";
  return (
    <div className="overview-tile" data-leaf={def.id}>
      <dt>{leafLabel(def.id, levelsK)}</dt>
      <dd>
        {value !== null ? (
          <span className="tile-value" data-value data-raw={value}>
            {value.toFixed(2)}
          </span>
        ) : (
          <span data-value data-raw={words}>
            <NoValue>{words}</NoValue>
          </span>
        )}
        <span className="tile-line">
          <span data-unit>{def.unit}</span>
          {range && <span data-range>· {range}</span>}
          {coverage && (
            <>
              · <CoverageLabel coverage={coverage} />
            </>
          )}
          {raw && leaf && leaf.calibration !== "n/a" && (
            <>
              · <Calibration leaf={leaf} />
            </>
          )}
        </span>
        {value !== null && def.id === "levels.shareAtLevelK" && (
          <span className="tile-line" data-share>
            {percent(value)} of reachable states
          </span>
        )}
      </dd>
    </div>
  );
}

function FamilyLine({ familyId, fam }: { familyId: FamilyId; fam: ScoredFamily | undefined }) {
  const label = capitalised(familyId);
  if (!fam) return <li data-family={familyId}>{label}: not measured</li>;
  if (fam.score !== null) {
    const { k, n } = leavesCounted(fam);
    return (
      <li data-family={familyId}>
        {label}: <ScorePill score={fam.score} /> <span className="tag">basic average</span> {k} of {n} leaves
      </li>
    );
  }
  return (
    <li data-family={familyId}>
      {label}: {REASON_TEXT[fam.reason ?? ""] ?? "not yet calibrated"}
    </li>
  );
}

function ComplexityTile({ scored }: { scored: LoadedScores }) {
  const app = scored.app;
  const { k, n } = familiesCounted(app);
  const reasons = [...new Set(app.excluded.map((e) => e.reason))];
  const words = reasons.length === 1 && reasons[0] !== "uncalibrated" ? REASON_TEXT[reasons[0]] ?? "not yet calibrated" : "not yet calibrated";
  return (
    <div className="overview-tile" data-tile="complexity">
      <dt>App complexity</dt>
      <dd>
        <span data-value>
          {app.complexity !== null ? <ScorePill score={app.complexity} /> : <span className="tag">{words}</span>}
        </span>
        <span className="tile-line" data-families-counted>
          basic average · {k} of {n} families
          {app.complexity !== null && app.excluded.length > 0 && ` (left out: ${app.excluded.map((e) => e.family).join(", ")})`}
        </span>
        <ul className="tile-families">
          {APP_FAMILIES.map((f) => (
            <FamilyLine key={f} familyId={f} fam={app.families.find((x) => x.family === f)} />
          ))}
        </ul>
      </dd>
    </div>
  );
}

// ---------- completeness by feature ----------

const totalOf = (c: CoverageCounts): number => c.complete + c.partial + c.unexplored;
/** The pinned display ratio: complete / (complete + partial + unexplored); 0 when the feature counts no state. */
const ratioOf = (c: CoverageCounts): number => (totalOf(c) === 0 ? 0 : c.complete / totalOf(c));

const isCounts = (v: unknown): v is CoverageCounts =>
  typeof v === "object" && v !== null && COVERAGES.every((k) => Number.isInteger((v as Record<string, unknown>)[k]));

/** A feature's display name and route prefix from features.json, or null (shown by id, "unnamed feature"). */
type Names = Map<string, { name: string; routePrefix: string }>;

function namesOf(file: FeaturesFile | null): Names {
  const m: Names = new Map();
  for (const f of Array.isArray(file?.features) ? file.features : []) {
    if (f && typeof f.id === "string" && typeof f.name === "string") m.set(f.id, { name: f.name, routePrefix: text(f.routePrefix) });
  }
  return m;
}

function FeatureName({ id, names }: { id: string; names: Names }) {
  const n = names.get(id);
  if (n) {
    return (
      <>
        {n.name}
        {n.routePrefix && <span className="mono feature-route">{n.routePrefix}</span>}
      </>
    );
  }
  return (
    <>
      <span className="mono">{id}</span> <span className="tag">unnamed feature</span>
    </>
  );
}

function CountCells({ c, member }: { c: CoverageCounts | undefined; member?: string }) {
  if (!c) {
    return (
      <td colSpan={4} data-member={member}>
        <NoValue>not in this member</NoValue>
      </td>
    );
  }
  return (
    <>
      {COVERAGES.map((k) => (
        <td key={k} className="num" data-col={k} data-member={member}>
          {c[k]}
        </td>
      ))}
      <td className="num" data-col="ratio" data-member={member}>
        {percent(ratioOf(c))}
      </td>
    </>
  );
}

const byRatioThenName = (names: Names) => (a: { id: string; ratio: number }, b: { id: string; ratio: number }): number => {
  if (a.ratio !== b.ratio) return a.ratio - b.ratio;
  const an = names.get(a.id)?.name ?? a.id;
  const bn = names.get(b.id)?.name ?? b.id;
  return an < bn ? -1 : an > bn ? 1 : 0;
};

function CompletenessTable({ byFeature, names, caption }: { byFeature: [string, CoverageCounts][]; names: Names; caption: string }) {
  const rows = byFeature.map(([id, c]) => ({ id, c, ratio: ratioOf(c) })).sort(byRatioThenName(names));
  return (
    <div className="table-scroll" role="region" aria-labelledby="completeness-caption" tabIndex={0}>
      <table className="facts completeness-table" data-completeness="member">
        <caption id="completeness-caption">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Feature</th>
            <th scope="col" className="num">
              Complete
            </th>
            <th scope="col" className="num">
              Partial
            </th>
            <th scope="col" className="num">
              Unexplored
            </th>
            <th scope="col" className="num">
              Ratio
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-feature-id={r.id}>
              <th scope="row">
                <FeatureName id={r.id} names={names} />
              </th>
              <CountCells c={r.c} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PerViewportTable({ file, own, ownId, names, caption }: {
  file: SetScoresFile; own: [string, CoverageCounts][]; ownId: string; names: Names; caption: string;
}) {
  const members = file.members;
  const fc = file.featureCompleteness;
  // Every member's counts, this one's included, come from scores-set.json only: a feature the set file
  // does not hold for a member reads "not in this member".
  const countsOf = (featureId: string, snapshotId: string): CoverageCounts | undefined => {
    const c = Object.hasOwn(fc, featureId) ? fc[featureId]?.[snapshotId] : undefined;
    return isCounts(c) ? c : undefined;
  };
  const ids = [...new Set([...own.map(([id]) => id), ...Object.keys(fc)])];
  const rows = ids
    .map((id) => {
      const ratios = members.map((m) => countsOf(id, m.snapshotId)).filter((c): c is CoverageCounts => c !== undefined).map(ratioOf);
      return { id, ratio: ratios.length > 0 ? Math.min(...ratios) : 0 };
    })
    .sort(byRatioThenName(names));
  return (
    <div className="table-scroll" role="region" aria-labelledby="completeness-caption" tabIndex={0}>
      <table className="facts completeness-table" data-completeness="per-viewport">
        <caption id="completeness-caption">{caption}</caption>
        <colgroup span={1} />
        {members.map((m) => (
          <colgroup key={m.snapshotId} span={4} />
        ))}
        <thead>
          <tr>
            <th scope="col" rowSpan={2}>
              Feature
            </th>
            {members.map((m) => (
              <th key={m.snapshotId} scope="colgroup" colSpan={4} data-member-group={m.viewportName}>
                {m.viewportName}
                {m.snapshotId === ownId && <span className="sr-only"> (this snapshot)</span>}
              </th>
            ))}
          </tr>
          <tr>
            {members.flatMap((m) =>
              ["Complete", "Partial", "Unexplored", "Ratio"].map((h) => (
                <th key={`${m.snapshotId}-${h}`} scope="col" className="num">
                  {h}
                  <span className="sr-only">, {m.viewportName}</span>
                </th>
              )),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-feature-id={r.id}>
              <th scope="row">
                <FeatureName id={r.id} names={names} />
              </th>
              {members.map((m) => (
                <CountCells key={m.snapshotId} c={countsOf(r.id, m.snapshotId)} member={m.viewportName} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- the page ----------

/** The page's back link (pass 1: one back link replaces the breadcrumb): the member's set, else Sets. `here` is kept for the callers. */
function Crumbs({ set }: { here: React.ReactNode; set?: { href: string; label: string } }) {
  return set ? <BackLink href={set.href} label={set.label} /> : <BackLink href="/sets" label="Sets" />;
}

function scoresLabel(s: ScoresRead): string {
  if (s.kind === "ok") {
    const base = s.curvesFailed ? "uncalibrated (curves unavailable)" : s.scored.curves ?? "uncalibrated";
    return `${base}${s.scored.stale ? " · stale" : ""}`;
  }
  return s.kind === "not-measured" ? "not measured" : "unavailable";
}

export default async function AppOverview({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!isSnapshotId(id)) notFound();

  // URL state, each value checked before use.
  const curvesList = readCurves();
  const rawCurves = first(sp.curves);
  const curves = pickCurves(rawCurves, curvesList);
  const view: View = { curves, perViewport: first(sp.per) === "viewport" };

  const scores = scoresOf(id, curves as CurvesSelection);
  let graph: SnapshotGraph | null = null;
  if (scores.kind !== "ok") {
    const g = readGraph(id);
    if (g === null) notFound();
    if (g.kind === "unreadable") {
      return (
        <>
          <Crumbs here="App overview" />
          <h1 id="page-title">Could not read this snapshot</h1>
          <section className="panel" aria-label="Error">
            <p className="job-message">
              Its graph file is from another schema version or is damaged, so its app figures cannot be shown. Nothing was changed.
            </p>
            <div className="job-actions">
              <a className="btn" href={overviewPath(id)}>
                Retry
              </a>
              <a className="btn" href="/sets">
                Back to Sets
              </a>
            </div>
          </section>
        </>
      );
    }
    graph = g.graph;
  }
  const scored = scores.kind === "ok" ? scores.scored : null;
  const snap = graph?.snapshot;

  const setRef = scored ? scored.raw.crawlSet : snap?.crawlSet;
  const set = readSet(setRef);
  const member = set?.viewports.find((v) => v.snapshotId === id) ?? null;
  const viewportLabel = member ? `${member.name} ${member.width}×${member.height}` : text(snap?.viewport?.name) || text(scored?.viewportClass);
  const target = set ? set.target : text(scored?.raw.measureConfig?.target) || text(snap?.target);
  const setCrumb = set ? { href: `/sets/${encodeURIComponent(set.id)}`, label: `${set.target} · ${set.role}` } : undefined;
  const selectedCurves = scored ? (scores.kind === "ok" && scores.curvesFailed ? "none" : scored.curves ?? "none")
    : curves === "current" ? curvesList.names.find((c) => c.current)?.name ?? "none" : curves;

  // Coverage across states, as scores.json records each state's class (the one coverage rule ran at measure).
  const counts: CoverageCounts = { complete: 0, partial: 0, unexplored: 0 };
  let states = 0;
  if (scored) {
    for (const s of Object.values(scored.states)) {
      states += 1;
      const c = asCoverage(s?.coverage);
      if (c) counts[c] += 1;
    }
  }
  const appCoverages = scored ? APP_LEAVES.map((d) => asCoverage(rawAppLeaf(scored, d.id)?.coverage)).filter((c) => c !== null) : [];
  const partial = scored !== null && (counts.partial > 0 || counts.unexplored > 0 || appCoverages.some((c) => c !== "complete"));

  const byFeatureRaw = (scored?.raw.app?.completenessByFeature ?? {}) as Record<string, unknown>;
  const own: [string, CoverageCounts][] = Object.entries(byFeatureRaw).filter((e): e is [string, CoverageCounts] => isCounts(e[1]));
  const features = scored ? readFeatures(id) : null;
  const names = namesOf(features?.kind === "ok" ? features.file : null);
  const setScores = scored && view.perViewport && set ? readSetScores(set.id) : null;
  // Only read (listCrawlSets reads every member graph) when the per-viewport columns are shown.
  const setStale = set && setScores?.kind === "ok" && own.length > 0 ? setScoresStale(set.id) : null;
  const measureTarget = set ? set.id : "<run-dir>";

  return (
    <>
      <Crumbs here={`${viewportLabel} · App overview`} set={setCrumb} />
      {/* After Apply (Curves, Per viewport) reloads the page, focus goes back to that Apply. */}
      <ReturnFocus />
      <div className="title-row">
        <h1 id="page-title">
          App overview · {target} {member?.name ?? viewportLabel}
        </h1>
        {scored?.stale && <StaleBadge reason={scored.stale} remeasure />}
      </div>
      <SnapshotTabs id={id} here="overview" statesQuery={queryOf(view, { perViewport: false })} overviewQuery={queryOf(view)} />
      {/* motion-offer-page: a small way to the snapshot's motion offer, only when `ariadne motion offer` wrote one. */}
      {hasMotionOffer(id) && (
        <p className="muted" data-motion-offer-link>
          <a href={`/motion/offer/${encodeURIComponent(id)}`}>Motion offer</a> <span className="tag">Beta</span>
        </p>
      )}

      {/* integration-fixes-6 (mobile addendum 1.6 and 1.7): the identity line, the member tabs and the Curves
          form sit in View options, closed on a phone; at 721 px and wider they lay out inline in the bar, as
          before, with the identity line as its first row. The legend stays outside, always shown. */}
      <section className="overview-bar context-bar panel" aria-label="View options">
        <details className="view-options">
          <summary>
            <span className="view-options-label">View options</span>{" "}
            <span className="view-options-summary">
              {viewportLabel} · {selectedCurves === "none" ? "none (uncalibrated)" : selectedCurves}
            </span>
          </summary>
          <div className="view-options-body">
        <p className="muted overview-identity" data-identity>
          {set ? `${set.target} · ${set.role}` : `${text(snap?.target) || target} · ${text(snap?.role)}`} · {viewportLabel} ·{" "}
          <span className="mono">{id}</span> · Scores: <span data-scores>{scoresLabel(scores)}</span>
          {set && (
            <>
              {" "}
              · <a href={`/sets/${encodeURIComponent(set.id)}/flows${view.curves !== "current" ? `?curves=${encodeURIComponent(view.curves)}` : ""}`} data-flows-link>
                Flows of this crawl set
              </a>
            </>
          )}
        </p>
        {set && (
          <nav className="overview-members" aria-label="Members">
            <ul>
              {set.viewports.map((v) => (
                <li key={v.name}>
                  {v.snapshotId && isSnapshotId(v.snapshotId) ? (
                    <a
                      className="tab"
                      href={`${overviewPath(v.snapshotId)}${queryOf(view)}`}
                      aria-current={v.snapshotId === id ? "page" : undefined}
                      data-member={v.name}
                    >
                      {v.name} {v.width}×{v.height}
                    </a>
                  ) : (
                    <span className="tab tab-off" data-member={v.name}>
                      {v.name}: not crawled
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        )}
        <form method="get" action={overviewPath(id)} className="overview-form" data-return-focus="curves">
          {view.perViewport && <input type="hidden" name="per" value="viewport" />}
          <label className="overview-field">
            <span className="overview-field-label">Curves</span>
            <select name="curves" defaultValue={selectedCurves} data-curves-select>
              {curvesList.names.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.current ? `${c.name} (current)` : c.name}
                </option>
              ))}
              <option value="none">none (uncalibrated)</option>
            </select>
          </label>
          <button type="submit" className="btn">
            Apply
          </button>
        </form>
          </div>
        </details>
        {scored && (
          <ScoreScale
            relativeOver={null}
            noRelative="No relative colour: one value per snapshot."
            curves={scored.curves}
          />
        )}
      </section>

      {scores.kind === "not-measured" && (
        // drift-measure-action: the Measure action in place of the CLI sentence (brief rule (f)).
        <div className="notice" role="note" data-not-measured>
          <p className="job-message">Not measured yet.</p>
          <MeasureButton id={id} kind="snapshot" measured={false} label="Measure this snapshot" initialJob={activeMeasureJobFor(id)} />
        </div>
      )}
      {scores.kind === "unsupported" && (
        <p className="notice" role="note">
          Re-measure needed: this snapshot&apos;s scores file is from another version of Ariadne.
        </p>
      )}
      {(scores.kind === "unavailable" || scores.kind === "refused") && (
        <p className="notice" role="note">
          Could not read the scores of this snapshot, so its app figures cannot be shown. Reload to try again.
        </p>
      )}
      {scores.kind === "ok" && scores.curvesFailed && (
        <p className="notice" role="note" data-curves-failed>
          Could not read the selected scoring curves, so every figure is shown uncalibrated.
        </p>
      )}
      {curvesList.unavailable && (
        <p className="notice" role="note">
          Could not list the scoring curves.
        </p>
      )}

      {scored && (
        <section className="overview-section" aria-labelledby="structure-heading">
          <h2 id="structure-heading" className="section-heading">
            Structure
          </h2>
          {partial && (
            <p className="notice" role="note" data-partial-notice>
              <strong>Partial crawl.</strong> {counts.complete} complete · {counts.partial} partial · {counts.unexplored} unexplored. Structure
              figures below are provisional until every state is explored.
            </p>
          )}
          <dl className="overview-tiles">
            <ComplexityTile scored={scored} />
            {APP_LEAVES.map((d) => (
              <LeafTile key={d.id} def={d} scored={scored} />
            ))}
          </dl>
          <p className="coverage-line" data-coverage-line>
            <span className="overview-field-label">Coverage · {plural(states, "state")}</span>
            {COVERAGES.map((k) => (
              <span key={k} className="coverage-line-item" data-coverage-count={k}>
                <CoverageLabel coverage={k} /> {counts[k]}
              </span>
            ))}
          </p>
        </section>
      )}

      {scored && (
        <section className="overview-section" aria-labelledby="completeness-heading">
          <div className="completeness-head">
            <h2 id="completeness-heading" className="section-heading">
              Completeness by feature
            </h2>
            {own.length > 0 && set && (
              <form method="get" action={overviewPath(id)} className="overview-form" data-return-focus="per-viewport">
                {view.curves !== "current" && <input type="hidden" name="curves" value={view.curves} />}
                <label className="overview-field">
                  <input type="checkbox" name="per" value="viewport" defaultChecked={view.perViewport} data-per-viewport />
                  Per viewport
                </label>
                <button type="submit" className="btn">
                  Apply
                </button>
              </form>
            )}
            {own.length > 0 && <span className="overview-field-label">lowest first</span>}
          </div>
          {features && features.kind !== "ok" && own.length > 0 && (
            <p className="notice" role="note">
              {features.kind === "unsupported"
                ? "Feature names are not shown: this snapshot's features.json is from another version. Re-derive it with ariadne features."
                : "Feature names are not shown: this snapshot's features.json could not be read."}
            </p>
          )}
          {own.length === 0 ? (
            <p className="empty panel" data-empty-features>
              No feature inventory for this snapshot. Run <code>ariadne features &lt;run-dir&gt;</code>, then{" "}
              <code>ariadne measure {measureTarget}</code>. The app figures above still render.
            </p>
          ) : view.perViewport && setScores?.kind === "ok" ? (
            <>
              {setStale && set && (
                <p className="notice" role="note" data-set-scores-stale>
                  <StaleBadge /> The crawl set&apos;s scores-set.json no longer matches its members: a member was re-crawled or
                  re-measured since the set was measured, so the per-viewport counts may be out of date. Run{" "}
                  <code>ariadne measure {set.id}</code> to refresh them.
                </p>
              )}
              <p className="muted" data-set-scores-time>
                Per viewport from the crawl set&apos;s scores-set.json, measured {formatTime(setScores.file.measuredAt)}.
              </p>
              <PerViewportTable
                file={setScores.file}
                own={own}
                ownId={id}
                names={names}
                caption={`${plural(new Set([...own.map(([f]) => f), ...Object.keys(setScores.file.featureCompleteness)]).size, "feature")} · per viewport · lowest ratio first`}
              />
            </>
          ) : (
            <>
              {view.perViewport && (
                <p className="notice" role="note" data-per-viewport-unavailable>
                  {!set
                    ? "Per viewport needs a crawl set: this snapshot is not a member of one."
                    : setScores?.kind === "not-measured"
                      ? `Per viewport needs the crawl set measured as a set. Run ariadne measure ${set.id}, then reload.`
                      : "Per viewport is not shown: the crawl set's scores-set.json could not be read. Re-measure the set."}
                </p>
              )}
              <CompletenessTable byFeature={own} names={names} caption={`${plural(own.length, "feature")} · ${viewportLabel} · lowest ratio first`} />
            </>
          )}
        </section>
      )}
    </>
  );
}
