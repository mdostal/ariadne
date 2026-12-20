"use client";
// The route-level error panel (brief rule (g); story drift-skeletons-error). Next renders it inside the
// root layout's main when a page throws while it renders: "Could not read <artifact>", a designed cause,
// Retry and a way back. The artifact and the cause come from a fixed table keyed by the route; nothing is
// read from the error, so no message, digest, stack or file path can reach the page. Every page catches
// its own designed read errors (the in-page notices), so this panel is for the error no page expected.
// Retry is a plain link to the same URL: the browser requests the page again, with or without scripts.
import { usePathname, useSearchParams } from "next/navigation";

type Copy = { artifact: string; cause: string };

const DAMAGED = "is damaged or was written by another version of Ariadne";

/** First match wins; each pattern is a whole path. */
const ROUTES: { re: RegExp; copy: Copy }[] = [
  { re: /^\/$/, copy: { artifact: "the inbox", cause: `A file under the runs root or the Ariadne home ${DAMAGED}, so the inbox could not be built.` } },
  { re: /^\/sets$/, copy: { artifact: "the crawl sets", cause: `A crawl set's file ${DAMAGED}, so the list could not be built.` } },
  { re: /^\/progress$/, copy: { artifact: "the run queue", cause: `A queue or job file ${DAMAGED}, so the jobs could not be listed.` } },
  { re: /^\/jobs\/[^/]+$/, copy: { artifact: "this job", cause: `Its status file ${DAMAGED}, so the job could not be shown.` } },
  { re: /^\/graph\/[^/]+$/, copy: { artifact: "this snapshot's graph", cause: `One of the snapshot's files ${DAMAGED}, so its graph could not be drawn.` } },
  { re: /^\/snapshots\/[^/]+\/overview$/, copy: { artifact: "this snapshot", cause: `One of the snapshot's files ${DAMAGED}, so its overview could not be built.` } },
  { re: /^\/snapshots\/[^/]+\/states$/, copy: { artifact: "this snapshot's states", cause: `One of the snapshot's files ${DAMAGED}, so its states could not be listed.` } },
  { re: /^\/snapshots\/[^/]+\/states\/[^/]+$/, copy: { artifact: "this state", cause: `One of the snapshot's files ${DAMAGED}, so this state could not be shown.` } },
  { re: /^\/sets\/[^/]+$/, copy: { artifact: "this crawl set", cause: `The set's file or one of its members' files ${DAMAGED}, so the set could not be shown.` } },
  { re: /^\/sets\/[^/]+\/flows$/, copy: { artifact: "this set's flows", cause: `One of the set's files ${DAMAGED}, so its flows could not be listed.` } },
  { re: /^\/sets\/[^/]+\/flows\/[^/]+$/, copy: { artifact: "this flow", cause: `One of the set's files ${DAMAGED}, so this flow could not be shown.` } },
  { re: /^\/sets\/[^/]+\/compare$/, copy: { artifact: "this comparison", cause: `One of the members' files ${DAMAGED}, so the viewports could not be compared.` } },
  { re: /^\/sets\/[^/]+\/features$/, copy: { artifact: "this feature inventory", cause: `One of the set's files ${DAMAGED}, so its features could not be listed.` } },
  { re: /^\/sets\/[^/]+\/quality$/, copy: { artifact: "this quality report", cause: `One of the set's files ${DAMAGED}, so its quality report could not be built.` } },
  { re: /^\/sets\/[^/]+\/suggestions$/, copy: { artifact: "these suggestions", cause: `One of the set's files ${DAMAGED}, so its suggestions could not be listed.` } },
  { re: /^\/targets\/[^/]+\/priorities$/, copy: { artifact: "the overlay", cause: `The target's overlay ${DAMAGED}, so its priorities could not be shown.` } },
];

const FALLBACK: Copy = { artifact: "this page", cause: `A file this page reads ${DAMAGED}, so the page could not be shown.` };

export default function RouteError() {
  const pathname = usePathname() ?? "/";
  const search = useSearchParams()?.toString() ?? "";
  const { artifact, cause } = ROUTES.find((r) => r.re.test(pathname))?.copy ?? FALLBACK;
  return (
    <>
      {/* The page's own metadata may be what threw; React puts this title in the head. */}
      <title>{`Could not read ${artifact} · Ariadne`}</title>
      <h1 id="page-title">Could not read {artifact}</h1>
      <section className="panel" aria-label="Error" data-route-error>
        <p className="job-message">{cause} Nothing was changed.</p>
        <div className="job-actions">
          <a className="btn" href={search ? `${pathname}?${search}` : pathname} data-retry>
            Retry
          </a>
          <a className="btn" href="/">
            Back to inbox
          </a>
        </div>
      </section>
    </>
  );
}
