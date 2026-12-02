"use client";
// PrioritiesEditor (G1 brief item 8, wireframe frame v8; ui-priorities-editor): the overlay's priority
// rules in overlay order, with Edit weight and Remove per row, and the "Add a rule" form under them.
//
// Every write is one same-origin JSON fetch to /api/priorities (POST set, DELETE rm); the route
// validates, then spawns `ariadne priorities set|rm` (argv array, no shell). Nothing here writes a
// file or names a path. After a write the page's server data is refreshed (router.refresh()) and the
// table carries aria-busy until it lands. A refused write shows its designed text only: a field error
// under the field it names (ui/lib/priorities.ts problemText), or the code's title and message from
// rule (f) (ERROR_TEXT) under the form or under the row. Never the CLI's message or stderr.
//
// The weight's sign is text ("+" or "−") plus an up or down icon; no palette on this view.
// Remove asks in the row ("Remove this rule? Remove / Keep"), with no modal. After a remove, focus
// moves to the next row's first action (the add form when the table is empty).
import { useEffect, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import type { JobErrorCode } from "../../../src/jobs.ts";
import { ERROR_TEXT } from "@/lib/job-messages";
import {
  MAX_FEATURE, MAX_ROUTE, MAX_WEIGHT, problemFrom, problemText, signedWeight, weightFromText, type MatchKind, type Problem,
} from "@/lib/priorities";
import { Icon } from "./Icon";
import "./PrioritiesEditor.css";

export interface PriorityRow {
  id: string;
  kind: MatchKind;
  /** The route pattern or feature id, shown as text. */
  value: string;
  weight: number;
  source: string;
  /** ISO time the rule was set, and its display text (formatted on the server). */
  at: string;
  atText: string;
}

const ERROR_CODES = new Set(Object.keys(ERROR_TEXT));

type Outcome = { ok: true } | { ok: false; code: JobErrorCode; problem: Problem | null };

async function send(method: "POST" | "DELETE", body: unknown): Promise<Outcome> {
  try {
    const res = await fetch("/api/priorities", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: unknown } } | null;
    if (res.ok && json?.ok === true) return { ok: true };
    const code = typeof json?.error?.code === "string" && ERROR_CODES.has(json.error.code) ? (json.error.code as JobErrorCode) : "internal";
    return { ok: false, code, problem: res.status === 400 ? problemFrom(json) : null };
  } catch {
    return { ok: false, code: "internal", problem: null };
  }
}

function WeightView({ weight }: { weight: number }) {
  const sign = weight > 0 ? "up" : weight < 0 ? "down" : "zero";
  return (
    <span className="prio-weight" data-sign={sign}>
      <Icon name={weight > 0 ? "triangle-up" : weight < 0 ? "triangle-down" : "minus"} size={12} />
      {signedWeight(weight)}
    </span>
  );
}

/** The designed title and message of a CLI error code (rule (f)), announced once. */
function CliError({ code, reload }: { code: JobErrorCode; reload?: boolean }) {
  const t = ERROR_TEXT[code];
  return (
    <div className="prio-cli-error" data-cli-error={code}>
      <p className="job-message">
        <span className="badge badge-failed">
          <Icon name="alert-triangle" />
          {t.title}
        </span>
      </p>
      <p className="job-message" role="alert">
        {t.message}
      </p>
      {reload && (
        <p className="job-message">
          <a href="">Reload the rules</a>
        </p>
      )}
    </div>
  );
}

function FieldError({ id, text }: { id: string; text: string }) {
  return (
    <p id={id} className="field-error" role="alert">
      <Icon name="alert-triangle" size={12} />
      {text}
    </p>
  );
}

type FocusAfter = { kind: "row"; index: number } | { kind: "edit"; id: string } | { kind: "value" } | null;

