"use client";
// Sheets (pass 3, option B "Bottom bar + sheets"): a list row is one link that opens its detail in a sheet.
//
// A sheet is one element with two forms:
// - docked (`dock`, from 1100 px): a labelled region beside its list, showing the selected row (the first
//   one until a row is chosen). Choosing a row replaces the URL hash and moves focus to the sheet's heading.
// - modal (below 1100 px, or a list without a dock): a dialog (role="dialog", aria-modal) over the page; a
//   bottom sheet from 421 px, full screen at 420 px and narrower (the 720 split pane at 200 % zoom, and the
//   phone). Everything outside it is inert while it is open.
//
// The hash is the sheet's address (`#<name>-<key>`): opening one by a row adds one history entry, so Back
// (the phone's, or the browser's) closes it, as Go to does since pass 2; Escape and Close take that entry
// back off. A URL that arrives with the hash opens the sheet, and closing it then removes the hash without
// leaving the page. Focus moves to the sheet's heading on open and back to the row on close.
//
// Rows are plain server-rendered links (`<SheetLink>`): href="#<name>-<key>", data-sheet-link="<name>".
// Bodies are server-rendered too and passed in as React nodes; only the selected one is in the page.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

export interface SheetEntry {
  key: string;
  /** The sheet's heading. */
  title: string;
  body: ReactNode;
}

/** The width from which a docked sheet sits beside its list (option B). */
export const DOCK_QUERY = "(min-width: 1100px)";

export const sheetHash = (name: string, key: string): string => `#${name}-${encodeURIComponent(key)}`;

/** A row's link to its sheet. Server-safe: no hooks. */
export function SheetLink({ name, k, className, children, selected = false, label }: { name: string; k: string; className?: string; children: ReactNode; selected?: boolean; label?: string }) {
  return (
    <a
      className={className ?? "row"}
      href={sheetHash(name, k)}
      data-sheet-link={name}
      data-sheet-key={k}
      aria-current={selected ? "true" : undefined}
      aria-label={label}
    >
      {children}
    </a>
  );
}

function keyOfHash(name: string, keys: string[]): string | null {
  const h = window.location.hash;
  const prefix = `#${name}-`;
  if (!h.startsWith(prefix)) return null;
  let k: string;
  try {
    k = decodeURIComponent(h.slice(prefix.length));
  } catch {
    return null;
  }
  return keys.includes(k) ? k : null;
}

function rowLink(name: string, key: string): HTMLAnchorElement | null {
  const all = document.querySelectorAll<HTMLAnchorElement>(`a[data-sheet-link="${CSS.escape(name)}"]`);
  return Array.from(all).find((a) => a.dataset.sheetKey === key && a.getClientRects().length > 0) ?? null;
}

/** Sets `inert` on everything outside `el` (its ancestors' other children); returns the undo. */
function inertOutside(el: HTMLElement): () => void {
  const done: HTMLElement[] = [];
  let node: HTMLElement = el;
  while (node.parentElement && node !== document.body) {
    for (const sib of Array.from(node.parentElement.children)) {
      if (sib !== node && sib instanceof HTMLElement && !sib.inert && sib.tagName !== "SCRIPT") {
        sib.inert = true;
        done.push(sib);
      }
    }
    node = node.parentElement;
  }
  return () => done.forEach((d) => (d.inert = false));
}

