// The set tabs on /sets/[setId] and its children (G1 brief route map: Members · Features · Flows ·
// Suggestions · Priorities). Only the tabs whose routes exist are listed: Members (ui-crawl-sets-list),
// Features (ui-features-view), Flows (ui-flows), Suggestions (ui-suggestions-panel) and Priorities
// (ui-priorities-editor: the set's target's editor, /targets/<target>/priorities, shown only for a slug
// target; it is a target page, so it is never the current tab here); later stories add theirs here. The
// set id is checked by the page before it is passed in, and is URL-encoded here. The current tab is marked
// by aria-current (styled by weight and border as well as colour). `flowsQuery` ("?curves=…" or "") is
// added to the Flows tab's link: Flow detail passes its curves choice, so going back by the tab keeps it, as
// its back link does (mobile addendum 1.5 and 7.1, flow-detail.all.flows-tab-keeps-curves).
import { isTarget } from "@/lib/priorities";

export function SetTabs({ setId, target, here, flowsQuery = "" }: { setId: string; target: string; here: "members" | "features" | "flows" | "suggestions" | "quality"; flowsQuery?: string }) {
  const base = `/sets/${encodeURIComponent(setId)}`;
  return (
    <nav className="section-tabs" aria-label="Set sections">
      <ul>
        <li>
          <a className="tab" href={base} aria-current={here === "members" ? "page" : undefined}>
            Members
          </a>
        </li>
        <li>
          <a className="tab" href={`${base}/features`} aria-current={here === "features" ? "page" : undefined} data-set-tab="features">
            Features
          </a>
        </li>
        <li>
          <a className="tab" href={`${base}/flows${flowsQuery}`} aria-current={here === "flows" ? "page" : undefined} data-set-tab="flows">
            Flows
          </a>
        </li>
        <li>
          <a className="tab" href={`${base}/suggestions`} aria-current={here === "suggestions" ? "page" : undefined} data-set-tab="suggestions">
            Suggestions
          </a>
        </li>
        <li>
          <a className="tab" href={`${base}/quality`} aria-current={here === "quality" ? "page" : undefined} data-set-tab="quality">
            Quality
          </a>
        </li>
        {isTarget(target) && (
          <li>
            <a className="tab" href={`/targets/${encodeURIComponent(target)}/priorities`} data-set-tab="priorities">
              Priorities<span className="sr-only"> of {target}</span>
            </a>
          </li>
        )}
      </ul>
    </nav>
  );
}
