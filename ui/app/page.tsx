// The home view (`/`): "Needs attention" (pass 1 of the own-UI redesign, option C "Inbox first"). It
// leads with one plain verdict sentence, worst first, then the groups in severity order (Jobs, Crawls to
// finish, Scores to refresh, Not measured, To review), each with a "?" that quotes the docs. Everything
// comes from lib/inbox.ts, which reads through @/lib/read only. With no crawl set yet, the page is the
// first-run state: the logo fold plays once (still under reduced motion) above the `ariadne crawl` hint.
//
// Pass 3, option B "Bottom bar + sheets": every item is one row link (icon, title, state · time) that
// opens the item's sheet: its badge, why, set and the action the product already has (a link: Open job,
// Watch progress, Resume crawl, Review, Open flows, one Open flow per flow not found; or the existing
// MeasureButton, which keeps its own POST /api/measure). From 1100 px the sheet docks beside the list and
// shows the first item until a row is chosen. The "Needs you" job rows (graft 5) carry Open job and, for a
// job that stopped answering, Cancel (the Jobs page's own cancel path) on the row itself. The side column
// (running job, latest sets) is retired into the Jobs tab's count and the Sets tab. A quiet Quality line
// closes the page.
import type { Metadata } from "next";
import { formatTime, plural } from "@/lib/format";
import { flowHref } from "@/lib/flows-view";
import { loadInbox, qualitySummary, type InboxGroup, type InboxItem } from "@/lib/inbox";
import { activeMeasureJobFor } from "@/lib/measure";
import { isFlowId } from "@/lib/read";
import { Explain } from "./components/Explain";
import { Icon } from "./components/Icon";
import { JobCancel } from "./components/JobCancel";
import { LogoFold } from "./components/LogoFold";
import { MeasureButton } from "./components/MeasureButton";
import { Sheet, SheetLink, type SheetEntry } from "./components/Sheet";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inbox · Ariadne" };

/** Items shown before a group's "Show N more" fold. */
const SHOWN = 3;

function Action({ item }: { item: InboxItem }) {
  const a = item.action;
  if (a.kind === "measure") {
    return <MeasureButton id={a.setId} kind="set" measured={a.measured} initialJob={activeMeasureJobFor(a.setId)} context={item.title} />;
  }
  if (a.kind === "link") {
    return (
      <a className="btn" href={a.href}>
        {a.icon && <Icon name={a.icon} />}
        {a.label}
        <span className="sr-only">: {item.title}</span>
      </a>
    );
  }
  return null;
}

/** "Open job" and, for a job that stopped answering, "Cancel": on the row (graft 5) and in its sheet. */
function JobActions({ item }: { item: InboxItem }) {
  if (item.group !== "jobs" || item.action.kind !== "link") return null;
  return (
    <span className="item-action" data-row-actions>
      <a className="btn" href={item.action.href}>
        Open job<span className="sr-only">: {item.title}</span>
      </a>
      {item.kind === "not-responding" && item.job && <JobCancel job={item.job} label={`the stalled job ${item.title}`} />}
    </span>
  );
}

const LEAD_TONE: Record<string, string> = { "not-responding": "crit", failed: "crit", unreadable: "crit", "not-found": "crit" };

function Row({ item }: { item: InboxItem }) {
  const when = item.at ? formatTime(item.at) : null;
  return (
    <li className="item" data-item={item.kind} data-set-id={item.setId ?? undefined}>
      <SheetLink name="item" k={item.key} className="row item-row">
        <span className="lead-icon" data-tone={LEAD_TONE[item.kind]} aria-hidden="true">
          <Icon name={item.badge.icon} size={18} />
        </span>
        <span className="row-text">
          <span className="item-title">{item.title}</span>
          {" "}
          <span className="row-sub">
            {item.badge.word}
            {when && ` · ${when}`}
          </span>
        </span>
        <span className="row-trail" aria-hidden="true">
          <Icon name="chevron-right" size={18} />
        </span>
      </SheetLink>
      <JobActions item={item} />
    </li>
  );
}