export function Sheet({
  name,
  label,
  entries,
  dock = false,
  initialKey = null,
  footer,
}: {
  /** The hash prefix and the rows' data-sheet-link. */
  name: string;
  /** What the sheet holds, for its region name when docked ("Item", "Target", "Job", "Flow"). */
  label: string;
  entries: SheetEntry[];
  /** Docked beside its list from 1100 px. */
  dock?: boolean;
  /** The docked sheet's row before any is chosen (default: the first). */
  initialKey?: string | null;
  footer?: (key: string, index: number, total: number) => ReactNode;
}) {
  const keys = entries.map((e) => e.key);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const [selected, setSelected] = useState<string | null>(dock ? initialKey ?? keys[0] ?? null : null);
  /** A row was chosen here (or the URL named one): the docked sheet no longer follows `initialKey`. */
  const chosen = useRef(false);
  // A docked sheet nobody has chosen a row in follows the page's default (e.g. the job that runs now, after a refresh).
  // When that default goes away (the job ended) while it is the row shown and still listed (now under Recent),
  // it stays, so its end state ("You cancelled this job…") is not swapped for another job's at once
  // (integration-fixes-2). The next change of default moves the sheet on as before.
  const fallback = initialKey ?? keys[0] ?? null;
  const lastInitial = useRef(initialKey);
  useEffect(() => {
    const was = lastInitial.current;
    lastInitial.current = initialKey;
    if (!dock || chosen.current || modal || fallback === selected) return;
    if (initialKey === null && was !== null && selected === was && keysRef.current.includes(was)) return;
    setSelected(fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dock, fallback, initialKey]);
  const [modal, setModal] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  /** This sheet added the history entry that is on top now. */
  const pushed = useRef(false);
  const undoInert = useRef<(() => void) | null>(null);
  const focusNext = useRef(false);
  const uid = useId();
  const headingId = `${uid}-sheet-h`;

  const docked = useCallback(() => dock && window.matchMedia(DOCK_QUERY).matches, [dock]);
  /** Read by the history listener, which outlives a render: the row shown now, and whether the modal is open. */
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const isOpen = useRef(false);

  const closeVisual = useCallback(
    (returnFocus: boolean) => {
      isOpen.current = false;
      setModal(false);
      undoInert.current?.();
      undoInert.current = null;
      document.documentElement.removeAttribute("data-sheet-open");
      if (!returnFocus) return;
      const current = selectedRef.current;
      const back = opener.current && opener.current.isConnected ? opener.current : current !== null ? rowLink(name, current) : null;
      opener.current = null;
      setTimeout(() => back?.focus(), 0);
    },
    [name],
  );

  /** Close by Escape, Close or a choice: take this sheet's history entry back off, else drop the hash. */
  const close = useCallback(() => {
    closeVisual(true);
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else if (window.location.hash.startsWith(`#${name}-`)) {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
    if (!dock) setSelected(null);
  }, [closeVisual, dock, name]);

  const openModal = useCallback(
    (key: string, push: boolean) => {
      setSelected(key);
      setModal(true);
      isOpen.current = true;
      focusNext.current = true;
      if (push) {
        window.history.pushState({ ...(window.history.state ?? {}), ariadneSheet: name }, "", sheetHash(name, key));
        pushed.current = true;
      }
    },
    [name],
  );

  // Rows: one click listener for every link to this sheet.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.(`a[data-sheet-link]`) as HTMLAnchorElement | null;
      if (!a || a.dataset.sheetLink !== name) return;
      const key = a.dataset.sheetKey ?? "";
      if (!keysRef.current.includes(key)) return;
      e.preventDefault();
      chosen.current = true;
      opener.current = a;
      if (docked()) {
        setSelected(key);
        focusNext.current = true;
        window.history.replaceState(window.history.state, "", sheetHash(name, key));
      } else {
        openModal(key, true);
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [name, docked, openModal]);

  // A URL that arrives with this sheet's hash opens it; Back and Forward follow the hash.
  useEffect(() => {
    const fromHash = (initial: boolean) => {
      const key = keyOfHash(name, keysRef.current);
      if (key === null) {
        // Back past this sheet's entry closes it. Another history entry (Go to's, another page's) is none
        // of its business: focus stays where it is.
        if (!initial && isOpen.current) {
          pushed.current = false;
          closeVisual(true);
          if (!dock) setSelected(null);
        }
        return;
      }
      chosen.current = true;
      if (docked()) {
        setSelected(key);
        if (!initial) focusNext.current = true;
      } else {
        opener.current = rowLink(name, key);
        openModal(key, false);
      }
    };
    fromHash(true);
    const onPop = () => fromHash(false);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, dock]);

  // A modal sheet: everything else inert, Escape closes, the page under it does not scroll.
  useEffect(() => {
    if (!modal || !ref.current) return;
    undoInert.current = inertOutside(ref.current);
    document.documentElement.setAttribute("data-sheet-open", "");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [modal, close]);

  // Leaving the docked width with a docked sheet open as a modal (or back): keep one form.
  useEffect(() => {
    if (!dock) return;
    const mq = window.matchMedia(DOCK_QUERY);
    const onChange = () => {
      if (mq.matches && modal) closeVisual(false);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [dock, modal, closeVisual]);

  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    heading.current?.focus();
  });

  // Mark the chosen row (docked) as the current one.
  useEffect(() => {
    document.querySelectorAll<HTMLAnchorElement>(`a[data-sheet-link="${CSS.escape(name)}"]`).forEach((a) => {
      if (docked() && a.dataset.sheetKey === selected) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    });
  }, [name, docked, selected, modal]);

  let i = selected === null ? -1 : keys.indexOf(selected);
  if (i < 0 && dock && !modal && fallback !== null) i = keys.indexOf(fallback);
  const entry = i >= 0 ? entries[i] : null;
  if (!entry) return dock ? null : <section ref={ref} className="sheet" data-sheet={name} hidden />;
  return (
    <section
      ref={ref}
      className="sheet"
      data-sheet={name}
      data-dock={dock ? "" : undefined}
      data-open={modal ? "" : undefined}
      data-sheet-key={entry.key}
      role={modal ? "dialog" : "region"}
      aria-modal={modal ? "true" : undefined}
      aria-labelledby={headingId}
    >
      {modal && <div className="sheet-backdrop" aria-hidden="true" onClick={close} />}
      <div className="sheet-in">
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-top">
          <h2 id={headingId} ref={heading} tabIndex={-1} className="sheet-title">
            {entry.title}
          </h2>
          {modal && (
            <button type="button" className="btn btn-quiet sheet-close" onClick={close} data-sheet-close>
              <Icon name="close" />
              Close
            </button>
          )}
        </div>
        {entry.body}
        {footer?.(entry.key, i, entries.length)}
      </div>
    </section>
  );
}
