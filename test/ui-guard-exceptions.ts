// The one written list of exceptions to the UI source guards (story hive-wiring-and-guards).
// test/ui-source-guards.test.ts walks ui/app and ui/lib for the inline-style, colour-literal and
// palette-token rules, and test/ui-motion-guard.test.ts walks ui/ for motion. A file under ui/ is
// guarded because it exists: no file list is kept anywhere else. An exception is an entry here, with
// a reason, and nowhere else.
//
// Paths are relative to ui/. `line` is where the use stood at 7567073 (it is documentation; the guard
// matches on `text`, the whole trimmed source line). A line entry (inline style, colour literal,
// motion) excuses ONE line with exactly that text, so a second copy of an excepted line, or a new
// line anywhere else in the same file, still fails. No entry excuses a whole file: the four
// token-declaring stylesheets may hold a colour literal only inside a custom-property declaration
// (`--name: …;`), and any other literal in them fails unless a line entry names it.
// Spec: .pHive/epics/ui-quality-passes/specs/hive-wiring-and-guards.feature

export interface LineException { file: string; line: number; text: string; reason: string }
export interface FileException { file: string; reason: string }

const OVERLAY_REASON =
  'ScreenshotOverlay places marks on a screenshot by percentages computed from item boxes at run time; ' +
  'no class can carry a per-item position. The props are set after mount through the CSSOM, which the CSP allows ' +
  '(style-src has no unsafe-inline, and no style attribute is server-rendered).';

/** Inline style (`style={`): exactly the five style props of ScreenshotOverlay.tsx. */
export const INLINE_STYLE_EXCEPTIONS: readonly LineException[] = [
  {
    file: 'app/components/ScreenshotOverlay.tsx', line: 353,
    text: 'style={placed ? { ...at, width: pct(p.width), height: pct(p.height) } : undefined}',
    reason: `The item box: its left, top, width and height. ${OVERLAY_REASON}`,
  },
  {
    file: 'app/components/ScreenshotOverlay.tsx', line: 373,
    text: 'style={at}',
    reason: `The item tag: the same left and top as its box. ${OVERLAY_REASON}`,
  },
  {
    file: 'app/components/ScreenshotOverlay.tsx', line: 444,
    text: 'style={placed ? { top: pct(((foldY as number) / height) * 100) } : undefined}',
    reason: `The fold line: its top, from the fold height over the page height. ${OVERLAY_REASON}`,
  },
  {
    file: 'app/components/ScreenshotOverlay.tsx', line: 409,
    text: '<img ref={image} className="ov-thumb-img" src={src} width={width} height={height} alt={alt} loading="lazy" onError={() => setBroken(true)} data-thumb data-shot data-placed={placed ? "" : undefined} style={placed ? view : undefined} />',
    reason: `A Flow detail thumbnail's crop window (mobile-flow-detail): its object-view-box insets, from the pressed control's box. ${OVERLAY_REASON}`,
  },
  {
    file: 'app/components/ScreenshotOverlay.tsx', line: 410,
    text: '<span className="ov-thumb-page" aria-hidden="true" data-placed={placed ? "" : undefined} style={placed ? page : undefined}>',
    reason: `A Flow detail thumbnail's box layer: the page's left, top, width and height in the crop window (mobile-flow-detail). ${OVERLAY_REASON}`,
  },
];

/**
 * Colour literal, the stylesheets that declare colour tokens: a literal is allowed in these files only
 * inside a custom-property declaration (`--name: <value>;`). Any other literal in them fails, unless a
 * line entry below names it.
 */
export const COLOUR_TOKEN_FILES: readonly FileException[] = [
  // Pass 1 of the own-UI redesign switched globals.css to the brand tokens (.pHive/brand/tokens.css), which
  // carry --graph-node-fill, --graph-edge-performed, --graph-edge-inferred, --ov-ink and --ov-halo. The local
  // copies in components/graph.css, components/ScreenshotOverlay.css and flows.css were deleted, so those
  // three files declare no colour token any more and are not listed here.
  { file: 'app/globals.css', reason: 'The home of every colour token, palette and ink: the values have to be written somewhere, and this is the one place.' },
];

const APPGRAPH_REASON =
  'A fallback value for a token read with getComputedStyle for the canvas, used only when the token is unset; ' +
  'the token itself lives in a stylesheet.';

