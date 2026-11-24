// The set tabs on /sets/[setId] and its children (G1 brief route map: Members · Features · Flows ·
// Suggestions · Priorities). Only the tabs whose routes exist are listed: Members (ui-crawl-sets-list),
// Features (ui-features-view) and Flows (ui-flows); later stories add theirs here. The set id is checked
// by the page before it is passed in, and is URL-encoded here.
export function SetTabs({ setId, here }: { setId: string; here: "members" | "features" | "flows" }) {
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
          <a className="tab" href={`${base}/flows`} aria-current={here === "flows" ? "page" : undefined} data-set-tab="flows">
            Flows
          </a>
        </li>
      </ul>
    </nav>
  );
}
