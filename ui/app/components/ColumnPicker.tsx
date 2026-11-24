"use client";
// ColumnPicker (G1 brief, rule (b)): a disclosure panel, not a modal. Leaves are listed under their
// family (from the leaf registry, passed in by the server page) in one fieldset each with a "k of n"
// count; the State group is always shown; the Scores group holds the family scores and complexity.
// Presets apply in one click (buttons with aria-pressed) and can be edited afterwards; Flows is listed
// disabled with its reason. A column may carry a note after its label (the Flows table's optional
// "B seconds (relative)", ui-engine-ab: engine B's total, not a leaf). At most 7 information groups: at 7, every control that would add an eighth
// is disabled and the visible text says why. The choice lives in the URL (`cols`), so a view can be
// shared; the server page clamps whatever `cols` asks for to the same limit (ui/lib/columns.ts).
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import {
  canAddLeaf, canAddScores, clampSelection, GROUP_LIMIT_TEXT, groupCount, MAX_GROUPS, memberGroupCount, presetOf, serializeCols,
  type ColumnFamily, type Preset, type Selection,
} from "@/lib/columns";

export interface ColumnPickerProps {
  families: ColumnFamily[];
  presets: Preset[];
  selection: Selection;
  /** The page path the choice is applied to (no query). */
  action: string;
  /** The other URL parameters of the view, kept as they are. */
  keep: Record<string, string>;
  /** The always-shown identity group: its name and its columns (default: the States table's State group). */
  identity?: { label: string; columns: string };
  /**
   * The Flows table (ui-flows): the number of viewport member groups shown. Each member's block is one
   * information group holding the same columns, so ticking a leaf never adds a group; the count is
   * identity + members + Scores (memberGroupCount). Absent: groups are families (the States table).
   */
  memberGroups?: number;
}

export function ColumnPicker({ families, presets, selection, action, keep, identity, memberGroups }: ColumnPickerProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Selection>(selection);
  const id = useId();
  const panelId = `${id}-panel`;
  const limitId = `${id}-limit`;

  const go = (sel: Selection): void => {
    const q = new URLSearchParams(keep);
    q.set("cols", serializeCols(clampSelection(sel, families)));
    router.push(`${action}?${q.toString()}`);
  };
  const current = presetOf(selection, presets);
  const currentLabel = presets.find((p) => p.id === current)?.label ?? "custom";
  const byMember = typeof memberGroups === "number";
  const groups = byMember ? memberGroupCount(draft, memberGroups) : groupCount(draft, families);
  const atLimit = groups >= MAX_GROUPS;

  const toggleLeaf = (leafId: string, on: boolean): void =>
    setDraft((d) => ({ ...d, leaves: on ? [...d.leaves, leafId] : d.leaves.filter((x) => x !== leafId) }));

  return (
    <div className="column-picker">
      <button
        type="button"
        className="btn"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setDraft(selection);
          setOpen((o) => !o);
        }}
      >
        Columns · {currentLabel}
      </button>
      <section id={panelId} className="panel column-picker-panel" aria-label="Columns" hidden={!open}>
        <div className="picker-presets" role="group" aria-label="Presets">
          <span className="picker-label">Presets</span>
          {presets.map((p) =>
            p.selection === null ? (
              <span key={p.id} className="picker-preset-off">
                <button type="button" className="btn" disabled aria-pressed={false} aria-describedby={`${id}-${p.id}-reason`}>
                  {p.label}
                </button>
                <span id={`${id}-${p.id}-reason`} className="picker-note">
                  {p.reason}
                </span>
              </span>
            ) : (
              <button
                key={p.id}
                type="button"
                className="btn"
                aria-pressed={current === p.id}
                data-preset={p.id}
                onClick={() => go(p.selection as Selection)}
              >
                {p.label}
              </button>
            ),
          )}
        </div>
        <p className="picker-row">
          <strong>{identity?.label ?? "State"}</strong> <span className="tag">always shown</span> {identity?.columns ?? "route, title, coverage"}
        </p>
        {families.map((f) => {
          const on = f.leaves.filter((l) => draft.leaves.includes(l.id)).length;
          return (
            <fieldset key={f.id} className="picker-family" data-family={f.id}>
              <legend>
                {f.label}{" "}
                <span className="picker-count">
                  {on} of {f.leaves.length}
                </span>
              </legend>
              {f.leaves.map((l) => {
                const checked = draft.leaves.includes(l.id);
                const allowed = byMember || canAddLeaf(draft, families, l.id);
                return (
                  <label key={l.id} className="picker-option">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && !allowed}
                      aria-describedby={!checked && !allowed ? limitId : undefined}
                      data-leaf={l.id}
                      onChange={(e) => toggleLeaf(l.id, e.target.checked)}
                    />
                    {l.label}
                    {l.note && <span className="picker-note"> · {l.note}</span>}
                  </label>
                );
              })}
            </fieldset>
          );
        })}
        <fieldset className="picker-family" data-family="scores">
          <legend>Scores</legend>
          {(["families", "complexity"] as const).map((k) => {
            const checked = draft[k];
            const allowed = byMember ? draft.families || draft.complexity || groups < MAX_GROUPS : canAddScores(draft, families);
            return (
              <label key={k} className="picker-option">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && !allowed}
                  aria-describedby={!checked && !allowed ? limitId : undefined}
                  data-score-col={k}
                  onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.checked }))}
                />
                {k === "families" ? "family scores" : "complexity"}
              </label>
            );
          })}
        </fieldset>
        <p className="picker-row" data-group-count>
          {groups} of {MAX_GROUPS} groups shown.
          {atLimit && (
            <span id={limitId} className="picker-limit">
              {" "}
              {GROUP_LIMIT_TEXT}
            </span>
          )}
        </p>
        <div className="job-actions">
          <button type="button" className="btn btn-solid" onClick={() => go(draft)}>
            Apply columns
          </button>
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Close
          </button>
        </div>
      </section>
    </div>
  );
}
