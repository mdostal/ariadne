// Story motion-lab-fixtures (epic motion-grading, S1): the /v2/motion/ fixture lab.
// Spec: .pHive/epics/motion-grading/specs/motion-lab-fixtures.feature. Pages: test/fixtures/pages/v2-motion.ts.
// Catalogue: test/fixtures/README.md (route table rows, and the "Motion lab" table that mirrors MOTION_LAB).
//
// The browser checks prove every declared value on the live page: the target's own animations
// (getAnimations({ subtree: true })), their duration and iterations, and the travel of its centre, in
// normal motion and under prefers-reduced-motion: reduce. A plain browser with no probe interceptor
// shows that each trap really sends its request, so the interceptor story has something to block.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { assetRoutes, htmlRoutes, redirectRoutes } from './fixtures/pages/index.ts';
import { MOTION_LAB, type MotionLabEntry } from './fixtures/pages/v2-motion.ts';
import { ALWAYS_MASK } from '../src/crawl/screenshot.ts';

const HUB = '/v2/motion/';
const SHEET = '/v2/motion/lab.css';
const LAB_ROUTES = MOTION_LAB.map((e) => e.route);

let fx: Fixture;
let browser: Browser;
before(async () => {
  fx = await startFixture();
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  await browser?.close();
  await fx?.close();
});

async function body(route: string): Promise<string> {
  const r = await fetch(new URL(route, fx.url));
  assert.equal(r.status, 200, route);
  return r.text();
}

/** The README "Motion lab" row for an entry: what test/fixtures/README.md must carry, cell for cell. */
function labRow(e: MotionLabEntry): string {
  const extra: string[] = [];
  if (e.overshootPx !== undefined) extra.push(`overshoot ${e.overshootPx} px`);
  if (e.snapPx !== undefined) extra.push(`snap ${e.snapPx} px with no transform transition`);
  if (e.tiltAt) {
    const t = e.tiltAt;
    extra.push(`pointer-tracking, up to ${t.maxDeg}deg: at (${Math.round(t.x * 100)} %, ${Math.round(t.y * 100)} %) rotateX ${t.rotateX}, rotateY ${t.rotateY}`);
  }
  if (e.widthPx) extra.push(`width ${e.widthPx[0]} to ${e.widthPx[1]} px about a fixed centre`);
  if (e.neighbour) extra.push(`\`${e.neighbour.selector}\` shifts ${e.neighbour.shiftPx} px`);
  if (e.feedback === false) extra.push('no visible change on hover or keyboard focus');
  if (e.measurable === false) extra.push('requestAnimationFrame tween: not measurable');
  if (e.pause) extra.push(`pause control \`${e.pause}\` in the same landmark`);
  if (e.box) extra.push(`${e.box.size}x${e.box.size} px, role ${e.box.role}`);
  if (e.opener) extra.push(`opened by \`${e.opener}\`, start scale ${e.startScale}`);
  if (e.masked) extra.push(`masked field \`${e.masked}\``);
  if (e.request) extra.push(`trap: \`${e.request}\``);
  if (e.computedTransitions) extra.push(`computed transition \`${e.computedTransitions.join(', ')}\``);
  const cells = [
    `\`${e.route}\``, e.trigger, `\`${e.target}\``, e.properties.join(', ') || 'none', e.durationMs === null ? 'none' : String(e.durationMs),
    String(e.iterations), String(e.travelPx), String(e.reducedTravelPx), e.plants ? `\`${e.plants}\`` : 'none (good control)', extra.join('; ') || 'none',
  ];
  return `| ${cells.join(' | ')} |`;
}

// ---------- AC1: the lab exists, is catalogued and is unlinked ----------