export function PrioritiesEditor({ target, rules }: { target: string; rules: PriorityRow[] }) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<FocusAfter>(null);
  const [announce, setAnnounce] = useState("");

  // the add form
  const [kind, setKind] = useState<MatchKind>("route");
  const [value, setValue] = useState("");
  const [weightText, setWeightText] = useState("");
  const [adding, setAdding] = useState(false);
  const [addProblem, setAddProblem] = useState<Problem | null>(null);
  const [addCode, setAddCode] = useState<JobErrorCode | null>(null);

  // the rows
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [rowProblem, setRowProblem] = useState<{ id: string; problem: Problem } | null>(null);
  const [rowCode, setRowCode] = useState<{ id: string; code: JobErrorCode } | null>(null);

  const refresh = (after: FocusAfter, message: string) => {
    focusAfter.current = after;
    setAnnounce(message);
    startTransition(() => router.refresh());
  };

  // Focus once the refreshed rules have landed.
  useEffect(() => {
    const after = focusAfter.current;
    const el = root.current;
    if (refreshing || !after || !el) return;
    focusAfter.current = null;
    const rows = el.querySelectorAll<HTMLTableRowElement>("tbody tr[data-rule-id]");
    let next: HTMLElement | null = null;
    if (after.kind === "row") next = (rows[after.index] ?? rows[rows.length - 1])?.querySelector("button") ?? null;
    if (after.kind === "edit") next = el.querySelector<HTMLElement>(`tr[data-rule-id="${after.id}"] [data-action="edit"]`);
    if (after.kind === "value") next = el.querySelector<HTMLElement>("#prio-value");
    // No row left (or the row is gone): the add form's first control.
    next ??= el.querySelector<HTMLElement>('input[name="prio-kind"]:checked');
    next?.focus();
  }, [refreshing, rules]);

  // Focus a control once the render that shows (or re-enables) it has been committed.
  const [focusRequest, setFocusRequest] = useState<{ selector: string; n: number } | null>(null);
  const focusSoon = (selector: string) => setFocusRequest((r) => ({ selector, n: (r?.n ?? 0) + 1 }));
  useEffect(() => {
    if (focusRequest) root.current?.querySelector<HTMLElement>(focusRequest.selector)?.focus();
  }, [focusRequest]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (adding) return;
    setAdding(true);
    setAddProblem(null);
    setAddCode(null);
    const r = await send("POST", { target, match: { [kind]: value }, weight: weightFromText(weightText) });
    setAdding(false);
    if (r.ok) {
      setValue("");
      setWeightText("");
      refresh({ kind: "value" }, "Rule saved.");
      return;
    }
    if (r.problem && (r.problem.field === "match" || r.problem.field === "weight")) {
      setAddProblem(r.problem);
      focusSoon(r.problem.field === "match" ? "#prio-value" : "#prio-weight");
    } else if (r.problem) {
      setAddProblem(r.problem);
    } else {
      setAddCode(r.code);
    }
  };

  const startEdit = (row: PriorityRow) => {
    setConfirming(null);
    setRowProblem(null);
    setRowCode(null);
    setEditing({ id: row.id, text: String(row.weight) });
    focusSoon(`#prio-edit-${row.id}`);
  };

  const cancelEdit = (id: string) => {
    setEditing(null);
    setRowProblem(null);
    focusSoon(`tr[data-rule-id="${id}"] [data-action="edit"]`);
  };

  const saveEdit = async (e: FormEvent, row: PriorityRow) => {
    e.preventDefault();
    if (!editing || rowBusy) return;
    setRowBusy(row.id);
    setRowProblem(null);
    setRowCode(null);
    const r = await send("POST", { target, match: { [row.kind]: row.value }, weight: weightFromText(editing.text) });
    setRowBusy(null);
    if (r.ok) {
      setEditing(null);
      refresh({ kind: "edit", id: row.id }, "Weight saved.");
      return;
    }
    if (r.problem) {
      setRowProblem({ id: row.id, problem: r.problem });
      focusSoon(`#prio-edit-${row.id}`);
    } else {
      setRowCode({ id: row.id, code: r.code });
    }
  };

  const askRemove = (id: string) => {
    setEditing(null);
    setRowProblem(null);
    setRowCode(null);
    setConfirming(id);
    focusSoon(`tr[data-rule-id="${id}"] [data-action="keep"]`);
  };

  const keep = (id: string) => {
    setConfirming(null);
    focusSoon(`tr[data-rule-id="${id}"] [data-action="remove"]`);
  };

  const remove = async (row: PriorityRow, index: number) => {
    if (rowBusy) return;
    setRowBusy(row.id);
    setRowCode(null);
    const r = await send("DELETE", { target, id: row.id });
    setRowBusy(null);
    setConfirming(null);
    if (r.ok) {
      refresh({ kind: "row", index }, "Rule removed.");
      return;
    }
    setRowCode({ id: row.id, code: r.code });
    focusSoon(`tr[data-rule-id="${row.id}"] [data-action="remove"]`);
  };

  const onRowKey = (e: KeyboardEvent, id: string, mode: "edit" | "confirm") => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    if (mode === "edit") cancelEdit(id);
    else keep(id);
  };

  const valueLimit = kind === "route" ? MAX_ROUTE : MAX_FEATURE;
  const valueError = addProblem?.field === "match" ? problemText(addProblem, kind) : null;
  const weightError = addProblem?.field === "weight" ? problemText(addProblem, kind) : null;
  const formError = addProblem && addProblem.field !== "match" && addProblem.field !== "weight" ? problemText(addProblem, kind) : null;

  return (
    <div className="prio-editor" ref={root}>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      {rules.length === 0 ? (
        <p className="empty" data-empty>
          No priority rules for <span className="mono">{target}</span> yet. Add one below, or run{" "}
          <code>ariadne priorities set --target={target} --route=&lt;pattern&gt; --weight=&lt;n&gt;</code>. Baseline rules in{" "}
          <code>configs/{target}.priorities.json</code> are not shown here (see README.md, “Live priorities”).
        </p>
      ) : (
        <div className="table-scroll" role="region" aria-labelledby="prio-caption" tabIndex={0} aria-busy={refreshing ? "true" : undefined} data-rules>
          <table className="facts prio-table">
            <caption id="prio-caption" className="sr-only">
              Priority rules of {target}, in overlay order
            </caption>
            <thead>
              <tr>
                <th scope="col">Match</th>
                <th scope="col">Pattern or feature</th>
                <th scope="col" className="num">
                  Weight
                </th>
                <th scope="col">Source</th>
                <th scope="col">Set at</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rules.map((row, index) => {
                const busy = rowBusy === row.id;
                const isEditing = editing?.id === row.id;
                const isConfirming = confirming === row.id;
                const problem = rowProblem?.id === row.id ? rowProblem.problem : null;
                const code = rowCode?.id === row.id ? rowCode.code : null;
                const editId = `prio-edit-${row.id}`;
                return [
                  <tr key={row.id} data-rule-id={row.id} data-kind={row.kind} aria-busy={busy ? "true" : undefined}>
                    <td data-col="match">{row.kind}</td>
                    <th scope="row" data-col="value" className={row.kind === "route" ? "mono prio-value" : "prio-value"}>
                      {row.value}
                    </th>
                    <td data-col="weight" className="num">
                      {isEditing ? (
                        <form className="prio-edit" noValidate onSubmit={(e) => void saveEdit(e, row)} onKeyDown={(e) => onRowKey(e, row.id, "edit")}>
                          <label className="sr-only" htmlFor={editId}>
                            New weight for {row.value} ({"−"}
                            {MAX_WEIGHT} to {MAX_WEIGHT})
                          </label>
                          <input
                            id={editId}
                            className="prio-input prio-input-weight"
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            value={editing.text}
                            readOnly={busy}
                            aria-invalid={problem ? "true" : undefined}
                            aria-describedby={problem ? `${editId}-error` : undefined}
                            onChange={(e) => setEditing({ id: row.id, text: e.target.value })}
                          />
                          <button type="submit" className="btn" data-action="save" aria-disabled={busy ? "true" : undefined}>
                            {busy ? "Saving…" : "Save"}
                          </button>
                          <button type="button" className="btn" data-action="cancel" disabled={busy} onClick={() => cancelEdit(row.id)}>
                            Cancel
                          </button>
                          {problem && <FieldError id={`${editId}-error`} text={problemText(problem, row.kind)} />}
                        </form>
                      ) : (
                        <WeightView weight={row.weight} />
                      )}
                    </td>
                    <td data-col="source">{row.source}</td>
                    <td data-col="at">
                      <time dateTime={row.at}>{row.atText}</time>
                    </td>
                    <td data-col="actions">
                      {isConfirming ? (
                        <div className="prio-actions" onKeyDown={(e) => onRowKey(e, row.id, "confirm")}>
                          <span>Remove this rule?</span>
                          <button type="button" className="btn" data-action="confirm-remove" aria-disabled={busy ? "true" : undefined} onClick={() => void remove(row, index)}>
                            {busy ? "Saving…" : "Remove"}
                            <span className="sr-only"> {row.value}</span>
                          </button>
                          <button type="button" className="btn" data-action="keep" disabled={busy} onClick={() => keep(row.id)}>
                            Keep
                          </button>
                        </div>
                      ) : isEditing ? null : (
                        <div className="prio-actions">
                          <button type="button" className="btn" data-action="edit" onClick={() => startEdit(row)}>
                            Edit weight<span className="sr-only"> of {row.value}</span>
                          </button>
                          <button type="button" className="btn" data-action="remove" onClick={() => askRemove(row.id)}>
                            Remove<span className="sr-only"> {row.value}</span>
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>,
                  code && (
                    <tr key={`${row.id}-error`} className="prio-row-error" data-row-error={row.id}>
                      <td colSpan={6}>
                        <CliError code={code} reload={code === "not-found"} />
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
      )}

      <section className="panel prio-add" aria-labelledby="prio-add-heading" data-add-form>
        <h2 id="prio-add-heading" className="section-heading">
          Add a rule
        </h2>
        <form noValidate onSubmit={(e) => void add(e)}>
          <fieldset className="prio-add-fields" disabled={adding} aria-busy={adding ? "true" : undefined}>
            <legend className="sr-only">New rule</legend>
            <fieldset className="prio-kind">
              <legend className="prio-label">Match</legend>
              <label>
                <input type="radio" name="prio-kind" value="route" checked={kind === "route"} onChange={() => setKind("route")} />
                Route pattern
              </label>
              <label>
                <input type="radio" name="prio-kind" value="feature" checked={kind === "feature"} onChange={() => setKind("feature")} />
                Feature
              </label>
            </fieldset>
            <div className="prio-field">
              <label className="prio-label" htmlFor="prio-value">
                {kind === "route" ? "Pattern" : "Feature id"} (1{"–"}
                {valueLimit} characters)
              </label>
              <input
                id="prio-value"
                className="prio-input prio-input-value"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={value}
                aria-invalid={valueError ? "true" : undefined}
                aria-describedby={valueError ? "prio-value-error" : undefined}
                onChange={(e) => setValue(e.target.value)}
              />
              {valueError && <FieldError id="prio-value-error" text={valueError} />}
            </div>
            <div className="prio-field">
              <label className="prio-label" htmlFor="prio-weight">
                Weight ({"−"}
                {MAX_WEIGHT} to {MAX_WEIGHT})
              </label>
              <input
                id="prio-weight"
                className="prio-input prio-input-weight"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={weightText}
                aria-invalid={weightError ? "true" : undefined}
                aria-describedby={weightError ? "prio-weight-error" : undefined}
                onChange={(e) => setWeightText(e.target.value)}
              />
              {weightError && <FieldError id="prio-weight-error" text={weightError} />}
            </div>
            <button type="submit" className="btn btn-solid prio-submit" data-action="add">
              {adding ? "Saving…" : "Add rule"}
            </button>
          </fieldset>
        </form>
        {formError && <FieldError id="prio-form-error" text={formError} />}
        {addCode && <CliError code={addCode} />}
      </section>
    </div>
  );
}
