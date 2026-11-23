// Inline SVG icons (Lucide shapes), always aria-hidden and always next to a text label (brief 3.2).
// Drawn with presentation attributes only, so the strict style-src never blocks them.
export type IconName =
  | "clock" | "play" | "circle-dashed" | "square" | "check" | "alert-triangle"
  // ui-crawl-sets-list: stale scores, not measured, and the three coverage marks (brief rule (j))
  | "refresh-cw" | "circle" | "circle-filled" | "circle-half"
  // ui-viewport-switcher: "no same-route state" (circle-slash) and a same-route link (arrow-right)
  | "circle-slash" | "arrow-right";

export function Icon({ name, size = 14 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {name === "clock" && (
        <>
          <circle cx="12" cy="12" r="10" />
          <polyline points="12 6 12 12 16 14" />
        </>
      )}
      {name === "play" && <polygon points="6 3 20 12 6 21 6 3" fill="currentColor" />}
      {name === "circle-dashed" && <circle cx="12" cy="12" r="9" strokeDasharray="3 3" />}
      {name === "square" && <rect x="5" y="5" width="14" height="14" fill="currentColor" />}
      {name === "check" && <polyline points="20 6 9 17 4 12" />}
      {name === "refresh-cw" && (
        <>
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
          <path d="M8 16H3v5" />
        </>
      )}
      {name === "circle" && <circle cx="12" cy="12" r="9" />}
      {name === "circle-slash" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <line x1="5.6" y1="18.4" x2="18.4" y2="5.6" />
        </>
      )}
      {name === "arrow-right" && (
        <>
          <line x1="5" y1="12" x2="19" y2="12" />
          <polyline points="12 5 19 12 12 19" />
        </>
      )}
      {name === "circle-filled" && <circle cx="12" cy="12" r="9" fill="currentColor" />}
      {name === "circle-half" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" />
        </>
      )}
      {name === "alert-triangle" && (
        <>
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </>
      )}
    </svg>
  );
}
