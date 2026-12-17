// Inline SVG icons (Lucide shapes), always aria-hidden and always next to a text label (brief 3.2).
// Drawn with presentation attributes only, so the strict style-src never blocks them.
export type IconName =
  | "clock" | "play" | "circle-dashed" | "square" | "check" | "alert-triangle"
  // ui-crawl-sets-list: stale scores, not measured, and the three coverage marks (brief rule (j))
  | "refresh-cw" | "circle" | "circle-filled" | "circle-half"
  // ui-viewport-switcher: "no same-route state" (circle-slash) and a same-route link (arrow-right)
  | "circle-slash" | "arrow-right"
  // ui-flows: a flow that was not found (x) and the joined-flow seam (arrow-left-right)
  | "x" | "arrow-left-right"
  // ui-features-view: the walkthrough badge Pending (ellipsis) (brief rule (j))
  | "ellipsis"
  // ui-priorities-editor: a weight's sign (up for +, down for -, a dash for 0), always next to the signed number
  | "triangle-up" | "triangle-down" | "minus"
  // pass 1 shell: the Inbox, Sets and Jobs tabs, Go to, back links, folds, the loopback lock, review items
  | "inbox" | "grid" | "activity" | "search" | "chevron-left" | "chevron-right" | "chevron-down" | "lock" | "lightbulb" | "shield"
  // pass 2 data views: export and share (copy, link, download), the "All N" table views, close
  | "copy" | "link" | "download" | "table" | "close";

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
      {name === "copy" && (
        <>
          <rect x="9" y="9" width="12" height="12" rx="2" />
          <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
        </>
      )}
      {name === "link" && (
        <>
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </>
      )}
      {name === "download" && (
        <>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </>
      )}
      {name === "table" && (
        <>
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <line x1="3" y1="9" x2="21" y2="9" />
          <line x1="3" y1="15" x2="21" y2="15" />
          <line x1="12" y1="3" x2="12" y2="21" />
        </>
      )}
      {name === "close" && (
        <>
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </>
      )}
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
      {name === "x" && (
        <>
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </>
      )}
      {name === "arrow-left-right" && (
        <>
          <polyline points="8 3 4 7 8 11" />
          <line x1="4" y1="7" x2="20" y2="7" />
          <polyline points="16 21 20 17 16 13" />
          <line x1="20" y1="17" x2="4" y2="17" />
        </>
      )}
      {name === "circle-filled" && <circle cx="12" cy="12" r="9" fill="currentColor" />}
      {name === "circle-half" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" />
        </>
      )}
      {name === "ellipsis" && (
        <>
          <circle cx="5" cy="12" r="1.5" fill="currentColor" />
          <circle cx="12" cy="12" r="1.5" fill="currentColor" />
          <circle cx="19" cy="12" r="1.5" fill="currentColor" />
        </>
      )}
      {name === "triangle-up" && <polygon points="12 5 20 18 4 18 12 5" fill="currentColor" />}
      {name === "triangle-down" && <polygon points="4 6 20 6 12 19 4 6" fill="currentColor" />}
      {name === "minus" && <line x1="5" y1="12" x2="19" y2="12" />}
      {name === "inbox" && (
        <>
          <path d="M22 12h-6l-2 3h-4l-2-3H2" />
          <path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z" />
        </>
      )}
      {name === "grid" && (
        <>
          <rect x="3.5" y="3.5" width="7" height="7" />
          <rect x="13.5" y="3.5" width="7" height="7" />
          <rect x="3.5" y="13.5" width="7" height="7" />
          <rect x="13.5" y="13.5" width="7" height="7" />
        </>
      )}
      {name === "activity" && <path d="M22 12h-4l-3 9L9 3l-3 9H2" />}
      {name === "search" && (
        <>
          <circle cx="11" cy="11" r="7" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </>
      )}
      {name === "chevron-left" && <polyline points="15 18 9 12 15 6" />}
      {name === "chevron-right" && <polyline points="9 18 15 12 9 6" />}
      {name === "chevron-down" && <polyline points="6 9 12 15 18 9" />}
      {name === "lock" && (
        <>
          <rect x="4" y="11" width="16" height="10" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </>
      )}
      {name === "lightbulb" && <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z" />}
      {name === "shield" && <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />}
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
