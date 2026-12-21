// /sets/[setId]/features?member=<viewportName>&sort=<col>:<dir>: the Features view (G1 brief, item 9,
// wireframe frame v9; ui-features-view).
//
// For one crawl-set member it lists every feature of features.json (loadFeatures, C7) in a sortable table
// (FeaturesTable: name, route prefix, nav label, state count, coverage counts, ratio, flows), and every
// walkthrough of walkthroughs.json (loadWalkthroughs, C7) with its status badge: on its feature's row when
// Walkthrough.featureId equals a Feature.id, otherwise under "Flows not tied to a feature", so no declared
// flow is ever hidden (R7). Flows are labelled by their flowId slug; a reached flow links to its reached
// state's detail page.
//
// Ids never come from the request: the set is found in listCrawlSets() by exact id (an unknown or malformed
// id is the 404 page), ?member= must equal one of that set's viewport names (otherwise the designed
// not-found state, which never echoes the value), and the snapshot id is the member's, from the read
// library. ?sort= is checked against a fixed pattern. Missing artifacts render the designed empty states,
// another featuresVersion renders "Re-derive needed", and an unreadable file renders "Could not read".
//
// Read-only: no API route, no CLI spawn, no write. Nothing here computes coverage or a score: the state
// count is Feature.states.length and the counts and ratio are Feature.coverage as features.json holds them.
import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import {
  isSetId, isStateId, listCrawlSets, loadFeatures, loadWalkthroughs, UnsupportedFeaturesError, UnsupportedWalkthroughsError,
  type CrawlSetSummary, type CrawlSetViewport, type FeaturesFile, type Walkthrough, type WalkthroughsFile,
} from "@/lib/read";
import { featuresQuery, parseSort, pickMember, placeWalkthroughs } from "@/lib/features-view";
import { plural, text } from "@/lib/format";
import { stateHref } from "@/lib/switcher";
import { WalkthroughBadge, type WalkthroughStatus } from "../../../components/Badges";
import { FeaturesMemberTabs } from "../../../components/FeaturesMemberTabs";
import { FeaturesTable, type FeatureRow } from "../../../components/FeaturesTable";
import { SetTabs } from "../../../components/SetTabs";
import "./features.css";
import { BackLink } from "@/app/components/BackLink";

export const dynamic = "force-dynamic";
// The page's own title (polish-non-motion): the view and the ids it shows, checked, never the query string;
// 'Not found · Ariadne' when the page is the 404, decided by the page's own first read.
export async function generateMetadata({ params }: { params: Promise<{ setId: string }> }): Promise<Metadata> {
  const { setId } = await params;
  return { title: isSetId(setId) && findSet(setId) ? `Features · ${setId} · Ariadne` : "Not found · Ariadne" };
}

type SearchParams = Record<string, string | string[] | undefined>;

type Read<T> = { kind: "ok"; file: T } | { kind: "missing" } | { kind: "unsupported" } | { kind: "unreadable" };

function readFeatures(id: string): Read<FeaturesFile> {
  try {
    const file = loadFeatures(id);
    return file === null ? { kind: "missing" } : { kind: "ok", file };
  } catch (e) {
    return { kind: e instanceof UnsupportedFeaturesError ? "unsupported" : "unreadable" };
  }
}

function readWalkthroughs(id: string): Read<WalkthroughsFile> {
  try {
    const file = loadWalkthroughs(id);
    return file === null ? { kind: "missing" } : { kind: "ok", file };
  } catch (e) {
    return { kind: e instanceof UnsupportedWalkthroughsError ? "unsupported" : "unreadable" };
  }
}

/** One read per request: the title and the page share it (React cache). */
const findSet = cache((setId: string): CrawlSetSummary | null => listCrawlSets().find((s): s is CrawlSetSummary => s.readable && s.id === setId) ?? null);

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const STATUSES: readonly WalkthroughStatus[] = ["reached", "not-found", "pending"];
const isStatus = (v: unknown): v is WalkthroughStatus => STATUSES.includes(v as WalkthroughStatus);

