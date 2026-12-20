"use client";
// Focus after a sort on the States table (story mobile-states-table; keyboard check
// keyboard.focus-after-action). A sort is a plain GET form submit that reloads the page, so focus would
// start again at the top. Before the page leaves, this notes which control sorted (a header sort button,
// by its column, or the phone layout's sort select) in sessionStorage; on the next load of the same path
// it focuses that control again, or the other one when that one is hidden at this width, and forgets the
// note. A page opened any other way (a shared link, a reload) keeps the browser's own focus.
// Renders nothing; reads and writes nothing but that one sessionStorage key.
import { useEffect } from "react";

const KEY = "ariadne.states.sort-focus";

interface Note {
  path: string;
  /** The sorted column of a header button, or null for the sort select. */
  col: string | null;
}

const shown = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && el.getClientRects().length > 0;

function remember(note: Note): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(note));
  } catch {
    // Storage refused (private mode, quota): focus simply starts at the top, as before.
  }
}

function recall(): Note | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const v = raw ? (JSON.parse(raw) as Partial<Note>) : null;
    return v && typeof v.path === "string" && (typeof v.col === "string" || v.col === null) ? { path: v.path, col: v.col } : null;
  } catch {
    return null;
  }
}

export function SortFocus() {
  useEffect(() => {
    const note = recall();
    if (note && note.path === location.pathname) {
      const button = note.col !== null
        ? Array.from(document.querySelectorAll("#states-table th[data-sort-col] button")).find((b) => b.closest("th")?.getAttribute("data-sort-col") === note.col) ?? null
        : null;
      const select = document.querySelector("[data-sort-select] select");
      const target = [note.col !== null ? button : select, note.col !== null ? select : button].find(shown);
      target?.focus();
    }
    const onClick = (e: MouseEvent) => {
      const button = e.target instanceof Element ? e.target.closest("#states-table th[data-sort-col] button") : null;
      if (button) remember({ path: location.pathname, col: button.closest("th")?.getAttribute("data-sort-col") ?? null });
    };
    const onSubmit = (e: SubmitEvent) => {
      if (e.target instanceof HTMLFormElement && e.target.matches("[data-sort-select]")) remember({ path: location.pathname, col: null });
    };
    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("submit", onSubmit);
    };
  }, []);
  return null;
}
