"use client";
// ScreenshotOverlay (G1 brief rule (d), views 2 and 12a; ui-state-detail): a full-page screenshot with
// boxes drawn over it, one layer at a time or several together, a fold line, a legend per layer and a
// parallel text list that holds the same items in the same order.
//
// Props (public; Epic 2 and Flow detail reuse it):
//   src      the image URL (/api/screenshot/<snapshot>/<state>), or null when the state has no screenshot
//   width    Screenshot.width  (CSS px, full page)
//   height   Screenshot.height (CSS px, full page)
//   foldY    Snapshot.viewport.height: the pinned fold rule's fold, never Control.visibility 'folded'
//   foldX    Snapshot.viewport.width (optional): the other half of the fold rule, for the list's "Where"
//   alt      the image's alt text (names the viewport and the state's title)
//   layers   OverlayLayer[] (ui/lib/overlay-layers.ts documents the layer API)
//   before / after   what the side column shows above and below the items list (the page's viewport
//            switcher slot and facts panel)
//   initiallyHidden  layer ids that start turned off (State detail: Controls, when the Risky layer has items).
//            Only while there is a picture to draw on: with no screenshot, or one that fails to load, the
//            items list is the whole view, so every layer starts on.
//   variant  'full' (default: State detail) or 'thumb' (Flow detail's step thumbnails, ui-flows): a
//            static 16:9 crop of the image around the first box (thumbCrop, mobile addendum 7.1), with
//            its boxes drawn as outlines, and nothing else (no toolbar, fold line, items list, scroll
//            region or script that scrolls). The caller's table row is the parallel text and carries the
//            layer's legend once for every thumbnail.
//   href     'thumb' only: State detail of the thumbnail's state. The thumbnail is then a link for pointer
//            and touch, out of the tab order and the tree (the caller's named state link goes to the same
//            page), so its boxes are marks, never buttons.
//
// Encoding: one ink colour for every outline, with a white halo; the outline style carries the kind
// (solid, dashed, dotted, double, hatched = double plus a 45° fill). Boxes are <button type="button">
// elements in reading order (top, then left), named by their label; Enter or Space selects one, and
// its text-list row gets aria-current="true". Activating a row's button focuses and selects its box.
//
// Placement: boxes and the fold line are percentages of Screenshot.width/height (boxes and the image
// share page coordinates). The CSP's style-src has no 'unsafe-inline', so no style attribute is
// server-rendered: positions are set through React's style prop after mount, which writes them with
// the CSSOM (allowed by CSP). Until then the boxes are not shown. An image that fails to load
// (before or after hydration) shows "Could not load the screenshot." and no box or fold line.
//
// Element ids are prefixed with useId(), so several overlays can share one page (Flow detail).
//
// The thumbnail's crop (mobile-flow-detail, mobile addendum 7.1): the <img> is the 16:9 box itself (its
// box never changes, so the placeholder reserves it before the image arrives), loaded lazily, and after
// mount its object-view-box shows the crop window of the same image URL (no route parameter, no server
// crop); the boxes sit on a page-sized layer moved by the same window. Before mount the image shows its
// top-left at the box's width. Nothing scrolls and nothing animates.
//
// Phone and tablet (mobile-state-detail, mobile addendum 4; the 'full' variant only):
// - Phone layout, (max-width: 720px): the screenshot is a fit-width preview cut at the fold (the first
//   screen, previewCrop in ui/lib/overlay-layers.ts), not a scroll region; the fold line is its bottom
//   edge. An inline SVG with the cut's viewBox gives the preview its height, so no style is written for
//   it. Boxes below the cut are not drawn in the preview (data-below-crop); their rows open the viewer.
//   Fit width, 100 % and Jump to fold leave the toolbar for the viewer; "Open full screen" follows the
//   preview. The items list is the primary control: two-line rows, no inner scroll.
// - Tablet layout, 721 to 1100 px: today's single column and scroll regions; "Open full screen" joins
//   the zoom buttons. Wider: unchanged, and the viewer has no opener.
// - The viewer is a native modal <dialog>: the page behind is inert, Escape closes it, Tab stays in it,
//   and on close focus returns to the control that opened it. It shows the screenshot at 100 % in its
//   own scroll region (the browser's pan and pinch), the zoom buttons, and Previous and Next box buttons
//   that step through the drawn boxes in list order. Its content renders only while it is open.
//   Nothing animates: it opens and closes at once, and every scroll it makes is instant.
//
// Crawled text (labels, URLs) is only ever a React text node or attribute value, and URLs go
// through CrawledLink (http: and https: only).
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Box } from "../../../src/model.ts";
import { inFold, inPreview, placeBox, previewCrop, readingOrder, styleOf, type OverlayItem, type OverlayLayer } from "@/lib/overlay-layers";
import { CrawledLink } from "./CrawledLink";

