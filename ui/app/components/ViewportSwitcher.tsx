"use client";
// ViewportSwitcher (G1 brief view 3a, rule (e); ui-viewport-switcher): on State detail, one entry per
// crawl-set member in set order, jumping to the state with the same route in that member. "Same
// route" is route + sorted dialogs + sorted selected tabs (src/measure/same-route.ts, read through
// sameRoute); a route can render differently per viewport, so the words are always "same route",
// never "same state". Entries differ by text and icon, never by colour, and carry no score.
//
//   current            "desktop 1440×900 · this view", aria-current, not a link
//   one match          one link, labelled with the viewport name and size
//   no match           text and icon: "no same-route state in <viewport>"
//   several matches    a disclosure button "<viewport> · n same-route states" opening a list of
//                      links (title, dialogs or tabs, first 8 characters of the state id). Enter or
//                      Space opens it, arrow keys move between its links, Escape closes it and
//                      returns focus to the button.
//   not crawled        "<viewport>: not crawled"
//
// The page renders nothing for a snapshot outside a crawl set. Every crawled string (titles, dialog
// and tab names) is a React text node.
//
// ui-viewport-compare (3b) reuses the entry states inside its columns (SwitcherEntryView): there a
// chooser option opens the compare view with that state picked (SwitcherMatch.href, built by the page
// from checked ids) and the picked option is marked current. Without href and picked (State detail),
// every link opens the member's state as before.
//
// In the compare view (`pick`, mobile addendum 8.1) the chooser fits a narrow column: its visible text is
// "Pick 1 of n" and its name "Pick 1 of n same-route states in <viewport size>". A pick reloads the page,
// so before it leaves the chooser notes its viewport in sessionStorage; on the next load of the same path
// that chooser takes focus again (keyboard.focus-after-action) and the note is forgotten. A page opened
// any other way keeps the browser's own focus.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { entryKind, HELPER_TEXT, stateHref } from "@/lib/switcher";
import { Icon } from "./Icon";
import "./ViewportSwitcher.css";

export interface SwitcherMatch {
  id: string;
  title: string;
  dialogs: string[];
  selectedTabs: string[];
  /** Where the link goes instead of the state's page (the compare view's pick URL); built from checked ids. */
  href?: string;
  /** This option is the one the view shows (the compare view's pick): aria-current="true". */
  picked?: boolean;
}

export interface SwitcherEntry {
  viewportName: string;
  viewportClass: string;
  width: number;
  height: number;
  /** The member's snapshot; null while it is pending (not crawled). */
  snapshotId: string | null;
  /**
   * The member's states with the same route, sorted by id. title, dialogs and selectedTabs are filled
   * when there are several (the chooser shows them). null: the member's graph could not be read.
   */
  matches: SwitcherMatch[] | null;
}

export interface ViewportSwitcherProps {
  /** The snapshot this page shows. */
  current: string;
  entries: SwitcherEntry[];
  /**
   * Appended to every state link ("" or "?scope=...&curves=..."), so a jump keeps the page's scope
   * and curves. Built by the page from allowlisted values (viewQuery in ui/lib/score-words.ts).
   */
  query?: string;
}

export { HELPER_TEXT, stateHref };

const sizeOf = (e: SwitcherEntry): string => `${e.viewportName} ${e.width}×${e.height}`;

/** A chooser option: “title” · dialog(s): … · tabs: … · first 8 characters of the state id. */
export function matchLabel(m: SwitcherMatch): string {
  const parts = [`“${m.title || "(no title)"}”`];
  if (m.dialogs.length > 0) parts.push(`${m.dialogs.length === 1 ? "dialog" : "dialogs"}: ${m.dialogs.join(", ")}`);
  if (m.selectedTabs.length > 0) parts.push(`tabs: ${m.selectedTabs.join(", ")}`);
  parts.push(m.id.slice(0, 8));
  return parts.join(" · ");
}

const PICK_FOCUS_KEY = "ariadne.compare.pick-focus";

interface PickNote {
  path: string;
  viewport: string;
}

function notePick(note: PickNote): void {
  try {
    sessionStorage.setItem(PICK_FOCUS_KEY, JSON.stringify(note));
  } catch {
    // Storage refused (private mode, quota): focus simply starts at the top, as before.
  }
}

/** True when the last pick on this path was made in this viewport's chooser; that note is then forgotten. */
function pickedHere(viewport: string): boolean {
  try {
    const raw = sessionStorage.getItem(PICK_FOCUS_KEY);
    if (!raw) return false;
    const v = JSON.parse(raw) as Partial<PickNote>;
    const samePath = v.path === location.pathname;
    // A note for another page is stale: drop it. One for another column on this page is that chooser's.
    if (!samePath || v.viewport === viewport) sessionStorage.removeItem(PICK_FOCUS_KEY);
    return samePath && v.viewport === viewport;
  } catch {
    return false;
  }
}

