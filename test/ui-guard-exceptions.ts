// The one written list of exceptions to the UI source guards (story hive-wiring-and-guards).
// test/ui-source-guards.test.ts walks ui/app and ui/lib for the inline-style, colour-literal and
// palette-token rules, and test/ui-motion-guard.test.ts walks ui/ for motion. A file under ui/ is
// guarded because it exists: no file list is kept anywhere else. An exception is an entry here, with
// a reason, and nowhere else.
//
// Paths are relative to ui/. `line` is where the use stood at 7567073 (it is documentation; the guard
// matches on `text`, the whole trimmed source line). An inline-style or motion entry excuses ONE line
// with exactly that text, so a second copy of an excepted line still fails. A colour-literal entry
// excuses a whole file.
// Spec: .pHive/epics/ui-quality-passes/specs/hive-wiring-and-guards.feature

export interface LineException { file: string; line: number; text: string; reason: string }
export interface FileException { file: string; reason: string }

const OVERLAY_REASON =
  'ScreenshotOverlay places marks on a screenshot by percentages computed from item boxes at run time; ' +
  'no class can carry a per-item position. The props are set after mount through the CSSOM, which the CSP allows ' +
  '(style-src has no unsafe-inline, and no style attribute is server-rendered).';

/** Inline style (`style={`): exactly the three style props of ScreenshotOverlay.tsx. */
export const INLINE_STYLE_EXCEPTIONS: readonly LineException[] = [
  {
    file: 'app/components/ScreenshotOverlay.tsx', line: 187,
    text: 'style={placed ? { ...at, width: pct(p.width), height: pct(p.height) } : undefined}',
    reason: `The item box: its left, top, width and height. ${OVERLAY_REASON}`,
  },
  {
    file: 'app/components/ScreenshotOverlay.tsx', line: 200,
    text: 'style={at}',
    reason: `The item tag: the same left and top as its box. ${OVERLAY_REASON}`,
  },
  {
    file: 'app/components/ScreenshotOverlay.tsx', line: 319,
    text: 'style={placed ? { top: pct(((foldY as number) / height) * 100) } : undefined}',
    reason: `The fold line: its top, from the fold height over the page height. ${OVERLAY_REASON}`,
  },
];

/** Colour literal: exactly the five files that held literals at 7567073. */
export const COLOUR_LITERAL_EXCEPTIONS: readonly FileException[] = [
  { file: 'app/globals.css', reason: 'The home of every colour token, palette and ink: the values have to be written somewhere, and this is the one place.' },
  { file: 'app/components/graph.css', reason: 'Declares the graph component tokens (--graph-node-fill, --graph-edge-performed, --graph-edge-inferred) in light and dark.' },
  { file: 'app/components/ScreenshotOverlay.css', reason: 'The overlay inks (--ov-ink, --ov-halo) and the halo and hatch drawn over a screenshot, which must read on any page colour, not on the theme.' },
  { file: 'app/sets/[setId]/flows/flows.css', reason: 'Declares the overlay inks (--ov-ink, --ov-halo) for the flow-steps legend and thumbnails outside the overlay root.' },
  { file: 'app/components/AppGraph.tsx', reason: 'Lines 150-163: fallback values for tokens read with getComputedStyle for the canvas, used only when a token is unset; the tokens themselves live in the stylesheets.' },
];

const SWEEP_REASON = 'The progress bar is the one thing that animates (locked decision of ui-quality-passes).';

/** Motion: the progress bar's sweep in globals.css, its keyframes and its reduced-motion override. */
export const MOTION_EXCEPTIONS: readonly LineException[] = [
  {
    file: 'app/globals.css', line: 301,
    text: '.job-bar .sweep { fill: var(--ink); animation: job-sweep 1.6s linear infinite; }',
    reason: `The sweep of the running-job bar. ${SWEEP_REASON}`,
  },
  {
    file: 'app/globals.css', line: 302,
    text: '@keyframes job-sweep { from { transform: translateX(-30px); } to { transform: translateX(100px); } }',
    reason: `The keyframes of that sweep. ${SWEEP_REASON}`,
  },
  {
    file: 'app/globals.css', line: 303,
    text: '@media (prefers-reduced-motion: reduce) { .job-bar .sweep { animation: none; } }',
    reason: 'Turns the sweep off under reduced motion; it stops the one allowed animation and starts none.',
  },
];
