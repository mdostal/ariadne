// Measures one page of `ariadne pages` in a real browser: contrast (axe, plus the pixels behind text
// axe can't decide) and motion (what moves on load, on scroll and after a click, what never ends, and
// what is left with reduced motion). Read-only: any request but GET, HEAD and OPTIONS is aborted.
import type { Browser, BrowserContext, Page } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { boundedStep, PAGE_STEP_TIMEOUT_MS } from '../crawl/browser-process.ts';
import { decodePng, type Rgba } from '../ui-laws.ts';
import { COLLECTOR_SCRIPT, DECLARED_SCRIPT } from './collector.ts';
import type { PageSpec, SiteSpec } from './config.ts';

export type Scheme = 'light' | 'dark';
export type MotionPreference = 'no-preference' | 'reduce';

/** How long a page is watched after it loads, and the last part of it that shows endless script motion. */
export const WATCH_MS = 1500;
export const LOOP_WINDOW_MS = 1000;

export interface Moving {
  phase: 'load' | 'scroll' | 'click';
  kind: 'animation' | 'transition' | 'script';
  name: string;
  duration: number;
  delay: number;
  /** When it ends, from its own start, in ms. Null when it never does. */
  end: number | null;
  endless: boolean;
  /** False when only colour or opacity changes. */
  moves: boolean;
  props: string[];
  on: string;
  count: number;
}

export interface Declared {
  longest: { ms: number; property: string; on: string } | null;
  moving: { ms: number; property: string; on: string } | null;
  smoothScroll: boolean;
  background: string;
}

export interface MotionFacts {
  seen: Moving[];
  /** Script motion in the last second watched: animation frames asked for and style writes made. */
  frames: number;
  styleWrites: number;
  canvas: boolean;
  layoutShift: number;
  declared: Declared;
}

export interface TextFinding {
  on: string;
  text: string;
  fg: string | null;
  bg: string | null;
  ratio: number | null;
  required: number;
}

export interface ContrastFacts {
  failures: TextFinding[];
  /** Text axe could not decide whose worst pixels pass, or fail, or that could not be read. */
  undecidedPass: number;
  undecidedFail: TextFinding[];
  undecidedOpen: TextFinding[];
  checked: number;
}

export interface PageRow {
  site: string;
  page: string;
  path: string;
  width: number;
  scheme: Scheme;
  motionPreference: MotionPreference;
  overflow: number;
  title: string;
  errors: string[];
  loadError: string | null;
  motion: MotionFacts | null;
  contrast: ContrastFacts | null;
}

const bounded = <T>(p: Promise<T>, what: string, ms = PAGE_STEP_TIMEOUT_MS): Promise<T> => boundedStep(what, () => p, ms);

const lin = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const lum = (r: number, g: number, b: number): number => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/**
 * The contrast of a text colour against the pixels behind its letters. The two pictures are the page with
 * and without its text: only where they differ is there a letter, so a neighbour's border, an underline
 * that stays, or a button over the box doesn't count. The 2nd percentile, so one stray pixel doesn't
 * decide. Null when no letter shows in the box.
 */
export function worstRatio(bare: Rgba, withText: Rgba, box: { x: number; y: number; w: number; h: number }, fg: [number, number, number, number]): number | null {
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(bare.width, withText.width, Math.ceil(box.x + box.w)), y1 = Math.min(bare.height, withText.height, Math.ceil(box.y + box.h));
  const out: number[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * bare.width + x) * 4, j = (y * withText.width + x) * 4;
      const [r, g, b] = [bare.data[i], bare.data[i + 1], bare.data[i + 2]];
      if (Math.abs(r - withText.data[j]) + Math.abs(g - withText.data[j + 1]) + Math.abs(b - withText.data[j + 2]) < 3) continue;
      const a = fg[3];
      const f = lum(fg[0] * a + r * (1 - a), fg[1] * a + g * (1 - a), fg[2] * a + b * (1 - a));
      const k = lum(r, g, b);
      out.push((Math.max(f, k) + 0.05) / (Math.min(f, k) + 0.05));
    }
  }
  if (out.length === 0) return null;
  out.sort((p, q) => p - q);
  return Math.round(out[Math.floor(out.length * 0.02)] * 100) / 100;
}

