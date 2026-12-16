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
//   variant  'full' (default: State detail) or 'thumb' (Flow detail's step thumbnails, ui-flows): the
//            image scaled to a thumbnail with its boxes, scrolled to the first box, and nothing else (no
//            toolbar, fold line or items list). The caller's table row is the parallel text and carries
//            the layer's legend once for every thumbnail.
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
// Crawled text (labels, URLs) is only ever a React text node or attribute value, and URLs go
// through CrawledLink (http: and https: only).
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { inFold, placeBox, readingOrder, styleOf, type OverlayItem, type OverlayLayer } from "@/lib/overlay-layers";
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
  /** Layer ids that start turned off (pass 2: State detail opens on the Risky layer, Controls one tick away). */
  initiallyHidden?: readonly string[];
}

type Zoom = "fit" | "actual";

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

export function ScreenshotOverlay({ src, width, height, foldY, foldX, alt, layers, before, after, variant = "full", initiallyHidden = [] }: ScreenshotOverlayProps) {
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
  // Every element id is prefixed with this overlay's own id, so several overlays (Flow detail) can
  // share a page. useId is the same on the server and the client; only [A-Za-z0-9_-] is kept, so the
  // ids also work as URL fragments and in selectors.
  const uid = `ov${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const ids = {
    shotHeading: `${uid}-shot-heading`,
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

  // A thumbnail opens on its first box: the pressed control may sit far below the top of the page.
  useEffect(() => {
    if (variant !== "thumb" || !placed) return;
    const box = boxes.current.values().next().value;
    const region = box?.closest(".shot-scroll");
    if (!box || !region) return;
    const b = box.getBoundingClientRect();
    const r = region.getBoundingClientRect();
    region.scrollTop += b.top - r.top - r.height / 3;
  }, [variant, placed]);

  const drawable = hasImage && !broken;
  const visible = layers.filter((l) => !hiddenLayers.has(l.id));
  const foldDrawn = drawable && foldY !== null && foldY > 0 && foldY < height;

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

  function selectRow(key: string) {
    setSelected(key);
    boxes.current.get(key)?.focus();
  }

  function where(item: OverlayItem): string {
    if (item.hidden) return "not drawn (hidden)";
    if (item.noBox) return "No box";
    if (hasImage && placeBox(item.box, width, height).outside) return "outside image";
    if (foldY === null) return "—";
    return inFold(item.box, foldY, foldX ?? Number.POSITIVE_INFINITY) ? "above the fold" : "below the fold";
  }

  const pct = (v: number) => `${v}%`;

  const boxesOf = (layer: OverlayLayer) =>
    ordered(layer)
      .filter((o) => o.tag !== null)
      .flatMap((o) => [o.item.box, ...(o.item.extraBoxes ?? [])].map((box, index) => {
        const p = placeBox(box, width, height);
        const isSel = selected === o.key;
        const at = placed ? { left: pct(p.left), top: pct(p.top) } : undefined;
        const BoxMark = layer.bands ? "span" : "button";
        return (
          <Fragment key={`${o.key}:${index}`}>
            <BoxMark
              className="ov-box"
              data-band={layer.bands ? "" : undefined}
              data-style={styleOf(layer, o.item.kind)}
              data-weight={layer.legend.find((entry) => entry.kind === o.item.kind)?.weight}
              data-kind={o.item.kind}
              data-item={o.key}
              data-placed={placed ? "" : undefined}
              style={placed ? { ...at, width: pct(p.width), height: pct(p.height) } : undefined}
              {...(layer.bands ? { "aria-hidden": true } : {
                type: "button",
                "aria-label": o.item.label,
                "aria-current": isSel ? "true" : undefined,
                ref: index === 0 ? (el: HTMLButtonElement | null) => {
                  if (el) boxes.current.set(o.key, el);
                  else boxes.current.delete(o.key);
                } : undefined,
                onClick: () => selectBox(o.key),
              })}
            />
            <span
              className="ov-tag"
              aria-hidden="true"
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
    return (
      <div className="ov-thumb" data-ready={placed ? "" : undefined}>
        <div className="shot-scroll" role="region" aria-label={`Screenshot: ${alt}`} tabIndex={0}>
          <div className="shot-frame zoom-fit" data-zoom="fit">
            {/* A plain <img>: the image is local and already sized; there is no optimizer (SEC MIN-4). */}
            <img ref={image} src={src} width={width} height={height} alt={alt} onError={() => setBroken(true)} data-shot />
            {visible.map((layer) => (
              <div key={layer.id} className="ov-layer" role="group" aria-label={`${layer.name} boxes`} data-layer={layer.id}>
                {boxesOf(layer)}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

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
              <div className={`shot-frame zoom-${zoom}`} data-zoom={zoom}>
                {/* A plain <img>: the image is local and already sized; there is no optimizer (SEC MIN-4). */}
                <img ref={image} src={src} width={width} height={height} alt={alt} onError={() => setBroken(true)} data-shot data-broken={broken ? "" : undefined} />
                {drawable &&
                  visible.map((layer) => (
                    <div key={layer.id} className="ov-layer" role="group" aria-label={`${layer.name} boxes`} data-layer={layer.id}>
                      {boxesOf(layer)}
                    </div>
                  ))}
                {foldDrawn && (
                  <div
                    ref={foldLine}
                    className="ov-fold"
                    data-fold
                    data-placed={placed ? "" : undefined}
                    style={placed ? { top: pct(((foldY as number) / height) * 100) } : undefined}
                  >
                    <span className="ov-fold-tag">fold · {foldY} px (viewport height)</span>
                  </div>
                )}
              </div>
            </div>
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
                                  <button type="button" className="item-ref" onClick={() => selectRow(o.key)}>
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
    </div>
  );
}
