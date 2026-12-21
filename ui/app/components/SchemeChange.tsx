"use client";
// A switch between light and dark is not motion (motion.css). The colours of every token change at once,
// but the rows, buttons, tabs and links that fade their colour on hover would fade into the new scheme
// too, and for up to 240 ms leave text in an in-between colour with too little contrast. When the
// colour scheme changes, this marks the root with data-scheme-change for a moment; motion.css turns every
// transition off under it, which also cancels any colour fade already started. Hover and focus motion
// (the owner's bounce, fill sweep and scroll peek) is untouched at any other time.
// Renders nothing.
import { useEffect } from "react";

const ATTR = "data-scheme-change";
/** Long enough for a frame to draw the new scheme with transitions off. */
const HOLD_MS = 100;

export function SchemeChange() {
  useEffect(() => {
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChange = (): void => {
      const root = document.documentElement;
      root.setAttribute(ATTR, "");
      clearTimeout(timer);
      timer = setTimeout(() => root.removeAttribute(ATTR), HOLD_MS);
    };
    scheme.addEventListener("change", onChange);
    return () => {
      scheme.removeEventListener("change", onChange);
      clearTimeout(timer);
      document.documentElement.removeAttribute(ATTR);
    };
  }, []);
  return null;
}
