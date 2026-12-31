"use client";
// The motion offer page's client half (story motion-offer-page; design brief §3, §5, §8): the kinds jump list and the
// "Show demos without motion" toggle, one section per offered kind (the "Your site" screenshot, once per kind, the live
// pick summary, the option and private cards with their demo frames, ratings and Pick toggles, the note and the default), "Not offered
// here", and the one Save region (sticky on phones).
//
// The fold (orchestrator ruling 2026-12-31): each offered kind is a native <details> whose <summary> holds the kind's
// heading and its pick and rating. The first kind, and any kind with a house default or a saved pick, start open; the
// rest start closed. A closed kind renders no demo frame and no "Your site" picture: they mount when it opens and
// unmount when it closes. Every pick, rating, note and default lives in React state, so a closed kind's unsaved
// changes are kept, counted and saved. A jump link, and a refused field, open their kind first. Nothing animates. Save posts the Q7 body to /api/motion/picks (CONTRACT "Save");
// the server sets the date and the budget labels. Nothing here builds markup from a string: every value from Q7, Q8 or
// the catalogue is a React text node or an attribute React sets.
//
// Demo frames (CONTRACT "Page"): <iframe sandbox="allow-scripts"> (a private entry: allow-scripts allow-same-origin) on
// the demo host's own origin, eager (only open kinds hold frames), no referrer.
// They are mounted after hydration, so the message listener is live before a frame can post and the src already
// carries motion=reduce when the OS asks for reduced motion. A message counts only when event.source is that frame's
// own contentWindow (the sandboxed origin is "null", so the origin cannot be the check), its type is "ariadne-demo",
// its id is the frame's option id and its endState is a known one; anything else is ignored.
import { useEffect, useMemo, useRef, useState } from "react";
import type { OfferDemo, OfferPageData, OfferPageKind, OfferPageOption, OfferPagePrivate } from "@/lib/motion-offer";
import { easingShown, panelShown, PICK_ROLES, ruleWords, specRest, whyOffered, type PickRole } from "@/lib/motion-offer-words";
import { isPartialSave } from "@/lib/motion-picks";
import { CopyButton } from "@/app/components/ExportBar";
import { Icon } from "@/app/components/Icon";

const NOTE_MAX = 300;
/** How long a loaded frame may take to post its first message before the slot says it did not load. */
const DEMO_TIMEOUT_MS = 8000;
const END_STATES = new Set(["played", "forced", "rest", "moving"]);
const PRIVATE_NONE = "No demo: the private package's demo page is not on this machine.";

type Source = "public" | "private";
type Pick = { option: string; source: Source } | null;
interface FormState {
  picks: Record<string, Pick>;
  /** `${kind}/${option}` -> 1..5 (absent: not rated). */
  ratings: Record<string, number>;
  notes: Record<string, string>;
  defaults: Record<string, boolean>;
  pickedBy: PickRole;
}
type Who = { pickedBy: string; date: string };
type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: string; picks: number; ratings: number; defaults: number }
  /** motion-picks.json was written, house-defaults.yaml was not. */
  | { kind: "partial"; at: string; text: string }
  | { kind: "failed"; text: string };
type Which = "note" | "default" | "pick" | "rating" | "pickedBy";
interface FieldError { which: Which; kind: string | null; option: string | null; text: string }

const rk = (kind: string, option: string) => `${kind}/${option}`;
const headingId = (kind: string) => `kh-${kind}`;
// A jump link (the jump list, "Next: ...") moves to its heading and focuses it at once, and records the hash with
// pushState. The browser's own fragment jump is prevented: Chromium defers its fragment focus until the page has
// finished loading (the demo frames load late), so focus jumped back to the heading while the user was already
// tabbing on. Clicks with a modifier keep the browser's behaviour (a new tab or window). No requestAnimationFrame:
// test/ui-fold-guard.test.ts keeps rAF to the logo fold alone.
// A target inside a closed kind opens that kind first (its <details> opens at once, in the DOM; its toggle event then
// brings the form's open state along, which mounts the kind's frames).
function jumpTo(e: React.MouseEvent<HTMLAnchorElement>, id: string): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const el = document.getElementById(id);
  if (!el) return;
  e.preventDefault();
  const fold = el.closest("details");
  if (fold && !fold.open) fold.open = true;
  el.scrollIntoView({ block: "start" });
  el.focus({ preventScroll: true });
  if (window.location.hash !== `#${id}`) window.history.pushState(null, "", `#${id}`);
}

function emptyState(kinds: OfferPageKind[]): FormState {
  const s: FormState = { picks: {}, ratings: {}, notes: {}, defaults: {}, pickedBy: "owner" };
  for (const k of kinds) {
    s.picks[k.kind] = null;
    s.notes[k.kind] = "";
    s.defaults[k.kind] = false;
  }
  return s;
}

/** Whether `option` (from `source`) is still one of `kind`'s options or private entries on this page. */
const listed = (kind: OfferPageKind, option: string, source: Source): boolean =>
  source === "public" ? kind.options.some((o) => o.id === option) : kind.private.some((e) => e.id === option);

/**
 * The state on load: the saved picks win; otherwise each kind's house default (preselected) is picked; never the panel.
 * A saved pick whose option this offer no longer holds (the offer was built again, say without the private checkout)
 * is not restored: the kind starts with no pick and says so (`stale`), and its note and default go with it. A rating
 * of an option the offer no longer holds is dropped too. Neither is posted again: the CLI would refuse the whole save.
 */
function initialState(data: OfferPageData, kinds: OfferPageKind[]): { state: FormState; saved: FormState | null; who: Record<string, Who>; stale: Record<string, string> } {
  const s = emptyState(kinds);
  const who: Record<string, Who> = {};
  const stale: Record<string, string> = {};
  if (data.saved) {
    const byKind = new Map(kinds.map((k) => [k.kind, k]));
    for (const p of data.saved.picks) {
      const k = byKind.get(p.kind);
      if (!k) continue;
      if (!listed(k, p.option, p.source)) {
        stale[p.kind] = p.option;
        continue;
      }
      s.picks[p.kind] = { option: p.option, source: p.source };
      s.notes[p.kind] = p.note ?? "";
      s.defaults[p.kind] = p.myDefault;
      who[p.kind] = { pickedBy: p.pickedBy, date: p.date };
    }
    for (const r of data.saved.ratings) {
      const k = byKind.get(r.kind);
      if (k && (listed(k, r.option, "public") || listed(k, r.option, "private"))) s.ratings[rk(r.kind, r.option)] = r.rating;
    }
    const role = data.saved.picks[0]?.pickedBy;
    if (role && (PICK_ROLES as readonly string[]).includes(role)) s.pickedBy = role as PickRole;
    return { state: s, saved: structuredClone(s), who, stale };
  }
  for (const k of kinds) {
    const pre = k.options.find((o) => o.preselected);
    if (pre) s.picks[k.kind] = { option: pre.id, source: "public" };
  }
  return { state: s, saved: null, who, stale };
}

