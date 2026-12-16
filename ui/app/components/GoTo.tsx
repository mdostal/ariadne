"use client";
// The Go to box (pass 1 graft 1, from option B): a button in the banner, and Ctrl K (Cmd K on a Mac)
// anywhere, opens a modal dialog with one text field and a list of links to places that already exist
// (lib/goto.ts, GET /api/goto). Navigation only: it never starts, cancels or writes anything.
//
// Keys: typing filters; Enter opens the highlighted link (the first, until an arrow moves it); Arrow
// Down / Up move the highlight, and from the field Arrow Down also moves focus into the list, where Tab,
// the arrows and Enter work as on any link; Escape closes (the native dialog), and focus goes back to the
// button. The list is plain links, so a screen reader reads them as links.
import { useCallback, useEffect, useRef, useState } from "react";
import { matchGoTo, type GoToEntry } from "@/lib/goto";
import { Icon } from "./Icon";

type Load = { kind: "idle" } | { kind: "loading" } | { kind: "ok"; entries: GoToEntry[] } | { kind: "failed" };

export function GoTo() {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [load, setLoad] = useState<Load>({ kind: "idle" });
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const fetchEntries = useCallback(async () => {
    setLoad({ kind: "loading" });
    try {
      const res = await fetch("/api/goto", { headers: { Accept: "application/json" } });
      const body = (await res.json()) as { entries?: unknown };
      if (!res.ok || !Array.isArray(body.entries)) throw new Error("bad answer");
      setLoad({ kind: "ok", entries: body.entries as GoToEntry[] });
    } catch {
      setLoad({ kind: "failed" });
    }
  }, []);

  const open = useCallback(() => {
    const d = dialog.current;
    if (!d || d.open) return;
    setQuery("");
    setActive(0);
    d.showModal();
    field.current?.focus();
    // Read again on every open: a set or job may have appeared since.
    void fetchEntries();
  }, [fetchEntries]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const groups = load.kind === "ok" ? matchGoTo(load.entries, query) : [];
  const flat = groups.flatMap((g) => g.entries);
  const links = (): HTMLAnchorElement[] => Array.from(list.current?.querySelectorAll<HTMLAnchorElement>("a[data-goto]") ?? []);

  const onFieldKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && flat.length > 0) {
      e.preventDefault();
      const next = Math.min(active, flat.length - 1);
      setActive(next);
      links()[next]?.focus();
    } else if (e.key === "Enter" && flat.length > 0) {
      e.preventDefault();
      window.location.assign(flat[Math.min(active, flat.length - 1)].href);
    }
  };

  const onListKey = (e: React.KeyboardEvent<HTMLUListElement>) => {
    const all = links();
    const at = all.findIndex((a) => a === document.activeElement);
    if (at < 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? Math.min(at + 1, all.length - 1) : at - 1;
      if (next < 0) {
        field.current?.focus();
        return;
      }
      setActive(next);
      all[next].focus();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Typing on a link goes on typing in the field.
      field.current?.focus();
    }
  };

  let n = -1;
  return (
    <>
      <button type="button" className="goto-open" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={open} data-goto-open>
        <Icon name="search" size={16} />
        <span className="goto-word">Go to…</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>
      <dialog ref={dialog} className="goto-dialog" aria-label="Go to" data-goto-dialog onClose={() => setQuery("")}>
        <div className="goto-field">
          <Icon name="search" size={18} />
          <input
            ref={field}
            type="text"
            aria-label="Go to: type a set, section, member, target or job"
            aria-describedby="goto-hint"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onFieldKey}
          />
          <kbd aria-hidden="true">Esc</kbd>
        </div>
        {load.kind === "loading" && <p className="goto-status">Reading the sets and jobs.</p>}
        {load.kind === "failed" && (
          <p className="goto-status" role="alert">
            Could not read the places to go to. Close this and try again.
          </p>
        )}
        {load.kind === "ok" && flat.length === 0 && (
          <p className="goto-status" role="status">
            Nothing matches “{query}”.
          </p>
        )}
        {flat.length > 0 && (
          <ul className="goto-results" ref={list} onKeyDown={onListKey} aria-label="Places">
            {groups.map((g) => (
              <li key={g.group} className="goto-group">
                <p className="eyebrow" aria-hidden="true">
                  {g.group}
                </p>
                <ul aria-label={g.group}>
                  {g.entries.map((e) => {
                    n += 1;
                    const i = n;
                    return (
                      <li key={`${e.href}|${e.label}`}>
                        <a href={e.href} data-goto data-active={i === active ? "" : undefined} onFocus={() => setActive(i)}>
                          <span>{e.label}</span>{" "}
                          <span className="goto-detail">{e.detail}</span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        )}
        <p className="goto-hint" id="goto-hint">
          Only places that already exist: sets, their sections, members, targets and jobs. Enter opens the highlighted one.
        </p>
      </dialog>
    </>
  );
}
