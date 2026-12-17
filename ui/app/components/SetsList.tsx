"use client";
// The Sets tab's list (pass 1 grafts 4 and 5): one compact row per crawl set (option A), grouped by
// target with the newest set as the row and the older ones folded under "N earlier sets" (option B),
// and a filter by target or role (option A). The filter only hides rows on this page; it reads nothing
// and writes nothing. With no script, every row and fold is there and the field does nothing.
//
// Pass 3, option B: the list is one row per target (its newest set: status, states, viewports, how many
// earlier sets), a link that opens the target's sheet (the sets page renders it, docked beside the list
// from 1100 px): every set of the target as the full set row, each with its change since the previous
// crawl (graft 4), and the target's Priorities. The row keeps "Open set" for the newest set. While the
// filter has words, the matching sets show flat as full set rows, as before.
import { useState } from "react";
import { changeWords, rowMatches, type SetRow, type TargetGroup } from "@/lib/sets-list";
import { NotMeasuredBadge, RunningBadge, StaleBadge, UnfinishedBadge } from "./Badges";
import { Icon } from "./Icon";
import { SheetLink } from "./Sheet";

function Status({ row }: { row: Extract<SetRow, { readable: true }> }) {
  const b = row.badges;
  if (!b.running && !b.unfinished && !b.stale && !b.notMeasured) {
    return (
      <span className="ok-text">
        <Icon name="check" />
        Measured
      </span>
    );
  }
  return (
    <span className="badges" data-set-badges>
      {b.running && <RunningBadge />}
      {b.unfinished && <UnfinishedBadge />}
      {b.stale && <StaleBadge />}
      {b.notMeasured && <NotMeasuredBadge />}
    </span>
  );
}

export function Row({ row }: { row: SetRow }) {
  if (!row.readable) {
    return (
      <li className="set-row" data-set-id={row.id} data-readable="false">
        <span className="set-row-name">
          <span className="mono">{row.id}</span>
          <time className="set-time" dateTime={row.createdAt}>
            {row.when}
          </time>
        </span>
        <span className="why set-row-unreadable">Could not read this set. Its set.json is missing or is not a crawl set manifest.</span>
      </li>
    );
  }
  const href = `/sets/${encodeURIComponent(row.id)}`;
  return (
    <li className="set-row" data-set-id={row.id}>
      <span className="set-row-name">
        <b>
          {row.target} <span className="set-role">· {row.role}</span>
        </b>
        <time className="set-time" dateTime={row.createdAt}>
          {row.when}
        </time>
      </span>
      <span className="set-row-mode">
        <span className="tag" data-mode={row.mode}>
          {row.mode}
        </span>
      </span>
      <span className="set-chips" aria-label={`Members: ${row.chips.map((c) => `${c.name} ${c.coverage ?? "pending"}`).join(", ")}`} role="img">
        {row.chips.map((c) => (
          <span key={c.name} className="chip" data-pending={c.coverage === null ? "" : undefined} aria-hidden="true">
            <Icon name={c.coverage === null ? "circle-dashed" : c.coverage === "complete" ? "circle-filled" : "circle-half"} size={10} />
            {c.name}
            {c.coverage === null && " · pending"}
          </span>
        ))}
      </span>
      <span className="set-states" data-states>
        {row.states} {row.states === 1 ? "state" : "states"}
      </span>
      {row.change && (
        <span className="set-change why" data-change>
          {changeWords(row.change)}
        </span>
      )}
      <span className="set-row-status">
        <Status row={row} />
      </span>
      <span className="set-row-links">
        <a href={href} data-open-set>
          Open set<span className="sr-only"> {row.target} · {row.role}, {row.when}</span>
          <Icon name="chevron-right" />
        </a>
      </span>
    </li>
  );
}

/** The words of a set's state for its target row: the worst badge, else "Measured". */
function statusWords(b: Extract<SetRow, { readable: true }>["badges"]): { word: string; icon: "play" | "circle-dashed" | "refresh-cw" | "circle" | "check"; tone?: string } {
  if (b.running) return { word: "Running", icon: "play" };
  if (b.unfinished) return { word: "Unfinished crawl", icon: "circle-dashed" };
  if (b.stale) return { word: "Stale scores", icon: "refresh-cw" };
  if (b.notMeasured) return { word: "Not measured", icon: "circle" };
  return { word: "Measured", icon: "check", tone: "ok" };
}

/** One target: its newest set, and a link to the target's sheet with every set of it. */
function TargetRow({ g }: { g: TargetGroup }) {
  const [latest, ...earlier] = g.rows;
  if (!latest.readable || g.target === null) return <Row row={latest} />;
  const st = statusWords(latest.badges);
  const sub = [
    st.word,
    `${latest.states} ${latest.states === 1 ? "state" : "states"}`,
    `${latest.chips.length} ${latest.chips.length === 1 ? "viewport" : "viewports"}`,
    latest.when,
    earlier.length > 0 ? `${earlier.length} earlier` : null,
  ].filter(Boolean);
  return (
    <li className="target-row" data-target={g.target} data-latest-set-id={latest.id}>
      <SheetLink name="target" k={g.key} className="row">
        <span className="lead-icon" data-tone={st.tone} aria-hidden="true">
          <Icon name={st.icon} size={18} />
        </span>
        <span className="row-text">
          <span className="row-title">
            {latest.target} <span className="set-role">· {latest.role}</span>
          </span>
          {" "}
          <span className="row-sub">{sub.join(" · ")}</span>
        </span>
        <span className="row-trail" aria-hidden="true">
          <Icon name="chevron-right" size={18} />
        </span>
      </SheetLink>
      <span className="target-row-links">
        <a href={`/sets/${encodeURIComponent(latest.id)}`} data-open-set>
          Open set<span className="sr-only"> {latest.target} · {latest.role}, {latest.when}</span>
          <Icon name="chevron-right" />
        </a>
      </span>
    </li>
  );
}

export function SetsList({ groups, total }: { groups: TargetGroup[]; total: number }) {
  const [query, setQuery] = useState("");
  const shown = groups.filter((g) => g.rows.some((r) => rowMatches(r, query)));
  const matching = groups.reduce((n, g) => n + g.rows.filter((r) => rowMatches(r, query)).length, 0);
  const filtering = query.trim() !== "";
  return (
    <>
      <div className="sets-filter">
        <label htmlFor="sets-filter" className="eyebrow">
          Filter by target or role
        </label>
        <input id="sets-filter" type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" spellCheck={false} data-sets-filter />
        <p className="filter-status" role="status" data-filter-status>
          {filtering ? (matching === 0 ? `No set matches “${query.trim()}”.` : `${matching} of ${total} sets match.`) : ""}
        </p>
      </div>
      {shown.length > 0 && !filtering && (
        <ul className="rows target-rows" aria-label="Crawl sets by target, newest first">
          {shown.map((g) => (
            <TargetRow key={g.key} g={g} />
          ))}
        </ul>
      )}
      {shown.length > 0 && filtering && (
        <ul className="set-rows" aria-label="Crawl sets that match, newest first">
          {shown.flatMap((g) => g.rows.filter((r) => rowMatches(r, query))).map((r) => (
            <Row key={r.id} row={r} />
          ))}
        </ul>
      )}
    </>
  );
}
