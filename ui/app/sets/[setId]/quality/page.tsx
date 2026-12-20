import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatTime, plural } from "@/lib/format";
import {
  isSetId, loadRunQuality, loadSetViewports, NotFoundError,
  type JudgedState, type SetViewports,
} from "@/lib/read";
import { judgedReason, judgementNotice, NOT_CHECKED, summarizeQuality, type FindingCounts, type QualityMember } from "@/lib/quality";
import { stateHref } from "@/lib/switcher";
import { SetTabs } from "../../../components/SetTabs";
import "./quality.css";
import { BackLink } from "@/app/components/BackLink";

export const dynamic = "force-dynamic";
// The page's own title (polish-non-motion): the view and the ids it shows, checked, never the query string;
// 'Not found · Ariadne' when the page is the 404, decided by the page's own first read.
export async function generateMetadata({ params }: { params: Promise<{ setId: string }> }): Promise<Metadata> {
  const { setId } = await params;
  if (!isSetId(setId)) return { title: "Not found · Ariadne" };
  try {
    loadSetViewports(setId);
  } catch (error) {
    if (error instanceof NotFoundError) return { title: "Not found · Ariadne" };
  }
  return { title: `Quality · ${setId} · Ariadne` };
}

function readQuality(member: SetViewports["viewports"][number]): QualityMember {
  const { snapshotId: id, name, width, height } = member;
  let quality = null;
  if (id) {
    try {
      quality = loadRunQuality(id);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }
  return { id, name: `${name} · ${width}×${height}`, quality };
}

function Counts({ heading, rows }: { heading: string; rows: [string, FindingCounts][] }) {
  return (
    <section>
      <h3>{heading}</h3>
      {rows.length > 0 ? (
        <ul className="quality-list">
          {rows.map(([name, counts]) => (
            <li key={name}>
              <strong>{name}</strong>
              <span>{counts.decisive} decided by code · {counts["judge-confirms"]} sent to the judge</span>
            </li>
          ))}
        </ul>
      ) : <p>No findings.</p>}
    </section>
  );
}

function StateLink({ member, state }: { member: QualityMember; state: JudgedState }) {
  return member.id ? <a href={stateHref(member.id, state.state)}>{state.path} · {state.state}</a> : <span>{state.path} · {state.state}</span>;
}

function Summary({ members, aggregate }: { members: QualityMember[]; aggregate?: boolean }) {
  const summary = summarizeQuality(members);
  return (
    <>
      {aggregate && (
        <p>
          {summary.checked} of {members.length} members checked · {summary.judged.length} of {members.length} members judged
          {summary.pending > 0 && ` · ${plural(summary.pending, "judgement")} pending`}
        </p>
      )}
      {summary.checked > 0 && (
        <div className="quality-counts">
          <Counts heading="Findings by check" rows={summary.checks} />
          <Counts heading="Screens by findings" rows={summary.screens} />
          <section>
            <h3>Undecided by missing fact</h3>
            {summary.undecided.length > 0 ? (
              <ul className="quality-list">
                {summary.undecided.map(([fact, count]) => <li key={fact}>{fact} · {count}</li>)}
              </ul>
            ) : <p>No undecided facts.</p>}
          </section>
        </div>
      )}
      {summary.judged.length > 0 && (
        <div className="quality-counts">
          <section>
            <h3>Random sample misses</h3>
            {summary.paired > 0 && (
              <p>{plural(summary.misses, "missed state")} over {plural(summary.randomTiles, "random tile")}</p>
            )}
            {summary.paired < summary.judged.length && <p>Misses are unavailable for judged members without readable findings.</p>}
            {summary.missedStates.length > 0 && (
              <ul className="quality-list">
                {summary.missedStates.map(({ member, state }) => (
                  <li key={`${member.id}:${state.state}`}><StateLink member={member} state={state} /></li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3>Judged states</h3>
            {summary.judged.map(({ member, judgement }) => (
              <div key={member.id}>
                {aggregate && <h4>{member.name}</h4>}
                {judgement.states.length > 0 ? (
                  <ul className="quality-list">
                    {judgement.states.map((state) => (
                      <li key={state.state}><StateLink member={member} state={state} /><span>{judgedReason(state)}</span></li>
                    ))}
                  </ul>
                ) : <p>No judged states recorded.</p>}
              </div>
            ))}
          </section>
          <section>
            <h3>Criteria not judged</h3>
            {summary.judged.map(({ member, judgement }) => (
              <div key={member.id}>
                {aggregate && <h4>{member.name}</h4>}
                {judgement.criteriaNotJudged.length > 0 ? (
                  <ul className="quality-list">
                    {judgement.criteriaNotJudged.map(({ criterion, reason }) => (
                      <li key={criterion}><strong>{criterion}</strong><span>{reason}</span></li>
                    ))}
                  </ul>
                ) : <p>No skipped criteria recorded.</p>}
              </div>
            ))}
          </section>
          <section>
            <h3>Session spend</h3>
            <p>{aggregate ? "Spend and images are added over this set’s judged members." : "Spend and images are this member’s share of the session."}</p>
            {summary.sessions.map((session) => (
              <dl className="quality-session" key={session.sessionId}>
                <dt>Model</dt><dd>{session.model}</dd>
                <dt>Images</dt><dd>{session.images}</dd>
                <dt>Date</dt><dd>{formatTime(session.date) || "Unknown"}</dd>
                <dt>Spend</dt><dd>USD {session.spend.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 8 })}</dd>
              </dl>
            ))}
          </section>
        </div>
      )}
    </>
  );
}

export default async function QualityPage({ params }: { params: Promise<{ setId: string }> }) {
  const { setId } = await params;
  if (!isSetId(setId)) notFound();
  let set: SetViewports;
  try {
    set = loadSetViewports(setId);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const members = set.viewports.map(readQuality);
  return (
    <div className="quality-page">
      <BackLink href={`/sets/${encodeURIComponent(set.id)}`} label={`${set.target} · ${set.role}`} />
      <h1 id="page-title">Quality</h1>
      <SetTabs setId={set.id} target={set.target} here="quality" />
      <section className="panel" aria-labelledby="quality-summary" data-quality-summary>
        <h2 id="quality-summary">Set summary</h2>
        <Summary members={members} aggregate />
      </section>
      {members.map((member, index) => {
        const { quality } = member;
        const heading = `quality-member-${index}`;
        return (
          <section key={heading} className="panel" aria-labelledby={heading} data-quality-member>
            <h2 id={heading}>{member.name}</h2>
            {!quality && <p>{member.id ? "Snapshot unavailable" : "No snapshot yet"}</p>}
            {quality?.findings.status !== "available" && <p>{quality?.findings.status === "refused" ? quality.findings.message : NOT_CHECKED}</p>}
            {quality?.judgement.status !== "available" && <p>{judgementNotice(quality?.judgement)}</p>}
            <Summary members={[member]} />
          </section>
        );
      })}
    </div>
  );
}
