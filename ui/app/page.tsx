// The home view (`/`): "Needs attention" (pass 1 of the own-UI redesign, option C "Inbox first"). It
// leads with one plain verdict sentence, worst first, then the groups in severity order (Jobs, Crawls to
// finish, Scores to refresh, Not measured, To review), each with a "?" that quotes the docs. Every item
// names the set or job, says why in plain words and ends in the one action the product already has: a
// link (Open job, Watch progress, Resume crawl, Review, Open flows) or the existing MeasureButton, which
// keeps its own POST /api/measure. A side column shows the running job and the 5 latest sets; the full
// list is the Sets tab (/sets). Everything comes from lib/inbox.ts, which reads through @/lib/read only.
// With no crawl set yet, the page is the first-run state: the logo fold plays once (still under reduced
// motion) above the `ariadne crawl` hint.
import type { Metadata } from "next";
import { formatTime, plural } from "@/lib/format";
import { loadInbox, type InboxGroup, type InboxItem, type LatestSet, type RunningCard } from "@/lib/inbox";
import { activeMeasureJobFor } from "@/lib/measure";
import { NotMeasuredBadge, RunningBadge, StaleBadge, UnfinishedBadge } from "./components/Badges";
import { Explain } from "./components/Explain";
import { Icon } from "./components/Icon";
import { LogoFold } from "./components/LogoFold";
import { MeasureButton } from "./components/MeasureButton";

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

function Item({ item }: { item: InboxItem }) {
  const when = item.at && item.setId ? formatTime(item.at) : null;
  return (
    <li className="item" data-item={item.kind} data-set-id={item.setId ?? undefined}>
      <span className="item-badge">
        <span className="badge" data-badge={item.kind}>
          <Icon name={item.badge.icon} />
          {item.badge.word}
        </span>
      </span>
      <span className="item-text">
        {item.href ? (
          <a className="item-title" href={item.href}>
            {item.title}
            {when && " "}
            {when && <span className="item-when">{when}</span>}
          </a>
        ) : (
          <span className="item-title mono">{item.title}</span>
        )}
        <span className="why">{item.why}</span>
      </span>
      <span className="item-action">
        <Action item={item} />
      </span>
    </li>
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
          {g.heading} <span className="count">{g.items.length}</span>
        </h2>
        <Explain e={g.explain} />
      </div>
      <ul className="items">
        {shown.map((i) => (
          <Item key={i.key} item={i} />
        ))}
        {rest.length > 0 && (
          <li className="more">
            <details>
              <summary>
                <Icon name="chevron-down" />
                Show {rest.length} more<span className="sr-only"> in {g.heading}</span>
              </summary>
              <ul className="items">
                {rest.map((i) => (
                  <Item key={i.key} item={i} />
                ))}
              </ul>
            </details>
          </li>
        )}
      </ul>
    </section>
  );
}

function RunningJob({ running, count, queued }: { running: RunningCard | null; count: number; queued: number }) {
  const facts = running
    ? [
        running.states !== null ? `${plural(running.states, "state")} explored` : null,
        running.frontier !== null ? `frontier ${running.frontier}` : null,
        `cycle ${running.cycle}`,
      ].filter((x): x is string => x !== null)
    : [];
  const pct = running && running.total !== null && running.done !== null ? Math.max(0, Math.min(100, (running.done / running.total) * 100)) : null;
  return (
    <section className="card" aria-labelledby="aside-jobs" data-card="jobs">
      <h2 id="aside-jobs" className="group-head">
        Jobs{" "}
        <span className="count">
          {count} active{queued > 0 ? ` · ${queued} queued` : ""}
        </span>
      </h2>
      {running ? (
        <>
          <p className="small">{running.title}</p>
          {pct !== null && (
            <svg className="thread-line" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true" focusable="false">
              <line className="thread-track" x1="0" y1="6" x2="100" y2="6" />
              <line className="thread-done" x1="0" y1="6" x2={pct} y2="6" />
            </svg>
          )}
          {facts.length > 0 && <p className="why">{facts.join(" · ")}</p>}
        </>
      ) : (
        <p className="why">Nothing is running.</p>
      )}
      <a className="card-link" href="/progress">
        Open Jobs
        <Icon name="chevron-right" size={16} />
      </a>
    </section>
  );
}

function LatestBadges({ s }: { s: LatestSet }) {
  const b = s.badges;
  if (!b.running && !b.unfinished && !b.stale && !b.notMeasured) {
    return (
      <span className="ok-text">
        <Icon name="check" />
        Measured
      </span>
    );
  }
  return (
    <span className="badges">
      {b.running && <RunningBadge />}
      {b.unfinished && <UnfinishedBadge />}
      {b.stale && <StaleBadge />}
      {b.notMeasured && <NotMeasuredBadge />}
    </span>
  );
}

function Latest({ latest, setCount }: { latest: LatestSet[]; setCount: number }) {
  return (
    <section className="card" aria-labelledby="aside-latest" data-card="latest">
      <h2 id="aside-latest" className="group-head">
        Latest sets
      </h2>
      <ul className="latest">
        {latest.map((s) => (
          <li key={s.id} data-set-id={s.id}>
            <a href={`/sets/${encodeURIComponent(s.id)}`}>
              <span>
                <b>{s.target}</b> · {s.role}
              </span>{" "}
              <time className="item-when" dateTime={s.createdAt}>
                {formatTime(s.createdAt)}
              </time>
            </a>
            <LatestBadges s={s} />
          </li>
        ))}
      </ul>
      <a className="card-link" href="/sets">
        All {plural(setCount, "set")}
        <Icon name="chevron-right" size={16} />
      </a>
    </section>
  );
}

export default function Home() {
  const inbox = loadInbox();
  if (inbox.kind === "unreadable") {
    return (
      <>
        <h1>Needs attention</h1>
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
          <h1>Needs attention</h1>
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
  return (
    <div className="inbox-cols">
      <div className="inbox-main">
        <div className="pagehead">
          <h1>Needs attention</h1>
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
      </div>
      <aside className="inbox-aside" aria-label="Jobs and latest sets">
        <RunningJob running={inbox.running} count={inbox.runningCount} queued={inbox.queuedCount} />
        {inbox.latest.length > 0 && <Latest latest={inbox.latest} setCount={inbox.setCount} />}
      </aside>
    </div>
  );
}
