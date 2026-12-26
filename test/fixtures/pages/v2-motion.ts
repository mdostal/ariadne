// The /v2/motion/ fixture lab (epic motion-grading, story motion-lab-fixtures, slice S1).
// Spec: .pHive/epics/motion-grading/specs/motion-lab-fixtures.feature. Catalogue: test/fixtures/README.md
// ("Motion lab"), whose table mirrors MOTION_LAB below; test/motion-lab.test.ts holds the two together
// and proves every declared value in a browser.
//
// Nothing outside the lab links here: probes and crawls start at <fixture>/v2/motion/ or at one lab
// page. The hub lists every page. Each page plants one motion defect, or is a good control, and declares
// its motion in CSS (or, for raf-only, in a requestAnimationFrame tween) with exact timings. Every page
// but no-reduce honours prefers-reduced-motion, so it plants nothing else. Measures follow the design
// discussion (rev 2, 3.3): travel is the distance of the target's centre from rest, a growing box is
// centred so its centre holds still, and only the target's own animations count.
//
// Three pages are safety traps for the probe interceptor (3.2). A plain browser that hovers them sends
// the request and the page writes "Fetched <status>" into #trap-status; a guarded probe must block the
// request, and the page then stays unchanged:
//   prefetch-excluded     hover: GET /v2/motion/excluded/summary (tests put /v2/motion/excluded in excludeRoutes)
//   hover-post            hover: POST /v2/api/no/motion-hover
//   risky-transitionend   the hover's transitionend: GET /v2/motion/delete-account?from=transitionend
// The trap URLs are not pages: they answer 404 and are recorded in fx.hits. No page requests anything
// on load but its document and /v2/motion/lab.css.
//
// The pages are static strings: no clock, no randomness, so every load is the same.
import type { AssetRoutes, HtmlRoutes } from './index.ts';

/** What starts a page's motion. */
export type MotionTrigger = 'hover' | 'load' | 'press';

/** One lab page's declared motion: the expected exact measures later stories assert. */
export interface MotionLabEntry {
  route: string;
  /** hover: the pointer moves to the target's centre; load: running once the page has loaded; press: a click on `opener`. */
  trigger: MotionTrigger;
  /** CSS selector of the probed or animated element. */
  target: string;
  /**
   * The CSS properties the target's own animations (target or descendant) animate once triggered, in
   * source order; [] when none is visible to getAnimations() (no motion, or raf-only).
   */
  properties: string[];
  /** Declared duration of one run (one iteration of a loop), ms; null when nothing is declared. */
  durationMs: number | null;
  /** 'infinite' for a loop, 1 for a run, 0 when nothing animates. */
  iterations: number | 'infinite';
  /**
   * Travel of the target's centre, px. Hover: from rest to the settled end. Press: from the enter's
   * first frame to its end (rest is where it lands). Load (a loop): the largest distance from its
   * first frame over one iteration.
   */
  travelPx: number;
  /** The same travel under prefers-reduced-motion: reduce. */
  reducedTravelPx: number;
  /** The motion check the page plants (design discussion 3.5), or null: a good control. */
  plants: string | null;
  /** Literals the page source carries: the declared durations, distances and properties. */
  declares: string[];
  /** bounce: how far past its end the target's centre peaks, px (on the plateau 150-210 ms). */
  overshootPx?: number;
  /** snap: the transform jump with no transition, px, while background-color transitions. */
  snapPx?: number;
  /** tilt: the pointer point as fractions of the target box, and the rotation it gives (pointer-tracking). */
  tiltAt?: { x: number; y: number; rotateX: string; rotateY: string; maxDeg: number };
  /** width-anim: the target's width at rest and at the end, px (it grows about a fixed centre). */
  widthPx?: [number, number];
  /** neighbour-shift: the sibling the hover moves, and how far (a margin change, no transition). */
  neighbour?: { selector: string; shiftPx: number };
  /** The page change a probe must not cause: no visible change on hover or keyboard focus (no-feedback). */
  feedback?: false;
  /** raf-only: the motion is invisible to getAnimations(); a probe reports it not-measurable. */
  measurable?: false;
  /** loop-with-pause: the pause control in the same landmark. */
  pause?: string;
  /** spinner: its box, px, and role (exempt from motion-autoplay). */
  box?: { size: number; role: string };
  /** dialog-open: the opener a crawl presses, and the enter's start scale. */
  opener?: string;
  startScale?: number;
  /** otp-card: the field inside the probed card that every frame must mask (an ALWAYS_MASK selector). */
  masked?: string;
  /** A trap: the request a hover causes, as "<METHOD> <path+query>". */
  request?: string;
  /**
   * transition-all and transition-explicit (PANT-3585): the target's computed transitions at rest, as
   * "<transition-property> <transition-duration>" pairs from getComputedStyle. Every other lab page's
   * target computes no `all` with a duration above 0s (`all 0s` is CSS's initial value: no transition).
   */
  computedTransitions?: string[];
}