/** Text boxes and colour of one element, read before its text is hidden. */
const TEXT_FACTS = (selector: string) => {
  let el: Element | null = null;
  try { el = document.querySelector(selector); } catch { /* a selector axe wrote for a frame or shadow root */ }
  if (!el) return null;
  const c = getComputedStyle(el);
  const svg = el instanceof SVGElement;
  const boxes: { x: number; y: number; w: number; h: number }[] = [];
  let text = '';
  for (const n of el.childNodes) {
    if (n.nodeType !== 3 || !n.textContent?.trim()) continue;
    text += n.textContent;
    const r = document.createRange();
    r.selectNodeContents(n);
    for (const b of r.getClientRects()) if (b.width > 0 && b.height > 0) boxes.push({ x: b.x + scrollX, y: b.y + scrollY, w: b.width, h: b.height });
  }
  let opacity = 1;
  for (let p: Element | null = el; p; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity);
  // Any CSS colour (oklch, color-mix) becomes sRGB bytes by drawing it.
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const g = cv.getContext('2d')!;
  g.fillStyle = svg ? c.fill : c.webkitTextFillColor || c.color;
  g.fillRect(0, 0, 1, 1);
  const d = g.getImageData(0, 0, 1, 1).data;
  const px = parseFloat(c.fontSize);
  const large = px >= 24 || (px >= 18.66 && Number(c.fontWeight) >= 700);
  return { boxes, text: text.trim().slice(0, 60), fg: [d[0], d[1], d[2], (d[3] / 255) * opacity] as [number, number, number, number], gradientText: c.backgroundClip === 'text' || c.webkitBackgroundClip === 'text', required: large ? 3 : 4.5 };
};

/** A constructed style sheet: a page whose content policy refuses `<style>` elements still takes it. */
const ADD_STYLE = (css: string) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
};
const FREEZE = '*,*::before,*::after{transition:none!important;animation-play-state:paused!important;caret-color:transparent!important}';
const HIDE_TEXT = '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}svg text,svg tspan{fill:transparent!important;stroke:none!important}';

async function measureContrast(page: Page): Promise<ContrastFacts> {
  const r = await bounded(new AxeBuilder({ page }).withRules(['color-contrast']).setLegacyMode(true).analyze(), 'the contrast audit');
  const shape = (n: (typeof r.violations)[number]['nodes'][number]): TextFinding => {
    const d = (n.any[0]?.data ?? {}) as { fgColor?: string; bgColor?: string; contrastRatio?: number; expectedContrastRatio?: string };
    return { on: n.target.map(String).join(' >> '), text: n.html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60), fg: d.fgColor ?? null, bg: d.bgColor ?? null, ratio: d.contrastRatio || null, required: parseFloat(d.expectedContrastRatio ?? '4.5') };
  };
  const failures = r.violations.flatMap((v) => v.nodes.map(shape));
  const undecided = r.incomplete.flatMap((v) => v.nodes);
  const out: ContrastFacts = { failures, undecidedPass: 0, undecidedFail: [], undecidedOpen: [], checked: failures.length + undecided.length + r.passes.reduce((n, v) => n + v.nodes.length, 0) };
  if (undecided.length === 0) return out;
  const facts = [];
  for (const n of undecided) facts.push({ row: shape(n), f: n.target.length === 1 ? await bounded(page.evaluate(TEXT_FACTS, String(n.target[0])), 'reading a text box') : null });
  const shot = async (what: string): Promise<Rgba> => decodePng(await bounded(page.screenshot({ fullPage: true, type: 'png', timeout: 30_000 }), what));
  await bounded(page.evaluate(ADD_STYLE, FREEZE), 'holding the page still');
  const withText = await shot('the picture with text');
  await bounded(page.evaluate(ADD_STYLE, HIDE_TEXT), 'hiding the text');
  const bare = await shot('the picture behind the text');
  for (const { row, f } of facts) {
    const ratios = f && !f.gradientText && f.fg[3] > 0 ? f.boxes.map((b) => worstRatio(bare, withText, b, f.fg)).filter((x) => x !== null) : [];
    if (f) Object.assign(row, { required: f.required, text: f.text || row.text });
    if (ratios.length === 0) {
      out.undecidedOpen.push(row);
      continue;
    }
    row.ratio = Math.min(...ratios);
    if (row.ratio >= row.required) out.undecidedPass++;
    else out.undecidedFail.push(row);
  }
  return out;
}

const setPhase = (page: Page, phase: string): Promise<void> =>
  bounded(page.evaluate((p) => { (window as unknown as { __ariadnePages: { phase: string } }).__ariadnePages.phase = p; }, phase), 'marking the phase');

