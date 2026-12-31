// `ariadne probe --base <url> --routes <path,path>`: the shared form of the 2026-12-30 browser,
// motion and navigation probes. Routes and the base URL come from the command line, not from code.
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { Browser, Page } from 'playwright';
import { ConfigError } from '../config.ts';
import { launchChromium } from '../crawl/browser-process.ts';
import { checkProbeUrl } from '../crawl/breakpoints.ts';

export const PROBE_USAGE = `  ariadne probe --base <url> --routes <path,path> [--out <dir>] [--click <selector>] [--widths 390,1280] [--schemes light,dark] [--motion no-preference,reduce] [--json] [--no-screenshots]
                each path is joined to --base (a path starting with / is joined to the origin); http(s) only
                records overflow, heading, theme, animations and page errors; --click samples motion after that control
                non-GET requests are aborted; screenshots (reduced motion only) go in --out unless --no-screenshots`;

const WIDTHS = [390, 1280];
const SCHEMES = ['light', 'dark'] as const;
const MOTIONS = ['no-preference', 'reduce'] as const;

export interface ProbeRow {
  route: string;
  url: string;
  width: number;
  colorScheme: string;
  reducedMotion: string;
  overflow: number | null;
  title: string | null;
  heading: string | null;
  background: string | null;
  scheme: string | null;
  focusVisible: boolean | null;
  animations: { name: string; state: string; duration: number | null; iterations: number | null }[];
  errors: string[];
  loadError: string | null;
  click: { ok: boolean; error?: string; samples: { afterWaitMs: number; animations: ProbeRow['animations'] }[] } | null;
}

export interface ProbeDeps {
  launch: () => Promise<Browser>;
  out: (s: string) => void;
  err: (s: string) => void;
}

export function probeUrl(base: string, route: string): string {
  checkProbeUrl(base);
  if (/^https?:\/\//i.test(route)) {
    checkProbeUrl(route);
    return route;
  }
  const origin = new URL(base);
  if (route.startsWith('/')) return new URL(route, origin.origin).href;
  return new URL(route, base.endsWith('/') ? base : `${base}/`).href;
}

function widthsOf(spec: string | undefined): number[] {
  if (!spec) return WIDTHS;
  const widths = spec.split(',').map((s) => Number(s.trim()));
  if (widths.length === 0 || widths.some((n) => !Number.isInteger(n) || n < 200 || n > 4000)) {
    throw new ConfigError(`Invalid --widths ${JSON.stringify(spec)}: comma-separated widths from 200 to 4000`);
  }
  return widths;
}

type Facts = Pick<ProbeRow, 'overflow' | 'title' | 'heading' | 'background' | 'scheme' | 'focusVisible' | 'animations'>;

function readFacts(page: Page): Promise<Facts> {
  return page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    title: document.title,
    heading: document.querySelector('main h1, main h2, h1, .page-title')?.textContent?.trim() ?? null,
    background: getComputedStyle(document.body).backgroundColor,
    scheme: getComputedStyle(document.documentElement).colorScheme,
    focusVisible: document.activeElement?.matches(':focus-visible') ?? false,
    animations: document.getAnimations().map((a) => {
      const named = a as Animation & { animationName?: string; transitionProperty?: string };
      const timing = a.effect?.getComputedTiming();
      return {
        name: named.animationName || named.transitionProperty || '',
        state: a.playState,
        duration: typeof timing?.duration === 'number' ? timing.duration : null,
        iterations: typeof timing?.iterations === 'number' ? timing.iterations : null,
      };
    }),
  }));
}