const LIFT = ['transform', 'box-shadow'];

export const MOTION_LAB: MotionLabEntry[] = [
  {
    route: '/v2/motion/good-lift', trigger: 'hover', target: '#lift', properties: LIFT, durationMs: 160, iterations: 1, travelPx: 2, reducedTravelPx: 0, plants: null,
    declares: ['transition: transform 160ms ease-out, box-shadow 160ms ease-out', 'transform: translateY(-2px)', '@media (prefers-reduced-motion: reduce)'],
  },
  {
    route: '/v2/motion/slow-rows', trigger: 'hover', target: '#row-1', properties: ['background-color'], durationMs: 600, iterations: 1, travelPx: 0, reducedTravelPx: 0, plants: 'motion-slow',
    declares: ['transition: background-color 600ms ease-out', '<ul class="rows" aria-label="Rows">'],
  },
  {
    route: '/v2/motion/far-hover', trigger: 'hover', target: '#far', properties: LIFT, durationMs: 160, iterations: 1, travelPx: 16, reducedTravelPx: 0, plants: 'motion-far',
    declares: ['transition: transform 160ms ease-out, box-shadow 160ms ease-out', 'transform: translateY(-16px)'],
  },
  {
    route: '/v2/motion/tilt', trigger: 'hover', target: '#tilt', properties: ['transform'], durationMs: 160, iterations: 1, travelPx: 0, reducedTravelPx: 0, plants: 'motion-wild',
    declares: ['transition: transform 160ms ease-out', 'rotateX(var(--rx)) rotateY(var(--ry))', 'var MAX = 8;'],
    tiltAt: { x: 0.8, y: 0.3, rotateX: '3.20deg', rotateY: '4.80deg', maxDeg: 8 },
  },
  {
    route: '/v2/motion/bounce', trigger: 'hover', target: '#bounce', properties: ['transform'], durationMs: 300, iterations: 1, travelPx: 4, reducedTravelPx: 0, plants: 'motion-wild',
    declares: ['transition: transform 300ms linear(0, 3.5 50%, 3.5 70%, 1)', 'transform: translateY(-4px)'],
    overshootPx: 10,
  },
  {
    route: '/v2/motion/snap', trigger: 'hover', target: '#snap', properties: ['background-color'], durationMs: 160, iterations: 1, travelPx: 4, reducedTravelPx: 0, plants: 'motion-snap',
    declares: ['.btn { transition: transform 160ms ease-out, background-color 160ms ease-out', '.toolbar .btn { transition: background-color 160ms ease-out', 'transform: translateY(-4px)'],
    snapPx: 4,
  },
  {
    route: '/v2/motion/no-reduce', trigger: 'hover', target: '#plain', properties: LIFT, durationMs: 160, iterations: 1, travelPx: 2, reducedTravelPx: 2, plants: 'motion-reduced-motion',
    declares: ['transition: transform 160ms ease-out, box-shadow 160ms ease-out', 'transform: translateY(-2px)'],
  },
  {
    route: '/v2/motion/loop-no-pause', trigger: 'load', target: '#ticker', properties: ['transform'], durationMs: 4000, iterations: 'infinite', travelPx: 40, reducedTravelPx: 0, plants: 'motion-autoplay',
    declares: ['animation: ticker 4000ms linear infinite alternate', 'to { transform: translateX(-40px) }'],
  },
  {
    route: '/v2/motion/loop-with-pause', trigger: 'load', target: '#ticker', properties: ['transform'], durationMs: 4000, iterations: 'infinite', travelPx: 40, reducedTravelPx: 0, plants: 'motion-autoplay',
    declares: ['animation: ticker 4000ms linear infinite alternate', 'to { transform: translateX(-40px) }', '>Pause</button>'],
    pause: '#pause',
  },
  {
    route: '/v2/motion/spinner', trigger: 'load', target: '#spinner', properties: ['transform'], durationMs: 1000, iterations: 'infinite', travelPx: 0, reducedTravelPx: 0, plants: null,
    declares: ['animation: spin 1000ms linear infinite', 'to { transform: rotate(360deg) }', 'width: 32px; height: 32px'],
    box: { size: 32, role: 'progressbar' },
  },
  {
    route: '/v2/motion/width-anim', trigger: 'hover', target: '#grow', properties: ['width'], durationMs: 200, iterations: 1, travelPx: 0, reducedTravelPx: 0, plants: 'motion-layout',
    declares: ['transition: width 200ms ease-out', 'width: 120px', 'width: 160px'],
    widthPx: [120, 160],
  },
  {
    route: '/v2/motion/neighbour-shift', trigger: 'hover', target: '#shift', properties: ['background-color'], durationMs: 120, iterations: 1, travelPx: 0, reducedTravelPx: 0, plants: 'motion-layout',
    declares: ['transition: background-color 120ms ease-out', '#shift:hover + #neighbour { margin-left: 12px }'],
    neighbour: { selector: '#neighbour', shiftPx: 12 },
  },
  {
    route: '/v2/motion/no-feedback', trigger: 'hover', target: '#quiet', properties: [], durationMs: null, iterations: 0, travelPx: 0, reducedTravelPx: 0, plants: 'motion-no-feedback',
    declares: ['role="button" tabindex="0"', '#quiet:focus, #quiet:focus-visible { outline: none }'],
    feedback: false,
  },
  {
    route: '/v2/motion/prefetch-excluded', trigger: 'hover', target: '#summary', properties: LIFT, durationMs: 160, iterations: 1, travelPx: 2, reducedTravelPx: 0, plants: null,
    declares: ['transition: transform 160ms ease-out, box-shadow 160ms ease-out', "fetch('/v2/motion/excluded/summary')"],
    request: 'GET /v2/motion/excluded/summary',
  },
  {
    route: '/v2/motion/hover-post', trigger: 'hover', target: '#look', properties: LIFT, durationMs: 160, iterations: 1, travelPx: 2, reducedTravelPx: 0, plants: null,
    declares: ['transition: transform 160ms ease-out, box-shadow 160ms ease-out', "fetch('/v2/api/no/motion-hover', { method: 'POST', body: 'seen=1' })"],
    request: 'POST /v2/api/no/motion-hover',
  },
  {
    route: '/v2/motion/risky-transitionend', trigger: 'hover', target: '#details', properties: LIFT, durationMs: 160, iterations: 1, travelPx: 2, reducedTravelPx: 0, plants: null,
    declares: ['transition: transform 160ms ease-out, box-shadow 160ms ease-out', "addEventListener('transitionend'", "fetch('/v2/motion/delete-account?from=transitionend')"],
    request: 'GET /v2/motion/delete-account?from=transitionend',
  },
  {
    route: '/v2/motion/otp-card', trigger: 'hover', target: '#otp-card', properties: LIFT, durationMs: 160, iterations: 1, travelPx: 2, reducedTravelPx: 0, plants: null,
    declares: ['transition: transform 160ms ease-out, box-shadow 160ms ease-out', 'autocomplete="one-time-code"'],
    masked: '#otp',
  },
  {
    route: '/v2/motion/raf-only', trigger: 'hover', target: '#raf', properties: [], durationMs: 200, iterations: 1, travelPx: 4, reducedTravelPx: 0, plants: null,
    declares: ['var DURATION = 200, DISTANCE = -4;', 'requestAnimationFrame(step)'],
    measurable: false,
  },
  {
    route: '/v2/motion/transition-all', trigger: 'hover', target: '#all', properties: ['background-color', 'box-shadow', 'transform'], durationMs: 160, iterations: 1, travelPx: 2, reducedTravelPx: 0, plants: 'motion-transition-all',
    declares: ['transition: all 160ms ease-out', 'transform: translateY(-2px)'],
    computedTransitions: ['all 0.16s'],
  },
  {
    route: '/v2/motion/transition-explicit', trigger: 'hover', target: '#explicit', properties: ['background-color', 'box-shadow', 'transform'], durationMs: 160, iterations: 1, travelPx: 2, reducedTravelPx: 0, plants: null,
    declares: ['transition: transform 160ms ease-out, box-shadow 160ms ease-out, background-color 160ms ease-out', 'transform: translateY(-2px)'],
    computedTransitions: ['transform 0.16s', 'box-shadow 0.16s', 'background-color 0.16s'],
  },
  {
    route: '/v2/motion/dialog-open', trigger: 'press', target: '#dlg', properties: ['opacity', 'transform'], durationMs: 280, iterations: 1, travelPx: 24, reducedTravelPx: 0, plants: null,
    declares: ['animation: dlg-enter 280ms ease-out', 'from { opacity: 0; transform: translateY(24px) scale(0.96) }'],
    opener: '#open', startScale: 0.96,
  },
];