/** The kinds open on load: the first offered kind, and any kind with a house default or a saved pick (stale too). */
function initialOpen(kinds: OfferPageKind[], saved: FormState | null, stale: Record<string, string>): Record<string, boolean> {
  const open: Record<string, boolean> = {};
  kinds.forEach((k, i) => {
    open[k.kind] = i === 0 || k.options.some((o) => o.preselected) || Boolean(saved?.picks[k.kind]) || k.kind in stale;
  });
  return open;
}

const samePick = (a: Pick, b: Pick) => (a === null || b === null ? a === b : a.option === b.option && a.source === b.source);

/** How many things differ from `base`: each pick, note, default and rating, and "Picking as". */
function changes(s: FormState, base: FormState): number {
  let n = s.pickedBy === base.pickedBy ? 0 : 1;
  for (const k of Object.keys(s.picks)) {
    if (!samePick(s.picks[k], base.picks[k])) n++;
    if ((s.notes[k] ?? "") !== (base.notes[k] ?? "")) n++;
    if (Boolean(s.defaults[k]) !== Boolean(base.defaults[k])) n++;
  }
  for (const key of new Set([...Object.keys(s.ratings), ...Object.keys(base.ratings)])) if ((s.ratings[key] ?? 0) !== (base.ratings[key] ?? 0)) n++;
  return n;
}

const kindSaved = (s: FormState, saved: FormState | null, kind: string) =>
  saved !== null && samePick(s.picks[kind], saved.picks[kind]) && (s.notes[kind] ?? "") === (saved.notes[kind] ?? "") && Boolean(s.defaults[kind]) === Boolean(saved.defaults[kind]);

/** The Q7 body CONTRACT "Save" fixes: the picked option per kind, the default, the note (null when empty), the ratings. */
function bodyOf(runId: string, s: FormState) {
  const picks = Object.entries(s.picks).flatMap(([kind, p]) => {
    if (!p) return [];
    const note = s.notes[kind] ?? "";
    return [{ kind, option: p.option, source: p.source, myDefault: p.source === "public" && Boolean(s.defaults[kind]), note: note.trim() ? note : null }];
  });
  const ratings = Object.entries(s.ratings).flatMap(([key, rating]) => {
    if (!(rating >= 1 && rating <= 5)) return [];
    const at = key.indexOf("/");
    return [{ kind: key.slice(0, at), option: key.slice(at + 1), rating }];
  });
  return { run: runId, pickedBy: s.pickedBy, picks, ratings };
}

const hhmm = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const WHICH_TEXT: Record<Which, string> = {
  note: "A note cannot hold an e-mail address, a link with a query, cookie text or a key, a line break, or more than 300 characters.",
  default: "This pick cannot be your house default: house defaults hold public catalogue options only.",
  pick: "This pick was refused: the option is not one this kind can have.",
  rating: "A rating is a whole number from 1 to 5.",
  pickedBy: "Picking as must be owner, client, user or team.",
};
const WHICH_WORD: Record<Which, string> = { note: "1 note", default: "1 default", pick: "1 pick", rating: "1 rating", pickedBy: "Picking as" };
/** What the route says about a refusal (CONTRACT "Save"): the leaf field, and for one pick or rating its list, its
 * index in the posted array and its kind. Anything else in the answer is ignored. */
interface Refusal {
  field: string;
  list?: unknown;
  pick?: unknown;
  kind?: unknown;
}

/**
 * Where a refused field sits on the page, from the refusal and the body that was sent. The refusal's `kind` names the
 * kind; `list` and `pick` name the entry (its option), and they win only when they agree with `kind`. A refusal that
 * names no kind and no entry is placed only when the body leaves one candidate (one note, one default); otherwise no
 * field is marked rather than a wrong one.
 */
function locate(r: Refusal, body: ReturnType<typeof bodyOf>): FieldError | null {
  const { field } = r;
  if (field === "pickedBy") return { which: "pickedBy", kind: null, option: null, text: WHICH_TEXT.pickedBy };
  const list: "picks" | "ratings" = r.list === "ratings" || r.list === "picks" ? r.list : field === "rating" || field === "ratings" ? "ratings" : "picks";
  const which: Which = list === "ratings" ? "rating" : field === "note" ? "note" : field === "myDefault" ? "default" : "pick";
  if (list === "picks" && !["picks", "kind", "option", "source", "myDefault", "note"].includes(field)) return null;
  if (list === "ratings" && !["rating", "ratings", "kind", "option"].includes(field)) return null;
  const entries: { kind: string; option: string }[] = list === "picks" ? body.picks : body.ratings;
  const kind = typeof r.kind === "string" ? r.kind : null;
  const at = typeof r.pick === "number" && Number.isInteger(r.pick) ? entries[r.pick] : undefined;
  let entry = at && (kind === null || at.kind === kind) ? at : undefined;
  if (!entry && kind !== null) entry = entries.find((x) => x.kind === kind);
  if (!entry && kind === null && at === undefined) {
    const only = which === "note" ? body.picks.filter((x) => x.note !== null) : which === "default" ? body.picks.filter((x) => x.myDefault) : [];
    if (only.length === 1) entry = only[0];
  }
  if (!entry) return null;
  return { which, kind: entry.kind, option: entry.option, text: WHICH_TEXT[which] };
}

/** The line for a partial save (the route's `written` is ["motion-picks.json"], field house-defaults.yaml). */
const PARTIAL_TEXT =
  "Saved only in part: your picks, ratings and notes were written to motion-picks.json, but house-defaults.yaml was not written, so your house defaults are unchanged. Save again to try once more.";

/** The plain line for a whole-request failure: never the CLI's message, a path or stderr. */
function failureText(status: number, field: string | undefined, reason?: unknown): string {
  if (field === "motion-picks.json") return "✕ Not saved: your saved picks file could not be read, so it was not overwritten. Nothing was written.";
  if (field === "house-defaults.yaml" && reason === "too-large") {
    return "✕ Not saved: these defaults would make house-defaults.yaml larger than its size limit, so it was not changed. Nothing was written; mark fewer picks as your default.";
  }
  if (field === "house-defaults.yaml") return "✕ Not saved: your house-defaults.yaml could not be read, so it was not overwritten. Nothing was written.";
  if (status === 403 || status === 415) return "✕ Not saved: the request was refused. Nothing was written; reload the page and try again.";
  if (status === 404) return "✕ Not saved: this snapshot or its offer is no longer there. Nothing was written.";
  if (status === 413) return "✕ Not saved: the picks are too large to send. Nothing was written.";
  if (status === 400) return "✕ Not saved: Ariadne refused these picks. Nothing was written.";
  return "✕ Not saved: Ariadne did not answer. Nothing was written; try again.";
}

// ---------- the demo slot ----------

type FrameStatus = { kind: "loading" } | { kind: "timeout" } | { kind: "ready"; endState: string; hasPlay: boolean | null };