function Chooser({ entry, snapshotId, matches, query, pick }: { entry: SwitcherEntry; snapshotId: string; matches: SwitcherMatch[]; query: string; pick: boolean }) {
  const [open, setOpen] = useState(false);
  const listId = `${useId()}-options`;
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** The option to focus once the list is shown (arrow keys on the closed button open it). */
  const focusNext = useRef<number | null>(null);
  const links = (): HTMLAnchorElement[] => Array.from(list.current?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? []);

  useEffect(() => {
    if (pick && pickedHere(entry.viewportName)) button.current?.focus();
  }, [pick, entry.viewportName]);

  useEffect(() => {
    if (!open || focusNext.current === null) return;
    links()[focusNext.current]?.focus();
    focusNext.current = null;
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const all = links();
    const at = all.indexOf(document.activeElement as HTMLAnchorElement);
    if (e.key === "Escape") {
      if (!open) return;
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (all.length === 0) return;
    const last = all.length - 1;
    let next: number | null = null;
    if (e.key === "ArrowDown") next = at < 0 ? 0 : at === last ? 0 : at + 1;
    else if (e.key === "ArrowUp") next = at < 0 ? last : at === 0 ? last : at - 1;
    else if (e.key === "Home" && at >= 0) next = 0;
    else if (e.key === "End" && at >= 0) next = last;
    if (next === null) return;
    e.preventDefault();
    if (open) all[next].focus();
    else {
      focusNext.current = next;
      setOpen(true);
    }
  };

  return (
    <div className="switcher-chooser" onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        className="btn switcher-button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((o) => !o)}
      >
        {pick ? (
          <>
            Pick 1 of {matches.length}
            <span className="sr-only"> same-route states in {sizeOf(entry)}</span>
          </>
        ) : (
          <>
            {sizeOf(entry)} · {matches.length} same-route states
          </>
        )}
        <span aria-hidden="true" className="switcher-chevron">
          {open ? "▴" : "▾"}
        </span>
      </button>
      <ul ref={list} id={listId} className="switcher-options" hidden={!open}>
        {matches.map((m) => (
          <li key={m.id}>
            <a
              href={m.href ?? stateHref(snapshotId, m.id, query)}
              data-match={m.id}
              aria-current={m.picked ? "true" : undefined}
              onClick={pick ? () => notePick({ path: location.pathname, viewport: entry.viewportName }) : undefined}
            >
              {matchLabel(m)}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One member's switcher state (current, match, no match, several, not crawled, unreadable). `pick`: the
 * compare view's chooser ("Pick 1 of n", focus back on it after a pick).
 */
export function SwitcherEntryView({ entry, current, query, pick = false }: { entry: SwitcherEntry; current: string; query: string; pick?: boolean }) {
  const { snapshotId, matches } = entry;
  if (snapshotId === current) {
    return (
      <span className="switcher-current" aria-current="true">
        {sizeOf(entry)} · this view
      </span>
    );
  }
  if (snapshotId === null) {
    return (
      <span className="switcher-text">
        <Icon name="circle" />
        {entry.viewportName}: not crawled
      </span>
    );
  }
  if (matches === null) {
    return (
      <span className="switcher-text">
        <Icon name="alert-triangle" />
        {entry.viewportName}: could not read its snapshot
      </span>
    );
  }
  if (matches.length === 0) {
    return (
      <span className="switcher-text">
        <Icon name="circle-slash" />
        no same-route state in {entry.viewportName}
      </span>
    );
  }
  if (matches.length === 1) {
    return (
      <a className="switcher-link" href={matches[0].href ?? stateHref(snapshotId, matches[0].id, query)} data-match={matches[0].id}>
        {sizeOf(entry)}
        <Icon name="arrow-right" />
      </a>
    );
  }
  return <Chooser entry={entry} snapshotId={snapshotId} matches={matches} query={query} pick={pick} />;
}

export function ViewportSwitcher({ current, entries, query = "" }: ViewportSwitcherProps) {
  const headingId = `${useId()}-heading`;
  return (
    <section className="panel viewport-switcher" aria-labelledby={headingId} data-viewport-switcher>
      <h2 id={headingId} className="section-heading">
        Same route in other viewports
      </h2>
      <p className="switcher-help">{HELPER_TEXT}</p>
      <ul className="switcher-entries">
        {entries.map((e, i) => (
          <li key={`${e.viewportName}-${i}`} className="switcher-entry" data-viewport={e.viewportName} data-entry={entryKind(e, current)}>
            <SwitcherEntryView entry={e} current={current} query={query} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The switcher's error state (brief view 3a): the rest of the page is unaffected. */
export function ViewportSwitcherError({ retryHref }: { retryHref: string }) {
  return (
    <section className="panel viewport-switcher" aria-label="Same route in other viewports" data-viewport-switcher="error">
      <p className="switcher-text">
        <Icon name="alert-triangle" />
        Could not work out same-route states
      </p>
      <a className="btn" href={retryHref}>
        Retry
      </a>
    </section>
  );
}