export interface ScreenshotOverlayProps {
  src: string | null;
  width: number;
  height: number;
  foldY: number | null;
  foldX?: number;
  alt: string;
  layers: OverlayLayer[];
  before?: ReactNode;
  after?: ReactNode;
  variant?: "full" | "thumb";
  /** 'thumb' only: the link target (State detail of the thumbnail's state), or null for no link. */
  href?: string | null;
  /** Layer ids that start turned off (pass 2: State detail opens on the Risky layer, Controls one tick away). */
  initiallyHidden?: readonly string[];
}

type Zoom = "fit" | "actual";
/** Where a frame is drawn: the page's screenshot region, the full-screen viewer, or a step thumbnail. */
type Where = "inline" | "viewer" | "thumb";

/** The phone layout (mobile addendum, layout conditions): any pointer. */
const PHONE_LAYOUT = "(max-width: 720px)";
const FOCUSABLE = "button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** Scrolls `region` so `el` sits in its middle, at once (never smooth, and never the window). */
function centreIn(region: HTMLElement | null, el: Element | null | undefined): void {
  if (!region || !el) return;
  const b = el.getBoundingClientRect();
  const r = region.getBoundingClientRect();
  region.scrollTop += b.top - r.top - (r.height - b.height) / 2;
  region.scrollLeft += b.left - r.left - (r.width - b.width) / 2;
}

/** The thumbnail box's aspect ratio, width over height (mobile addendum 7.1: 16:9). */
const THUMB_RATIO = 16 / 9;

/**
 * The thumbnail's crop window in the screenshot's page px (mobile addendum 7.1, flow-detail.phone.crop-window):
 * width cw = min(W, max(480, 4w)) for a box w wide, height ch = min(H, cw × 9/16), centred on the box, then
 * shifted the least distance that puts it inside the page. With no box the window sits at the top-left.
 */
export function thumbCrop(box: Box | null, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const w = Math.min(width, Math.max(480, 4 * (box?.width ?? 0)));
  const h = Math.min(height, w / THUMB_RATIO);
  const inside = (v: number, room: number): number => Math.min(Math.max(v, 0), Math.max(room, 0));
  const x = box ? inside(box.x + box.width / 2 - w / 2, width - w) : 0;
  const y = box ? inside(box.y + box.height / 2 - h / 2, height - h) : 0;
  return { x, y, w, h };
}

/** "C3 of 12"; with several layers a tag's number is not its place, so "C6 · 2 of 5". */
function stepWords(tag: string, place: number, count: number): string {
  const n = tag.match(/(\d+)$/)?.[1];
  return n === String(place) ? `${tag} of ${count}` : `${tag} · ${place} of ${count}`;
}

const letterOf = (layer: OverlayLayer): string => (layer.letter || layer.name.trim().charAt(0) || "?").toUpperCase();
const keyOf = (layer: OverlayLayer, index: number): string => `${layer.id}:${index}`;

/** A label without its leading "<kind>: " (the Kind column already says it). */
function itemText(item: OverlayItem): string {
  const prefix = `${item.kind}: `;
  return item.label.startsWith(prefix) ? item.label.slice(prefix.length) : item.label;
}

interface Ordered {
  item: OverlayItem;
  index: number;
  key: string;
  /** "C3"; null for an item that is not drawn. */
  tag: string | null;
}

function ordered(layer: OverlayLayer): Ordered[] {
  let n = 0;
  return readingOrder(layer.items).map(({ item, index }) => ({
    item,
    index,
    key: keyOf(layer, index),
    tag: item.hidden || item.noBox ? null : item.tag ?? `${letterOf(layer)}${++n}`,
  }));
}