function DemoSlot({ optionId, name, demo, reduce, mounted, none, onStatus }: {
  optionId: string;
  name: string;
  demo: OfferDemo | null;
  reduce: boolean;
  mounted: boolean;
  /** What the slot says when there is no frame. */
  none: string;
  onStatus: (s: FrameStatus) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<FrameStatus>({ kind: "loading" });
  const [loaded, setLoaded] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const src = demo ? (reduce ? demo.reduceSrc : demo.src) : null;
  const report = useRef(onStatus);
  useEffect(() => {
    report.current = onStatus;
  });

  // `mounted` is false before hydration and while the slot's kind is closed: then no frame is drawn, and a frame that
  // was drawn is gone, so the slot goes back to loading (reopening the kind loads the frame again).
  useEffect(() => {
    if (!src) return;
    setStatus({ kind: "loading" });
    setLoaded(false);
    report.current({ kind: "loading" });
    if (!mounted) return;
    const onMessage = (e: MessageEvent) => {
      const win = frame.current?.contentWindow;
      if (!win || e.source !== win) return;
      const d = e.data as { type?: unknown; id?: unknown; endState?: unknown; hasPlay?: unknown } | null;
      if (!d || typeof d !== "object" || d.type !== "ariadne-demo" || d.id !== optionId || typeof d.endState !== "string" || !END_STATES.has(d.endState)) return;
      const next: FrameStatus = { kind: "ready", endState: d.endState, hasPlay: typeof d.hasPlay === "boolean" ? d.hasPlay : null };
      setStatus(next);
      report.current(next);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [src, mounted, optionId]);

  // A browser may hold a frame's rendering while it is off screen, so the frame reports only once it is seen: the
  // timeout counts only while the slot is on screen, after the frame has loaded.
  useEffect(() => {
    const el = slot.current;
    if (!el || typeof IntersectionObserver !== "function") {
      setOnScreen(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setOnScreen(entries.some((x) => x.isIntersecting)));
    io.observe(el);
    return () => io.disconnect();
  }, [src]);
  useEffect(() => {
    if (!loaded || !onScreen || status.kind !== "loading") return;
    const t = window.setTimeout(() => setStatus((s) => (s.kind === "loading" ? { kind: "timeout" } : s)), DEMO_TIMEOUT_MS);
    return () => window.clearTimeout(t);
  }, [loaded, onScreen, status.kind]);
  const onLoad = () => setLoaded(true);
  useEffect(() => {
    if (status.kind === "timeout") report.current(status);
  }, [status]);

  if (!src) {
    return (
      <div className="mo-demo mo-demo-none" data-demo-none>
        <p>{none}</p>
      </div>
    );
  }
  return (
    <div className="mo-demo" ref={slot} data-demo-status={status.kind}>
      {status.kind === "loading" && <p className="mo-demo-note">Loading demo…</p>}
      {status.kind === "timeout" ? (
        <p className="mo-demo-note">The demo did not load. The rest of this card still works; reload the page to try again.</p>
      ) : (
        mounted && (
          <iframe
            key={src}
            ref={frame}
            className="mo-frame"
            src={src}
            title={`Demo: ${name}`}
            sandbox={demo?.sandbox ?? "allow-scripts"}
            referrerPolicy="no-referrer"
            onLoad={onLoad}
            data-demo-frame={optionId}
          />
        )
      )}
    </div>
  );
}

const END_COPY = "Reduced motion is on: this shows the end state, without movement.";
const REST_COPY = "Reduced motion is on: this demo has no still end state; it shows its resting state, without movement.";
/** Held in the copy's place while a frame loads under reduced motion, so the cards below do not drop when the report lands. */
const HOLD_COPY = "Reduced motion is on: loading this demo's still state.";

/** The case chip and the reduced-motion copy for a frame's report, or nothing when motion is allowed. */
function reducedCase(reduce: boolean, s: FrameStatus | undefined): { chip: string; copy: string } | null {
  if (!reduce || !s || s.kind !== "ready") return null;
  if (s.endState === "played" || s.endState === "forced") return { chip: "End state shown", copy: END_COPY };
  if (s.endState === "rest") return { chip: "Resting state shown", copy: REST_COPY };
  return null;
}

// ---------- the rating group and the Pick toggle ----------

function Rating({ kind, option, name, value, onChange, error }: {
  kind: string;
  option: string;
  name: string;
  value: number;
  onChange: (n: number) => void;
  error: string | null;
}) {
  const group = `rate-${kind}-${option}`;
  return (
    <fieldset className="mo-rate" aria-describedby={error ? `${group}-error` : undefined} data-rate={option}>
      <legend className="eyebrow">Rate {name} (1 to 5)</legend>
      <div className="mo-chips">
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <label className="mo-chip" key={n}>
            <input type="radio" id={`${group}-${n}`} name={group} value={n} checked={value === n} onChange={() => onChange(n)} aria-invalid={error ? true : undefined} />
            <span data-on={value === n ? "" : undefined}>
              {n === 0 ? (
                <>
                  {value === 0 && <Icon name="check" size={12} />}
                  Not rated
                </>
              ) : (
                <>
                  {n}
                  <span className="sr-only"> out of 5</span>
                </>
              )}
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p className="mo-error" id={`${group}-error`}>
          <Icon name="x" size={12} />
          {error}
        </p>
      )}
    </fieldset>
  );
}

function PickToggle({ id, name, pressed, describedBy, onPress, error }: {
  id: string;
  name: string;
  pressed: boolean;
  describedBy: string;
  onPress: () => void;
  error: string | null;
}) {
  return (
    <>
      <button
        type="button"
        id={id}
        className="mo-pick"
        aria-pressed={pressed}
        aria-describedby={error ? `${describedBy} ${id}-error` : describedBy}
        aria-invalid={error ? true : undefined}
        onClick={onPress}
        data-pick
      >
        {/* A constant label (O1): the name is the visible word plus the option (WCAG 2.5.3); the state is aria-pressed,
            and the card shows a "Picked" badge outside the button. */}
        {pressed && <Icon name="check" />}
        Pick<span className="sr-only"> {name}</span>
      </button>
      {error && (
        <p className="mo-error" id={`${id}-error`}>
          <Icon name="x" size={12} />
          {error}
        </p>
      )}
    </>
  );
}

// ---------- the cards ----------

interface CardProps {
  kind: OfferPageKind;
  picked: boolean;
  pickedSaved: boolean;
  rating: number;
  onRate: (n: number) => void;
  onPick: () => void;
  reduce: boolean;
  mounted: boolean;
  noDemo: string;
  error: FieldError | null;
}

function TouchLine({ hasHover, frame }: { hasHover: boolean; frame: FrameStatus | undefined }) {
  if (!hasHover) return null;
  // Play exists only when the option has play() (the frame says so); until then the line is the no-Play one.
  const play = frame?.kind === "ready" && frame.hasPlay === true;
  return (
    <p className="mo-touch" data-touch>
      {play ? "Hover demo: on touch, use Play or focus it with a keyboard." : "Hover demo: runs on hover or keyboard focus. A touch screen never shows it, here or on your site."}
    </p>
  );
}

/** A card's pointer to the kind's one "Your site" figure: plain text, not focusable (design critique D1). */
function SitePointer({ kind }: { kind: OfferPageKind }) {
  if (!kind.shot) return null;
  return (
    <p className="mo-pointer" data-site-pointer>
      Compare it with “Your site”, the screenshot shown with this kind&apos;s options.
    </p>
  );
}

/**
 * "Your site": the kind's sample state, its whole full-page screenshot scaled to fit (never cropped to the top), once
 * per kind (design critique D1). Beside the option list on wide screens, where it stays in view within the kind
 * (sticky), and at the top of the kind on narrower ones. The image links to the full-size screenshot (a new tab, so
 * unsaved picks stay); the caption links to the state page. Lazy; a fixed box reserves its space, so nothing moves
 * when it lands. A broken image says so instead, as ScreenshotThumb does. Plain links: no .thumb, so no motion.
 */
function SiteShot({ kind }: { kind: OfferPageKind }) {
  const shot = kind.shot;
  const [broken, setBroken] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    // An error before hydration fires no React event: a complete image with no pixels is a broken one.
    const img = image.current;
    if (img && img.complete && img.naturalWidth === 0) setBroken(true);
  }, []);
  if (!shot) return null;
  return (
    <figure className="mo-site" data-kind-shot>
      <p className="eyebrow mo-site-title">Your site</p>
      {broken ? (
        <p className="thumb-missing" data-thumb-missing>
          No screenshot for this state.
        </p>
      ) : (
        <a className="mo-site-link" href={shot.src} target="_blank" rel="noreferrer" data-site-link>
          <img
            ref={image}
            className="mo-site-img"
            src={shot.src}
            alt={`Your site's whole page ${shot.path}, where ${shot.role} “${shot.name}” was seen`}
            onError={() => setBroken(true)}
            data-site-img
          />
          <span className="sr-only"> (full size, opens in a new tab)</span>
        </a>
      )}
      <figcaption className="mo-shot-cap">
        <span>{`${shot.role} “${shot.name}” on ${shot.path} · first of ${shot.samples} ${shot.samples === 1 ? "sample" : "samples"}`}</span>{" "}
        <a href={shot.href} data-site-state>
          Open the state<span className="sr-only">{` where ${kind.name} was seen`}</span>
        </a>
      </figcaption>
    </figure>
  );
}

