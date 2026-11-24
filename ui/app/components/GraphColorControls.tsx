"use client";
// GraphColorControls (ui-graph-color-filter, G1 brief view 18a): the App graph's "Colour by" menu, the
// scope radios and the curves selector. The menu is a native <select> (the brief's single-select column
// picker, grouped by family): "None", one group of state-level leaves per family, then Scores, whose
// family and complexity options stay disabled and read "not yet calibrated" until a curves version
// resolves (rule (c)). The options come from the server page (ui/lib/graph-color.ts colorGroups); every
// choice is a URL parameter the page checks again (color, scope, curves), never echoed.
// No inline style (CSP): layout is graph.css.
import { useId } from "react";
import type { ColorGroup } from "@/lib/graph-color";
import { SCOPE_LABEL, type Scope } from "@/lib/score-words";

export interface ColorControlsProps {
  groups: ColorGroup[];
  color: string;
  scope: Scope;
  /** The value the curves selector shows (selectedCurves: the graded version, or "none"). */
  curves: string;
  curvesOptions: { name: string; current: boolean }[];
  /** Why colour cannot be chosen (no scores, or scores from another graph); null when it can. */
  disabledNote: string | null;
  /** A colour, scope or curves change is on its way from the server. */
  pending: boolean;
  onChange: (patch: { color?: string; scope?: Scope; curves?: string }) => void;
}

function Options({ group }: { group: ColorGroup }) {
  return (
    <>
      {group.options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled} data-color-option={o.value}>
          {o.label}
        </option>
      ))}
    </>
  );
}

export function GraphColorControls({ groups, color, scope, curves, curvesOptions, disabledNote, pending, onChange }: ColorControlsProps) {
  const uid = useId();
  const off = disabledNote !== null;
  return (
    <div className="graph-color" data-color-controls>
      <label className="graph-field">
        <span className="graph-field-label">Colour by</span>
        <select value={color} disabled={off} onChange={(e) => onChange({ color: e.target.value })} data-color-select aria-describedby={off ? `${uid}-note` : undefined}>
          {groups.map((g) =>
            g.label ? (
              <optgroup key={g.label} label={g.label}>
                <Options group={g} />
              </optgroup>
            ) : (
              <Options key="none" group={g} />
            ),
          )}
        </select>
      </label>
      <fieldset className="graph-hops" disabled={off}>
        <legend>Scope</legend>
        {(["fold", "page"] as const).map((s) => (
          <label key={s} className="graph-radio">
            <input type="radio" name={`${uid}-scope`} value={s} checked={scope === s} onChange={() => onChange({ scope: s })} data-scope={s} />
            {SCOPE_LABEL[s]}
          </label>
        ))}
      </fieldset>
      <label className="graph-field">
        <span className="graph-field-label">Curves</span>
        <select value={curves} disabled={off} onChange={(e) => onChange({ curves: e.target.value })} data-curves-select>
          {curvesOptions.map((c) => (
            <option key={c.name} value={c.name}>
              {c.current ? `${c.name} (current)` : c.name}
            </option>
          ))}
          <option value="none">none (uncalibrated)</option>
        </select>
      </label>
      {off && (
        <p id={`${uid}-note`} className="muted graph-note" data-color-note>
          {disabledNote}
        </p>
      )}
      <p role="status" className="muted graph-note" data-color-status={pending ? "pending" : "idle"}>
        {pending ? "Updating the colours…" : ""}
      </p>
    </div>
  );
}
