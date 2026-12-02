// MetricTree (G1 brief item 4; ui-metric-tree-panel): one ScoredSubject as a three-level tree.
//   1. Complexity: the score pill or its reason, the "basic average" tag, "k of n families" and the
//      families left out, grouped by reason.
//   2. One disclosure row per family (MetricTreeFamily): the family score with "basic average" and
//      "k of n leaves", or its reason ("not yet calibrated", "failed leaf", "no applicable leaves").
//      Families are open by default when there are four or fewer.
//   3. Per family, a table of its leaves: name, raw value and unit, scope tag (fold, page or whole),
//      coverage (a column only in families whose leaves carry it: the structural ones), the anchor, then the score pill or the rule (c) label
//      ("uncalibrated", "failed", "n/a (not counted)", "not averaged"). Excluded leaves stay in the
//      table, tagged "excluded", and are also listed under the table.
//
// Pure presentation: every number comes from the ScoredSubject that loadScores returned, and the
// k-of-n figures from the read library's familiesCounted and leavesCounted. Nothing here scores,
// averages or reads a file. A failed leaf shows the designed text, never scores.json's error string.
// It takes any ScoredSubject (a state at one scope today; Epic 2 passes a flow or the app), and
// `defs` is the leaf registry keyed by qualified id (`${leafId}@${level}`) for units and the
// informational flag. Leaf and family ids come from a file, so they are only ever React text.
import { familiesCounted, leavesCounted, type LeafDef, type ScoredFamily, type ScoredLeaf, type ScoredSubject } from "@/lib/read";
import { complexityReasonText, FAILED_LEAF_TEXT, familyLabel, formatValue, reasonText, unitWord } from "@/lib/score-words";
import { CoverageLabel } from "./Badges";
import { MetricTreeFamily } from "./MetricTreeFamily";
import { NoValue, PlainValue, ScorePill } from "./ScoreScale";
import "./metric-tree.css";

/** Families open by default when the tree has at most this many (brief item 4). */
export const OPEN_FAMILIES_MAX = 4;

type Coverage = "complete" | "partial" | "unexplored";
const COVERAGES: readonly string[] = ["complete", "partial", "unexplored"];

/** 'items.controls@state' -> 'items.controls' (the level is implied by the subject). */
export const leafName = (id: string): string => {
  const at = typeof id === "string" ? id.lastIndexOf("@") : -1;
  return at > 0 ? id.slice(0, at) : String(id);
};

const isOkValue = (l: ScoredLeaf): l is ScoredLeaf & { raw: { value: number } } =>
  l.raw?.status === "ok" && typeof l.raw.value === "number" && Number.isFinite(l.raw.value);
const isFailed = (l: ScoredLeaf): boolean => l.raw?.status === "failed" || (l.raw?.status === "ok" && !isOkValue(l));

function anchorText(l: ScoredLeaf, curves: string | null): string {
  const a = l.anchor;
  if (a && typeof a.simple === "number" && typeof a.typical === "number") {
    return `${a.curve} · simple ${formatValue(a.simple)} · typical ${formatValue(a.typical)}`;
  }
  if (l.calibration === "n/a") return "—";
  return curves === null ? "no curves selected" : "no anchor in this version";
}

function LeafScore({ l, informational, excluded }: { l: ScoredLeaf; informational: boolean; excluded: boolean }) {
  const notAveraged = informational ? (
    <span className="tag" data-tag="not averaged">
      not averaged
    </span>
  ) : null;
  if (l.calibration === "n/a" || l.raw?.status === "n/a") {
    return <NoValue>n/a (not counted)</NoValue>;
  }
  if (isFailed(l)) {
    return (
      <span className="mt-failed">
        <NoValue>failed</NoValue> {notAveraged}
        <span className="mt-failed-text" data-failed-text>
          {FAILED_LEAF_TEXT}
        </span>
      </span>
    );
  }
  if (l.calibration === "calibrated" && typeof l.score === "number" && Number.isFinite(l.score)) {
    return (
      <span className="mt-cell-line">
        <ScorePill score={l.score} /> {notAveraged}
      </span>
    );
  }
  return (
    <span className="mt-cell-line">
      {informational ? (
        notAveraged
      ) : (
        <>
          <span className="tag" data-tag="uncalibrated">
            uncalibrated
          </span>
          {excluded && (
            <span className="tag" data-tag="excluded">
              excluded
            </span>
          )}
        </>
      )}
    </span>
  );
}

const hasCoverage = (l: ScoredLeaf): boolean => typeof l.raw?.coverage === "string" && COVERAGES.includes(l.raw.coverage);

/** The leaf's name, breakable after its family ("items." + "controls") rather than at any character. */
function LeafName({ name }: { name: string }) {
  const dot = name.indexOf(".");
  if (dot < 1) return <>{name}</>;
  return (
    <>
      {name.slice(0, dot + 1)}
      <wbr />
      {name.slice(dot + 1)}
    </>
  );
}