function PickedBadge({ saved }: { saved: boolean }) {
  return (
    <span className="badge" data-badge-picked>
      <Icon name="check" />
      {saved ? "Picked" : "Picked, not saved"}
    </span>
  );
}

function DemoFigure({ id, name, demo, none, p, setFrame, chip }: {
  id: string;
  name: string;
  demo: OfferDemo | null;
  none: string;
  p: CardProps;
  setFrame: (s: FrameStatus) => void;
  chip: string | null;
}) {
  return (
    <div className="mo-fig">
      {/* The row reserves the case chip's height only under reduced motion, the one mode where the chip lands. */}
      <p className="eyebrow mo-figcap" data-reserve={p.reduce ? "" : undefined}>
        Demo
        {chip && (
          <span className="tag mo-case" data-case>
            {chip}
          </span>
        )}
      </p>
      <DemoSlot optionId={id} name={name} demo={demo} reduce={p.reduce} mounted={p.mounted} none={none} onStatus={setFrame} />
    </div>
  );
}

function OptionCard({ o, rank, ...p }: CardProps & { o: OfferPageOption; rank: number }) {
  const [frame, setFrame] = useState<FrameStatus>();
  const budgetId = `budget-${p.kind.kind}-${o.id}`;
  const rc = reducedCase(p.reduce, frame);
  const hold = !rc && p.reduce && o.demo !== null && (!frame || frame.kind === "loading");
  const easing = easingShown(o.spec.easing);
  const err = p.error && p.error.option === o.id ? p.error : null;
  return (
    <li className="card mo-option" data-option={o.id} data-picked={p.picked ? "" : undefined}>
      <div className="mo-option-head">
        <span className="card-rank">{rank}</span>
        <h4 className="card-title">{o.name}</h4>
        {p.picked && <PickedBadge saved={p.pickedSaved} />}
        {o.preselected && (
          <span className="badge mo-badge-plain" data-house-default>
            Your house default
          </span>
        )}
      </div>
      <div className="badges">
        <span className="tag">{o.liveliness}</span>
        <span className="badge" id={budgetId} data-tone={o.budget.fits ? "ok" : "warn"} data-budget>
          <Icon name={o.budget.fits ? "check" : "alert-triangle"} />
          {o.budget.fits ? "Fits the budget" : `Outside the budget: ${ruleWords(o.budget.trips)}`}
          {!o.budget.fits && <span className="sr-only"> (rules {o.budget.trips.join(", ")})</span>}
        </span>
        <span className="tag">on {o.trigger.join(", ")}</span>
      </div>
      <p className="card-sub">{o.sees}</p>
      <TouchLine hasHover={o.hasHover} frame={frame} />
      <DemoFigure id={o.id} name={o.name} demo={o.demo} none={p.noDemo} p={p} setFrame={setFrame} chip={rc?.chip ?? null} />
      {(rc || hold) && (
        <p className="mo-reduced" data-reduced={rc ? "" : undefined} data-reduced-hold={rc ? undefined : ""}>
          <strong>{rc ? rc.copy : HOLD_COPY}</strong>
          {o.reducedMotion && <> {o.reducedMotion}</>}
        </p>
      )}
      <SitePointer kind={p.kind} />
      <div className="mo-second">
        <p className="mo-spec mono" data-spec>
          {o.spec.durationMs} ms · {easing.shown}
          {easing.full && <span className="sr-only"> ({easing.full})</span>} · {specRest(o.spec)}
        </p>
        <ul className="mo-history" data-history>
          {o.picked.length === 0 ? <li>Not picked elsewhere yet</li> : o.picked.map((h, i) => <li key={i}>{`Picked elsewhere: ${h.site} · ${h.date} · ${h.pickedBy}`}</li>)}
          <li data-panel>{o.panelMean === null ? "No panel score yet" : `Panel: ${panelShown(o.panelMean)} of 10 (advice)`}</li>
        </ul>
      </div>
      <div className="mo-controls">
        <Rating kind={p.kind.kind} option={o.id} name={o.name} value={p.rating} onChange={p.onRate} error={err?.which === "rating" ? err.text : null} />
        <PickToggle id={`pick-${p.kind.kind}-${o.id}`} name={o.name} pressed={p.picked} describedBy={budgetId} onPress={p.onPick} error={err?.which === "pick" ? err.text : null} />
      </div>
    </li>
  );
}

