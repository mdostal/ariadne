// /motion/offer/[id]: the motion offer page (story motion-offer-page, epic motion-grading S8, D22 and D24; beta).
// Design brief .pHive/design/motion-offer-page/brief.md (revision 2), wireframes v1-views; ARCH "Revision after
// research" and "Open decisions settled" win where they differ (the frame message, the embed path without a theme).
//
// The server half: reads the snapshot's offer through ui/lib/motion-offer.ts (Q8, Q7, the pinned catalogue, motion.json
// stats), renders the header, the facts, the how-this-works line and the page states (no offer, catalogue not fetched,
// refused offer, unreadable picks), and hands the offered kinds to the client form (OfferForm), which holds the ratings,
// picks, notes, defaults, the demo frames and Save. Nothing here writes: Save posts to /api/motion/picks, which spawns
// `ariadne motion picks` (R15). Every Q7/Q8/catalogue string is a React text node or an attribute React sets; none is
// ever markup. People choose; the panel advises: only the person's own house defaults are preselected.
import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { loadMotionOfferPage, type OfferPageData } from "@/lib/motion-offer";
import { BackLink } from "@/app/components/BackLink";
import { CopyButton } from "@/app/components/ExportBar";
import { OfferForm } from "../OfferForm";
import "../offer.css";

export const dynamic = "force-dynamic";

const load = cache(loadMotionOfferPage);

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const v = load(id);
  if (v.state === "not-found") return { title: "Not found · Ariadne" };
  return { title: v.target ? `Motion offer · ${v.target} · Ariadne` : "Motion offer · Ariadne" };
}

const overviewHref = (id: string) => `/snapshots/${encodeURIComponent(id)}/overview`;
const offerCommand = (id: string) => `ariadne motion offer ${id}`;

function Header({ id, target }: { id: string; target: string }) {
  return (
    <>
      <BackLink href={overviewHref(id)} label={target ? `${target} · Overview` : "Overview"} />
      <p className="eyebrow mo-eyebrow">Motion grading</p>
      <div className="title-row">
        <h1 id="page-title">Motion offer</h1>
        <span className="tag" data-beta>
          Beta
        </span>
      </div>
    </>
  );
}

function Command({ command }: { command: string }) {
  return (
    <div className="mo-how">
      <code className="mono" data-command>
        {command}
      </code>
      <CopyButton text={command} label="Copy command" />
    </div>
  );
}

function measuredText(m: OfferPageData["measured"]): string {
  if (m === "not-measured") return "Not measured";
  if (m === "unreadable") return "Yes, but motion.json could not be read";
  return `Yes: ${m.statesMeasured} of ${m.statesTotal} states, ${m.probes} ${m.probes === 1 ? "probe" : "probes"}`;
}

// A plain sentence per status (brand voice; brief §5 "never a path or stderr"). Q8's private.reason is the CLI's
// own message (a path, a full commit hash, a how-to), so it is never shown here; `ariadne motion offer` prints it.
function privateText(p: OfferPageData["private"]): string {
  const pinned = p.pinned === false ? " · checkout not pinned" : "";
  if (p.status === "merged") return `Merged: ${p.entries} named, ${p.spotted} spotted here${pinned}`;
  if (p.status === "skipped") return `Skipped: no private checkout on this machine${pinned}`;
  return `Failed: the private checkout could not be read${pinned}`;
}

function Facts({ v }: { v: OfferPageData }) {
  const tiles: [string, React.ReactNode][] = [
    ["Target", v.target],
    [
      "Snapshot",
      <a key="s" href={overviewHref(v.id)} className="mono">
        {v.id}
      </a>,
    ],
    ["Catalogue", <span key="c" className="mono">{`${v.catalogue.tag} · ${v.catalogue.commit.slice(0, 7)}${v.catalogue.fetched ? "" : " · not fetched"}`}</span>],
    ["Motion measured", measuredText(v.measured)],
    ["House defaults", v.houseDefaults.present ? `Present (${v.houseDefaults.kinds} ${v.houseDefaults.kinds === 1 ? "kind" : "kinds"})` : "None yet"],
    ["Private entries", privateText(v.private)],
  ];
  return (
    <dl className="fact-tiles mo-facts">
      {tiles.map(([label, value]) => (
        <div className="fact-tile" key={label} data-fact={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function MotionOfferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = load(id);
  if (v.state === "not-found") notFound();

  if (v.state === "no-offer") {
    return (
      <>
        <Header id={v.id} target={v.target} />
        <section className="panel mo-state" aria-labelledby="no-offer-title" data-state="no-offer">
          <p>
            <strong id="no-offer-title">No motion offer for this snapshot yet.</strong> Ariadne builds it from the stored crawl and the
            pinned catalogue; nothing is crawled again. Run this, then reload:
          </p>
          <Command command={offerCommand(v.id)} />
        </section>
      </>
    );
  }

  if (v.state === "refused") {
    return (
      <>
        <Header id={v.id} target={v.target} />
        <section className="panel mo-refused" role="alert" data-state="refused">
          <p>
            <strong>Could not read this snapshot&apos;s motion offer.</strong> The file is damaged, too large or from another version, so
            nothing is shown and nothing was changed.
          </p>
          <p>Build it again:</p>
          <Command command={offerCommand(v.id)} />
        </section>
      </>
    );
  }

  return (
    <>
      <Header id={v.id} target={v.target} />
      <Facts v={v} />
      {v.demos === "not-fetched" && (
        <p className="notice mo-warn" data-notice="not-fetched">
          <strong>The motion catalogue is not on this machine,</strong> so the demos cannot play. Everything else on this page still
          works, but picks cannot be saved until it is there. Fetch it once, then reload: <code>scripts/env.sh scripts/motion-catalogue.sh</code>
        </p>
      )}
      {v.picksUnreadable && (
        <p className="notice mo-warn" data-notice="picks-unreadable">
          <strong>Your saved picks could not be read.</strong> The page starts from your house defaults. Changes here cannot be saved until
          the file is fixed or removed, so it is not overwritten.
        </p>
      )}
      <p className="notice" data-notice="how">
        <strong>How this works.</strong> You choose. The panel&apos;s score is advice only. Only your own house defaults are preselected;
        someone else&apos;s pick is a label.
      </p>
      <OfferForm data={v} />
    </>
  );
}
