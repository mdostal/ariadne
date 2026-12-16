"use client";
// Primary tabs (pass 1 shell): Inbox (`/`, what needs attention), Sets (`/sets` and everything inside a
// set or snapshot) and Jobs (`/progress` and `/jobs/<id>`; it carries the active-job count that used to be
// the separate "N jobs running" pill). The active one has aria-current="page". Each count is a number with
// its words for a screen reader; on a phone "running" is dropped from sight to fit three 44 px tabs.
import { usePathname } from "next/navigation";
import { Icon } from "./Icon";

export function PrimaryNav({ inbox, sets, running }: { inbox: number | null; sets: number | null; running: number }) {
  const path = usePathname() ?? "/";
  const jobsActive = path.startsWith("/progress") || path.startsWith("/jobs");
  const inboxActive = path === "/";
  const setsActive = !inboxActive && !jobsActive && /^\/(sets|snapshots|graph|targets)(\/|$)/.test(path);
  return (
    <nav className="primary-nav" aria-label="Primary">
      <ul>
        <li>
          <a href="/" aria-current={inboxActive ? "page" : undefined} data-tab="inbox">
            <Icon name="inbox" size={18} />
            Inbox
            {/* The spaces keep the accessible name "Inbox 3 need attention", not "Inbox3 …"; the flex row ignores them. */}
            {inbox !== null && inbox > 0 && " "}
            {inbox !== null && inbox > 0 && (
              <span className="ncount" data-accent>
                {inbox}
                <span className="sr-only"> need attention</span>
              </span>
            )}
          </a>
        </li>
        <li>
          <a href="/sets" aria-current={setsActive ? "page" : undefined} data-tab="sets">
            <Icon name="grid" size={18} />
            Sets
            {sets !== null && " "}
            {sets !== null && <span className="ncount">{sets}</span>}
          </a>
        </li>
        <li>
          <a href="/progress" aria-current={jobsActive ? "page" : undefined} data-tab="jobs">
            <Icon name="activity" size={18} />
            Jobs
            {running > 0 && " "}
            {running > 0 && (
              <span className="ncount">
                {running}
                <span className="tab-word-long"> running</span>
              </span>
            )}
          </a>
        </li>
      </ul>
    </nav>
  );
}