/** An item's sheet: badge and time, why, its set, then its action. */
function ItemBody({ item }: { item: InboxItem }) {
  const when = item.at ? formatTime(item.at) : null;
  const flows = item.kind === "not-found" && item.setId ? (item.flows ?? []).filter((f) => isFlowId(f.id)) : [];
  return (
    <div className="item-sheet" data-item-sheet={item.kind} data-set-id={item.setId ?? undefined}>
      <p className="badges">
        <span className="badge" data-badge={item.kind}>
          <Icon name={item.badge.icon} />
          {item.badge.word}
        </span>
        {when && <span className="item-when">{when}</span>}
      </p>
      <p className="why">{item.why}</p>
      {item.href && item.group !== "jobs" && (
        <p className="sheet-open">
          <a className="item-title-link" href={item.href}>
            This set’s page<span className="sr-only">: {item.title}</span>
          </a>
        </p>
      )}
      {item.job && (
        <dl className="kv">
          {item.setId && (
            <div>
              <dt>Set</dt>
              <dd>
                <a href={`/sets/${encodeURIComponent(item.setId)}`}>{item.title.split(" · ").slice(1, 3).join(" · ") || item.setId}</a>
              </dd>
            </div>
          )}
          <div>
            <dt>Phase</dt>
            <dd>
              {item.job.progress?.phase ?? "—"} · cycle {item.job.cycle}
            </dd>
          </div>
          {item.job.progress && (typeof item.job.progress.states === "number" || typeof item.job.progress.frontier === "number") && (
            <div>
              <dt>Progress</dt>
              <dd>
                {[typeof item.job.progress.states === "number" ? `${item.job.progress.states} states explored` : null, typeof item.job.progress.frontier === "number" ? `frontier ${item.job.progress.frontier}` : null].filter(Boolean).join(" · ")}
              </dd>
            </div>
          )}
          <div>
            <dt>Log</dt>
            <dd className="mono">
              <a href={`/jobs/${encodeURIComponent(item.job.id)}`}>jobs/{item.job.id}.log</a>
            </dd>
          </div>
        </dl>
      )}
      {flows.length > 0 && (
        <ul className="sheet-links" aria-label="Flows not found" data-open-flows>
          {flows.map((f) => (
            <li key={f.id}>
              <a className="btn" href={flowHref(item.setId!, f.id)} data-open-flow={f.id}>
                Open flow <span className="mono">{f.id}</span>
              </a>{" "}
              <span className="why">not reached on {f.where.join(" and ")}</span>
            </li>
          ))}
        </ul>
      )}
      {item.group === "jobs" ? (
        <JobActions item={item} />
      ) : (
        <p className="item-action">
          <Action item={item} />
        </p>
      )}
    </div>
  );
}

function Group({ g }: { g: InboxGroup }) {
  const headingId = `group-${g.id}`;
  const shown = g.items.slice(0, SHOWN);
  const rest = g.items.slice(SHOWN);
  return (
    <section className="inbox-group" aria-labelledby={headingId} data-group={g.id}>
      <div className="explain-row">
        <h2 id={headingId} className="group-head">
          {g.id === "jobs" ? "Needs you" : g.heading} <span className="count">{g.items.length}</span>
        </h2>
        <Explain e={g.explain} />
      </div>
      <ul className="items rows">
        {shown.map((i) => (
          <Row key={i.key} item={i} />
        ))}
        {rest.length > 0 && (
          <li className="more">
            <details>
              <summary>
                <Icon name="chevron-down" />
                Show {rest.length} more<span className="sr-only"> in {g.id === "jobs" ? "Needs you" : g.heading}</span>
              </summary>
              <ul className="items rows">
                {rest.map((i) => (
                  <Row key={i.key} item={i} />
                ))}
              </ul>
            </details>
          </li>
        )}
      </ul>
    </section>
  );
}

function QualityLine({ q }: { q: ReturnType<typeof qualitySummary> }) {
  if (q.sets === 0) return null;
  const worst = q.withFindings[0];
  return (
    <p className="quiet" data-quality-line>
      <Icon name="shield" />
      <span>
        Quality: {q.checked} of {plural(q.sets, "set")} checked
        {q.checked === 0 && " (run ariadne check)"}
        {q.withFindings.length > 0 && (
          <>
            , {q.withFindings.length} with findings (
            <a href={`/sets/${encodeURIComponent(worst.id)}/quality`}>
              {worst.name}, {plural(worst.findings, "finding")}
            </a>
            {q.withFindings.length > 1 && ", …"})
          </>
        )}
        .
      </span>
    </p>
  );
}

export default function Home() {
  const inbox = loadInbox();
  if (inbox.kind === "unreadable") {
    return (
      <>
        <h1 id="page-title">Needs attention</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">Could not read the runs root. Check that ARIADNE_RUNS names a readable directory.</p>
          <div className="job-actions">
            <a className="btn" href="/">
              Retry
            </a>
          </div>
        </section>
      </>
    );
  }
  if (inbox.setCount === 0 && inbox.total === 0) {
    return (
      <div className="first-run" data-first-run>
        <LogoFold />
        <div className="pagehead">
          <h1 id="page-title">Needs attention</h1>
          <p className="verdict" data-verdict>
            Nothing needs attention.
          </p>
        </div>
        <p className="empty">
          No crawl sets yet. Run <code>ariadne crawl --config configs/&lt;target&gt;.json --viewports desktop,tablet,mobile</code>, then
          reload.
        </p>
      </div>
    );
  }
  const all = inbox.groups.flatMap((g) => g.items);
  const entries: SheetEntry[] = all.map((i) => ({ key: i.key, title: i.title, body: <ItemBody item={i} /> }));
  const quality = qualitySummary(inbox.listing);
  return (
    <div className="inbox-cols md">
      <div className="inbox-main list">
        <div className="pagehead">
          <h1 id="page-title">Needs attention</h1>
          <p className="verdict" data-verdict>
            {inbox.verdict}
          </p>
          {inbox.total > 0 && (
            <p className="verdict-sub">
              {plural(inbox.total, "item")}, worst first; newest first in each group
            </p>
          )}
        </div>
        {inbox.groups.map((g) => (
          <Group key={g.id} g={g} />
        ))}
        <QualityLine q={quality} />
      </div>
      {entries.length > 0 && <Sheet name="item" label="Item" entries={entries} dock />}
    </div>
  );
}
