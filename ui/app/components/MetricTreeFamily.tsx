"use client";
// One family row of the Metric tree (G1 brief item 4; ui-metric-tree-panel): a disclosure. The row is a
// <button type="button" aria-expanded aria-controls> naming the family; its status (score or reason)
// sits beside it and describes it; the region holds the family's leaf table, rendered on the server and
// passed in as children. Enter or Space toggles it (native button behaviour) and focus stays on the
// button. Before hydration the region shows its default state (open when the tree has four families
// or fewer) and the button does nothing; `data-ready` marks the row once it has hydrated.
import { useEffect, useId, useState, type ReactNode } from "react";

export function MetricTreeFamily({ family, label, status, defaultOpen, children }: {
  /** The family id (data attribute only). */
  family: string;
  /** The family's name, the button's text ("Items"). */
  label: string;
  /** The family's score or reason, shown beside the button and announced as its description. */
  status: ReactNode;
  defaultOpen: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const regionId = `${id}-leaves`;
  const statusId = `${id}-status`;
  return (
    <div className="mt-family" data-family={family} data-ready={ready ? "" : undefined}>
      <h3 className="mt-family-head">
        <button
          type="button"
          className="mt-toggle"
          aria-expanded={open}
          aria-controls={regionId}
          aria-describedby={statusId}
          onClick={() => setOpen((o) => !o)}
          data-family-toggle
        >
          <span aria-hidden="true" className="mt-chevron">
            {open ? "▾" : "▸"}
          </span>
          {label}
        </button>
        <span id={statusId} className="mt-status" data-family-status>
          {status}
        </span>
      </h3>
      <div id={regionId} className="mt-leaves" hidden={!open} data-family-region>
        {children}
      </div>
    </div>
  );
}