export function ScreenshotOverlay({ src, width, height, foldY, foldX, alt, layers, before, after, variant = "full", href = null, initiallyHidden = [] }: ScreenshotOverlayProps) {
  const [placed, setPlaced] = useState(false);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const hasImage = src !== null && width > 0 && height > 0;
  const [hiddenLayers, setHiddenLayers] = useState<ReadonlySet<string>>(() => new Set(hasImage ? initiallyHidden : []));
  const [selected, setSelected] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const boxes = useRef(new Map<string, HTMLButtonElement>());
  const rows = useRef(new Map<string, HTMLTableRowElement>());
  const foldLine = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  // The full-screen viewer (mobile-state-detail): its own boxes, fold line and scroll region.
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerZoom, setViewerZoom] = useState<Zoom>("actual");
  const viewer = useRef<HTMLDialogElement>(null);
  const viewerScroll = useRef<HTMLDivElement>(null);
  const viewerBoxes = useRef(new Map<string, HTMLButtonElement>());
  const viewerFold = useRef<HTMLDivElement>(null);
  const viewerClose = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  /** A box to bring into the viewer's view (and focus, when it opens on one) after the next render. */
  const reveal = useRef<{ key: string; focus: boolean } | null>(null);
  // Every element id is prefixed with this overlay's own id, so several overlays (Flow detail) can
  // share a page. useId is the same on the server and the client; only [A-Za-z0-9_-] is kept, so the
  // ids also work as URL fragments and in selectors.
  const uid = `ov${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const ids = {
    shotHeading: `${uid}-shot-heading`,
    viewerHeading: `${uid}-viewer-heading`,
    items: `${uid}-items`,
    itemsHeading: `${uid}-items-heading`,
    legend: (layer: OverlayLayer) => `${uid}-legend-${layers.indexOf(layer)}`,
    layerItems: (layer: OverlayLayer) => `${uid}-items-${layers.indexOf(layer)}`,
  };

  useEffect(() => {
    setPlaced(true);
    // An image that failed before hydration fired its error event before React listened for it:
    // a complete image with no pixels is a broken one.
    const img = image.current;
    if (img && img.complete && img.naturalWidth === 0) setBroken(true);
  }, []);

  // A picture that failed to load: the layers that started off come back on (see initiallyHidden).
  const startedOff = initiallyHidden.join("\n");
  useEffect(() => {
    if (!broken || startedOff === "") return;
    const off = new Set(startedOff.split("\n"));
    setHiddenLayers((prev) => new Set([...prev].filter((id) => !off.has(id))));
  }, [broken, startedOff]);

  // The viewer: shown as a modal once its content is rendered; a box asked for is brought into view.
  useEffect(() => {
    const dialog = viewer.current;
    if (!viewerOpen || !dialog) return;
    if (!dialog.open) dialog.showModal();
    const want = reveal.current;
    reveal.current = null;
    const box = want ? viewerBoxes.current.get(want.key) : undefined;
    if (want) centreIn(viewerScroll.current, box);
    if (want?.focus && box) box.focus({ preventScroll: true });
    else if (want === null && document.activeElement === dialog) viewerClose.current?.focus();
  });

  const drawable = hasImage && !broken;
  const visible = layers.filter((l) => !hiddenLayers.has(l.id));
  const foldDrawn = drawable && foldY !== null && foldY > 0 && foldY < height;
  /** The phone preview's cut (page px), or null when it shows the whole page. */
  const crop = drawable ? previewCrop(foldY, height) : null;
  /** The drawn boxes in list order (each visible layer's items, top then left): what Previous and Next step through. */
  const steps = drawable
    ? visible.filter((l) => !l.bands).flatMap((l) => ordered(l).flatMap((o) => (o.tag !== null ? [{ key: o.key, tag: o.tag }] : [])))
    : [];
  const stepAt = steps.findIndex((s) => s.key === selected);

  /** Opens the viewer; on a box when `key` is given (selected, in view and focused). */
  function openViewer(from: HTMLElement, key: string | null) {
    opener.current = from;
    if (key !== null) setSelected(key);
    reveal.current = key !== null ? { key, focus: true } : selected !== null ? { key: selected, focus: false } : null;
    setViewerOpen(true);
  }

  function closeViewer() {
    viewer.current?.close();
  }

  /** The dialog's close event (Close, Escape or close()): the content goes and focus returns to the opener. */
  function onViewerClosed() {
    setViewerOpen(false);
    const back = opener.current;
    opener.current = null;
    if (back?.isConnected) back.focus();
  }

  /** Keeps Tab inside the open viewer: past the last control it wraps to the first, and back. */
  function trapTab(e: KeyboardEvent<HTMLDialogElement>) {
    if (e.key !== "Tab") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    if (all.length === 0) return;
    const first = all[0];
    const last = all[all.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || !e.currentTarget.contains(at))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (at === last || !e.currentTarget.contains(at))) {
      e.preventDefault();
      first.focus();
    }
  }

  /** Previous (-1) or Next (+1) box in the viewer, wrapping at the ends. */
  function step(by: -1 | 1) {
    if (steps.length === 0) return;
    const next = stepAt < 0 ? (by > 0 ? 0 : steps.length - 1) : (stepAt + by + steps.length) % steps.length;
    reveal.current = { key: steps[next].key, focus: false };
    setSelected(steps[next].key);
  }

  function setViewerZoomTo(z: Zoom) {
    if (selected !== null) reveal.current = { key: selected, focus: false };
    setViewerZoom(z);
  }

  function toggleLayer(id: string, on: boolean) {
    setHiddenLayers((prev) => {
      const next = new Set(prev);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Brings a row into view inside its own scroll box only (the page does not jump away from the box). */
  function revealRow(key: string) {
    const row = rows.current.get(key);
    const box = row?.closest(".items-scroll");
    if (!row || !box) return;
    const r = row.getBoundingClientRect();
    const c = box.getBoundingClientRect();
    if (r.top < c.top) box.scrollTop += r.top - c.top - 8;
    else if (r.bottom > c.bottom) box.scrollTop += r.bottom - c.bottom + 8;
  }

  function selectBox(key: string) {
    setSelected(key);
    revealRow(key);
  }

  /**
   * A row's reference button. In the phone layout a box below the preview's cut is not drawn there, so
   * its row opens the viewer on it; otherwise the row focuses and selects its box, as before.
   */
  function selectRow(key: string, item: OverlayItem, from: HTMLElement) {
    if (belowCrop(item.box) && window.matchMedia(PHONE_LAYOUT).matches) {
      openViewer(from, key);
      return;
    }
    setSelected(key);
    boxes.current.get(key)?.focus();
  }

  /** A box the phone preview does not draw (the 'full' variant only; the thumbnail is never cut). */
  const belowCrop = (box: OverlayItem["box"]): boolean => variant === "full" && !inPreview(box, crop);

  function where(item: OverlayItem): string {
    if (item.hidden) return "not drawn (hidden)";
    if (item.noBox) return "No box";
    if (hasImage && placeBox(item.box, width, height).outside) return "outside image";
    if (foldY === null) return "—";
    return inFold(item.box, foldY, foldX ?? Number.POSITIVE_INFINITY) ? "above the fold" : "below the fold";
  }

  const pct = (v: number) => `${v}%`;

  // `where`: the page's region (boxes.current) or the viewer (viewerBoxes.current, nothing is cut there).
  const boxesOf = (layer: OverlayLayer, where: Where = "inline") =>
    ordered(layer)
      .filter((o) => o.tag !== null)
      .flatMap((o) => [o.item.box, ...(o.item.extraBoxes ?? [])].map((box, index) => {
        const p = placeBox(box, width, height);
        const isSel = selected === o.key;
        const at = placed ? { left: pct(p.left), top: pct(p.top) } : undefined;
        // A band, or a thumbnail's outline (the thumbnail is a link, which holds no button): a mark.
        const mark = layer.bands || where === "thumb";
        const BoxMark = mark ? "span" : "button";
        const below = where === "inline" && belowCrop(box) ? "" : undefined;
        const refs = where === "inline" ? boxes.current : viewerBoxes.current;
        return (
          <Fragment key={`${o.key}:${index}`}>
            <BoxMark
              className="ov-box"
              data-below-crop={below}
              data-band={layer.bands ? "" : undefined}
              data-style={styleOf(layer, o.item.kind)}
              data-weight={layer.legend.find((entry) => entry.kind === o.item.kind)?.weight}
              data-kind={o.item.kind}
              data-item={o.key}
              data-placed={placed ? "" : undefined}
              style={placed ? { ...at, width: pct(p.width), height: pct(p.height) } : undefined}
              {...(mark ? { "aria-hidden": true, "data-label": where === "thumb" ? o.item.label : undefined } : {
                type: "button",
                "aria-label": o.item.label,
                "aria-current": isSel ? "true" : undefined,
                ref: index === 0 ? (el: HTMLButtonElement | null) => {
                  if (el) refs.set(o.key, el);
                  else refs.delete(o.key);
                } : undefined,
                onClick: () => (where === "inline" ? selectBox(o.key) : setSelected(o.key)),
              })}
            />
            <span
              className="ov-tag"
              aria-hidden="true"
              data-below-crop={below}
              data-tag-for={o.key}
              data-band-tag={layer.bands ? "" : undefined}
              data-placed={placed ? "" : undefined}
              data-selected={isSel ? "" : undefined}
              style={at}
            >
              {o.tag}
            </span>
          </Fragment>
        );
      }));

  if (variant === "thumb") {
    if (!hasImage || broken) {
      return (
        <p className="shot-missing ov-thumb-missing" data-no-screenshot data-ready={placed ? "" : undefined} role={broken ? "alert" : undefined}>
          {broken ? "Could not load the screenshot." : "No screenshot"}
        </p>
      );
    }
    const first = visible.flatMap((l) => (l.bands ? [] : l.items)).find((i) => !i.hidden && !i.noBox)?.box ?? null;
    const c = thumbCrop(first, width, height);
    /** The 16:9 box's height in page px (the window's own height is less on a page shorter than it). */
    const boxH = c.w / THUMB_RATIO;
    const of = (v: number, whole: number) => pct((v / whole) * 100);
    // The window as object-view-box insets (percentages of the image's natural size), and the page layer
    // the boxes sit on, moved and scaled by the same window.
    const view = { objectViewBox: `inset(${of(c.y, height)} ${of(width - c.x - c.w, width)} ${of(height - c.y - c.h, height)} ${of(c.x, width)})` };
    const page = { left: of(-c.x, c.w), top: of(-c.y, boxH), width: of(width, c.w), height: of(height, boxH) };
    const Thumb = href ? "a" : "div";
    return (
      <Thumb
        className="ov-thumb"
        {...(href ? { href, tabIndex: -1, "aria-hidden": true, "data-thumb-link": "" } : {})}
        data-ready={placed ? "" : undefined}
        data-box={first ? `${first.x} ${first.y} ${first.width} ${first.height}` : undefined}
        data-crop={`${c.x} ${c.y} ${c.w} ${c.h}`}
        data-page={`${width} ${height}`}
      >
        {/* A plain <img>: the image is local and already sized; there is no optimizer (SEC MIN-4). */}
        <img ref={image} className="ov-thumb-img" src={src} width={width} height={height} alt={alt} loading="lazy" onError={() => setBroken(true)} data-thumb data-shot data-placed={placed ? "" : undefined} style={placed ? view : undefined} />
        <span className="ov-thumb-page" aria-hidden="true" data-placed={placed ? "" : undefined} style={placed ? page : undefined}>
          {visible.map((layer) => (
            <span key={layer.id} className="ov-layer" data-layer={layer.id}>
              {boxesOf(layer, "thumb")}
            </span>
          ))}
        </span>
      </Thumb>
    );
  }

  /** The image with its boxes and fold line, in the page's region or in the viewer. */
  const frame = (where: Where) => {
    const z = where === "inline" ? zoom : viewerZoom;
    return (
      <div className={`shot-frame zoom-${z}`} data-zoom={z}>
        {/* A plain <img>: the image is local and already sized; there is no optimizer (SEC MIN-4). */}
        {where === "inline" ? (
          <img ref={image} src={src ?? undefined} width={width} height={height} alt={alt} loading="lazy" onError={() => setBroken(true)} data-shot data-broken={broken ? "" : undefined} />
        ) : (
          <img src={src ?? undefined} width={width} height={height} alt={alt} data-viewer-shot />
        )}
        {drawable &&
          visible.map((layer) => (
            <div key={layer.id} className="ov-layer" role="group" aria-label={`${layer.name} boxes`} data-layer={layer.id}>
              {boxesOf(layer, where)}
            </div>
          ))}
        {foldDrawn && (
          <div
            ref={where === "inline" ? foldLine : viewerFold}
            className="ov-fold"
            {...(where === "inline" ? { "data-fold": "" } : { "data-viewer-fold": "" })}
            data-placed={placed ? "" : undefined}
            style={placed ? { top: pct(((foldY as number) / height) * 100) } : undefined}
          >
            <span className="ov-fold-tag">fold · {foldY} px (viewport height)</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="state-detail">
      <section className="shot-col" aria-labelledby={ids.shotHeading}>
        <h2 id={ids.shotHeading} className="sr-only">
          Screenshot and overlay
        </h2>
        <div className="ov-toolbar">
          <fieldset className="ov-layers">
            <legend className="eyebrow">Layers</legend>
            {layers.map((layer) => (
              <label key={layer.id} className="ov-layer-toggle">
                <input type="checkbox" checked={!hiddenLayers.has(layer.id)} onChange={(e) => toggleLayer(layer.id, e.target.checked)} data-layer-toggle={layer.id} />
                <span className="ov-letter" aria-hidden="true">
                  {letterOf(layer)}
                </span>
                {layer.name} ({layer.items.length})
              </label>
            ))}
          </fieldset>
          {visible.map((layer) => (
            <div key={layer.id} className="ov-legend" role="group" aria-labelledby={ids.legend(layer)} data-legend={layer.id}>
              <span id={ids.legend(layer)} className="eyebrow">
                Legend · {layer.name}
              </span>
              <ul>
                {layer.legend.map((entry) => (
                  <li key={entry.kind} data-legend-kind={entry.kind}>
                    <span className="ov-sample" data-style={entry.style} data-weight={entry.weight} aria-hidden="true" />
                    {entry.label}
                    <span className="sr-only"> ({entry.style === "hatched" ? "double outline, hatched fill" : `${entry.style} outline`})</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {hasImage && (
            <div className="ov-view" role="group" aria-label="Zoom">
              <button type="button" className="btn" aria-pressed={zoom === "fit"} onClick={() => setZoom("fit")}>
                Fit width
              </button>
              <button type="button" className="btn" aria-pressed={zoom === "actual"} onClick={() => setZoom("actual")}>
                100 %
              </button>
              {foldDrawn && (
                <button type="button" className="btn" onClick={() => foldLine.current?.scrollIntoView({ block: "center" })}>
                  Jump to fold
                </button>
              )}
            </div>
          )}
          {/* Tablet layout only (721 to 1100 px): the viewer's opener beside the zoom buttons. */}
          {drawable && (
            <button type="button" className="btn ov-open ov-open-toolbar" onClick={(e) => openViewer(e.currentTarget, null)} data-open-viewer="toolbar">
              Open full screen
            </button>
          )}
        </div>
        {hasImage && foldY !== null && foldY >= height && (
          <p className="muted" data-fold-note>
            No fold line: the page ({height} px) ends above the fold ({foldY} px, viewport height).
          </p>
        )}
        <a className="skip-items" href={`#${ids.items}`}>
          Skip to items list
        </a>
        {!hasImage ? (
          <p className="shot-missing" data-no-screenshot>
            No screenshot for this state.
          </p>
        ) : (
          <>
            {broken && (
              <p className="shot-missing" role="alert">
                Could not load the screenshot.
              </p>
            )}
            <div className="shot-scroll" role="region" aria-label={`Screenshot: ${alt}`} tabIndex={0}>
              {/* The phone preview: cut at the fold. The SVG's viewBox gives the cut's height at any width. */}
              <div className="shot-crop" data-cropped={crop !== null ? "" : undefined}>
                {crop !== null && <svg className="shot-crop-size" viewBox={`0 0 ${width} ${crop}`} aria-hidden="true" focusable="false" />}
                {frame("inline")}
                {crop !== null && (
                  <div className="ov-fold-edge" data-fold-edge>
                    <span className="ov-fold-tag">fold · {foldY} px (viewport height)</span>
                  </div>
                )}
              </div>
            </div>
            {/* Phone layout only: the viewer's opener under the preview. */}
            {drawable && (
              <button type="button" className="btn ov-open ov-open-preview" onClick={(e) => openViewer(e.currentTarget, null)} data-open-viewer="preview">
                Open full screen
              </button>
            )}
          </>
        )}
      </section>
      <aside className="side-col" aria-label="State details">
        {before}
        <section id={ids.items} className="panel items-list" tabIndex={-1} aria-labelledby={ids.itemsHeading} data-items-list>
          <h2 id={ids.itemsHeading} className="section-heading">
            Items
          </h2>
          {visible.length === 0 && <p className="empty">No layer is shown. Turn a layer on to list its items.</p>}
          {visible.map((layer) => {
            const list = ordered(layer);
            const withUrl = layer.items.some((i) => typeof i.url === "string" && i.url !== "");
            return (
              <section key={layer.id} className="items-layer" aria-labelledby={ids.layerItems(layer)} data-items={layer.id}>
                <h3 id={ids.layerItems(layer)} className="items-layer-heading">
                  <span className="ov-letter" aria-hidden="true">
                    {letterOf(layer)}
                  </span>
                  Items in layer: {layer.name}
                  <span className="count"> {layer.items.length}</span>
                </h3>
                {list.length === 0 ? (
                  <p className="empty">{layer.empty ?? "No items in this layer."}</p>
                ) : (
                  <div className="items-scroll" role="region" aria-label={`${layer.name} items, same order as the boxes`} tabIndex={0}>
                    <table className="facts items-table">
                      <caption className="sr-only">
                        {layer.name}: {list.length} items, in the order of the boxes (top, then left); hidden items last
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">#</th>
                          <th scope="col">Kind</th>
                          <th scope="col">Item</th>
                          <th scope="col">Where</th>
                          {withUrl && <th scope="col">Link target</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((o) => {
                          const isSel = selected === o.key;
                          return (
                            <tr
                              key={o.key}
                              data-item={o.key}
                              data-kind={o.item.kind}
                              data-hidden={o.item.hidden ? "" : undefined}
                              aria-current={isSel ? "true" : undefined}
                              ref={(el) => {
                                if (el) rows.current.set(o.key, el);
                                else rows.current.delete(o.key);
                              }}
                            >
                              <td className="mono">
                                {o.tag !== null && drawable && !layer.bands ? (
                                  <button type="button" className="item-ref" onClick={(e) => selectRow(o.key, o.item, e.currentTarget)}>
                                    {o.tag}
                                    <span className="sr-only">: show on the screenshot</span>
                                  </button>
                                ) : (
                                  (o.item.tag ?? o.tag ?? "—")
                                )}
                              </td>
                              <td>{o.item.kind}</td>
                              <td className="item-label">
                                {itemText(o.item)}
                                {o.item.hidden && <span className="tag">hidden</span>}
                                {isSel && <span className="tag tag-selected">selected</span>}
                              </td>
                              <td>{where(o.item)}</td>
                              {withUrl && <td className="item-url">{o.item.url ? <CrawledLink url={o.item.url} /> : ""}</td>}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </section>
        {after}
      </aside>
      {/* The full-screen viewer: a modal dialog; its content exists only while it is open. */}
      <dialog ref={viewer} className="viewer-dialog" aria-labelledby={viewerOpen ? ids.viewerHeading : undefined} onClose={onViewerClosed} onKeyDown={trapTab} data-viewer>
        {viewerOpen && drawable && (
          <div className="viewer-body">
            <div className="viewer-head">
              <h2 id={ids.viewerHeading} className="viewer-title">
                {alt}
              </h2>
              <button ref={viewerClose} type="button" className="btn viewer-close" onClick={closeViewer} data-viewer-close>
                Close
              </button>
            </div>
            <div className="viewer-tools">
              <div className="ov-view viewer-zoom" role="group" aria-label="Zoom">
                <button type="button" className="btn" aria-pressed={viewerZoom === "fit"} onClick={() => setViewerZoomTo("fit")}>
                  Fit width
                </button>
                <button type="button" className="btn" aria-pressed={viewerZoom === "actual"} onClick={() => setViewerZoomTo("actual")}>
                  100 %
                </button>
                {foldDrawn && (
                  <button type="button" className="btn" onClick={() => centreIn(viewerScroll.current, viewerFold.current)}>
                    Jump to fold
                  </button>
                )}
              </div>
              <div className="viewer-steps" role="group" aria-label="Boxes">
                <button type="button" className="btn viewer-step" onClick={() => step(-1)} disabled={steps.length === 0} data-viewer-step="previous">
                  <span aria-hidden="true">‹ </span>Previous box
                </button>
                <span className="viewer-count" aria-live="polite" data-viewer-count>
                  {steps.length === 0 ? "No boxes" : stepAt < 0 ? `${steps.length} boxes` : stepWords(steps[stepAt].tag, stepAt + 1, steps.length)}
                </span>
                <button type="button" className="btn viewer-step" onClick={() => step(1)} disabled={steps.length === 0} data-viewer-step="next">
                  Next box<span aria-hidden="true"> ›</span>
                </button>
              </div>
            </div>
            <div ref={viewerScroll} className="viewer-scroll" role="region" aria-label={`Screenshot: ${alt}`} tabIndex={0} data-viewer-scroll>
              {frame("viewer")}
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