function PrivateCard({ e, ...p }: CardProps & { e: OfferPagePrivate }) {
  const [frame, setFrame] = useState<FrameStatus>();
  const name = e.name ?? e.id;
  const budgetId = `budget-${p.kind.kind}-${e.id}`;
  const rc = reducedCase(p.reduce, frame);
  const hold = !rc && p.reduce && e.demo !== null && (!frame || frame.kind === "loading");
  const err = p.error && p.error.option === e.id ? p.error : null;
  return (
    <li className="card mo-option" data-private={e.id} data-picked={p.picked ? "" : undefined}>
      <div className="mo-option-head">
        <h4 className="card-title">{name}</h4>
        <span className="tag">Private</span>
        {p.picked && <PickedBadge saved={p.pickedSaved} />}
      </div>
      <div className="badges">
        <span className="badge" id={budgetId} data-tone="warn" data-budget>
          <Icon name="alert-triangle" />
          No public budget label; counted as outside the budget
        </span>
      </div>
      <p className="card-sub">Spotted here: {e.spotted}</p>
      <DemoFigure id={e.id} name={name} demo={e.demo} none={p.noDemo || PRIVATE_NONE} p={p} setFrame={setFrame} chip={rc ? "Resting state shown" : null} />
      {(rc || hold) && (
        <p className="mo-reduced" data-reduced={rc ? "" : undefined} data-reduced-hold={rc ? undefined : ""}>
          {/* A private entry has no reducedMotion text and no still end state the page knows: the resting copy only. */}
          <strong>{rc ? REST_COPY : HOLD_COPY}</strong>
        </p>
      )}
      <SitePointer kind={p.kind} />
      <div className="mo-controls">
        <Rating kind={p.kind.kind} option={e.id} name={name} value={p.rating} onChange={p.onRate} error={err?.which === "rating" ? err.text : null} />
        <PickToggle id={`pick-${p.kind.kind}-${e.id}`} name={name} pressed={p.picked} describedBy={budgetId} onPress={p.onPick} error={err?.which === "pick" ? err.text : null} />
      </div>
    </li>
  );
}

