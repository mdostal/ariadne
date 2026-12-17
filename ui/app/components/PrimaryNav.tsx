"use client";
// Primary tabs (pass 1 shell): Inbox (`/`, what needs attention), Sets (`/sets` and everything inside a
// set or snapshot) and Jobs (`/progress` and `/jobs/<id>`; it carries the active-job count that used to be
// the separate "N jobs running" pill). The active one has aria-current="page". Each count is a number with
// its words for a screen reader; on a phone "running" is dropped from sight to fit three 44 px tabs.
//
// Pass 3 (option B with C's labelled header): from 421 to 760 px the same nav is the bottom bar (icon over
// word, the count on the icon); at 420 px and narrower it stays a labelled row in the top header. The word
// is always shown: no icon-only navigation at any width or height. The Jobs count no longer says "3
// running" while 2 of them have stopped answering: with a stalled job it shows that number in the warning
// style, read as "2 not responding, 1 running"; otherwise the active (queued or running) jobs.
import { usePathname } from "next/navigation";
import { Icon } from "./Icon";
import { jobsCount } from "@/lib/nav-counts";

export function PrimaryNav({ inbox, sets, running, stalled = 0, queued = 0 }: { inbox: number | null; sets: number | null; running: number; stalled?: number; queued?: number }) {
  const jobs = jobsCount(running, stalled, queued);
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
            <span className="tab-word">Inbox</span>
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
            <span className="tab-word">Sets</span>
            {sets !== null && " "}
            {sets !== null && (
              <span className="ncount">
                {sets}
                <span className="sr-only"> sets</span>
              </span>
            )}
          </a>
        </li>
        <li>
          <a href="/progress" aria-current={jobsActive ? "page" : undefined} data-tab="jobs">
            <Icon name="activity" size={18} />
            <span className="tab-word">Jobs</span>
            {jobs && " "}
            {jobs && (
              <span className="ncount" data-warn={jobs.warn ? "" : undefined}>
                {jobs.n}
                <span className="tab-word-long">{jobs.words}</span>
              </span>
            )}
          </a>
        </li>
      </ul>
    </nav>
  );
}
