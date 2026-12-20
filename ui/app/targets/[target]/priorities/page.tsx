// /targets/[target]/priorities: the Priorities editor (G1 brief item 8, wireframe frame v8;
// ui-priorities-editor). It lists the priority rules of the target's uncommitted overlay
// (ARIADNE_HOME/targets/<target>/overlay.json, read with loadOverlay, C11) in overlay order, and the
// client PrioritiesEditor adds, re-weights and removes rules through /api/priorities, which runs
// `ariadne priorities set|rm`. The UI never writes the overlay (or any file) itself.
//
// The target is never used to build a path here: a value that is not a slug, or a slug no readable
// crawl set names and that has no overlay, is the 404 page (never echoed). Baseline rules in
// configs/<target>.priorities.json are not shown: C11 has no read for them (a recorded contract gap).
// Every value is a React text node.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatTime, text } from "@/lib/format";
import { isTargetSlug, type OverlayPriority } from "@/lib/read";
import { isKnownTarget, readTargetOverlay } from "@/lib/targets";
import { PrioritiesEditor, type PriorityRow } from "../../../components/PrioritiesEditor";
import { BackLink } from "@/app/components/BackLink";

export const dynamic = "force-dynamic";
// The page's own title (polish-non-motion): the view and the ids it shows, checked, never the query string;
// 'Not found · Ariadne' when the page is the 404, decided by the page's own first read.
export async function generateMetadata({ params }: { params: Promise<{ target: string }> }): Promise<Metadata> {
  const { target } = await params;
  return { title: isKnownTarget(target) ? `Priorities · ${target} · Ariadne` : "Not found · Ariadne" };
}

function row(p: OverlayPriority): PriorityRow {
  const isRoute = "route" in p.match;
  return {
    id: p.id,
    kind: isRoute ? "route" : "feature",
    value: text(isRoute ? (p.match as { route: unknown }).route : (p.match as { feature: unknown }).feature),
    weight: p.weight,
    source: p.source,
    at: p.at,
    atText: formatTime(p.at),
  };
}

/** The page's back link (pass 1: one back link replaces the breadcrumb). `target` is kept for the callers. */
function Breadcrumb(_: { target: string }) {
  return <BackLink href="/sets" label="Sets" />;
}

export default async function PrioritiesPage({ params }: { params: Promise<{ target: string }> }) {
  const { target } = await params;
  if (!isTargetSlug(target)) notFound();
  const read = readTargetOverlay(target);
  if (!isKnownTarget(target, read)) notFound();

  if (read.kind !== "ok") {
    return (
      <>
        <Breadcrumb target={target} />
        <h1 id="page-title">Priorities · {target}</h1>
        <section className="panel" aria-labelledby="overlay-error-heading" data-overlay-error={read.kind}>
          <h2 id="overlay-error-heading" className="section-heading">
            Could not read the overlay
          </h2>
          <p className="job-message">
            {read.kind === "unsupported" ? (
              <>The overlay of {target} was written by a newer version of Ariadne. Update Ariadne to see and edit these rules.</>
            ) : (
              <>
                The overlay of {target} failed validation or could not be opened. Run{" "}
                <code>ariadne priorities list --target={target}</code> to see why.
              </>
            )}
          </p>
          <div className="job-actions">
            <a className="btn" href={`/targets/${encodeURIComponent(target)}/priorities`}>
              Retry
            </a>
          </div>
        </section>
      </>
    );
  }

  const rules = (read.overlay?.priorities ?? []).map(row);
  return (
    <>
      <Breadcrumb target={target} />
      <div className="title-row">
        <h1 id="page-title">Priorities · {target}</h1>
        <span className="muted" data-rule-count={rules.length}>
          {rules.length === 1 ? "1 rule" : `${rules.length} rules`} · overlay order
        </span>
      </div>
      <p className="prio-intro" data-intro>
        Higher weight is explored sooner. Changes apply to a running crawl at its next checkpoint.
      </p>
      <PrioritiesEditor target={target} rules={rules} />
    </>
  );
}