function LeafRow({ l, def, curves, excluded, coverageCol }: {
  l: ScoredLeaf; def: LeafDef | undefined; curves: string | null; excluded: boolean; coverageCol: boolean;
}) {
  const name = leafName(l.id);
  const coverage = l.raw?.coverage;
  const informational = def?.informational === true;
  return (
    <tr data-leaf={name} data-leaf-scope={l.scope} data-calibration={l.calibration}>
      <th scope="row" className="mt-leaf-name">
        <LeafName name={name} />
      </th>
      <td data-col="raw" className="mt-raw" data-raw={isOkValue(l) ? l.raw.value : undefined}>
        {isOkValue(l) ? <PlainValue>{`${formatValue(l.raw.value)} ${unitWord(name, def?.unit)}`.trim()}</PlainValue> : "—"}
      </td>
      <td data-col="scope">
        <span className="tag" data-tag="scope">
          {l.scope}
        </span>
      </td>
      {coverageCol && (
        <td data-col="coverage">{hasCoverage(l) ? <CoverageLabel coverage={coverage as Coverage} /> : null}</td>
      )}
      <td data-col="anchor" className="mt-anchor">
        {informational && !l.anchor ? "informational" : anchorText(l, curves)}
      </td>
      <td data-col="score">
        <LeafScore l={l} informational={informational} excluded={excluded} />
      </td>
    </tr>
  );
}

function FamilyStatus({ f }: { f: ScoredFamily }) {
  if (f.score !== null && Number.isFinite(f.score)) {
    const { k, n } = leavesCounted(f);
    return (
      <>
        <ScorePill score={f.score} />{" "}
        <span className="tag" data-tag="basic average">
          basic average
        </span>{" "}
        <span className="mt-note" data-leaves-counted>
          {k} of {n} leaves
        </span>
      </>
    );
  }
  return <NoValue>{reasonText(f.reason)}</NoValue>;
}

function Family({ f, defs, curves, defaultOpen }: {
  f: ScoredFamily; defs: Readonly<Record<string, LeafDef>>; curves: string | null; defaultOpen: boolean;
}) {
  const label = familyLabel(String(f.family));
  // Excluded = applicable but uncalibrated (excludedLeaves). With no curves every leaf is, so the tag
  // only shows once a version is selected (brief item 4: "Curves selected: ... others are
  // 'uncalibrated' and 'excluded'"). A failed leaf reads "failed" (it nulls the family instead), so it
  // is left out of the tag and the list alike, and the row and the list always agree.
  const failed = new Set(f.leaves.filter(isFailed).map((l) => l.id));
  const excluded = new Set(curves !== null ? f.excludedLeaves.filter((id) => !failed.has(id)) : []);
  // Coverage applies to structural leaves only: the column shows when one of the family's leaves has it.
  const coverageCol = f.leaves.some(hasCoverage);
  return (
    <MetricTreeFamily family={String(f.family)} label={label} status={<FamilyStatus f={f} />} defaultOpen={defaultOpen}>
      <table className="mt-table">
        <caption className="sr-only">{label} leaves</caption>
        <thead>
          <tr>
            <th scope="col">Leaf</th>
            <th scope="col">Raw</th>
            <th scope="col">Scope</th>
            {coverageCol && <th scope="col">Coverage</th>}
            <th scope="col">Anchor</th>
            <th scope="col">Score</th>
          </tr>
        </thead>
        <tbody>
          {f.leaves.map((l, i) => (
            <LeafRow key={`${l.id}|${l.scope}|${i}`} l={l} def={defs[l.id]} curves={curves} excluded={excluded.has(l.id)} coverageCol={coverageCol} />
          ))}
        </tbody>
      </table>
      {excluded.size > 0 && (
        <p className="mt-excluded" data-excluded-leaves>
          Excluded, uncalibrated: {[...excluded].map(leafName).join(", ")}
        </p>
      )}
    </MetricTreeFamily>
  );
}

function Complexity({ s }: { s: ScoredSubject }) {
  const { k, n } = familiesCounted(s);
  const byReason = new Map<string, string[]>();
  for (const e of s.excluded) {
    const words = reasonText(e.reason);
    byReason.set(words, [...(byReason.get(words) ?? []), familyLabel(String(e.family))]);
  }
  const leftOut = [...byReason].map(([words, fams]) => `${fams.join(", ")} (${words})`).join("; ");
  return (
    <p className="mt-complexity" data-complexity>
      <span className="mt-complexity-label">Complexity</span>{" "}
      {s.complexity !== null && Number.isFinite(s.complexity) ? <ScorePill score={s.complexity} /> : <NoValue>{complexityReasonText(s.excluded)}</NoValue>}{" "}
      <span className="tag" data-tag="basic average">
        basic average
      </span>{" "}
      <span className="mt-note" data-families-counted>
        {k} of {n} families
      </span>
      {leftOut && (
        <>
          {" "}
          <span className="mt-note" data-left-out>
            left out: {leftOut}
          </span>
        </>
      )}
    </p>
  );
}

export function MetricTree({ subject, defs }: { subject: ScoredSubject; defs: Readonly<Record<string, LeafDef>> }) {
  const families = Array.isArray(subject.families) ? subject.families : [];
  const defaultOpen = families.length <= OPEN_FAMILIES_MAX;
  return (
    <div className="mt-tree" data-metric-tree-body data-curves={subject.curves ?? "none"}>
      <Complexity s={subject} />
      {families.length === 0 ? (
        <p className="empty">This state has no leaves at this scope.</p>
      ) : (
        families.map((f) => <Family key={String(f.family)} f={f} defs={defs} curves={subject.curves} defaultOpen={defaultOpen} />)
      )}
    </div>
  );
}