/** One walkthrough: its badge, its flow id (a link to the reached state when reached), and for not-found what was tried. */
function FlowItem({ w, index, snapshotId }: { w: Walkthrough; index: number; snapshotId: string }) {
  const flowId = text(w.flowId);
  const status = isStatus(w.status) ? w.status : null;
  const reachedState = w.reachedState;
  const linked = status === "reached" && isStateId(reachedState);
  return (
    <li className="flow-item" data-flow-id={flowId} data-walkthrough-index={index} data-status={status ?? "unknown"}>
      {status ? <WalkthroughBadge status={status} /> : <span className="tag">unknown status</span>}
      {linked ? (
        <a className="flow-id" href={stateHref(snapshotId, reachedState)} data-reached-link>
          {flowId}
        </a>
      ) : (
        <span className="flow-id">{flowId}</span>
      )}
      {status === "reached" && !linked && (
        <span className="muted" data-reached-invalid>
          reached; state id not valid
        </span>
      )}
      {status === "not-found" && (
        <span className="muted" data-not-found-detail>
          explored {plural(count(w.statesExplored), "state")}
          {w.fallbackUsed === true && " · fallback used"}
        </span>
      )}
    </li>
  );
}

function FlowList({ items, snapshotId }: { items: { w: Walkthrough; index: number }[]; snapshotId: string }) {
  return (
    <ul className="flow-list">
      {items.map(({ w, index }) => (
        <FlowItem key={index} w={w} index={index} snapshotId={snapshotId} />
      ))}
    </ul>
  );
}

function memberLabel(v: CrawlSetViewport): string {
  return `${v.name} ${v.width}×${v.height}`;
}