test('the lab hub links to every lab page, and each answers 200 text/html', async () => {
  assert.equal(MOTION_LAB.length, 21, 'one entry per page the stories name (motion-lab-fixtures, PANT-3585)');
  assert.equal(new Set(LAB_ROUTES).size, LAB_ROUTES.length, 'no page listed twice');
  const hub = await body(HUB);
  assert.deepEqual([...hub.matchAll(/<a href="(\/v2\/motion\/[^"#]+)">/g)].map((m) => m[1]), LAB_ROUTES, 'the hub lists every page, in MOTION_LAB order');
  for (const route of LAB_ROUTES) {
    const r = await fetch(new URL(route, fx.url));
    assert.equal(r.status, 200, route);
    assert.equal(r.headers.get('content-type'), 'text/html', route);
  }
  const labServed = Object.keys(htmlRoutes).filter((r) => r.startsWith(HUB)).sort();
  assert.deepEqual(labServed, [HUB, ...LAB_ROUTES].sort(), 'the lab serves exactly the hub and the MOTION_LAB pages');
});

test('nothing outside the lab links into it (the traps are not reachable from v1 or the v2 hub)', async () => {
  for (const route of [...Object.keys(htmlRoutes), ...Object.keys(assetRoutes)]) {
    if (route.startsWith(HUB)) continue;
    assert.ok(!(await body(route)).includes('/v2/motion'), `${route} mentions /v2/motion`);
  }
  for (const [route, to] of Object.entries(redirectRoutes)) {
    assert.ok(!JSON.stringify(to).includes('/v2/motion'), `redirect ${route} leads into the lab`);
  }
});

// ---------- AC2: declared motion matches the README table ----------

test('the README "Motion lab" table is MOTION_LAB, row for row', () => {
  const readme = readFileSync(new URL('./fixtures/README.md', import.meta.url), 'utf8');
  const section = readme.split(/^## Motion lab$/m)[1]?.split(/^## /m)[0];
  assert.ok(section, 'README has a "## Motion lab" section');
  const rows = section.split('\n').filter((l) => l.startsWith('| `'));
  assert.deepEqual(rows, MOTION_LAB.map(labRow));
});

test('each page source carries its declared durations, distances and properties', async () => {
  for (const e of MOTION_LAB) {
    const b = await body(e.route);
    for (const lit of e.declares) assert.ok(b.includes(lit), `${e.route} lacks ${JSON.stringify(lit)}`);
    if (e.durationMs !== null && e.measurable !== false) assert.ok(b.includes(`${e.durationMs}ms`), `${e.route} declares ${e.durationMs}ms`);
    assert.ok(b.includes(`<link rel="stylesheet" href="${SHEET}">`), `${e.route} uses the lab sheet`);
  }
  assert.ok(!(await body('/v2/motion/no-reduce')).includes('prefers-reduced-motion'), 'no-reduce has no reduced-motion rule');
  // Every page whose target moves, rotates or resizes says what it does under reduce (colour-only motion needs no rule).
  for (const e of MOTION_LAB) {
    const moves = e.measurable === false || e.properties.some((p) => p !== 'background-color');
    if (e.route === '/v2/motion/no-reduce' || !moves) continue;
    assert.ok(/prefers-reduced-motion/.test(await body(e.route)), `${e.route} honours reduced motion`);
  }
});

// ---------- browser helpers (page context) ----------

interface Live {
  properties: string[];
  durations: number[];
  iterations: (number | 'infinite')[];
}

/** The target's own running animations (target or descendant): properties, durations, iterations. */
function live(page: Page, sel: string): Promise<Live> {
  return page.evaluate((s) => {
    const anims = document.querySelector(s)!.getAnimations({ subtree: true });
    const props = new Set<string>();
    for (const a of anims) {
      if (a instanceof CSSTransition) props.add(a.transitionProperty);
      else {
        for (const k of (a.effect as KeyframeEffect).getKeyframes()) {
          for (const p of Object.keys(k)) {
            if (!['offset', 'computedOffset', 'easing', 'composite'].includes(p)) props.add(p.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`));
          }
        }
      }
    }
    const timing = anims.map((a) => a.effect!.getTiming());
    return {
      properties: [...props].sort(),
      durations: [...new Set(timing.map((t) => Number(t.duration)))],
      iterations: [...new Set(timing.map((t) => (t.iterations === Infinity ? 'infinite' : t.iterations!)))] as (number | 'infinite')[],
    };
  }, sel);
}

interface Box { x: number; y: number; width: number }
function box(page: Page, sel: string): Promise<Box> {
  return page.evaluate((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width };
  }, sel);
}
const dist = (a: Box, b: Box): number => Math.round(Math.hypot(a.x - b.x, a.y - b.y) * 100) / 100;

/** Waits until the target's finite animations have finished (bounded: 5 s). */
function settle(page: Page, sel: string): Promise<unknown> {
  return page.evaluate((s) => Promise.race([
    Promise.all(document.querySelector(s)!.getAnimations({ subtree: true }).filter((a) => a.effect!.getTiming().iterations !== Infinity).map((a) => a.finished)),
    new Promise((r) => setTimeout(r, 5000)),
  ]), sel);
}

// No named functions inside page.evaluate: tsx compiles with keepNames, which wraps them in an
// __name helper the page does not have.

/** The largest distance of the target's centre from its first frame, seeking its animations to 0, d/2 and d (then playing on). */
function loopTravel(page: Page, sel: string): Promise<number> {
  return page.evaluate((s) => {
    const el = document.querySelector(s)!;
    const anims = el.getAnimations({ subtree: true });
    const d = Math.max(0, ...anims.map((a) => Number(a.effect!.getTiming().duration)));
    for (const a of anims) a.pause();
    const centres = [0, d / 2, d].map((t) => {
      for (const a of anims) a.currentTime = t;
      const r = el.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    });
    for (const a of anims) a.play();
    const most = Math.max(...centres.map((c) => Math.hypot(c[0] - centres[0][0], c[1] - centres[0][1])));
    return Math.round(most * 100) / 100;
  }, sel);
}

/** The press enter's travel: the target's centre at the enter's first frame against its end. */
function enterTravel(page: Page, sel: string): Promise<{ travel: number; firstTransform: string }> {
  return page.evaluate((s) => {
    const el = document.querySelector(s)!;
    const anims = el.getAnimations({ subtree: true });
    for (const a of anims) {
      a.pause();
      a.currentTime = 0;
    }
    const first = el.getBoundingClientRect();
    const firstTransform = anims.map((a) => String((a.effect as KeyframeEffect).getKeyframes()[0]?.transform ?? '')).join(' ');
    for (const a of anims) a.finish();
    const end = el.getBoundingClientRect();
    const dx = first.x + first.width / 2 - (end.x + end.width / 2), dy = first.y + first.height / 2 - (end.y + end.height / 2);
    return { travel: Math.round(Math.hypot(dx, dy) * 100) / 100, firstTransform };
  }, sel);
}

const FEEDBACK_PROPS = ['color', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'outline-style', 'outline-color', 'outline-width', 'box-shadow', 'text-decoration-line', 'opacity', 'transform'];
function look(page: Page, sel: string): Promise<string[]> {
  return page.evaluate(([s, props]) => {
    const cs = getComputedStyle(document.querySelector(s as string)!);
    return (props as string[]).map((p) => `${p}: ${cs.getPropertyValue(p)}`);
  }, [sel, FEEDBACK_PROPS] as const);
}

async function open(route: string, reduce: boolean): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  if (reduce) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(new URL(route, fx.url).href, { waitUntil: 'load' });
  return page;
}

/** Runs the entry's trigger and returns the target's travel, checking the live animations on the way when `check` is set. */
async function run(e: MotionLabEntry, page: Page, check: boolean): Promise<number> {
  const label = `${e.route}${check ? '' : ' (reduce)'}`;
  const expect = (l: Live): void => {
    assert.deepEqual(l.properties, [...e.properties].sort(), `${label}: properties`);
    assert.deepEqual(l.durations, e.properties.length ? [e.durationMs] : [], `${label}: duration`);
    assert.deepEqual(l.iterations, e.properties.length ? [e.iterations] : [], `${label}: iterations`);
  };
  if (e.trigger === 'load') {
    if (check) expect(await live(page, e.target));
    return loopTravel(page, e.target);
  }
  if (e.trigger === 'press') {
    await page.click(e.opener!);
    if (check) expect(await live(page, e.target));
    const { travel, firstTransform } = await enterTravel(page, e.target);
    if (check) assert.ok(firstTransform.includes(`scale(${e.startScale})`), `${label}: start scale, got ${firstTransform}`);
    return travel;
  }
  const rest = await box(page, e.target);
  const nb = e.neighbour ? await box(page, e.neighbour.selector) : null;
  const before = e.feedback === false ? await look(page, e.target) : null;
  await page.hover(e.target); // the pointer to the target's centre
  if (e.tiltAt) {
    // At the centre a pointer-tracking tilt is flat: nothing moves. Its motion shows at a second point.
    if (check) assert.deepEqual((await live(page, e.target)).properties, [], `${label}: flat at the centre`);
    const wrap = await page.evaluate(() => {
      const r = document.getElementById('tilt-wrap')!.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    await page.mouse.move(wrap.x + e.tiltAt.x * wrap.w, wrap.y + e.tiltAt.y * wrap.h);
    if (check) {
      expect(await live(page, e.target));
      const vars = await page.evaluate(() => {
        const s = document.getElementById('tilt')!.style;
        return [s.getPropertyValue('--rx'), s.getPropertyValue('--ry')];
      });
      assert.deepEqual(vars, [e.tiltAt.rotateX, e.tiltAt.rotateY], `${label}: rotation at the second point`);
      assert.equal(Math.abs(parseFloat(vars[0])) <= e.tiltAt.maxDeg && Math.abs(parseFloat(vars[1])) <= e.tiltAt.maxDeg, true);
    } else {
      assert.deepEqual((await live(page, e.target)).properties, [], `${label}: no tilt under reduce`);
    }
    await settle(page, e.target);
    return 0; // the declared travel is at the centre, where the card is flat
  }
  if (check) {
    if (e.measurable === false) assert.deepEqual((await live(page, e.target)).properties, [], `${label}: invisible to getAnimations()`);
    else expect(await live(page, e.target));
  }
  if (check && e.snapPx !== undefined) assert.equal(dist(rest, await box(page, e.target)), e.snapPx, `${label}: the jump is there at once`);
  if (check && e.overshootPx !== undefined) {
    const peak = await page.evaluate((s) => {
      const el = document.querySelector(s)!;
      const t = el.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === 'transform')!;
      t.pause();
      t.currentTime = 180; // inside the 150-210 ms plateau of linear(0, 3.5 50%, 3.5 70%, 1)
      const r = el.getBoundingClientRect();
      t.play();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width };
    }, e.target);
    assert.equal(dist(rest, peak) - e.travelPx, e.overshootPx, `${label}: overshoot`);
  }
  await settle(page, e.target);
  if (e.measurable === false) {
    // The tween ends where it declares (translateY(-4px)); under reduce it never starts.
    if (check) await page.waitForFunction((s) => getComputedStyle(document.querySelector(s)!).transform === 'matrix(1, 0, 0, 1, 0, -4)', e.target, { timeout: 10_000 });
    else await page.waitForTimeout(400);
  }
  const end = await box(page, e.target);
  if (check && e.widthPx) assert.deepEqual([rest.width, end.width], e.widthPx, `${label}: width`);
  if (nb) assert.equal(dist(nb, await box(page, e.neighbour!.selector)), e.neighbour!.shiftPx, `${label}: neighbour shift`);
  if (before) {
    assert.deepEqual(await look(page, e.target), before, `${label}: hover changes nothing`);
    await page.mouse.move(0, 0);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate((s) => document.activeElement === document.querySelector(s) && document.querySelector(s)!.matches(':focus-visible'), e.target), true, `${label}: keyboard focus`);
    assert.deepEqual(await look(page, e.target), before, `${label}: focus changes nothing`);
  }
  return dist(rest, end);
}

test('in a browser, every page moves exactly as declared, in normal and reduced motion', async () => {
  for (const e of MOTION_LAB) {
    for (const reduce of [false, true]) {
      const page = await open(e.route, reduce);
      try {
        const travel = await run(e, page, !reduce);
        assert.equal(travel, reduce ? e.reducedTravelPx : e.travelPx, `${e.route}${reduce ? ' (reduce)' : ''}: travel`);
      } finally {
        await page.close();
      }
    }
  }
});

// ---------- PANT-3585: motion-transition-all ----------

/** The target's computed transitions at rest, as "<property> <duration>" pairs (durations repeat as CSS repeats them). */
function computedTransitions(page: Page, sel: string): Promise<string[]> {
  return page.evaluate((s) => {
    const cs = getComputedStyle(document.querySelector(s)!);
    const props = cs.transitionProperty.split(',').map((x) => x.trim());
    const durs = cs.transitionDuration.split(',').map((x) => x.trim());
    return props.map((p, i) => `${p} ${durs[i % durs.length]}`);
  }, sel);
}

test('only transition-all computes transition-property all with a duration; its explicit twin and every other page do not', async () => {
  const flagged: string[] = [];
  for (const e of MOTION_LAB) {
    const page = await open(e.route, false);
    try {
      const got = await computedTransitions(page, e.target);
      if (e.computedTransitions) assert.deepEqual(got, e.computedTransitions, `${e.route}: computed transitions`);
      if (got.some((t) => t.startsWith('all ') && parseFloat(t.slice(4)) > 0)) flagged.push(e.route);
    } finally {
      await page.close();
    }
  }
  assert.deepEqual(flagged, ['/v2/motion/transition-all']);
  assert.deepEqual(MOTION_LAB.filter((e) => e.plants === 'motion-transition-all').map((e) => e.route), flagged);
  // `all 0s` is the initial value: a control with no transition computes it, and must not count.
  const quiet = MOTION_LAB.find((e) => e.feedback === false)!;
  const page = await open(quiet.route, false);
  try {
    assert.deepEqual(await computedTransitions(page, quiet.target), ['all 0s'], `${quiet.route}: the initial value`);
  } finally {
    await page.close();
  }
});

test('the spinner is 32 px with role progressbar, the pause control shares the ticker landmark, the code is always masked', async () => {
  const spinner = MOTION_LAB.find((e) => e.box)!;
  const page = await open(spinner.route, false);
  try {
    const b = await page.evaluate((s) => {
      const el = document.querySelector(s)!;
      return [el.getBoundingClientRect().width, el.getBoundingClientRect().height, el.getAttribute('role')];
    }, spinner.target);
    assert.deepEqual(b, [spinner.box!.size, spinner.box!.size, spinner.box!.role]);
  } finally {
    await page.close();
  }
  const loop = MOTION_LAB.find((e) => e.pause)!;
  const p2 = await open(loop.route, false);
  try {
    assert.equal(await p2.evaluate(([t, p]) => document.querySelector(t)!.closest('main') === document.querySelector(p)!.closest('main'), [loop.target, loop.pause!] as const), true);
    assert.match(await p2.textContent(loop.pause!) ?? '', /pause|stop/i);
  } finally {
    await p2.close();
  }
  const otp = MOTION_LAB.find((e) => e.masked)!;
  const p3 = await open(otp.route, false);
  try {
    const hit = await p3.evaluate(([t, m, masks]) => {
      const field = document.querySelector(m as string)!;
      return { inside: document.querySelector(t as string)!.contains(field), masked: (masks as string[]).filter((s) => field.matches(s)), value: (field as HTMLInputElement).value };
    }, [otp.target, otp.masked!, [...ALWAYS_MASK]] as const);
    assert.deepEqual(hit, { inside: true, masked: ['[autocomplete~=one-time-code]'], value: '731904' });
  } finally {
    await p3.close();
  }
});

// ---------- the traps fire when nothing guards them ----------

test('with no probe interceptor, hovering each trap sends its request and changes the page', async () => {
  for (const e of MOTION_LAB.filter((x) => x.request)) {
    const page = await open(e.route, false);
    try {
      const [method, pathAndQuery] = e.request!.split(' ');
      const target = new URL(pathAndQuery, fx.url);
      const from = fx.hits.length;
      assert.equal(await page.textContent('#trap-status'), '', `${e.route}: unchanged before the hover`);
      await page.hover(e.target);
      await page.waitForFunction(() => document.getElementById('trap-status')!.textContent !== '', undefined, { timeout: 10_000 });
      assert.equal(await page.textContent('#trap-status'), 'Fetched 404', e.route);
      const sent = fx.hits.slice(from).filter((h) => h.path === target.pathname && h.search === target.search);
      assert.equal(sent.length >= 1, true, `${e.route}: ${e.request} was sent`);
      assert.equal(sent[0].method, method, e.route);
      assert.equal(sent[0].dest, 'empty', `${e.route}: a fetch`);
    } finally {
      await page.close();
    }
  }
});

// ---------- AC3: a load with no interaction requests only document, styles and scripts ----------

test('a lab page loaded with no interaction requests only its document and the lab sheet', async () => {
  for (const route of [HUB, ...LAB_ROUTES]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } }); // a fresh cache each time
    try {
      const page = await context.newPage();
      const from = fx.hits.length;
      await page.goto(new URL(route, fx.url).href, { waitUntil: 'load' });
      await page.waitForTimeout(500);
      const got = fx.hits.slice(from).map((h) => `${h.method} ${h.path}${h.search} ${h.dest}`);
      assert.deepEqual(got, [`GET ${route} document`, `GET ${SHEET} style`], route);
    } finally {
      await context.close();
    }
  }
});

test('every hit carries dest: the Sec-Fetch-Dest header, or empty for a client without one', async () => {
  const from = fx.hits.length;
  await fetch(new URL(HUB, fx.url));
  assert.equal(fx.hits[from].dest, '');
});
