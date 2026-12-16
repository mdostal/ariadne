"use client";
// The Sets tab's list (pass 1 grafts 4 and 5): one compact row per crawl set (option A), grouped by
// target with the newest set as the row and the older ones folded under "N earlier sets" (option B),
// and a filter by target or role (option A). The filter only hides rows on this page; it reads nothing
// and writes nothing. With no script, every row and fold is there and the field does nothing.
import { useState } from "react";
import { rowMatches, type SetRow, type TargetGroup } from "@/lib/sets-list";
import { NotMeasuredBadge, RunningBadge, StaleBadge, UnfinishedBadge } from "./Badges";
import { Icon } from "./Icon";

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

function Row({ row }: { row: SetRow }) {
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
      <span className="set-row-status">
        <Status row={row} />
      </span>
      <span className="set-row-links">
        {row.priorities && (
          <a href={`/targets/${encodeURIComponent(row.target)}/priorities`} data-priorities-link>
            Priorities<span className="sr-only"> of {row.target}</span>
          </a>
        )}
        <a href={href} data-open-set>
          Open set<span className="sr-only"> {row.target} · {row.role}, {row.when}</span>
          <Icon name="chevron-right" />
        </a>
      </span>
    </li>
  );
}

function Group({ g, query }: { g: TargetGroup; query: string }) {
  const [latest, ...earlier] = g.rows;
  if (query.trim() !== "") {
    // Filtering: the matching rows of the target, flat, so a match in an older set is not hidden in a fold.
    return (
      <>
        {g.rows
          .filter((r) => rowMatches(r, query))
          .map((r) => (
            <Row key={r.id} row={r} />
          ))}
      </>
    );
  }
  return (
    <>
      <Row row={latest} />
      {earlier.length > 0 && (
        <li className="earlier-row" data-earlier={g.target ?? ""}>
          <details className="earlier">
            <summary>
              <Icon name="chevron-down" />
              {earlier.length === 1 ? "1 earlier set" : `${earlier.length} earlier sets`}
              <span className="sr-only"> of {g.target}</span>
            </summary>
            <ul className="set-rows">
              {earlier.map((r) => (
                <Row key={r.id} row={r} />
              ))}
            </ul>
          </details>
        </li>
      )}
    </>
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
      {shown.length > 0 && (
        <ul className="set-rows" aria-label="Crawl sets by target, newest first">
          {shown.map((g) => (
            <Group key={g.key} g={g} query={query} />
          ))}
        </ul>
      )}
    </>
  );
}