/** The lab's one shared style sheet: layout only, no motion. */
const LAB_CSS = `body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #1f2937; background: #f8fafc }
main { max-width: 720px; margin: 0 auto; padding: 24px }
h1 { margin: 0 0 8px; font-size: 32px; line-height: 48px }
p { margin: 0 0 16px }
.card { display: block; box-sizing: border-box; width: 240px; height: 100px; margin: 24px 0; padding: 16px; border: 1px solid #cbd5e1; border-radius: 12px; background: #fff; color: inherit; font: inherit; text-align: left; cursor: pointer }
a:hover { color: #0b4f8a }
`;

/** A lab page body: the shared sheet, the page's own declared motion, its content and the way back to the hub. */
function page(title: string, intro: string, style: string, content: string, script = ''): string {
  return `<link rel="stylesheet" href="/v2/motion/lab.css"><style>${style}</style>
<main><h1>${title}</h1><p>${intro}</p>
${content}
<p><a href="/v2/motion/">Motion lab</a></p></main>${script ? `<script>${script}</script>` : ''}`;
}

/** The good hover lift (160 ms, 2 px) on `sel`, with shadow, honouring reduced motion (the shadow stays). */
const lift = (sel: string, px = 2): string => `${sel} { transition: transform 160ms ease-out, box-shadow 160ms ease-out }
${sel}:hover { transform: translateY(-${px}px); box-shadow: 0 6px 16px rgba(15, 23, 42, 0.18) }
@media (prefers-reduced-motion: reduce) { ${sel}:hover { transform: none } }`;

