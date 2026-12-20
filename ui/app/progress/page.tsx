// /progress: Crawl progress and queue, with start / resume (G1 brief, item 7; ui-crawl-progress).
// Four blocks: Running now (JobProgress through useJob, plus the running member's checkpoint facts),
// Members of the running job's set (chunks completed from SnapshotSummary.chunksCompleted, never
// counted here; the running member's states and coverage from its checkpoint), Queue (FIFO) and
// Recent, and the Start or resume form (POST /api/queue).
//
// Reads only through @/lib/read (lib/queue.ts progressData): loadQueue, listCrawlSets, loadProgress.
// Live crawl status comes from the job and the checkpoint, never from listSnapshots (graph.json lags a
// resumed crawl). While anything is queued or running, the page re-renders its server data once per
// useJob beat through router.refresh() (a GET; SEC MOD-3: no Server Action anywhere).
// Counts are text, numbers and the coverage icons; no palette colours them (rule (a)).
//
// Pass 2, option C "Verdict first": the page is "Jobs" (the pass 1 tab's name) and opens on one sentence
// (ui/lib/verdicts.ts jobsVerdict: the job that needs you, else what runs or waits, else idle) built from
// the same progressData; "Cancel the stalled job" is a secondary button in the running card's notice. The
// running card keeps its job facts and gains the log path (a11y/QA: facts and the log in view). The
// queue's and Recent's buttons share one width in em, so a row never shifts at any zoom. "Start or
// resume a crawl" folds; it is open when nothing is running or queued, or when the URL names a set.
//
// Pass 3, option B (the merged Jobs list promised since pass 1): one list, grouped Needs you (running but
// silent past the crash rule), Running, Queued (first in, first out) and Recent, with each job once, the
// queue's jobs and any other job the Jobs tab counts (a measure job, say). Every row opens the job's sheet,
// docked beside the list from 1100 px: the running job's live card (JobProgress, its facts and log, Cancel)
// with the members of its set, or a queued or finished job's facts. A queued row keeps its Cancel, a
// "Needs you" row its Open job and Cancel, on the row itself. The verdict names every silent job, and its
// numbers are said once (the 9 facts are in the sheet, not repeated in a notice).
import type { Metadata } from "next";
import { JobBadge } from "@/app/components/JobProgress";
import { CoverageCountsView, CoverageKey, CrawlStatus } from "@/app/components/Badges";
import { formatTime } from "@/lib/format";
import { notResponding } from "@/lib/job-health";
import {
  MAX_CHUNKS_DEFAULT, MAX_CHUNKS_MAX, MAX_CHUNKS_MIN, progressData, SESSION_DEFAULT, SESSION_MAX, SESSION_MIN, type ProgressData, type QueueRow,
} from "@/lib/queue";
import { EnqueueForm } from "./EnqueueForm";
import { ProgressRefresher, QueueCancel, RunningCard } from "./ProgressLive";
import { JobCancel } from "@/app/components/JobCancel";
import { Icon, type IconName } from "@/app/components/Icon";
import { Sheet, SheetLink, type SheetEntry } from "@/app/components/Sheet";
import "./progress.css";
import { Verdict } from "@/app/components/Verdict";
import { jobsVerdict } from "@/lib/verdicts";
import { jobLabel, jobView } from "@/lib/job-view";
import { ERROR_TEXT, KIND_LABEL, STATE_TEXT } from "@/lib/job-messages";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Jobs · Ariadne" };

const DASH = "—";

function setText(r: QueueRow): string {
  return r.set ? `${r.set.target} · ${r.set.role}` : r.setId ?? DASH;
}

function SetCell({ r }: { r: QueueRow }) {
  return r.set ? <a href={`/sets/${encodeURIComponent(r.set.id)}`}>{setText(r)}</a> : <span className="mono">{setText(r)}</span>;
}

function load(): { ok: true; data: ProgressData } | { ok: false } {
  try {
    return { ok: true, data: progressData() };
  } catch {
    return { ok: false };
  }
}

type Group = "needs-you" | "running" | "queued" | "recent";

function rowTitle(r: QueueRow): string {
  return [KIND_LABEL[r.job.kind] ?? r.job.kind, r.set ? `${r.set.target} · ${r.set.role}` : null, r.job.member].filter(Boolean).join(" · ");
}

