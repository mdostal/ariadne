"use client";
// Focus after a GET form that reloads the page (keyboard check keyboard.focus-after-action; integration-fixes-6).
// The pattern of the States table's SortFocus and the compare view's chooser: before the page leaves, the
// submitted form's name (its data-return-focus attribute) is noted in sessionStorage; on the next load of
// the same path that form's submit button takes focus again (a closed View options around it is opened
// first, so the button can take it) and the note is forgotten. A page opened any other way (a shared link,
// a reload) keeps the browser's own focus. Renders nothing; reads and writes nothing but that one key.
import { useEffect } from "react";

const KEY = "ariadne.return-focus";

interface Note {
  path: string;
  form: string;
}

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
    return v && typeof v.path === "string" && typeof v.form === "string" ? { path: v.path, form: v.form } : null;
  } catch {
    return null;
  }
}

export function ReturnFocus() {
  useEffect(() => {
    const note = recall();
    if (note && note.path === location.pathname) {
      const form = Array.from(document.querySelectorAll("form[data-return-focus]")).find((f) => f.getAttribute("data-return-focus") === note.form);
      const button = form?.querySelector<HTMLElement>("button[type=submit]") ?? null;
      if (button) {
        const closed = button.closest("details");
        if (closed && !closed.open && button.getClientRects().length === 0) closed.open = true;
        button.focus();
      }
    }
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target instanceof HTMLFormElement ? e.target : null;
      const name = form?.getAttribute("data-return-focus");
      if (name) remember({ path: location.pathname, form: name });
    };
    document.addEventListener("submit", onSubmit);
    return () => document.removeEventListener("submit", onSubmit);
  }, []);
  return null;
}
