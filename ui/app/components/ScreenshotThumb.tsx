"use client";
// ScreenshotThumb (G1 brief view 3b; ui-viewport-compare): a state's full-page screenshot cropped to
// its viewport's whole fold and scaled to fit, as a link to that state's page. The crop box is an
// invisible SVG spacer sized as the viewport (width/height attributes and viewBox), which compare.css
// lets shrink within a maximum width and height while keeping its aspect ratio, so a tall mobile fold
// gets narrower instead of being cut short. No inline style is needed (CSP). The image fills the box
// from the top (object-fit: cover, object-position: top): the screenshot is the viewport's width, so
// the box shows exactly the fold.
//
// The alt text names the viewport and the state title (built by the page from text nodes; React sets
// it as an attribute, never as markup). A broken or missing image (before or after hydration) shows
// "No screenshot for this state." instead, like ScreenshotOverlay.
//
// The image loads lazily (perf-screenshot-route, check 6): the spacer reserves the box before any byte
// arrives, so nothing moves when the image lands. A lazy image that has not started loading is not
// complete, so the hydration check below never takes it for a broken one; its error, if any, comes
// later through onError.
import { useEffect, useRef, useState } from "react";

export function ScreenshotThumb({ src, href, alt, foldWidth, foldHeight }: {
  /** /api/screenshot/<snapshot>/<state>, built from checked ids. */
  src: string;
  /** The state's page. */
  href: string;
  alt: string;
  foldWidth: number;
  foldHeight: number;
}) {
  const [broken, setBroken] = useState(false);
  /** Set once hydrated, so a test (and nothing else) can tell the client side is live. */
  const [ready, setReady] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    setReady(true);
    // An error before hydration fires no React event: a complete image with no pixels is a broken one.
    const img = image.current;
    if (img && img.complete && img.naturalWidth === 0) setBroken(true);
  }, []);
  if (broken) {
    return (
      <p className="thumb-missing" data-thumb-missing data-ready="">
        No screenshot for this state.
      </p>
    );
  }
  const w = foldWidth > 0 ? foldWidth : 16;
  const h = foldHeight > 0 ? foldHeight : 10;
  return (
    <a className="thumb" href={href} data-ready={ready ? "" : undefined}>
      <span className="thumb-frame">
        <svg className="thumb-spacer" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false" />
        <img ref={image} src={src} alt={alt} loading="lazy" onError={() => setBroken(true)} data-thumb />
      </span>
    </a>
  );
}