/**
 * Colour literal, single lines: AppGraph's twelve canvas fallbacks (lines 150-163 at 7567073) and the four
 * ScreenshotOverlay.css lines that paint the overlay outside a token declaration. With COLOUR_TOKEN_FILES
 * these are three files (globals.css, AppGraph.tsx, ScreenshotOverlay.css); no fourth file is excepted.
 */
export const COLOUR_LITERAL_LINE_EXCEPTIONS: readonly LineException[] = [
  { file: 'app/components/AppGraph.tsx', line: 150, text: 'ink: v("--ink", "#1e2225"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 151, text: 'inkSoft: v("--steel-text", "#5a636c"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 152, text: 'paper: v("--paper", "#eaecec"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 153, text: 'raised: v("--paper-raised", "#f4f5f5"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 154, text: 'hair: v("--hair", "#c7cdd0"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 155, text: 'steel: v("--steel", "#6b7580"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 156, text: 'brass: v("--brass", "#a8783a"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 157, text: 'fill: v("--graph-node-fill", "#dfe3e5"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 158, text: 'performed: v("--graph-edge-performed", "#0072b2"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 159, text: 'inferred: v("--graph-edge-inferred", "#d55e00"),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 162, text: 'relative: STEPS.map((s) => v(`--relative-q${s}`, v("--graph-node-fill", "#dfe3e5"))),', reason: APPGRAPH_REASON },
  { file: 'app/components/AppGraph.tsx', line: 163, text: 'score: STEPS.map((s) => v(`--score-${s}`, v("--graph-node-fill", "#dfe3e5"))),', reason: APPGRAPH_REASON },
  { file: 'app/components/ScreenshotOverlay.css', line: 117, text: 'background-image: repeating-linear-gradient(45deg, rgba(30, 34, 37, 0.55) 0 2px, rgba(255, 255, 255, 0.35) 2px 6px);', reason: 'The hatched outline style: ink and halo stripes that must read on any screenshot, not on the theme.' },
  { file: 'app/components/ScreenshotOverlay.css', line: 130, text: 'color: #ffffff;', reason: 'White text on the ink-filled item tag; the overlay draws over the screenshot, not the theme.' },
  { file: 'app/components/ScreenshotOverlay.css', line: 146, text: '.ov-tag[data-selected] { background: #ffffff; color: var(--ov-ink); box-shadow: inset 0 0 0 1px var(--ov-ink); z-index: 1; }', reason: 'The selected tag inverts to a white ground under the ink; it reads on any screenshot.' },
  { file: 'app/components/ScreenshotOverlay.css', line: 165, text: 'color: #ffffff;', reason: 'White text on the ink-filled fold tag; the overlay draws over the screenshot, not the theme.' },
];

const SWEEP_REASON = 'The progress bar is the one looping animation (decision of ui-quality-passes; the motion budget of 2026-12-19 keeps it).';

/**
 * The motion file: since 2026-12-19 (owner's call, with the 30-persona motion panel) the review UI may
 * move, but only in this one stylesheet, and only within the budget test/ui-motion-guard.test.ts holds it
 * to (transitions of transform, opacity, colours and shadows; at most 320 ms; travel at most 4 px and
 * scale within 0.95-1.05; hover effects behind (hover: hover); nothing travels under reduced motion).
 * It replaces "nothing animates beyond the progress bar". It is the one file-wide entry: the guard
 * checks its contents itself, line by line, rather than excusing them.
 */
export const MOTION_FILE: FileException = {
  file: 'app/motion.css',
  reason: 'Every transition of the review UI, held to the motion budget by test/ui-motion-guard.test.ts.',
};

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

/**
 * The lines of a file (0-based indices into `lines`) that line exceptions excuse, out of the `matched`
 * lines a rule hit. Each exception excuses one line with exactly its text (the first one met); `used`
 * collects the indices of the exceptions that excused a line, so a test can find stale entries.
 */
export function excusedLines(rel: string, lines: readonly string[], matched: Iterable<number>, exceptions: readonly LineException[], used: Set<number>): Set<number> {
  const excused = new Set<number>();
  for (const i of [...new Set(matched)].sort((a, b) => a - b)) {
    const k = exceptions.findIndex((e, j) => !used.has(j) && e.file === rel && e.text === lines[i].trim());
    if (k >= 0) {
      used.add(k);
      excused.add(i);
    }
  }
  return excused;
}

/** The 0-based line of every match of `re` (made global) in `text`; a match may span lines. */
export function matchedLines(text: string, re: RegExp): number[] {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  const out: number[] = [];
  for (const m of text.matchAll(g)) out.push(text.slice(0, m.index).split('\n').length - 1);
  return out;
}

/**
 * Motion the owner picked past the budget (motionBudget in test/ui-motion-guard.test.ts). Each one names
 * the rules it covers (a pattern over the rule's selector) and the findings it allows there; anything
 * else in the same rule, and the same finding anywhere else, is still caught. The panel's view stays
 * beside the pick: people choose, the panel advises.
 */
export interface MotionPreference {
  id: string;
  selector: RegExp;
  allows: RegExp;
  pickedBy: string;
  decided: string;
  panel: string;
  reason: string;
}

export const MOTION_PREFERENCES: readonly MotionPreference[] = [
  {
    id: 'viewer-spring',
    selector: /^\.viewer-dialog\[open\] \.viewer-scroll$/,
    allows: /520ms is over 320 ms/,
    pickedBy: 'owner',
    decided: '2026-12-19',
    panel: 'v3 Spring zoom: 3.63 of 10 (docs site viewer options); the panel picked v1, zoom from the thumbnail (8.03).',
    reason: 'The owner gave the spring zoom 5 of 5 for the docs site viewer; the review UI viewer (added 2026-12-20) opens on the same soft spring: its picture grows from 95 % over 520 ms.',
  },
  {
    id: 'bounce',
    selector: /^\.btn-solid:hover(?::active)?:not\(\[aria-disabled="true"\]\)$|^\.btn-solid:active:not\(\[aria-disabled="true"\]\)$/,
    allows: /380ms is over 320 ms|scale\(0\.96, 0\.94\) is outside 0\.95-1\.05/,
    pickedBy: 'owner',
    decided: '2026-12-19',
    panel: 'b4 Bounce: 3.13 of 10, 30 of 30 said too much, 0 picks; the panel picked the thread underline (b5).',
    reason: 'The owner rated the bounce 5 of 5 and picked it for solid buttons: a 2 px hop on a 380 ms spring and a 0.96 x 0.94 squash.',
  },
  {
    id: 'scroll-peek',
    selector: /^\.thumb(?::hover)? \.thumb-frame img$/,
    allows: /transition of "object-position"|2\.2s is over 320 ms|500ms is over 320 ms/,
    pickedBy: 'owner',
    decided: '2026-12-19',
    panel: 's2 Scroll peek: 3.47 of 10, 30 of 30 said too slow, 15 said too much; the panel picked lift and label (s3) alone.',
    reason: 'The owner kept lift and label and added the scroll peek for long screenshots, so it is clear there is more below the fold.',
  },
];

/**
 * The motion demo host (story motion-offer-page, D24): not a line of ui/, and so not in MOTION_EXCEPTIONS. The offer
 * page frames live demos of catalogue options, which move past the UI motion budget by design (a demo of a bounce
 * bounces). They are served by src/motion/demo-host.ts, outside ui/, on its own loopback origin, into sandboxed frames
 * (public options allow-scripts only, an opaque origin; private entries allow-scripts allow-same-origin, the demo
 * host's origin, never the app's); the catalogue's CSS and JS and the frame assets (src/motion/demo-host/frame.css,
 * frame.js) never live in or load from ui/. test/ui-motion-demo-host-guard.test.ts checks that this entry still names
 * a file outside ui/, what the host serves, that no file under ui/ carries the catalogue's code, and the app's frame-src.
 */
export const MOTION_DEMO_HOST: FileException & { assets: readonly string[] } = {
  file: 'src/motion/demo-host.ts',
  assets: ['src/motion/demo-host/frame.css', 'src/motion/demo-host/frame.js'],
  reason:
    'D24: the offer page shows each motion option as a live demo, so the demos move past the UI budget; they run only '
    + 'in sandboxed frames on the demo host\'s own loopback origin, served from outside ui/ (repo-relative path).',
};
