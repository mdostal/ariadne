// Contrast pass: revisit each recorded state once per theme and run axe-core's color-contrast rule.
// Each failing element is kept with its box, colours, WCAG 2 ratio and APCA Lc (colorjs.io).
// Polite like the crawler: one browser, one page, a delay after every load/action, the host-load
// pause, and the same network guards. It only replays actions the crawler already performed.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, devices, type Browser, type Page } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import Color from 'colorjs.io';
import type { CrawlConfig, ThemeConfig } from './config.ts';
import type { ActionRef, Box, Graph, RawPage, State } from './model.ts';
import { collectPage, installRequestGuards, performAction } from './actions.ts';
import { signatureOf, signatureParts } from './signature.ts';
import { waitForLoad } from './lock.ts';
import { writeFileAtomic } from './store.ts';

export const CONTRAST_VERSION = 1;

/**
 * Off until this pass runs inside the crawl safety layers (merge of main into ui-complexity-scoring,
 * design point 5). Today it launches a plain Chromium behind installRequestGuards (src/actions.ts)
 * only: no robots.txt check, no allowed-origin check, no WebSocket block and no proxy black hole.
 * So it must not load a target: ContrastPass.run() refuses before any browser starts, and so do
 * `ariadne contrast` and `ariadne digest --contrast` (src/cli/contrast.ts, src/cli/digest.ts).
 * Follow-up: port the pass onto openProbePage (src/crawl/probe-browser.ts), then remove this switch
 * and un-skip test/contrast.test.ts.
 */
export const CONTRAST_ENABLED: boolean = false;
export const CONTRAST_DISABLED_MESSAGE = 'contrast is disabled until it runs inside the crawl safety layers';

/** Thrown by ContrastPass.run() while CONTRAST_ENABLED is false. */
export class ContrastDisabledError extends Error {
  constructor() {
    super(CONTRAST_DISABLED_MESSAGE);
  }
}

export interface ContrastNode {
  /** axe target selector (CSS). */
  target: string;
  html: string;
  /** Page coordinates (CSS px), or null if the element could not be measured. */
  box: Box | null;
  fg: string | null;
  bg: string | null;
  /** WCAG 2 contrast ratio and the ratio this text needs. */
  ratio: number | null;
  required: number | null;
  /** APCA Lc (background vs text), from colorjs.io. Informational: WCAG 2 decides pass/fail. */
  apca: number | null;
  fontSize: string | null;
  fontWeight: string | null;
}

export type ContrastStatus = 'ok' | 'unreachable' | 'theme-not-applied' | 'error';

export interface ContrastResult {
  status: ContrastStatus;
  /** How the revisited page matched the recorded state: exact signature, or same route + dialogs. */
  match: 'exact' | 'route' | null;
  /** Failing elements (all counted; `nodes` keeps at most contrast.maxNodesPerState). */
  failures: number;
  /** Elements axe could not decide (images or gradients behind text). */
  needsReview: number;
  nodes: ContrastNode[];
  error: string | null;
  checkedAt: string;
}

export interface ContrastReport {
  contrastVersion: number;
  snapshotId: string;
  themes: string[];
  rules: string[];
  startedAt: string;
  finishedAt: string | null;
  /** states[stateId][themeName] */
  states: Record<string, Record<string, ContrastResult>>;
}

export interface ContrastOptions {
  config: CrawlConfig;
  graph: Graph;
  /** Report file. An existing report for the same snapshot is resumed (done states are skipped). */
  outFile: string;
  maxStates?: number;
  sessionLimitSec?: number;
  log?: (m: string) => void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** The navigation plan for a state: the nearest ancestor with an entry URL, then replayed actions. */
export function planFor(st: State, byId: Map<string, State>): { url: string; actions: { action: ActionRef; from: State }[] } | null {
  const actions: { action: ActionRef; from: State }[] = [];
  let cur: State | undefined = st;
  for (let guard = 0; cur && guard < 50; guard++) {
    if (cur.entryUrl) return { url: cur.entryUrl, actions };
    if (!cur.parent || !cur.via) return null;
    const parent = byId.get(cur.parent);
    if (!parent) return null;
    actions.unshift({ action: cur.via, from: parent });
    cur = parent;
  }
  return null;
}

export function apcaLc(fg: string | null, bg: string | null): number | null {
  if (!fg || !bg) return null;
  try {
    return Math.round(new Color(bg).contrast(new Color(fg), 'APCA') * 10) / 10;
  } catch {
    return null;
  }
}

export function themeInitScript(t: ThemeConfig): string | null {
  if (!t.localStorage || !Object.keys(t.localStorage).length) return null;
  return `(() => { try { const e = ${JSON.stringify(t.localStorage)}; for (const k in e) localStorage.setItem(k, e[k]); } catch (_) {} })();`;
}

export class ContrastPass {
  private cfg: CrawlConfig;
  private g: Graph;
  private log: (m: string) => void;
  private report!: ContrastReport;
  private browser!: Browser;
  private startMs = Date.now();

