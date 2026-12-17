// Reading a snapshot's scores for a view under the `curves` URL parameter, shared by the States table
// (ui-states-table) and State detail's Metric tree panel (ui-metric-tree-panel), so both treat the
// parameter, its fallback and the curves list the same way. Server only (it reads through @/lib/read).
import {
  listCurves, loadScores, NoScoresError, NotFoundError, UnsupportedScoresError, type CurvesSelection, type LoadedScores,
} from "@/lib/read";

export type ScoresRead =
  | { kind: "ok"; scored: LoadedScores; curvesFailed: boolean }
  | { kind: "not-measured" }
  | { kind: "unsupported" }
  | { kind: "unavailable" }
  /** loadScores refused the id itself: the graph decides between 404 and "unavailable". */
  | { kind: "refused" };

/**
 * loadScores under the selected curves. When that fails for any reason other than "not measured" or
 * "unsupported" (a missing, corrupt or refused curves file or current.json, or anything else) and the
 * selection is not 'none', it is tried again with no curves: if that works, the raw values show
 * uncalibrated with a notice. NoScoresError is "not measured" only.
 */
export function readScores(id: string, curves: CurvesSelection): ScoresRead {
  const attempt = (sel: CurvesSelection, curvesFailed: boolean): ScoresRead => {
    try {
      return { kind: "ok", scored: loadScores(id, { curves: sel }), curvesFailed };
    } catch (e) {
      if (e instanceof NoScoresError) return { kind: "not-measured" };
      if (e instanceof UnsupportedScoresError) return { kind: "unsupported" };
      return { kind: e instanceof NotFoundError ? "refused" : "unavailable" };
    }
  };
  const first = attempt(curves, false);
  if (curves === "none" || first.kind === "ok" || first.kind === "not-measured" || first.kind === "unsupported") return first;
  return attempt("none", true);
}

export interface CurvesList {
  names: { name: string; current: boolean }[];
  /** The store could not be listed (a corrupt file or a refused path): the view says so. */
  unavailable: boolean;
}

export function readCurves(): CurvesList {
  try {
    return { names: listCurves(), unavailable: false };
  } catch {
    return { names: [], unavailable: true };
  }
}

/**
 * The `curves` URL value checked against a fixed list: 'none', 'current' or a listed version name.
 * Anything else (absent, malformed, unknown) is 'current', the default; it is never echoed.
 */
export function curvesParam(raw: unknown, list: CurvesList): string {
  return raw === "none" || raw === "current" || (typeof raw === "string" && list.names.some((c) => c.name === raw)) ? raw : "current";
}

/**
 * The value the curves selector shows: the version the scores were graded with ('none' when none, or
 * when the selected curves could not be read); with no scores, the version the selection names.
 */
export function selectedCurves(scores: ScoresRead, curves: string, list: CurvesList): string {
  if (scores.kind === "ok") return scores.curvesFailed ? "none" : scores.scored.curves ?? "none";
  return curves === "current" ? list.names.find((c) => c.current)?.name ?? "none" : curves;
}

/** The words for which curves graded a view: the version, "uncalibrated" or "uncalibrated (curves unavailable)". */
export function scoresLabel(s: ScoresRead): string {
  if (s.kind === "ok") {
    const base = s.curvesFailed ? "uncalibrated (curves unavailable)" : s.scored.curves ?? "uncalibrated";
    return `${base}${s.scored.stale ? " · stale" : ""}`;
  }
  return s.kind === "not-measured" ? "not measured" : "unavailable";
}
