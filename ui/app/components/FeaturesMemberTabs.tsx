"use client";
// The Features view's member tabs (ui-features-view). A client component so each tab's href carries the
// sort the user picked in FeaturesTable: that table writes ?sort= with history.replaceState, which Next
// syncs into useSearchParams, so the tabs re-render with it. The sort is checked by parseSort (never
// echoed); member names come from the server page, which takes them from listCrawlSets().
import { useSearchParams } from "next/navigation";
import { featuresQuery, parseSort } from "@/lib/features-view";

export interface MemberTab {
  name: string;
  label: string;
  crawled: boolean;
}

export function FeaturesMemberTabs({ base, current, members }: { base: string; current: string | null; members: MemberTab[] }) {
  const sort = parseSort(useSearchParams().get("sort") ?? undefined);
  return (
    <nav className="features-members" aria-label="Members">
      <ul>
        {members.map((m) => (
          <li key={m.name}>
            {m.crawled ? (
              <a className="tab" href={`${base}${featuresQuery(m.name, sort)}`} aria-current={m.name === current ? "page" : undefined} data-member={m.name}>
                {m.label}
              </a>
            ) : (
              <span className="tab tab-off" data-member={m.name} aria-current={m.name === current ? "page" : undefined}>
                {m.name}: not crawled
              </span>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