  constructor(private opts: ContrastOptions) {
    this.cfg = opts.config;
    this.g = opts.graph;
    this.log = opts.log ?? ((m) => console.log(m));
  }

  private sessionOver(): boolean {
    return !!this.opts.sessionLimitSec && (Date.now() - this.startMs) / 1000 >= this.opts.sessionLimitSec;
  }

  private loadOrInit(): void {
    const themes = this.cfg.contrast.themes.map((t) => t.name);
    if (existsSync(this.opts.outFile)) {
      const r = JSON.parse(readFileSync(this.opts.outFile, 'utf8')) as ContrastReport;
      if (r.snapshotId === this.g.snapshot.id) {
        this.report = { ...r, themes: [...new Set([...r.themes, ...themes])], finishedAt: null };
        return;
      }
    }
    this.report = {
      contrastVersion: CONTRAST_VERSION, snapshotId: this.g.snapshot.id, themes, rules: this.cfg.contrast.rules,
      startedAt: new Date().toISOString(), finishedAt: null, states: {},
    };
  }

  private save(): void {
    writeFileAtomic(this.opts.outFile, JSON.stringify(this.report, null, 2));
  }

  async run(): Promise<ContrastReport> {
    if (!CONTRAST_ENABLED) throw new ContrastDisabledError();
    this.loadOrInit();
    const byId = new Map(this.g.states.map((s) => [s.id, s]));
    const max = this.opts.maxStates ?? this.cfg.contrast.maxStates;
    const states = [...this.g.states].sort((a, b) => a.depth - b.depth).slice(0, max);
    this.browser = await chromium.launch({ headless: this.cfg.headless });
    let stopped = false;
    try {
      for (const theme of this.cfg.contrast.themes) {
        const todo = states.filter((s) => !this.report.states[s.id]?.[theme.name]);
        if (!todo.length) continue;
        this.log(`theme ${theme.name}: ${todo.length} states`);
        const page = await this.newPage(theme);
        try {
          for (const st of todo) {
            if (this.sessionOver()) { stopped = true; break; }
            const ok = await waitForLoad(this.cfg.politeness, this.log, undefined, () => this.sessionOver());
            if (!ok) { stopped = true; break; }
            const res = await this.auditState(page, st, theme, byId);
            (this.report.states[st.id] ??= {})[theme.name] = res;
            this.log(`  ${theme.name} ${st.id} ${st.route}: ${res.status}${res.status === 'ok' ? ` ${res.failures} failing, ${res.needsReview} to review` : res.error ? ` (${res.error})` : ''}`);
            this.save();
          }
        } finally {
          await page.context().close().catch(() => {});
        }
        if (stopped) break;
      }
    } finally {
      await this.browser.close().catch(() => {});
    }
    if (!stopped) this.report.finishedAt = new Date().toISOString();
    this.save();
    return this.report;
  }