export async function runProbe(opts: {
  base: string;
  routes: string[];
  widths: number[];
  schemes: string[];
  motions: string[];
  click?: string;
  outDir?: string;
  screenshots: boolean;
  launch: () => Promise<Browser>;
}): Promise<ProbeRow[]> {
  if (opts.outDir) mkdirSync(opts.outDir, { recursive: true });
  const browser = await opts.launch();
  const rows: ProbeRow[] = [];
  try {
    let i = 0;
    for (const route of opts.routes) {
      const url = probeUrl(opts.base, route);
      for (const width of opts.widths) {
        for (const colorScheme of opts.schemes) {
          for (const reducedMotion of opts.motions) {
            const context = await browser.newContext({
              viewport: { width, height: 900 },
              colorScheme: colorScheme as 'light' | 'dark',
              reducedMotion: reducedMotion as 'no-preference' | 'reduce',
            });
            await context.route('**/*', (r) => (['GET', 'HEAD', 'OPTIONS'].includes(r.request().method()) ? r.continue() : r.abort()));
            const page = await context.newPage();
            const errors: string[] = [];
            page.on('pageerror', (e) => errors.push(e.message));
            const row: ProbeRow = {
              route, url, width, colorScheme, reducedMotion,
              overflow: null, title: null, heading: null, background: null, scheme: null, focusVisible: null,
              animations: [], errors, loadError: null, click: null,
            };
            try {
              await page.goto(url, { timeout: 20_000, waitUntil: 'domcontentloaded' });
              await page.waitForTimeout(400);
              Object.assign(row, await readFacts(page));
              if (opts.click) {
                row.click = { ok: false, samples: [] };
                try {
                  await page.locator(opts.click).click({ timeout: 3_000 });
                  for (const afterWaitMs of [0, 80, 350]) {
                    if (afterWaitMs) await page.waitForTimeout(afterWaitMs);
                    const facts = await readFacts(page);
                    row.click.samples.push({ afterWaitMs, animations: facts.animations });
                  }
                  row.click.ok = true;
                } catch (e) {
                  row.click.error = e instanceof Error ? e.message : String(e);
                }
              }
              if (opts.screenshots && opts.outDir && reducedMotion === 'reduce') {
                await page.screenshot({ path: `${opts.outDir}/${i}-${width}-${colorScheme}.png` });
              }
            } catch (e) {
              row.loadError = e instanceof Error ? e.message : String(e);
            }
            rows.push(row);
            await context.close();
          }
        }
      }
      i += 1;
    }
  } finally {
    await browser.close();
  }
  if (opts.outDir) writeFileSync(`${opts.outDir}/results.json`, `${JSON.stringify(rows, null, 2)}\n`);
  return rows;
}

export function probeSummary(rows: ProbeRow[]): string {
  return rows.map((r) => `${r.route} ${r.width}/${r.colorScheme}/${r.reducedMotion}:overflow=${r.overflow ?? 'na'},animations=${r.animations.length},errors=${r.errors.length}${r.loadError ? `,loadError=${r.loadError}` : ''}`).join('\n');
}

export async function probeCommand(rest: string[], deps: Partial<ProbeDeps> = {}): Promise<number> {
  const io: ProbeDeps = {
    launch: () => launchChromium({
      headless: true,
      timeout: 60_000,
      args: ['--disable-gpu'],
      ...(process.env.ARIADNE_CHROMIUM ? { executablePath: process.env.ARIADNE_CHROMIUM } : {}),
    }),
    out: (s) => process.stdout.write(s),
    err: (s) => process.stderr.write(s),
    ...deps,
  };
  let values: { base?: string; routes?: string; out?: string; click?: string; widths?: string; schemes?: string; motion?: string; json?: boolean; 'no-screenshots'?: boolean };
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        base: { type: 'string' },
        routes: { type: 'string' },
        out: { type: 'string' },
        click: { type: 'string' },
        widths: { type: 'string' },
        schemes: { type: 'string' },
        motion: { type: 'string' },
        json: { type: 'boolean' },
        'no-screenshots': { type: 'boolean' },
      },
    }));
  } catch (e) {
    io.err(`${(e as Error).message}\nUsage:\n${PROBE_USAGE}\n`);
    return 2;
  }
  if (!values.base || !values.routes) {
    io.err(`Usage:\n${PROBE_USAGE}\n`);
    return 2;
  }
  const routes = values.routes.split(',').map((s) => s.trim()).filter(Boolean);
  if (routes.length === 0) {
    io.err(`Usage:\n${PROBE_USAGE}\n`);
    return 2;
  }
  let widths: number[];
  let schemes: string[];
  let motions: string[];
  try {
    checkProbeUrl(values.base);
    widths = widthsOf(values.widths);
    schemes = (values.schemes ?? SCHEMES.join(',')).split(',').map((s) => s.trim());
    motions = (values.motion ?? MOTIONS.join(',')).split(',').map((s) => s.trim());
    if (schemes.some((s) => s !== 'light' && s !== 'dark')) throw new ConfigError(`Invalid --schemes ${JSON.stringify(values.schemes)}`);
    if (motions.some((s) => s !== 'no-preference' && s !== 'reduce')) throw new ConfigError(`Invalid --motion ${JSON.stringify(values.motion)}`);
    for (const route of routes) probeUrl(values.base, route);
  } catch (e) {
    io.err(`${(e as Error).message}\n`);
    return 2;
  }
  const rows = await runProbe({
    base: values.base,
    routes,
    widths,
    schemes,
    motions,
    click: values.click,
    outDir: values.out,
    screenshots: !values['no-screenshots'],
    launch: io.launch,
  });
  const summary = `${probeSummary(rows)}\n`;
  if (values.json) io.out(`${JSON.stringify(rows, null, 2)}\n`);
  else io.out(summary);
  if (values.json) io.err(summary);
  return rows.some((r) => r.loadError) ? 1 : 0;
}
