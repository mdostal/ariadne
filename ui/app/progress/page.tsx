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
import type { Metadata } from "next";
import { JobBadge } from "@/app/components/JobProgress";
import { CoverageCountsView, CoverageKey, CrawlStatus } from "@/app/components/Badges";
import { formatTime } from "@/lib/format";
import { notResponding } from "@/lib/job-health";
import {
  MAX_CHUNKS_DEFAULT, MAX_CHUNKS_MAX, MAX_CHUNKS_MIN, progressData, SESSION_DEFAULT, SESSION_MAX, SESSION_MIN, type ProgressData, type QueueRow,
} from "@/lib/queue";
import { EnqueueForm } from "./EnqueueForm";
import { ProgressRefresher, QueueCancel, RunningSlot } from "./ProgressLive";
import "./progress.css";
import { Verdict } from "@/app/components/Verdict";
import { jobsVerdict } from "@/lib/verdicts";
import { jobLabel } from "@/lib/job-view";
import { KIND_LABEL } from "@/lib/job-messages";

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

export default async function ProgressPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const loaded = load();
  if (!loaded.ok) {
    return (
      <>
        <h1>Jobs</h1>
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
  const { running, members, queued, recent, sets } = loaded.data;
  const asked = typeof sp.set === "string" ? sp.set : null;
  const initialSetId = asked !== null && sets.some((s) => s.id === asked) ? asked : running?.set?.id ?? null;
  const active = running !== null || queued.length > 0;
  const runningLabel = running
    ? [KIND_LABEL[running.job.kind] ?? running.job.kind, running.set ? `${running.set.target} · ${running.set.role}` : null, running.job.member]
        .filter(Boolean)
        .join(" · ")
    : "";
  const last = recent[0]?.job ?? null;
  const verdict = jobsVerdict({
    running: running ? { label: runningLabel, stalled: notResponding(running.job) } : null,
    queued: queued.length,
    lastFinished: last ? { state: jobLabel(last), when: last.finishedAt ? formatTime(last.finishedAt) : "—" } : null,
    failedRecent: recent.filter((r) => r.job.state === "failed").length,
  });

  return (
    <>
      <ProgressRefresher active={active} slow={running !== null && queued.length === 0 && notResponding(running.job)} />
      <h1>Jobs</h1>
      <Verdict v={verdict} label="Jobs verdict" />

      <section className="panel" aria-labelledby="running-heading" data-section="running">
        <h2 id="running-heading" className="section-heading">
          Running now
        </h2>
        <RunningSlot
          running={running}
          empty={
            queued.length > 0 ? (
              <p className="notice" data-state="waiting">
                Queued jobs wait for the worker. Start it with <code>ariadne queue run --watch</code>.
              </p>
            ) : (
              <p className="empty" data-state="idle">
                Nothing is running and the queue is empty.
              </p>
            )
          }
        />
      </section>

      {members && (
        <section className="panel" aria-labelledby="members-heading" data-section="members">
          <h2 id="members-heading" className="section-heading">
            Members<span className="count"> {members.set.target} · {members.set.role}</span>
          </h2>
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

      <div className="progress-columns">
        <div className="progress-lists">
          <section className="panel" aria-labelledby="queue-heading" data-section="queue">
            <h2 id="queue-heading" className="section-heading">
              Queue · first in, first out<span className="count"> {queued.length}</span>
            </h2>
            {queued.length === 0 ? (
              <p className="empty">No jobs are queued.</p>
            ) : (
              <div className="table-scroll" role="region" aria-labelledby="queue-caption" tabIndex={0}>
                <table className="facts">
                  <caption id="queue-caption" className="sr-only">
                    Queued jobs, first in, first out
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col" className="num">
                        #
                      </th>
                      <th scope="col">Set</th>
                      <th scope="col">Repeat</th>
                      <th scope="col">Queued</th>
                      <th scope="col">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {queued.map((r, i) => (
                      <tr key={r.job.id} data-job-id={r.job.id}>
                        <td className="num">{i + 1}</td>
                        <td>
                          <SetCell r={r} />
                        </td>
                        <td>{r.repeat}</td>
                        <td className="mono">
                          <time dateTime={r.job.queuedAt}>{formatTime(r.job.queuedAt)}</time>
                        </td>
                        <td>
                          <QueueCancel initial={r.job} label={`queued job ${i + 1}, ${setText(r)}`} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="recent-heading" data-section="recent">
            <h2 id="recent-heading" className="section-heading">
              Recent
            </h2>
            {recent.length === 0 ? (
              <p className="empty">No finished jobs yet.</p>
            ) : (
              <div className="table-scroll" role="region" aria-labelledby="recent-caption" tabIndex={0}>
                <table className="facts">
                  <caption id="recent-caption" className="sr-only">
                    Recent finished, failed and cancelled jobs, newest first
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">State</th>
                      <th scope="col">Set</th>
                      <th scope="col">Member · cycle</th>
                      <th scope="col">Finished</th>
                      <th scope="col">
                        <span className="sr-only">Job</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((r) => (
                      <tr key={r.job.id} data-job-id={r.job.id}>
                        <td>
                          <JobBadge job={r.job} />
                        </td>
                        <td>
                          <SetCell r={r} />
                        </td>
                        <td>
                          {r.job.member ?? DASH} · cycle {r.job.cycle}
                        </td>
                        <td className="mono">{r.job.finishedAt ? <time dateTime={r.job.finishedAt}>{formatTime(r.job.finishedAt)}</time> : DASH}</td>
                        <td>
                          <a className="btn job-btn" href={`/jobs/${encodeURIComponent(r.job.id)}`}>
                            Open<span className="sr-only"> job {r.job.id}</span>
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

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
    </>
  );
}