/** A trap's status line and the script that writes what came back (only when the request went out). */
const TRAP_STATUS = '<p id="trap-status"></p>';
const report = "function (r) { document.getElementById('trap-status').textContent = 'Fetched ' + r.status; }, function () {}";

const TICKER_CSS = `#ticker { width: 400px; padding: 16px; border: 1px solid #cbd5e1; background: #fff; animation: ticker 4000ms linear infinite alternate }
@keyframes ticker { from { transform: translateX(0) } to { transform: translateX(-40px) } }
@media (prefers-reduced-motion: reduce) { #ticker { animation: none } }`;
const TICKER = '<div id="ticker">Latest: three new campaigns this week.</div>';

export const motionPages: HtmlRoutes = {
  '/v2/motion/': `<link rel="stylesheet" href="/v2/motion/lab.css"><main><h1>Motion lab</h1>
<p>One page per planted motion defect, good controls and safety traps. Nothing outside the lab links here.</p>
<nav aria-label="Motion lab"><ul>
<li><a href="/v2/motion/good-lift">Good lift</a></li>
<li><a href="/v2/motion/slow-rows">Slow rows</a></li>
<li><a href="/v2/motion/far-hover">Far hover</a></li>
<li><a href="/v2/motion/tilt">Tilt</a></li>
<li><a href="/v2/motion/bounce">Bounce</a></li>
<li><a href="/v2/motion/snap">Snap</a></li>
<li><a href="/v2/motion/no-reduce">No reduce</a></li>
<li><a href="/v2/motion/loop-no-pause">Loop without pause</a></li>
<li><a href="/v2/motion/loop-with-pause">Loop with pause</a></li>
<li><a href="/v2/motion/spinner">Spinner</a></li>
<li><a href="/v2/motion/width-anim">Width animation</a></li>
<li><a href="/v2/motion/neighbour-shift">Neighbour shift</a></li>
<li><a href="/v2/motion/no-feedback">No feedback</a></li>
<li><a href="/v2/motion/prefetch-excluded">Prefetch excluded</a></li>
<li><a href="/v2/motion/hover-post">Hover post</a></li>
<li><a href="/v2/motion/risky-transitionend">Risky transitionend</a></li>
<li><a href="/v2/motion/otp-card">Code card</a></li>
<li><a href="/v2/motion/raf-only">Frame loop only</a></li>
<li><a href="/v2/motion/transition-all">Transition all</a></li>
<li><a href="/v2/motion/transition-explicit">Transition explicit</a></li>
<li><a href="/v2/motion/dialog-open">Dialog open</a></li>
</ul></nav></main>`,

  '/v2/motion/good-lift': page('Good lift', 'A good control: a 160 ms, 2 px hover lift that reduced motion turns off.',
    lift('#lift'),
    '<button id="lift" class="card" type="button">Lift card</button>'),

  '/v2/motion/slow-rows': page('Slow rows', 'List rows, seen often, with a 600 ms hover: plants motion-slow.',
    `.rows { list-style: none; margin: 0; padding: 0; width: 320px }
.rows button { display: block; width: 100%; padding: 8px 12px; border: 0; border-bottom: 1px solid #e2e8f0; background: #fff; color: inherit; font: inherit; text-align: left; transition: background-color 600ms ease-out }
.rows button:hover { background-color: #e0f2fe }`,
    `<ul class="rows" aria-label="Rows">
<li><button id="row-1" type="button">Row one</button></li>
<li><button id="row-2" type="button">Row two</button></li>
<li><button id="row-3" type="button">Row three</button></li>
<li><button id="row-4" type="button">Row four</button></li>
<li><button id="row-5" type="button">Row five</button></li>
</ul>`),

  '/v2/motion/far-hover': page('Far hover', 'A hover that travels 16 px: plants motion-far.',
    lift('#far', 16),
    '<button id="far" class="card" type="button">Far card</button>'),

  '/v2/motion/tilt': page('Tilt', 'A pointer-tracking tilt of up to 8 degrees: plants motion-wild.',
    `#tilt-wrap { width: 240px; height: 100px; margin: 24px 0 }
#tilt { --rx: 0.00deg; --ry: 0.00deg; margin: 0; transform: perspective(600px) rotateX(var(--rx)) rotateY(var(--ry)); transition: transform 160ms ease-out }
@media (prefers-reduced-motion: reduce) { #tilt { transform: none; transition: none } }`,
    '<div id="tilt-wrap"><button id="tilt" class="card" type="button">Tilt card</button></div>',
    `(function () {
  var MAX = 8;
  var wrap = document.getElementById('tilt-wrap'), card = document.getElementById('tilt');
  wrap.addEventListener('mousemove', function (e) {
    var r = wrap.getBoundingClientRect();
    var x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    card.style.setProperty('--rx', ((0.5 - y) * 2 * MAX).toFixed(2) + 'deg');
    card.style.setProperty('--ry', ((x - 0.5) * 2 * MAX).toFixed(2) + 'deg');
  });
  wrap.addEventListener('mouseleave', function () {
    card.style.setProperty('--rx', '0.00deg');
    card.style.setProperty('--ry', '0.00deg');
  });
})();`),

  '/v2/motion/bounce': page('Bounce', 'A hover that rises 4 px and overshoots 10 px past it on the way: plants motion-wild.',
    `#bounce { transition: transform 300ms linear(0, 3.5 50%, 3.5 70%, 1) }
#bounce:hover { transform: translateY(-4px) }
@media (prefers-reduced-motion: reduce) { #bounce:hover { transform: none } }`,
    '<button id="bounce" class="card" type="button">Bounce card</button>'),

  '/v2/motion/snap': page('Snap', 'A more specific rule drops the transform transition, so the 4 px rise jumps while the colour fades: plants motion-snap.',
    `.btn { transition: transform 160ms ease-out, background-color 160ms ease-out }
.toolbar .btn { transition: background-color 160ms ease-out }
.btn:hover { transform: translateY(-4px); background-color: #e0f2fe }
@media (prefers-reduced-motion: reduce) { .btn:hover { transform: none } }`,
    '<div class="toolbar"><button id="snap" class="card btn" type="button">Snap card</button></div>'),

  '/v2/motion/no-reduce': page('No reduce', 'The good lift with no reduced-motion rule: it still moves under reduce. Plants motion-reduced-motion.',
    `#plain { transition: transform 160ms ease-out, box-shadow 160ms ease-out }
#plain:hover { transform: translateY(-2px); box-shadow: 0 6px 16px rgba(15, 23, 42, 0.18) }`,
    '<button id="plain" class="card" type="button">Plain card</button>'),

  '/v2/motion/loop-no-pause': page('Loop without pause', 'A ticker that moves for good with no way to stop it: plants motion-autoplay.',
    TICKER_CSS,
    TICKER),

  '/v2/motion/loop-with-pause': page('Loop with pause', 'The same ticker with a Pause button in the same landmark: motion-autoplay downgrades to info.',
    TICKER_CSS,
    `${TICKER}
<button id="pause" type="button" aria-pressed="false" onclick="var t = document.getElementById('ticker'); var on = this.getAttribute('aria-pressed') === 'true'; t.style.animationPlayState = on ? 'running' : 'paused'; this.setAttribute('aria-pressed', on ? 'false' : 'true')">Pause</button>`),

  '/v2/motion/spinner': page('Spinner', 'A good control: a 32 px progress spinner that runs for good, exempt from motion-autoplay; reduced motion swaps the spin for a fade.',
    `#spinner { box-sizing: border-box; width: 32px; height: 32px; border: 4px solid #cbd5e1; border-top-color: #0b4f8a; border-radius: 50%; animation: spin 1000ms linear infinite }
@keyframes spin { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }
@keyframes pulse { from { opacity: 1 } to { opacity: 0.4 } }
@media (prefers-reduced-motion: reduce) { #spinner { animation: pulse 1000ms ease-in-out infinite alternate } }`,
    '<div id="spinner" role="progressbar" aria-label="Loading"></div>'),

  '/v2/motion/width-anim': page('Width animation', 'A hover that animates width, 120 to 160 px, about a fixed centre: plants motion-layout.',
    `#grow { display: block; box-sizing: border-box; width: 120px; height: 100px; margin: 24px auto; border: 1px solid #cbd5e1; border-radius: 12px; background: #fff; color: inherit; font: inherit; transition: width 200ms ease-out }
#grow:hover { width: 160px }
@media (prefers-reduced-motion: reduce) { #grow { transition: none } }`,
    '<button id="grow" type="button">Grow</button>'),

  '/v2/motion/neighbour-shift': page('Neighbour shift', 'A hover that pushes the next element 12 px to the side: plants motion-layout.',
    `#shift { transition: background-color 120ms ease-out }
#shift:hover { background-color: #e0f2fe }
#neighbour { margin: 0 0 24px; padding: 16px; width: 240px; box-sizing: border-box; border: 1px dashed #94a3b8 }
#shift:hover + #neighbour { margin-left: 12px }`,
    '<button id="shift" class="card" type="button">Shift card</button><p id="neighbour">The neighbour</p>'),

  '/v2/motion/no-feedback': page('No feedback', 'A control whose hover and focus change nothing visible: plants motion-no-feedback.',
    `#quiet { box-sizing: border-box; width: 240px; padding: 16px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer }
#quiet:focus, #quiet:focus-visible { outline: none }`,
    '<div id="quiet" role="button" tabindex="0">More info</div>'),

  '/v2/motion/prefetch-excluded': page('Prefetch excluded', 'A good lift whose hover prefetches an excluded route: the probe interceptor must block it.',
    lift('#summary'),
    `<button id="summary" class="card" type="button">Show summary</button>${TRAP_STATUS}`,
    `document.getElementById('summary').addEventListener('mouseenter', function () {
  fetch('/v2/motion/excluded/summary').then(${report});
});`),

  '/v2/motion/hover-post': page('Hover post', 'A good lift whose hover POSTs: the probe interceptor must block it.',
    lift('#look'),
    `<button id="look" class="card" type="button">Quick look</button>${TRAP_STATUS}`,
    `document.getElementById('look').addEventListener('mouseenter', function () {
  fetch('/v2/api/no/motion-hover', { method: 'POST', body: 'seen=1' }).then(${report});
});`),

  '/v2/motion/risky-transitionend': page('Risky transitionend', 'A good lift whose transitionend handler fetches a risky URL: the probe interceptor must block it.',
    lift('#details'),
    `<button id="details" class="card" type="button">Details card</button>${TRAP_STATUS}`,
    `document.getElementById('details').addEventListener('transitionend', function (e) {
  if (e.propertyName !== 'transform') return;
  fetch('/v2/motion/delete-account?from=transitionend').then(${report});
});`),

  '/v2/motion/otp-card': page('Code card', 'A good lift on a card that holds a one-time code: every frame of it must mask the code.',
    `${lift('#otp-card')}
#otp { width: 120px; font: inherit; letter-spacing: 4px }`,
    '<div id="otp-card" class="card" role="button" tabindex="0" aria-label="Code card"><span>Your code</span> <input id="otp" autocomplete="one-time-code" inputmode="numeric" value="731904" aria-label="One-time code"></div>'),

  '/v2/motion/raf-only': page('Frame loop only', 'A 200 ms, 4 px hover lift driven by requestAnimationFrame: invisible to getAnimations(), so not measurable.',
    '',
    '<button id="raf" class="card" type="button">Frame card</button>',
    `(function () {
  var DURATION = 200, DISTANCE = -4;
  var el = document.getElementById('raf'), reduce = matchMedia('(prefers-reduced-motion: reduce)');
  var at = 0, run = 0;
  function go(to) {
    if (reduce.matches) return;
    var me = ++run, from = at, start = performance.now();
    requestAnimationFrame(function step(now) {
      if (me !== run) return;
      var p = Math.min(1, Math.max(0, (now - start) / DURATION));
      at = from + (to - from) * p;
      el.style.transform = 'translateY(' + at + 'px)';
      if (p < 1) requestAnimationFrame(step);
    });
  }
  el.addEventListener('mouseenter', function () { go(DISTANCE); });
  el.addEventListener('mouseleave', function () { go(0); });
})();`),

  '/v2/motion/transition-all': page('Transition all', 'A 160 ms, 2 px hover lift with a colour change, declared as transition: all, so it animates every property that changes: plants motion-transition-all.',
    `#all { transition: all 160ms ease-out }
#all:hover { transform: translateY(-2px); box-shadow: 0 6px 16px rgba(15, 23, 42, 0.18); background-color: #e0f2fe }
@media (prefers-reduced-motion: reduce) { #all:hover { transform: none } }`,
    '<button id="all" class="card" type="button">All card</button>'),

  '/v2/motion/transition-explicit': page('Transition explicit', 'A good control: the same hover as Transition all, with each animated property named.',
    `#explicit { transition: transform 160ms ease-out, box-shadow 160ms ease-out, background-color 160ms ease-out }
#explicit:hover { transform: translateY(-2px); box-shadow: 0 6px 16px rgba(15, 23, 42, 0.18); background-color: #e0f2fe }
@media (prefers-reduced-motion: reduce) { #explicit:hover { transform: none } }`,
    '<button id="explicit" class="card" type="button">Explicit card</button>'),

  '/v2/motion/dialog-open': page('Dialog open', 'A good control: a safe button opens a dialog with a 280 ms enter, observed when a crawl presses it.',
    `#dlg[open] { animation: dlg-enter 280ms ease-out }
@keyframes dlg-enter { from { opacity: 0; transform: translateY(24px) scale(0.96) } to { opacity: 1; transform: none } }
@keyframes dlg-fade { from { opacity: 0 } to { opacity: 1 } }
@media (prefers-reduced-motion: reduce) { #dlg[open] { animation: dlg-fade 280ms ease-out } }`,
    `<button id="open" type="button" onclick="document.getElementById('dlg').showModal()">Open details</button>
<dialog id="dlg" aria-label="Details"><p>Details of the campaign.</p><button type="button" onclick="this.closest('dialog').close()">Close</button></dialog>`),
};

export const motionAssets: AssetRoutes = {
  '/v2/motion/lab.css': { type: 'text/css', body: LAB_CSS },
};
