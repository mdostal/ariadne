"use client";
// The Suggestions panel's three sections (G1 brief item 11; ui-suggestions-panel): New, Accepted and a
// collapsed Rejected list. The page builds every row from the read library; this component only shows
// them and sends the writes: one same-origin JSON POST to /api/flows per Accept, Reject or "Accept
// instead", then router.refresh() re-reads the page from the read library. It computes no ranking: the
// cards arrive in the read library's order, and grouping by feature keeps that order inside each group.
//
// Keyboard and accessibility (item 11): each card is an <article> named by its heading; the Priority
// field has a visible label and its error is linked by aria-describedby; action buttons name their
// target ("Accept Publish a post") and stay focusable while saving (aria-disabled, "Saving…"); a failed
// write shows the code's designed title and message inside the card in a role="alert" region; after a
// write, focus moves to the next card's heading; the Rejected section is a <details> element. Every
// crawled string is a React text node.
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { JobErrorCode } from "../../../src/jobs.ts";
import {
  groupByFeature, NEW_SHOWN, parsePriorityField, postFlows, PRIORITY_FIELD_ERROR, priorityText, WRITE_ERROR_TEXT,
  type AcceptedRow, type FeatureHeading, type FlowsAction, type RejectedRow, type SuggestionCard,
} from "@/lib/suggestions";
import { SuggestionBadge } from "./Badges";
import { Icon } from "./Icon";

interface Props {
  setId: string;
  cards: SuggestionCard[];
  features: Record<string, FeatureHeading>;
  accepted: AcceptedRow[];
  rejected: RejectedRow[];
}

/** `m` without key `k` (a new object). */
function without<T>(m: Record<string, T>, k: string): Record<string, T> {
  const out = { ...m };
  delete out[k];
  return out;
}

/** Where focus goes once the refreshed list has rendered: a card heading, or a section heading. */
type FocusTarget = { kind: "card"; id: string } | { kind: "section"; id: "accepted" | "new" };

function WriteError({ code }: { code: JobErrorCode }) {
  const t = WRITE_ERROR_TEXT[code] ?? WRITE_ERROR_TEXT.internal;
  return (
    <div className="sugg-error" role="alert" data-write-error={code}>
      <Icon name="alert-triangle" />
      <p>
        <strong>{t.title}.</strong> {t.message}
      </p>
    </div>
  );
}

