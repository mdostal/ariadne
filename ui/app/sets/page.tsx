// /sets: the Sets tab (pass 1, option C's IA: the set list moved here from `/`, which is now the inbox).
// One compact row per crawl set (option A), grouped by target, newest first, with the older sets of a
// target folded under "N earlier sets" (option B), and a filter by target or role (option A). Each row:
// target · role, created time, mode, its members (coverage icon, or pending), its state count, the set
// badges, the target's Priorities link (slug targets) and "Open set". The members table with each
// member's States and App overview links is on the set page. Snapshots that belong to no listed set are
// under "Other snapshots", as before. Reads go through lib/inbox.ts (listRuns, once per request).
//
// Pass 3, option B: one row per target, each a link to the target's sheet (docked beside the list from
// 1100 px): every set of the target as its full row, newest first, each with its change in states since
// the previous crawl of the same target and role (graft 4, computed from the listing this page already
// read), and the target's Priorities. "Other snapshots" is a fold of its own. The h1 and the document
// title say "Sets", as the tab does.
import type { Metadata } from "next";
import { plural } from "@/lib/format";
import { EXPLAIN } from "@/lib/explain";
import { hasPriorities, loadInbox } from "@/lib/inbox";
import { groupSets } from "@/lib/sets-list";
import type { SnapshotSummary } from "@/lib/read";
import { CoverageCountsView, CoverageKey, CrawlStatus, MemberScores, setBadges } from "../components/Badges";
import { Explain } from "../components/Explain";
import { MemberLinks } from "../components/MembersTable";
import { Row, SetsList } from "../components/SetsList";
import { Sheet, type SheetEntry } from "../components/Sheet";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sets · Ariadne" };

function OtherSnapshots({ others }: { others: SnapshotSummary[] }) {
  return (
    <section className="panel" aria-labelledby="other-heading">
      <h2 id="other-heading" className="section-heading">
        Other snapshots<span className="count"> {others.length}</span>
      </h2>
      <div className="table-scroll" role="region" aria-labelledby="other-caption" tabIndex={0}>
        <table className="facts">
          <caption id="other-caption" className="sr-only">
            {plural(others.length, "snapshot")} outside any crawl set, newest first
          </caption>
          <thead>
            <tr>
              <th scope="col">Snapshot</th>
              <th scope="col">Target · role</th>
              <th scope="col">Viewport</th>
              <th scope="col">Crawl</th>
              <th scope="col" className="num">
                States
              </th>
              <th scope="col">Coverage</th>
              <th scope="col">Scores</th>
              <th scope="col">
                <span className="sr-only">Links</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {others.map((s) => (
              <tr key={s.id} data-snapshot-id={s.id}>
                <td className="mono">{s.id}</td>
                <td>
                  {s.target} · {s.role}
                </td>
                <td>
                  {s.viewportName} <span className="muted">{s.viewportClass}</span>
                </td>
                <td>
                  <CrawlStatus status={s.status} />
                </td>
                <td className="num">{s.states}</td>
                <td>
                  <CoverageCountsView coverage={s.coverage} />
                </td>
                <td data-col="scores">
                  <MemberScores summary={s} />
                </td>
                <td>
                  <MemberLinks snapshotId={s.id} label={s.id} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function SetsPage() {
  const inbox = loadInbox();
  if (inbox.kind === "unreadable") {
    return (
      <>
        <h1 id="page-title">Sets</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">Could not read the runs root. Check that ARIADNE_RUNS names a readable directory.</p>
          <div className="job-actions">
            <a className="btn" href="/sets">
              Retry
            </a>
          </div>
        </section>
      </>
    );
  }
  const groups = groupSets(inbox.listing, setBadges, hasPriorities);
  const targets = groups.filter((g) => g.target !== null).length;
  const entries: SheetEntry[] = groups.flatMap((g) => {
    const first = g.rows[0];
    if (g.target === null || !first?.readable) return [];
    return [
      {
        key: g.key,
        title: `${g.target}`,
        body: (
          <div className="target-sheet" data-target-sheet={g.target}>
            <p className="why">
              {plural(g.rows.length, "set")}, newest first; each with its change since the previous crawl of the same target and role.
            </p>
            <p className="item-action">
              <a className="btn btn-solid" href={`/sets/${encodeURIComponent(first.id)}`} data-open-latest>
                Open latest set<span className="sr-only"> of {g.target}</span>
              </a>
              {first.priorities && (
                <a className="btn" href={`/targets/${encodeURIComponent(g.target)}/priorities`} data-priorities-link>
                  Priorities<span className="sr-only"> of {g.target}</span>
                </a>
              )}
            </p>
            <ul className="set-rows" aria-label={`Sets of ${g.target}, newest first`}>
              {g.rows.map((r) => (
                <Row key={r.id} row={r} />
              ))}
            </ul>
          </div>
        ),
      },
    ];
  });
  return (
    <>
      <div className="pagehead">
        <h1 id="page-title">Sets</h1>
        <p className="verdict-sub" data-set-count={inbox.setCount}>
          {plural(inbox.setCount, "set")} · {plural(targets, "target")} · newest first
        </p>
      </div>
      {inbox.setCount === 0 ? (
        <p className="empty">
          No crawl sets yet. Run <code>ariadne crawl --config configs/&lt;target&gt;.json --viewports desktop,tablet,mobile</code>, then
          reload.
        </p>
      ) : (
        <>
          <div className="md">
            <div className="list">
              <SetsList groups={groups} total={inbox.setCount} />
              <div className="explain-row">
                <CoverageKey />
                <Explain e={EXPLAIN.coverage} />
              </div>
            </div>
            {entries.length > 0 && <Sheet name="target" label="Target" entries={entries} dock />}
          </div>
        </>
      )}
      {inbox.others.length > 0 && <OtherSnapshots others={inbox.others} />}
    </>
  );
}