export default async function FeaturesPage({ params, searchParams }: { params: Promise<{ setId: string }>; searchParams: Promise<SearchParams> }) {
  const { setId } = await params;
  const sp = await searchParams;
  if (!isSetId(setId)) notFound();
  const set = findSet(setId);
  if (!set) notFound();

  const sort = parseSort(sp.sort);
  const pick = pickMember(set.viewports, sp.member);
  const member = pick.kind === "member" ? pick.member : null;
  const snapshotId = member?.snapshotId ?? null;
  const features = snapshotId ? readFeatures(snapshotId) : null;
  const walks = snapshotId ? readWalkthroughs(snapshotId) : null;

  const featureList = features?.kind === "ok" && Array.isArray(features.file.features) ? features.file.features.filter((f) => f && typeof f.id === "string") : [];
  const placed = placeWalkthroughs<Walkthrough>(walks?.kind === "ok" ? walks.file.walkthroughs : [], new Set(featureList.map((f) => f.id)));
  const unassigned = features?.kind === "ok" && Array.isArray(features.file.unassigned) ? features.file.unassigned.length : null;

  const rows: FeatureRow[] = featureList.map((f) => {
    const flows = placed.byFeature.get(f.id);
    return {
      id: f.id,
      name: text(f.name),
      routePrefix: text(f.routePrefix),
      navLabel: typeof f.navLabel === "string" ? f.navLabel : null,
      states: Array.isArray(f.states) ? f.states.length : 0,
      coverage: { complete: count(f.coverage?.complete), partial: count(f.coverage?.partial), unexplored: count(f.coverage?.unexplored) },
      ratio: count(f.coverage?.ratio),
      flows:
        flows && snapshotId ? (
          <FlowList items={flows} snapshotId={snapshotId} />
        ) : (
          <span className="muted">{walks?.kind === "ok" ? "none" : "no walkthroughs"}</span>
        ),
    };
  });

  const setLabel = `${set.target} · ${set.role}`;
  const featuresBase = `/sets/${encodeURIComponent(set.id)}/features`;
  const here = pick.kind === "member" ? `${memberLabel(pick.member)} · Features` : "Features";

  return (
    <>
      <BackLink href={`/sets/${encodeURIComponent(set.id)}`} label={setLabel} />
      <div className="title-row">
        <h1 id="page-title">
          Features{features?.kind === "ok" && <span data-feature-count> · {featureList.length}</span>}
        </h1>
      </div>
      <SetTabs setId={set.id} target={set.target} here="features" />

      <div className="features-head features-section">
        {/* integration-fixes-6 (mobile addendum 1.6 and 1.7): the member tabs sit in View options, closed on a
            phone, whose summary starts with the set's name (the back link folds under the set tabs there);
            at 721 px and wider they lay out inline, as before. */}
        <details className="view-options">
          <summary>
            <span className="view-options-label">View options</span>{" "}
            <span className="view-options-summary">
              {setLabel}
              {member ? ` · ${memberLabel(member)}` : ""}
            </span>
          </summary>
          <div className="view-options-body">
            <FeaturesMemberTabs
              base={featuresBase}
              current={member?.name ?? null}
              members={set.viewports.map((v) => ({ name: v.name, label: memberLabel(v), crawled: v.snapshotId !== null }))}
            />
          </div>
        </details>
        {unassigned !== null && (
          <span className="muted unassigned" data-unassigned>
            unassigned states: {unassigned}
          </span>
        )}
      </div>

      {pick.kind === "unknown" && (
        <p className="notice features-section" role="note" data-unknown-member>
          No member with this name in this set. Choose one of the members above.
        </p>
      )}
      {pick.kind === "none" && (
        <p className="empty panel features-section" data-no-members>
          This crawl set has no members.
        </p>
      )}
      {member && !snapshotId && (
        <p className="empty panel features-section" data-not-crawled>
          This member has not been crawled yet, so it has no features or walkthroughs. Resume the crawl set to crawl it.
        </p>
      )}

      {features && (
        <section className="features-section" aria-labelledby="features-heading">
          <h2 id="features-heading" className="section-heading">
            Features{features.kind === "ok" && <span className="count"> {featureList.length}</span>}
          </h2>
          {features.kind === "missing" && (
            <p className="empty panel" data-empty="features">
              No feature inventory yet: run <code>ariadne features &lt;run-dir&gt;</code>.
            </p>
          )}
          {features.kind === "unsupported" && (
            <p className="notice" role="note" data-version-mismatch>
              Re-derive needed: the feature file is from another version. Run <code>ariadne features &lt;run-dir&gt;</code>.
            </p>
          )}
          {features.kind === "unreadable" && (
            <div className="notice" role="note" data-unreadable="features">
              <p>Could not read features.json: the file is damaged or could not be opened. Nothing was changed.</p>
              <a className="btn" href={`${featuresBase}${featuresQuery(member?.name ?? "", sort)}`} data-retry="features">
                Retry
              </a>
            </div>
          )}
          {features.kind === "ok" &&
            (rows.length === 0 ? (
              <p className="empty panel" data-empty="no-features">
                The feature inventory of this member has no features.
              </p>
            ) : (
              <FeaturesTable rows={rows} initialSort={sort} caption={`Features of ${member ? memberLabel(member) : ""}, with their declared flows`} />
            ))}
        </section>
      )}

      {walks && snapshotId && (
        <section className="features-section untied-flows" aria-labelledby="untied-heading">
          <h2 id="untied-heading" className="section-heading">
            Flows not tied to a feature{walks.kind === "ok" && <span className="count"> {placed.untied.length}</span>}
          </h2>
          {walks.kind === "missing" && (
            <p className="empty panel" data-empty="walkthroughs">
              No walkthroughs: crawl with <code>--mode flows</code>.
            </p>
          )}
          {walks.kind === "unsupported" && (
            <p className="notice" role="note" data-walkthroughs-version>
              Walkthroughs are not shown: this member&apos;s walkthroughs.json is from another version of Ariadne. Crawl again with{" "}
              <code>--mode flows</code>.
            </p>
          )}
          {walks.kind === "unreadable" && (
            <div className="notice" role="note" data-unreadable="walkthroughs">
              <p>Could not read walkthroughs.json: the file is damaged or could not be opened. Nothing was changed.</p>
              <a className="btn" href={`${featuresBase}${featuresQuery(member?.name ?? "", sort)}`} data-retry="walkthroughs">
                Retry
              </a>
            </div>
          )}
          {walks.kind === "ok" && placed.malformed > 0 && (
            <p className="notice" role="note" data-malformed-walkthroughs>
              {placed.malformed} malformed {placed.malformed === 1 ? "walkthrough" : "walkthroughs"} not shown: the entry is not a
              walkthrough record.
            </p>
          )}
          {walks.kind === "ok" &&
            (placed.untied.length === 0 ? (
              <p className="muted" data-untied-none>
                None: every walkthrough is shown on its feature&apos;s row.
              </p>
            ) : (
              <FlowList items={placed.untied} snapshotId={snapshotId} />
            ))}
        </section>
      )}
    </>
  );
}