const counters = (page: Page): Promise<{ frames: number; styleWrites: number }> =>
  bounded(page.evaluate(() => {
    const s = (window as unknown as { __ariadnePages: { frames: number; styleWrites: number } }).__ariadnePages;
    return { frames: s.frames, styleWrites: s.styleWrites };
  }), 'reading the motion counters');

/** Down the page a screen at a time and back up, so parts revealed on scroll are on the page. */
async function scrollThrough(page: Page): Promise<void> {
  const screens = await bounded(page.evaluate(() => Math.ceil(document.documentElement.scrollHeight / innerHeight)), 'reading the page height');
  for (let i = 1; i <= Math.min(screens, 40); i++) {
    await bounded(page.evaluate((n) => window.scrollTo({ top: n * innerHeight, behavior: 'instant' }), i), 'scrolling');
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(250);
  await bounded(page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })), 'scrolling back');
}

async function measureMotion(page: Page): Promise<MotionFacts> {
  const before = await counters(page);
  await page.waitForTimeout(LOOP_WINDOW_MS);
  const after = await counters(page);
  const rest = await bounded(page.evaluate(() => {
    const s = (window as unknown as { __ariadnePages: { shift: number; seen: Map<string, unknown> } }).__ariadnePages;
    return { seen: [...s.seen.values()], shift: s.shift, canvas: [...document.querySelectorAll('canvas')].some((c) => c.getClientRects().length > 0) };
  }), 'reading the motion seen');
  return {
    seen: rest.seen as Moving[],
    frames: after.frames - before.frames,
    styleWrites: after.styleWrites - before.styleWrites,
    canvas: rest.canvas,
    layoutShift: Math.round(rest.shift * 1000) / 1000,
    declared: (await bounded(page.evaluate(DECLARED_SCRIPT), 'reading the declared motion')) as Declared,
  };
}

export async function measurePage(browser: Browser, site: SiteSpec, base: string, spec: PageSpec, at: { width: number; scheme: Scheme; motionPreference: MotionPreference }): Promise<PageRow> {
  const row: PageRow = { site: site.name, page: spec.name, path: spec.path, ...at, overflow: 0, title: '', errors: [], loadError: null, motion: null, contrast: null };
  let context: BrowserContext | null = null;
  try {
    context = await bounded(browser.newContext({ viewport: { width: at.width, height: at.width < 600 ? 844 : 900 }, colorScheme: at.scheme, reducedMotion: at.motionPreference }), 'opening a page');
    await bounded(context.route('**/*', (r) => (['GET', 'HEAD', 'OPTIONS'].includes(r.request().method()) ? r.continue() : r.abort())), 'setting the request rule');
    const storage = Object.entries(site.storage).map(([k, v]) => [k, v.replaceAll('{scheme}', at.scheme)]);
    await bounded(context.addInitScript(`try { for (const [k, v] of ${JSON.stringify(storage)}) localStorage.setItem(k, v); } catch (_) {}`), 'setting the theme');
    await bounded(context.addInitScript(COLLECTOR_SCRIPT), 'adding the motion watch');
    const page = await bounded(context.newPage(), 'opening a page');
    page.on('pageerror', (e) => row.errors.push(e.message.slice(0, 200)));
    const res = await page.goto(new URL(spec.path, base).href, { timeout: 45_000, waitUntil: 'load' });
    if (res && res.status() >= 400 && !/404/.test(spec.path)) throw new Error(`HTTP ${res.status()}`);
    if (spec.waitFor) await page.locator(spec.waitFor).first().waitFor({ state: 'visible', timeout: 20_000 });
    await page.waitForTimeout(at.motionPreference === 'reduce' ? 700 : WATCH_MS);
    if (spec.click.length) await setPhase(page, 'click');
    for (const sel of spec.click) {
      await page.locator(sel).first().click({ timeout: 10_000 });
      await page.waitForTimeout(600);
    }
    if (spec.click.length === 0) {
      await setPhase(page, 'scroll');
      await scrollThrough(page);
    }
    row.motion = await measureMotion(page);
    Object.assign(row, await bounded(page.evaluate(() => ({ overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth), title: document.title })), 'reading the page'));
    if (at.motionPreference === 'reduce') row.contrast = await measureContrast(page);
  } catch (e) {
    row.loadError = (e as Error).message.split('\n')[0].slice(0, 300);
  } finally {
    if (context) await bounded(context.close(), 'closing the page', 30_000).catch(() => undefined);
  }
  return row;
}