  private async newPage(theme: ThemeConfig): Promise<Page> {
    const vp = this.g.snapshot.viewport;
    const base = vp.isMobile ? devices['iPhone 13'] : devices['Desktop Chrome'];
    const context = await this.browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      isMobile: vp.isMobile ?? false,
      hasTouch: vp.hasTouch ?? false,
      deviceScaleFactor: 1,
      userAgent: `${base.userAgent} ${this.cfg.userAgentSuffix}`.trim(),
      acceptDownloads: false,
      storageState: this.cfg.role.storageState ?? undefined,
      serviceWorkers: 'block',
      colorScheme: theme.colorScheme ?? 'no-preference',
      reducedMotion: this.cfg.contrast.reducedMotion,
    });
    context.setDefaultNavigationTimeout(this.cfg.politeness.navigationTimeoutMs);
    context.setDefaultTimeout(this.cfg.politeness.settleTimeoutMs + 2000);
    await installRequestGuards(context, this.cfg, () => {});
    const init = themeInitScript(theme);
    if (init) await context.addInitScript(init);
    const page = await context.newPage();
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    return page;
  }

  private async settle(page: Page): Promise<RawPage> {
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: this.cfg.politeness.settleTimeoutMs }).catch(() => {});
    await sleep(this.cfg.politeness.actionDelayMs);
    return collectPage(page, this.cfg.signature.ignoreSelectors);
  }

  private async auditState(page: Page, st: State, theme: ThemeConfig, byId: Map<string, State>): Promise<ContrastResult> {
    const res: ContrastResult = { status: 'ok', match: null, failures: 0, needsReview: 0, nodes: [], error: null, checkedAt: new Date().toISOString() };
    const plan = planFor(st, byId);
    if (!plan) return { ...res, status: 'unreachable', error: 'no entry URL on the path to this state' };
    try {
      await page.goto(plan.url, { waitUntil: 'domcontentloaded' });
      let raw = await this.settle(page);
      for (const step of plan.actions) {
        const r = await performAction(page, step.action, step.from.controls.find((c) => c.key === step.action.controlKey));
        if (!r.ok) return { ...res, status: 'unreachable', error: `replay failed: ${r.error}` };
        raw = await this.settle(page);
      }
      const parts = signatureParts(raw, this.cfg.signature);
      const dialogsSame = JSON.stringify([...raw.dialogs].sort()) === JSON.stringify([...st.dialogs].sort());
      res.match = signatureOf(parts) === st.id ? 'exact' : parts.route === st.route && dialogsSame ? 'route' : null;
      if (!res.match) return { ...res, status: 'unreachable', error: `landed on ${parts.route}${raw.dialogs.length ? ` [${raw.dialogs.join(', ')}]` : ''}` };
      if (theme.expectHtmlClass) {
        const cls = (await page.evaluate('document.documentElement.className')) as string;
        if (!cls.split(/\s+/).includes(theme.expectHtmlClass)) {
          return { ...res, status: 'theme-not-applied', error: `<html class="${cls}"> lacks ${theme.expectHtmlClass}` };
        }
      }
      const axe = await new AxeBuilder({ page }).withRules(this.cfg.contrast.rules).analyze();
      const violations = axe.violations.flatMap((v) => v.nodes);
      res.failures = violations.length;
      res.needsReview = axe.incomplete.reduce((n, v) => n + v.nodes.length, 0);
      for (const n of violations.slice(0, this.cfg.contrast.maxNodesPerState)) {
        const data = (n.any.find((c) => c.data)?.data ?? {}) as Record<string, unknown>;
        const target = n.target.map(String).join(' ');
        const fg = (data.fgColor as string) ?? null;
        const bg = (data.bgColor as string) ?? null;
        res.nodes.push({
          target,
          html: n.html.slice(0, 200),
          box: n.target.length === 1 ? await this.boxOf(page, String(n.target[0])) : null,
          fg, bg,
          ratio: typeof data.contrastRatio === 'number' ? data.contrastRatio : null,
          required: data.expectedContrastRatio ? parseFloat(String(data.expectedContrastRatio)) : null,
          apca: apcaLc(fg, bg),
          fontSize: (data.fontSize as string) ?? null,
          fontWeight: (data.fontWeight as string) ?? null,
        });
      }
      return res;
    } catch (e) {
      return { ...res, status: 'error', error: (e as Error).message.split('\n')[0] };
    }
  }

  private async boxOf(page: Page, selector: string): Promise<Box | null> {
    try {
      return (await page.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height) };
      })()`)) as Box | null;
    } catch {
      return null;
    }
  }
}

export async function runContrast(opts: ContrastOptions): Promise<ContrastReport> {
  return new ContrastPass(opts).run();
}

export function readContrast(path: string): ContrastReport {
  return JSON.parse(readFileSync(path, 'utf8')) as ContrastReport;
}

export function defaultContrastFile(runDir: string): string {
  return join(runDir, 'contrast.json');
}