function rowSub(r: QueueRow, group: Group): string {
  const j = r.job;
  if (group === "needs-you") return `Not responding · started ${j.startedAt ? formatTime(j.startedAt) : DASH} · last heartbeat ${j.heartbeatAt ? formatTime(j.heartbeatAt) : DASH}`;
  if (group === "running") return `Running · started ${j.startedAt ? formatTime(j.startedAt) : DASH} · cycle ${j.cycle}`;
  if (group === "queued") return `Queued ${formatTime(j.queuedAt)} · ${r.repeat}`;
  return `${j.member ?? DASH} · cycle ${j.cycle} · finished ${j.finishedAt ? formatTime(j.finishedAt) : DASH}`;
}

const LEAD: Record<Group, { icon: IconName; tone?: string }> = {
  "needs-you": { icon: "alert-triangle", tone: "crit" },
  running: { icon: "play" },
  queued: { icon: "clock" },
  recent: { icon: "check", tone: "ok" },
};

function JobRow({ r, group, queueIndex }: { r: QueueRow; group: Group; queueIndex?: number }) {
  const lead = group === "recent" && r.job.state !== "done" ? { icon: "alert-triangle" as IconName, tone: r.job.state === "failed" ? "crit" : undefined } : LEAD[group];
  return (
    <li className="job-row" data-job-id={r.job.id} data-group={group} data-in-queue={r.setId !== null ? "" : undefined}>
      <SheetLink name="job" k={r.job.id} className="row">
        <span className="lead-icon" data-tone={lead.tone} aria-hidden="true">
          <Icon name={lead.icon} size={18} />
        </span>
        <span className="row-text">
          <span className="row-title">
            {queueIndex !== undefined && <span className="mono">#{queueIndex + 1} </span>}
            {rowTitle(r)}
          </span>
          {" "}
          <span className="row-sub">{rowSub(r, group)}</span>
        </span>
        <span className="row-trail">
          {group === "recent" && <JobBadge job={r.job} />}
          <Icon name="chevron-right" size={18} />
        </span>
      </SheetLink>
      {group === "queued" && (
        <span className="item-action" data-row-actions>
          <QueueCancel initial={r.job} label={`queued job ${(queueIndex ?? 0) + 1}, ${setText(r)}`} />
        </span>
      )}
      {group === "needs-you" && (
        <span className="item-action" data-row-actions>
          <a className="btn" href={`/jobs/${encodeURIComponent(r.job.id)}`}>
            Open job<span className="sr-only">: {rowTitle(r)}</span>
          </a>
          <JobCancel job={r.job} label={`the stalled job ${rowTitle(r)}`} />
        </span>
      )}
    </li>
  );
}

/** A finished job's designed end text (rule (f)): cancelled, or a failure's title and message; else null. */
function endMessage(j: QueueRow["job"]): string | null {
  const v = jobView(j);
  if (v === "cancelled") return STATE_TEXT.cancelled.message;
  if (v === "failed") {
    const t = ERROR_TEXT[j.error?.code ?? "internal"];
    return `${t.title}. ${t.message}`;
  }
  return null;
}

/** A job's facts in its sheet (every job but the queue's running one, whose live card is its sheet). */
function JobFacts({ r, group }: { r: QueueRow; group: Group }) {
  const j = r.job;
  const p = j.progress;
  return (
    <div className="job-sheet" data-job-sheet={j.id}>
      <p className="badges">
        <JobBadge job={j} />
      </p>
      {endMessage(j) && (
        // A finished job keeps its designed end text (integration-fixes-2): after Cancel the page re-renders
        // and the live card goes, but "You cancelled this job…" stays readable here, in the same sheet.
        <p className="job-message" data-end-message>
          {endMessage(j)}
        </p>
      )}
      {group === "needs-you" && (
        <p className="why">No heartbeat for over 2 minutes. Its process may have stopped; this page checks it every 10 s.</p>
      )}
      <dl className="kv">
        <div>
          <dt>Set</dt>
          <dd>
            <SetCell r={r} />
          </dd>
        </div>
        <div>
          <dt>Member · cycle</dt>
          <dd>
            {j.member ?? DASH} · cycle {j.cycle}
          </dd>
        </div>
        {group === "queued" && (
          <div>
            <dt>Repeat</dt>
            <dd>{r.repeat}</dd>
          </div>
        )}
        <div>
          <dt>Queued</dt>
          <dd className="mono">{formatTime(j.queuedAt)}</dd>
        </div>
        {j.finishedAt && (
          <div>
            <dt>Finished</dt>
            <dd className="mono">{formatTime(j.finishedAt)}</dd>
          </div>
        )}
        {p && (
          <div>
            <dt>Progress</dt>
            <dd>
              {[p.phase, typeof p.states === "number" ? `${p.states} states` : null, typeof p.frontier === "number" ? `frontier ${p.frontier}` : null].filter(Boolean).join(" · ") || DASH}
            </dd>
          </div>
        )}
        <div>
          <dt>Log</dt>
          <dd className="mono">
            <a href={`/jobs/${encodeURIComponent(j.id)}`}>jobs/{j.id}.log</a>
          </dd>
        </div>
      </dl>
      {group !== "needs-you" && (
        <p className="item-action">
          <a className="btn btn-solid" href={`/jobs/${encodeURIComponent(j.id)}`}>
            Open job<span className="sr-only"> {j.id}</span>
          </a>
        </p>
      )}
    </div>
  );
}

function JobGroup({ id, heading, rows, empty, children }: { id: Group; heading: string; rows: number; empty?: React.ReactNode; children?: React.ReactNode }) {
  if (rows === 0 && !empty) return null;
  return (
    <section className="inbox-group" aria-labelledby={`jobs-${id}`} data-group={id} data-section={id === "queued" ? "queue" : id === "recent" ? "recent" : id}>
      <h2 id={`jobs-${id}`} className="group-head">
        {heading} <span className="count">{rows}</span>
      </h2>
      {rows === 0 ? empty : <ul className="rows">{children}</ul>}
    </section>
  );
}

export default async function ProgressPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const loaded = load();
  if (!loaded.ok) {
    return (
      <>
        <h1 id="page-title">Jobs</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">
            Could not read the run queue. A job or queue file under ARIADNE_HOME could not be read. Nothing was changed.
          </p>
          <div className="job-actions">
            <a className="btn" href="/progress">
              Retry
            </a>
          </div>
        </section>
      </>
    );
  }
  const { running, members, queued, recent, sets, others } = loaded.data;
  const asked = typeof sp.set === "string" ? sp.set : null;
  const initialSetId = asked !== null && sets.some((s) => s.id === asked) ? asked : running?.set?.id ?? null;
  const active = running !== null || queued.length > 0 || others.length > 0;
  const runningRow: QueueRow | null = running ? { job: running.job, setId: running.set?.id ?? null, set: running.set, repeat: "" } : null;
  const runningLabel = runningRow ? rowTitle(runningRow) : "";
  const last = recent[0]?.job ?? null;
  const otherRunning = others.filter((r) => r.job.state === "running");
  const otherQueued = others.filter((r) => r.job.state === "queued");
  const stalledRows = [...(runningRow && notResponding(runningRow.job) ? [runningRow] : []), ...otherRunning.filter((r) => notResponding(r.job))];
  const answeringRows = [...(runningRow && !notResponding(runningRow.job) ? [runningRow] : []), ...otherRunning.filter((r) => !notResponding(r.job))];
  const queuedRows = [...queued, ...otherQueued];
  const verdict = jobsVerdict({
    running: running ? { label: runningLabel, stalled: notResponding(running.job) } : null,
    queued: queuedRows.length,
    lastFinished: last ? { state: jobLabel(last), when: last.finishedAt ? formatTime(last.finishedAt) : "—" } : null,
    failedRecent: recent.filter((r) => r.job.state === "failed").length,
    stalled: stalledRows.map(rowTitle),
    answering: answeringRows.length,
  });

  const runningSheet = running && (
    <>
      <RunningCard key={running.job.id} initial={running.job} set={running.set} checkpoint={running.checkpoint} checkpointTooLarge={running.checkpointTooLarge} />
      {members && (
        <section aria-labelledby="members-heading" data-section="members">
          <h3 id="members-heading" className="section-heading">
            Members<span className="count"> {members.set.target} · {members.set.role}</span>
          </h3>
          <div className="table-scroll" role="region" aria-labelledby="members-caption" tabIndex={0}>
            <table className="facts">
              <caption id="members-caption" className="sr-only">
                Members of the running crawl set {members.set.target} · {members.set.role}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col" className="num">
                    Chunks completed
                  </th>
                  <th scope="col" className="num">
                    States
                  </th>
                  <th scope="col">Coverage</th>
                  <th scope="col">Crawl</th>
                </tr>
              </thead>
              <tbody>
                {members.rows.map((m) => (
                  <tr key={m.name} data-member={m.name}>
                    <th scope="row">
                      {m.name} <span className="muted">{m.size}</span>
                    </th>
                    <td className="num" data-col="chunks">
                      {m.chunksCompleted ?? DASH}
                    </td>
                    <td className="num" data-col="states">
                      {m.states ?? DASH}
                    </td>
                    <td data-col="coverage">{m.coverage ? <CoverageCountsView coverage={m.coverage} /> : DASH}</td>
                    <td data-col="crawl">
                      <CrawlStatus status={m.crawl} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <CoverageKey />
        </section>
      )}
    </>
  );
  const entries: SheetEntry[] = [
    ...stalledRows.map((r) => ({ key: r.job.id, title: rowTitle(r), body: r === runningRow ? runningSheet : <JobFacts r={r} group="needs-you" /> })),
    ...answeringRows.map((r) => ({ key: r.job.id, title: rowTitle(r), body: r === runningRow ? runningSheet : <JobFacts r={r} group="running" /> })),
    ...queuedRows.map((r) => ({ key: r.job.id, title: rowTitle(r), body: <JobFacts r={r} group="queued" /> })),
    ...recent.map((r) => ({ key: r.job.id, title: rowTitle(r), body: <JobFacts r={r} group="recent" /> })),
  ];
  const nothing =
    queuedRows.length > 0 ? (
      <p className="notice" data-state="waiting">
        Queued jobs wait for the worker. Start it with <code>ariadne queue run --watch</code>.
      </p>
    ) : (
      <p className="empty" data-state="idle">
        Nothing is running and the queue is empty.
      </p>
    );

  return (
    <>
      <ProgressRefresher active={active} slow={running !== null && queued.length === 0 && notResponding(running.job)} />
      <h1 id="page-title">Jobs</h1>
      <Verdict v={verdict} label="Jobs verdict" />

      <div className="md">
        <div className="list jobs-list" data-section="jobs">
          <JobGroup id="needs-you" heading="Needs you" rows={stalledRows.length}>
            {stalledRows.map((r) => (
              <JobRow key={r.job.id} r={r} group="needs-you" />
            ))}
          </JobGroup>
          <JobGroup id="running" heading="Running" rows={answeringRows.length} empty={stalledRows.length === 0 ? nothing : undefined}>
            {answeringRows.map((r) => (
              <JobRow key={r.job.id} r={r} group="running" />
            ))}
          </JobGroup>
          {answeringRows.length > 0 || stalledRows.length > 0 ? (queuedRows.length > 0 ? nothing : null) : null}
          <JobGroup id="queued" heading="Queued · first in, first out" rows={queuedRows.length} empty={<p className="empty">No jobs are queued.</p>}>
            {queuedRows.map((r, i) => (
              <JobRow key={r.job.id} r={r} group="queued" queueIndex={i} />
            ))}
          </JobGroup>
          <JobGroup id="recent" heading="Recent" rows={recent.length} empty={<p className="empty">No finished jobs yet.</p>}>
            {recent.map((r) => (
              <JobRow key={r.job.id} r={r} group="recent" />
            ))}
          </JobGroup>

          <details className="fold-panel enqueue-panel" id="enqueue" data-section="enqueue" open={!active || asked !== null || undefined}>
            <summary>
              <h2 id="enqueue-heading" className="section-heading fold-heading">
                Start or resume a crawl
              </h2>
            </summary>
            <div className="fold-body">
              <EnqueueForm
                sets={sets.map((s) => ({ id: s.id, label: s.label, canResume: s.canResume }))}
                initialSetId={initialSetId}
                limits={{
                  sessionMin: SESSION_MIN,
                  sessionMax: SESSION_MAX,
                  sessionDefault: SESSION_DEFAULT,
                  chunksMin: MAX_CHUNKS_MIN,
                  chunksMax: MAX_CHUNKS_MAX,
                  chunksDefault: MAX_CHUNKS_DEFAULT,
                }}
              />
              <p className="muted">
                Jobs run when the worker runs: <code>ariadne queue run --watch</code>, started by hand on this machine. The UI never starts it.
              </p>
            </div>
          </details>
        </div>
        {entries.length > 0 && <Sheet name="job" label="Job" entries={entries} dock initialKey={running ? running.job.id : null} />}
      </div>
    </>
  );
}