function ChipList({ title, kinds, which }: { title: string; kinds: OfferPageKind[]; which: string }) {
  if (kinds.length === 0) return null;
  return (
    <div data-not={which}>
      <h3 className="mo-sub">{title}</h3>
      <ul className="chip-row mo-chip-list">
        {kinds.map((k) => (
          <li className="chip" key={k.kind}>
            {k.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

function JumpRow({ href, title, sub, data }: { href: string; title: string; sub: React.ReactNode; data?: string }) {
  return (
    <li>
      <a className="row" href={`#${href}`} onClick={(e) => jumpTo(e, href)} data-jump={data}>
        <span className="row-text">
          <span className="row-title">{title}</span>
          <span className="row-sub mono">{sub}</span>
        </span>
      </a>
    </li>
  );
}

// ---------- the form ----------

export function OfferForm({ data }: { data: OfferPageData }) {
  const offered = useMemo(() => data.kinds.filter((k) => k.offered), [data.kinds]);
  const notOffered = useMemo(() => data.kinds.filter((k) => !k.offered), [data.kinds]);
  const start = useMemo(() => initialState(data, offered), [data, offered]);
  const [state, setState] = useState<FormState>(start.state);
  const [base, setBase] = useState<FormState>(start.state);
  const [saved, setSaved] = useState<FormState | null>(start.saved);
  const [who, setWho] = useState<Record<string, Who>>(start.who);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [mounted, setMounted] = useState(false);
  const [osReduce, setOsReduce] = useState(false);
  const [userReduce, setUserReduce] = useState(false);
  const [noteSaid, setNoteSaid] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<string, boolean>>(() => initialOpen(offered, start.saved, start.stale));
  const folds = useRef<Record<string, HTMLDetailsElement | null>>({});
  const kindsBox = useRef<HTMLDetailsElement>(null);
  const saveBox = useRef<HTMLElement>(null);

  const dirty = changes(state, base);
  const reduce = osReduce || userReduce;
  const blocked = data.picksUnreadable ? "Changes here cannot be saved" : !data.catalogue.fetched ? "Changes here cannot be saved until the catalogue is fetched" : null;
  const saving = status.kind === "saving";
  const noDemo = data.demos === "not-fetched" ? "No demo: the pinned catalogue is not fetched." : data.demos === "host-off" ? "Demos are off: the demo host is not running" : "";

  useEffect(() => {
    setMounted(true);
    // A kind toggled before hydration (no toggle listener yet), or opened by the browser for a #fragment or a
    // find-in-page match, keeps its DOM state: the form reads it once here; later toggles arrive through onToggle.
    setOpen((o) => {
      const next = { ...o };
      for (const [k, el] of Object.entries(folds.current)) if (el) next[k] = el.open;
      return next;
    });
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setOsReduce(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // The phone Save bar is sticky, and its height changes with the status, the note and any error: offer.css reads this
  // height for the page's scroll-padding, so a control scrolled into view by focus always ends above the bar.
  useEffect(() => {
    const el = saveBox.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty("--mo-save-block", `${Math.ceil(el.getBoundingClientRect().height)}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--mo-save-block");
    };
  }, []);

  // Unsaved changes: the browser asks before a reload or close, and in-app links ask first (design brief §5).
  useEffect(() => {
    if (dirty === 0) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a || (a.getAttribute("href") ?? "").startsWith("#") || a.getAttribute("target") === "_blank") return;
      if (!window.confirm("You have unsaved changes. Leave this page without saving them?")) e.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  // Focus moves to the first refused field once it is drawn (only when a new error arrives).
  const ratingsNow = useRef(state.ratings);
  ratingsNow.current = state.ratings;
  useEffect(() => {
    if (!fieldError) return;
    const { which, kind, option } = fieldError;
    const id =
      which === "pickedBy" ? "picked-by"
        : which === "note" ? `note-${kind}`
          : which === "default" ? `default-${kind}`
            : which === "rating" ? `rate-${kind}-${option}-${ratingsNow.current[rk(kind ?? "", option ?? "")] ?? 0}`
              : `pick-${kind}-${option}`;
    document.getElementById(id)?.focus();
  }, [fieldError]);

  const setKindOpen = (kind: string, v: boolean) => setOpen((o) => (o[kind] === v ? o : { ...o, [kind]: v }));
  const edit = (f: (s: FormState) => FormState) => {
    setState(f);
    setFieldError(null);
    if (status.kind === "saved" || status.kind === "partial" || status.kind === "failed") setStatus({ kind: "idle" });
  };
  const pickOf = (kind: string) => state.picks[kind] ?? null;
  // A kind with no pick has no note and no default, on screen as in the save: clearing the pick (Clear pick, or
  // pressing the picked option's Pick again) clears both, so a pick made later starts with neither.
  const withoutPick = (s: FormState, kind: string): FormState => ({ ...s, picks: { ...s.picks, [kind]: null }, notes: { ...s.notes, [kind]: "" }, defaults: { ...s.defaults, [kind]: false } });
  const press = (kind: string, option: string, source: Source) =>
    edit((s) => {
      const cur = s.picks[kind];
      if (cur && cur.option === option && cur.source === source) return withoutPick(s, kind);
      return { ...s, picks: { ...s.picks, [kind]: { option, source } }, defaults: { ...s.defaults, [kind]: source === "public" ? s.defaults[kind] : false } };
    });
  const clearPick = (kind: string) => edit((s) => withoutPick(s, kind));
  const rate = (kind: string, option: string, n: number) =>
    edit((s) => {
      const ratings = { ...s.ratings };
      if (n === 0) delete ratings[rk(kind, option)];
      else ratings[rk(kind, option)] = n;
      return { ...s, ratings };
    });
  const setNote = (kind: string, raw: string) => {
    // A note is one line (Q7): a line break becomes a space.
    const v = raw.replace(/[\r\n]+/g, " ").slice(0, NOTE_MAX);
    const was = (state.notes[kind] ?? "").length;
    if ((was < 280 && v.length >= 280) || (was < NOTE_MAX && v.length >= NOTE_MAX)) {
      setNoteSaid((m) => ({ ...m, [kind]: v.length >= NOTE_MAX ? "No characters left" : `${NOTE_MAX - v.length} characters left` }));
    }
    edit((s) => ({ ...s, notes: { ...s.notes, [kind]: v } }));
  };

  const optionName = (kind: OfferPageKind, p: Pick): string => {
    if (!p) return "";
    if (p.source === "private") {
      const e = kind.private.find((x) => x.id === p.option);
      return e ? e.name ?? e.id : p.option;
    }
    return kind.options.find((o) => o.id === p.option)?.name ?? p.option;
  };

  async function save() {
    if (saving || blocked) return;
    // The snapshot sent: once the answer comes, the page is saved as of this state. An edit made meanwhile differs
    // from it, so it still counts as unsaved after the save (and keeps the leave-the-page guard on).
    const sent = state;
    const body = bodyOf(data.id, sent);
    setStatus({ kind: "saving" });
    setFieldError(null);
    let res: Response;
    let json: { ok?: boolean; data?: { date?: unknown }; field?: unknown; list?: unknown; pick?: unknown; kind?: unknown; reason?: unknown } | null = null;
    try {
      res = await fetch("/api/motion/picks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      json = await res.json().catch(() => null);
    } catch {
      setStatus({ kind: "failed", text: failureText(0, undefined) });
      return;
    }
    const markSaved = (date: string) => {
      const nextWho: Record<string, Who> = {};
      for (const p of body.picks) nextWho[p.kind] = { pickedBy: body.pickedBy, date };
      setWho(nextWho);
      setBase(sent);
      setSaved(structuredClone(sent));
    };
    if (res.ok && json?.ok === true) {
      markSaved(typeof json.data?.date === "string" ? json.data.date : "");
      setStatus({ kind: "saved", at: hhmm(), picks: body.picks.length, ratings: body.ratings.length, defaults: body.picks.filter((p) => p.myDefault).length });
      return;
    }
    // A partial save: the picks file holds everything sent (the "my default" marks too), so the picks are saved; only
    // house-defaults.yaml was not written. Fixed words, never the CLI's text or a path. Saving again tries both again.
    if (isPartialSave(json)) {
      markSaved("");
      setStatus({ kind: "partial", at: hhmm(), text: PARTIAL_TEXT });
      return;
    }
    const field = typeof json?.field === "string" ? json.field : undefined;
    const where = field && res.status === 400 ? locate({ ...json, field }, body) : null;
    if (where) {
      // The refused field's kind opens (if it was closed) in the same render, so the focus effect finds the field shown.
      if (where.kind) setKindOpen(where.kind, true);
      setFieldError(where);
      const kindName = offered.find((k) => k.kind === where.kind)?.name;
      setStatus({ kind: "failed", text: `✕ Not saved: ${WHICH_WORD[where.which]} needs a change${kindName ? ` (${kindName})` : ""}. Nothing was written.` });
      return;
    }
    setStatus({ kind: "failed", text: failureText(res.status, field, json?.reason) });
  }

  const optionsCount = (k: OfferPageKind) => `${k.options.length} ${k.options.length === 1 ? "option" : "options"}${k.private.length ? ` (+ ${k.private.length} private)` : ""}`;
  const jumpState = (k: OfferPageKind) => (!pickOf(k.kind) ? "no pick" : kindSaved(state, saved, k.kind) ? "picked" : "picked, not saved");
  const defaultsMarked = Object.entries(state.picks).filter(([k, p]) => p && p.source === "public" && state.defaults[k]).length;
  // An edit made while a save was in flight is unsaved once the save answers: the count shows beside "Saved at".
  const unsavedShown = dirty > 0 && !saving;
  const saveLine = unsavedShown ? `Unsaved changes: ${dirty}` : status.kind === "saved" ? `Saved at ${status.at}` : status.kind === "partial" ? `Saved in part at ${status.at}` : saved ? "Saved" : "Nothing saved yet";
  const kindsCommand = `ariadne motion offer ${data.id} --kinds ${[...offered.map((k) => k.kind), ...(notOffered[0] ? [notOffered[0].kind] : [])].join(",")}`;
  const picksCount = Object.values(state.picks).filter(Boolean).length;
  const ratingsCount = Object.keys(state.ratings).length;

  return (
    <div className="mo-layout">
      <aside className="mo-aside">
        <div className="mo-toggle">
          <button
            type="button"
            className="btn"
            aria-pressed={reduce}
            aria-disabled={osReduce ? true : undefined}
            aria-describedby={osReduce ? "mo-toggle-why" : undefined}
            onClick={() => {
              if (!osReduce) setUserReduce((v) => !v);
            }}
            data-reduce-toggle
          >
            {reduce && <Icon name="check" />}
            Show demos without motion
          </button>
          {osReduce && (
            <p className="picker-note" id="mo-toggle-why">
              On, because your system asks for reduced motion.
            </p>
          )}
        </div>
        <details className="mo-jump" id="kinds" ref={kindsBox} open>
          <summary>
            Kinds · {offered.length} offered, {notOffered.length} not offered
          </summary>
          <nav aria-label="Kinds on this page">
            <p className="eyebrow mo-jump-group">Offered · {offered.length}</p>
            <ul className="rows mo-jump-list">
              {offered.map((k) => (
                <JumpRow
                  key={k.kind}
                  href={headingId(k.kind)}
                  title={k.name}
                  data={k.kind}
                  sub={
                    <>
                      {optionsCount(k)} · <span data-jump-state>{jumpState(k)}</span>
                    </>
                  }
                />
              ))}
            </ul>
            {notOffered.length > 0 && (
              <>
                <p className="eyebrow mo-jump-group">Not offered · {notOffered.length}</p>
                <ul className="rows mo-jump-list">
                  <JumpRow href="kh-not-offered" title="Not offered here" sub={`${notOffered.length} kinds`} />
                </ul>
              </>
            )}
            <p className="eyebrow mo-jump-group">Save</p>
            <ul className="rows mo-jump-list">
              <JumpRow href="kh-save" title="Save picks" sub={<span data-jump-save>{saveLine}</span>} />
            </ul>
          </nav>
        </details>
      </aside>

      <div className="mo-main">
        {offered.map((k, ki) => {
          const p = pickOf(k.kind);
          const isSaved = kindSaved(state, saved, k.kind);
          const pickedOption = p && p.source === "public" ? k.options.find((o) => o.id === p.option) : undefined;
          const outside = p ? (p.source === "private" ? "private" : pickedOption && !pickedOption.budget.fits ? "outside" : "fits") : null;
          const next = offered[ki + 1];
          const nextId = next ? headingId(next.kind) : notOffered.length ? "kh-not-offered" : "kh-save";
          const nextLabel = next ? next.name : notOffered.length ? "Not offered here" : "Save picks";
          const empty = k.options.length === 0 && k.private.length === 0;
          const noteErr = fieldError?.which === "note" && fieldError.kind === k.kind ? fieldError.text : null;
          const defErr = fieldError?.which === "default" && fieldError.kind === k.kind ? fieldError.text : null;
          const defDisabled = !p ? "Pick an option first" : p.source === "private" ? "house defaults hold public catalogue options only" : null;
          const note = state.notes[k.kind] ?? "";
          const w = who[k.kind];
          const isOpen = open[k.kind] === true;
          const pickRating = p ? state.ratings[rk(k.kind, p.option)] ?? 0 : 0;
          const cardProps = (option: string, source: Source): CardProps => ({
            kind: k,
            picked: p !== null && p.option === option && p.source === source,
            pickedSaved: isSaved,
            rating: state.ratings[rk(k.kind, option)] ?? 0,
            onRate: (n) => rate(k.kind, option, n),
            onPick: () => press(k.kind, option, source),
            reduce,
            // A closed kind draws no frame (the ruling: frames load only while their kind is open).
            mounted: mounted && isOpen,
            noDemo,
            error: fieldError && fieldError.kind === k.kind ? fieldError : null,
          });
          return (
            <section className="mo-kind" key={k.kind} aria-labelledby={headingId(k.kind)} data-kind={k.kind}>
              <details
                className="mo-fold"
                open={isOpen}
                ref={(el) => {
                  folds.current[k.kind] = el;
                }}
                onToggle={(e) => setKindOpen(k.kind, e.currentTarget.open)}
                data-fold={k.kind}
              >
                {/* The summary is the fold's one control (Enter and Space toggle it); it holds the kind's heading, so the
                    heading stays a heading and a jump link still focuses it, and the kind's pick and its rating. */}
                <summary className="mo-fold-summary" data-fold-summary>
                  <Icon name={isOpen ? "chevron-down" : "chevron-right"} />
                  <h2 className="section-heading" id={headingId(k.kind)} tabIndex={-1}>
                    {k.name}{" "}
                    <span className="count">
                      {k.options.length} of {k.available} options{k.private.length ? ` · ${k.private.length} private` : ""}
                    </span>
                  </h2>
                  <span className="mo-fold-state" data-fold-state>
                    {empty ? (
                      "Nothing to pick"
                    ) : p ? (
                      <>
                        <span data-fold-pick>{`Picked: ${optionName(k, p)}`}</span>
                        {" · "}
                        <span data-fold-rating>{pickRating > 0 ? `rated ${pickRating}` : "not rated"}</span>
                        {isSaved ? "" : " · not saved"}
                      </>
                    ) : (
                      <span data-fold-pick>No pick</span>
                    )}
                  </span>
                </summary>
                <div className="mo-fold-body">
                  {start.stale[k.kind] !== undefined && !p && (
                    <p className="notice mo-warn" data-stale-pick>
                      {`Your saved pick “${start.stale[k.kind]}” is no longer offered here; pick again or leave it.`}
                    </p>
                  )}
                  <p className="mo-why">
                    <strong>Why it is offered:</strong> {whyOffered(k.from)}
                  </p>
                  {k.from.length > 0 && (
                    <details className="mo-source">
                      <summary>Source</summary>
                      <ul>
                        {k.from.map((f, i) => (
                          <li key={i}>
                            <code>{f.field}</code> on {f.states} {f.states === 1 ? "state" : "states"}
                            {f.note ? ` (${f.note})` : ""}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {empty ? (
                    <p className="empty" data-empty-kind>
                      No catalogue option fits this kind yet. There is nothing to pick here; the kind is left out of your picks.
                    </p>
                  ) : (
                    <>
                      {/* "Your site" once per kind, then the summary and the option lists (offer.css places them). */}
                      <div className="mo-kind-body">
                        {isOpen && <SiteShot kind={k} />}
                        <div className="mo-kind-list">
                          <div className="mo-summary" data-summary={k.kind}>
                            <p aria-live="polite" className="mo-summary-text">
                              {p ? (
                                <>
                                  <span className="eyebrow">Picked</span> <strong>{optionName(k, p)}</strong>
                                  {` · ${outside === "fits" ? "fits the budget" : "outside the budget"}`}
                                  {p.source === "public" && state.defaults[k.kind] ? " · your default" : ""}
                                  {` · ${isSaved ? "saved" : "not saved"}`}
                                  {isSaved && w ? ` · picked as ${w.pickedBy}${w.date ? ` on ${w.date}` : ""}` : ""}
                                </>
                              ) : (
                                "No pick yet"
                              )}
                            </p>
                            {outside === "outside" && pickedOption && (
                              <p className="mo-outside-line" data-outside>
                                <Icon name="alert-triangle" />
                                {`Outside the budget: ${ruleWords(pickedOption.budget.trips)}. ${isSaved ? "It is saved and marked as outside the budget." : "When you save it, it is marked as outside the budget."} It changes no check.`}
                              </p>
                            )}
                            {outside === "private" && (
                              <p className="mo-outside-line" data-outside>
                                <Icon name="alert-triangle" />
                                No public budget label; counted as outside the budget.
                              </p>
                            )}
                            <div className="mo-summary-actions">
                              <a href={`#foot-${k.kind}`} className="mo-next">
                                Note and default ↓
                              </a>
                              <button
                                type="button"
                                className="btn mo-clear"
                                aria-disabled={p === null ? true : undefined}
                                onClick={() => {
                                  if (p !== null) clearPick(k.kind);
                                }}
                                data-clear-pick
                              >
                                Clear pick<span className="sr-only"> for {k.name}</span>
                              </button>
                            </div>
                          </div>
                          {k.options.length > 0 && (
                            <>
                              <h3 className="mo-sub">
                                Options <span className="count">ranked: your house defaults, picks elsewhere, panel, liveliness</span>
                              </h3>
                              <ul className="cards cards-2 mo-cards">
                                {k.options.map((o, i) => (
                                  <OptionCard key={o.id} o={o} rank={i + 1} {...cardProps(o.id, "public")} />
                                ))}
                              </ul>
                            </>
                          )}
                          {k.private.length > 0 && (
                            <>
                              <h3 className="mo-sub">
                                Private <span className="count">{k.private.length} {k.private.length === 1 ? "entry" : "entries"} · they never count toward the options</span>
                              </h3>
                              <ul className="cards cards-2 mo-cards">
                                {k.private.map((e) => (
                                  <PrivateCard key={e.id} e={e} {...cardProps(e.id, "private")} />
                                ))}
                              </ul>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="panel mo-kind-foot" id={`foot-${k.kind}`}>
                        <label className="eyebrow mo-note-label" htmlFor={`note-${k.kind}`}>
                          Note on your pick (optional)<span className="sr-only"> for {k.name}</span>
                        </label>
                        <textarea
                          id={`note-${k.kind}`}
                          className="mo-note"
                          rows={3}
                          maxLength={NOTE_MAX}
                          value={note}
                          disabled={!p}
                          onChange={(e) => setNote(k.kind, e.target.value)}
                          aria-describedby={`note-${k.kind}-count${noteErr ? ` note-${k.kind}-error` : ""}`}
                          aria-invalid={noteErr ? true : undefined}
                        />
                        {noteErr && (
                          <p className="mo-error" id={`note-${k.kind}-error`}>
                            <Icon name="x" size={12} />
                            {noteErr}
                          </p>
                        )}
                        <p className="picker-note" id={`note-${k.kind}-count`}>
                          {!p ? "Pick an option first. " : ""}
                          {note.length} of {NOTE_MAX} characters
                        </p>
                        <p className="sr-only" aria-live="polite">
                          {noteSaid[k.kind] ?? ""}
                        </p>
                        <div className="mo-check">
                          <input
                            type="checkbox"
                            id={`default-${k.kind}`}
                            checked={Boolean(p && p.source === "public" && state.defaults[k.kind])}
                            disabled={defDisabled !== null}
                            onChange={(e) => edit((s) => ({ ...s, defaults: { ...s.defaults, [k.kind]: e.target.checked } }))}
                            aria-describedby={`default-${k.kind}-why${defErr ? ` default-${k.kind}-error` : ""}`}
                            aria-invalid={defErr ? true : undefined}
                          />
                          <label htmlFor={`default-${k.kind}`}>Make it my default for {k.name.toLowerCase()}</label>{" "}
                          <span className="picker-note" id={`default-${k.kind}-why`}>
                            ({defDisabled ?? "writes house-defaults.yaml when you save"})
                          </span>
                        </div>
                        {defErr && (
                          <p className="mo-error" id={`default-${k.kind}-error`}>
                            <Icon name="x" size={12} />
                            {defErr}
                          </p>
                        )}
                        <a className="mo-next" href={`#${nextId}`} onClick={(e) => jumpTo(e, nextId)}>
                          Next: {nextLabel} ↓
                        </a>
                      </div>
                    </>
                  )}
                </div>
              </details>
            </section>
          );
        })}

        {notOffered.length > 0 && (
          <section className="mo-kind mo-not" aria-labelledby="kh-not-offered" id="not-offered">
            <h2 className="section-heading" id="kh-not-offered" tabIndex={-1}>
              Not offered here <span className="count">{notOffered.length} kinds</span>
            </h2>
            <div className="mo-not-cols">
              <ChipList title="Ask the person: the crawl cannot see these" kinds={notOffered.filter((k) => k.status === "ask-the-person")} which="ask-the-person" />
              <ChipList title="Not seen on this site" kinds={notOffered.filter((k) => k.status === "not-seen")} which="not-seen" />
              <ChipList title="Seen here, left out by --kinds" kinds={notOffered.filter((k) => k.status === "detected")} which="detected" />
            </div>
            <p>To get options for any of these, run the offer again with the kinds you want after the ones offered (this adds the first one), then reload:</p>
            <div className="mo-how">
              <code className="mono" data-command>
                {kindsCommand}
              </code>
              <CopyButton text={kindsCommand} label="Copy command" />
            </div>
          </section>
        )}

        {/* data-ready marks the form once it has hydrated (mounted is set in an effect): before that, Pick and Save do nothing. */}
        <section className="panel mo-save" ref={saveBox} aria-labelledby="kh-save" aria-busy={saving} id="save" data-save data-ready={mounted ? "" : undefined}>
          <h2 className="section-heading mo-save-title" id="kh-save" tabIndex={-1}>
            Save picks{" "}
            <span className="count">
              {picksCount} of {offered.length} kinds picked · {ratingsCount} {ratingsCount === 1 ? "rating" : "ratings"}
            </span>
          </h2>
          <div className="mo-save-row">
            <a
              className="btn mo-kinds-link"
              href="#kinds"
              onClick={() => {
                if (kindsBox.current) kindsBox.current.open = true;
              }}
            >
              Kinds
            </a>
            <label className="mo-picking" htmlFor="picked-by">
              <span className="mo-picking-word">Picking as</span>
              <select
                id="picked-by"
                value={state.pickedBy}
                onChange={(e) => edit((s) => ({ ...s, pickedBy: e.target.value as PickRole }))}
                aria-invalid={fieldError?.which === "pickedBy" ? true : undefined}
                aria-describedby={fieldError?.which === "pickedBy" ? "picked-by-error" : undefined}
              >
                {PICK_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-solid mo-save-button"
              aria-disabled={saving || blocked ? true : undefined}
              aria-describedby={blocked ? "mo-blocked" : undefined}
              onClick={() => void save()}
              data-save-button
            >
              {saving ? "Saving…" : "Save picks"}
            </button>
            {blocked && (
              <span className="picker-note" id="mo-blocked">
                {blocked}
              </span>
            )}
          </div>
          {/* Only Saving, Saved and Failed are announced (role=status). The unsaved count is shown beside it, outside the
              live region: each edit already speaks once, through its own control or the kind's pick summary. */}
          <p className="mo-status">
            <span role="status" data-status={status.kind === "idle" ? (dirty > 0 ? "unsaved" : "idle") : status.kind}>
              {status.kind === "saving" && "Saving your picks…"}
              {status.kind === "saved" && (
                <span className="mo-ok">
                  <Icon name="check" />
                  {`Saved at ${status.at}: ${status.picks} ${status.picks === 1 ? "pick" : "picks"}, ${status.ratings} ${status.ratings === 1 ? "rating" : "ratings"}, ${status.defaults} ${status.defaults === 1 ? "default" : "defaults"}.`}
                </span>
              )}
              {status.kind === "partial" && <span className="mo-bad" data-partial>{status.text}</span>}
              {status.kind === "failed" && <span className="mo-bad">{status.text}</span>}
            </span>
            {unsavedShown && (status.kind === "idle" || status.kind === "saved" || status.kind === "partial") && (
              <span className="mo-unsaved" data-unsaved>
                <Icon name="circle-filled" size={10} />
                {`Unsaved changes: ${dirty}`}
              </span>
            )}
          </p>
          <p className="mo-writes picker-note">
            {`This writes motion-picks.json in this run's folder${defaultsMarked > 0 ? `, and house-defaults.yaml because ${defaultsMarked} ${defaultsMarked === 1 ? "pick is" : "picks are"} marked as your default` : ""}. Nothing else changes: a pick changes no check.`}
          </p>
          {fieldError?.which === "pickedBy" && (
            <p className="mo-error" id="picked-by-error">
              <Icon name="x" size={12} />
              {fieldError.text}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