export function SuggestionList({ setId, cards, features, accepted, rejected }: Props) {
  const router = useRouter();
  const ids = useId();
  const [refreshing, startRefresh] = useTransition();
  const [showAll, setShowAll] = useState(false);
  const [priority, setPriority] = useState<Record<string, string>>({});
  const [fieldError, setFieldError] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, JobErrorCode>>({});
  const focusAfter = useRef<FocusTarget | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const shown = showAll ? cards : cards.slice(0, NEW_SHOWN);
  const groups = groupByFeature(shown);

  // After a write's refresh lands (new props), move focus to the next card's heading (item 11).
  useEffect(() => {
    const target = focusAfter.current;
    if (!target || !root.current) return;
    const selector =
      target.kind === "card" ? `[data-card-heading="${target.id}"]` : `[data-section-heading="${target.id}"]`;
    const el = root.current.querySelector<HTMLElement>(selector) ?? root.current.querySelector<HTMLElement>('[data-section-heading="new"]');
    if (el) {
      focusAfter.current = null;
      el.focus();
    }
  }, [cards, accepted, rejected]);

  /** The card after `id` in what is shown (else the one before it), or the Accepted heading. */
  function nextFocus(id: string): FocusTarget {
    const i = shown.findIndex((c) => c.id === id);
    const next = shown[i + 1] ?? shown[i - 1];
    return next ? { kind: "card", id: next.id } : { kind: "section", id: "accepted" };
  }

  async function write(id: string, action: FlowsAction, value: number | null, focus: FocusTarget) {
    if (saving[id]) return;
    setSaving((s) => ({ ...s, [id]: true }));
    setFailed((m) => without(m, id));
    const r = await postFlows({ action, setId, id, priority: value });
    if (r.ok) {
      focusAfter.current = focus;
      startRefresh(() => router.refresh());
    } else {
      // A refused priority (400, field priority) is the field's own error; anything else is the code's text.
      if (r.field === "priority") setFieldError((e) => ({ ...e, [id]: true }));
      else setFailed((f) => ({ ...f, [id]: r.code }));
    }
    setSaving((m) => without(m, id));
  }

  function accept(c: SuggestionCard) {
    const value = parsePriorityField(priority[c.id] ?? "");
    if (value === "invalid") {
      setFieldError((e) => ({ ...e, [c.id]: true }));
      return;
    }
    setFieldError((m) => without(m, c.id));
    void write(c.id, "accept", value, nextFocus(c.id));
  }

  function reject(c: SuggestionCard) {
    setFieldError((m) => without(m, c.id));
    void write(c.id, "reject", null, nextFocus(c.id));
  }

  return (
    <div className="sugg-panel" ref={root} aria-busy={refreshing || undefined}>
      {/* ---------- New ---------- */}
      <section className="sugg-section" aria-labelledby={`${ids}-new`} data-section="new">
        <h2 id={`${ids}-new`} className="section-heading" tabIndex={-1} data-section-heading="new">
          New <span className="count">{cards.length}</span>
        </h2>
        {cards.length === 0 ? (
          <p className="muted" data-empty="new">
            No new suggestions: every suggestion of this set is accepted or rejected.
          </p>
        ) : (
          <>
            <p className="muted sugg-rank-note">Ranked by score, grouped by feature.</p>
            <div id={`${ids}-new-list`} className="sugg-groups">
              {groups.map((g) => {
                const heading = g.featureId === null ? null : features[g.featureId] ?? { label: g.featureId, href: null };
                const gid = `${ids}-g-${g.cards[0].id}`;
                return (
                  <section key={g.featureId ?? "\u0000none"} className="sugg-group" aria-labelledby={gid} data-feature-group={g.featureId ?? ""}>
                    <h3 id={gid} className="sugg-group-heading">
                      {heading === null ? (
                        "No feature"
                      ) : (
                        <>
                          Feature: <span className="sugg-feature-name">{heading.label}</span>
                          {heading.href && (
                            <>
                              {" "}
                              <a href={heading.href} data-features-link>
                                Features<span className="sr-only"> view for {heading.label}</span>
                              </a>
                            </>
                          )}
                        </>
                      )}
                    </h3>
                    {g.cards.map((c) => {
                      const hid = `${ids}-c-${c.id}`;
                      const pid = `${ids}-p-${c.id}`;
                      const eid = `${ids}-pe-${c.id}`;
                      const busy = saving[c.id] === true;
                      const badField = fieldError[c.id] === true;
                      return (
                        <article key={c.id} className="sugg-card panel" aria-labelledby={hid} data-suggestion-id={c.id}>
                          <div className="sugg-card-head">
                            <h4 id={hid} className="sugg-name" tabIndex={-1} data-card-heading={c.id}>
                              {c.name}
                            </h4>
                            <SuggestionBadge status="new" />
                            <span className="tag sugg-score" data-score={c.score}>
                              score {c.score}
                            </span>
                            <ul className="sugg-viewports" aria-label="Seen in viewports">
                              {c.viewports.map((v) => (
                                <li key={v} className="tag" data-viewport={v}>
                                  {v}
                                </li>
                              ))}
                            </ul>
                          </div>
                          <p className="sugg-path" data-path>
                            from {c.from} → to {c.to}
                          </p>
                          <ul className="sugg-evidence" aria-label="Evidence">
                            {c.evidence.map((e, i) => (
                              <li key={i} data-evidence-rule={e.rule}>
                                <span className="sugg-rule">{e.rule}</span> · <span className="sugg-detail">{e.detail}</span>
                                {" · "}
                                {e.href ? (
                                  <a href={e.href} data-evidence-link>
                                    state {e.stateId.slice(0, 8)}…
                                  </a>
                                ) : (
                                  <span className="muted">state {e.stateId.slice(0, 8)}…</span>
                                )}
                              </li>
                            ))}
                          </ul>
                          <div className="sugg-actions">
                            <label htmlFor={pid} className="sugg-priority-label">
                              Priority<span className="sr-only"> for {c.name}</span> (−100 to 100, optional)
                            </label>
                            <input
                              id={pid}
                              className="sugg-priority"
                              type="text"
                              inputMode="numeric"
                              autoComplete="off"
                              value={priority[c.id] ?? ""}
                              aria-invalid={badField || undefined}
                              aria-describedby={badField ? eid : undefined}
                              onChange={(e) => {
                                const v = e.target.value;
                                setPriority((p) => ({ ...p, [c.id]: v }));
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  if (!busy) accept(c);
                                }
                              }}
                              data-priority-input
                            />
                            <button
                              type="button"
                              className="btn btn-solid"
                              aria-disabled={busy || undefined}
                              onClick={() => !busy && accept(c)}
                              data-action="accept"
                            >
                              {busy ? "Saving…" : "Accept"}
                              <span className="sr-only"> {c.name}</span>
                            </button>
                            <button
                              type="button"
                              className="btn"
                              aria-disabled={busy || undefined}
                              onClick={() => !busy && reject(c)}
                              data-action="reject"
                            >
                              {busy ? "Saving…" : "Reject"}
                              <span className="sr-only"> {c.name}</span>
                            </button>
                          </div>
                          {badField && (
                            <p id={eid} className="field-error" data-field-error="priority">
                              {PRIORITY_FIELD_ERROR}
                            </p>
                          )}
                          {failed[c.id] && <WriteError code={failed[c.id]} />}
                        </article>
                      );
                    })}
                  </section>
                );
              })}
            </div>
            {cards.length > NEW_SHOWN && (
              <button
                type="button"
                className="btn sugg-show-all"
                aria-expanded={showAll}
                aria-controls={`${ids}-new-list`}
                onClick={() => setShowAll((v) => !v)}
                data-show-all
              >
                {showAll ? `Show the top ${NEW_SHOWN}` : `Show all (${cards.length})`}
              </button>
            )}
          </>
        )}
      </section>

      {/* ---------- Accepted ---------- */}
      <section className="sugg-section" aria-labelledby={`${ids}-accepted`} data-section="accepted">
        <h2 id={`${ids}-accepted`} className="section-heading" tabIndex={-1} data-section-heading="accepted">
          Accepted <span className="count">{accepted.length}</span>
        </h2>
        {accepted.length === 0 ? (
          <p className="muted" data-empty="accepted">
            None accepted yet. An accepted suggestion becomes a flow named sugg-&lt;8 hex&gt; in the Flows table.
          </p>
        ) : (
          <ul className="sugg-rows">
            {accepted.map((a) => (
              <li key={a.id} className="sugg-row" data-accepted-id={a.id}>
                <SuggestionBadge status="accepted" />
                <span className="sugg-row-name">{a.name}</span>
                {a.flowHref ? (
                  <a className="flow-id" href={a.flowHref} data-flow-link>
                    {a.flowId}
                  </a>
                ) : (
                  <span className="flow-id">{a.flowId}</span>
                )}
                <span className="sugg-row-priority" data-priority={a.priority ?? ""}>
                  {priorityText(a.priority)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ---------- Rejected ---------- */}
      <details className="sugg-section sugg-rejected" data-section="rejected">
        <summary className="section-heading">Rejected ({rejected.length})</summary>
        {rejected.length === 0 ? (
          <p className="muted" data-empty="rejected">
            None rejected.
          </p>
        ) : (
          <ul className="sugg-rows">
            {rejected.map((r) => {
              const busy = saving[r.id] === true;
              return (
                <li key={r.id} className="sugg-row" data-rejected-id={r.id}>
                  <SuggestionBadge status="rejected" />
                  <span className="sugg-row-name">{r.name}</span>
                  <span className="sugg-row-evidence">{r.evidence}</span>
                  <span className="sugg-row-time">{r.at ? `rejected ${r.at}` : ""}</span>
                  <button
                    type="button"
                    className="btn"
                    aria-disabled={busy || undefined}
                    onClick={() => !busy && void write(r.id, "accept", null, { kind: "section", id: "accepted" })}
                    data-action="accept-instead"
                  >
                    {busy ? "Saving…" : "Accept instead"}
                    <span className="sr-only"> {r.name}</span>
                  </button>
                  {failed[r.id] && <WriteError code={failed[r.id]} />}
                </li>
              );
            })}
          </ul>
        )}
      </details>
    </div>
  );
}
