// Contrast pass: revisit each recorded state once per theme and run axe-core's color-contrast rule.
// Each failing element is kept with its box, colours, WCAG 2 ratio and APCA Lc (colorjs.io).
//
// It runs inside the crawl safety layers (D3, D11, D13). Every page it loads is the one page of a
// probe browser (openProbePage, src/crawl/probe-browser.ts): one probe per theme, opened when the
// first state of that theme needs it. Nothing here launches a browser, opens a context or opens a
// page by itself, and axe runs in the probe's page (legacy mode: no helper page). So a revisit obeys
// the crawl's config: safety.respectRobots and safety.allowedOrigins, excludeRoutes, the host-load
// wait and the polite pause (raised by Crawl-delay) before every load, blockRequestPatterns, and no
// request but GET, HEAD and OPTIONS, whatever safety.mutatingAllowPatterns says.
//
// It is read-only. A state is revisited by its entry URL alone; the pass never clicks, types or
// selects, so nothing has to pass the crawler's risk checks again. A state without an entry URL (a
// menu or dialog a click opened) is skipped and counted, as is one whose entry URL the config or
// robots.txt refuses now. The report's `coverage` says how many of the snapshot's states each theme
// audited, so a failure count is never read without it (PANT-4396).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import Color from 'colorjs.io';
import { ConfigError, signedInProbeRefusal, type CrawlConfig, type ThemeConfig } from './config.ts';
import type { Box, Graph, RawPage, State } from './model.ts';
import { collectPage } from './actions.ts';
import { openProbePage, ProbeRefusedError, type ProbePage } from './crawl/probe-browser.ts';
import { uaDeviceFor } from './crawler.ts';
import { signatureOf, signatureParts } from './signature.ts';
import { waitForLoad } from './lock.ts';
import { writeFileAtomic } from './store.ts';
import { ACTION_BOXES_SCRIPT, actionFills, colourClusters, decodePng, type ActionBox, type UiLawsSample } from './ui-laws.ts';

/** 2: states are revisited by entry URL only (`skipped`, `skip`, the report's `skipped` and `blockedRequests`). */
export const CONTRAST_VERSION = 2;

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

/**
 * `ok` audited; `skipped` not audited on purpose (see `skip`); `unreachable` the entry URL loaded
 * another state, or robots.txt got no answer; `theme-not-applied` the theme's class is not on
 * <html>; `error` the load or the audit failed.
 */
export type ContrastStatus = 'ok' | 'skipped' | 'unreachable' | 'theme-not-applied' | 'error';

/**
 * Why a state was skipped. `no-entry-url`: a click reached it and clicks are never replayed, so
 * nothing was requested. The others are the probe's refusals of the entry URL, of a redirect hop
 * of it, or of the URL the page ended on: `off-origin` outside the start origin and
 * safety.allowedOrigins, `excluded-route` on excludeRoutes, `robots` disallowed by robots.txt,
 * `blocked` a redirect hop safety refuses (blockRequestPatterns).
 */
export type ContrastSkip = 'no-entry-url' | 'off-origin' | 'excluded-route' | 'robots' | 'blocked';

export const CONTRAST_SKIPS: readonly ContrastSkip[] = ['no-entry-url', 'off-origin', 'excluded-route', 'robots', 'blocked'];

export interface ContrastResult {
  status: ContrastStatus;
  /** Set when status is `skipped`, else null. */
  skip: ContrastSkip | null;
  /** How the revisited page matched the recorded state: exact signature, or same route + dialogs. */
  match: 'exact' | 'route' | null;
  /** Failing elements (all counted; `nodes` keeps at most contrast.maxNodesPerState). */
  failures: number;
  /** Elements axe could not decide (images or gradients behind text). */
  needsReview: number;
  nodes: ContrastNode[];
  error: string | null;
  checkedAt: string;
  /**
   * The state's look in this theme, for the UI-law measures (PANT-3229): colour clusters of one
   * viewport screenshot and the fills of the actions in it. Null when contrast.uiLaws is off, the
   * status is not `ok`, or reading it failed (`uiLawsError`). Absent in reports written before it.
   */
  uiLaws?: UiLawsSample | null;
  uiLawsError?: string | null;
}

export interface ContrastReport {
  contrastVersion: number;
  snapshotId: string;
  themes: string[];
  rules: string[];
  startedAt: string;
  finishedAt: string | null;
  /** States skipped, by reason. A state counts once per reason, however many themes skipped it. */
  skipped: Record<ContrastSkip, number>;
  /** Requests the probe's safety layers refused while the pass ran (every session of a resumed run). */
  blockedRequests: number;
  /** states[stateId][themeName] */
  states: Record<string, Record<string, ContrastResult>>;
  /** Per theme, how many of the snapshot's states were audited. Absent in reports written before it. */
  coverage?: ContrastCoverage;
}

/**
 * How much of a snapshot a contrast report covers. `states` counts every state of the snapshot,
 * including ones the pass skipped or never reached (maxStates, a session limit). Per theme,
 * `audited` counts the states audited `ok` and `failures` the failing elements over them.
 */
export interface ContrastCoverage {
  states: number;
  themes: Record<string, { audited: number; failures: number }>;
}

export interface ContrastOptions {
  config: CrawlConfig;
  graph: Graph;
  /** Report file. An existing report of the same snapshot and CONTRAST_VERSION is resumed: states already in it are not revisited. */
  outFile: string;
  maxStates?: number;
  sessionLimitSec?: number;
  log?: (m: string) => void;
  /** Tests: the probe browser (default openProbePage). Every page of the pass comes from it. */
  openProbe?: typeof openProbePage;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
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

const SKIP_OF: Record<Exclude<ProbeRefusedError['kind'], 'unreachable'>, ContrastSkip> = {
  origin: 'off-origin', excluded: 'excluded-route', robots: 'robots', blocked: 'blocked',
};

/** `skipped` of a report: per reason, the states at least one theme skipped for it. */
export function countSkipped(states: ContrastReport['states']): Record<ContrastSkip, number> {
  const out = Object.fromEntries(CONTRAST_SKIPS.map((k) => [k, 0])) as Record<ContrastSkip, number>;
  for (const themes of Object.values(states)) {
    for (const k of new Set(Object.values(themes).flatMap((r) => (r.skip ? [r.skip] : [])))) out[k]++;
  }
  return out;
}

/** The coverage of a report over a snapshot's states (stateIds: every state of the graph). */
export function contrastCoverage(stateIds: readonly string[], r: Pick<ContrastReport, 'themes' | 'states'>): ContrastCoverage {
  const themes: ContrastCoverage['themes'] = Object.fromEntries(r.themes.map((t) => [t, { audited: 0, failures: 0 }]));
  for (const id of new Set(stateIds)) {
    for (const [t, res] of Object.entries(r.states[id] ?? {})) {
      if (res.status !== 'ok') continue;
      const c = (themes[t] ??= { audited: 0, failures: 0 });
      c.audited++;
      c.failures += res.failures;
    }
  }
  return { states: new Set(stateIds).size, themes };
}

/** True when some theme left a state unaudited, so its failure count does not speak for the whole snapshot. */
export function coverageIncomplete(c: ContrastCoverage): boolean {
  return Object.values(c.themes).some((t) => t.audited < c.states);
}

/** `light: 3 failing elements on 25 of 45 states (20 not audited)`, one clause per theme. */
export function coverageText(c: ContrastCoverage): string {
  const parts = Object.entries(c.themes).map(([t, { audited, failures }]) =>
    `${t}: ${failures} failing element${failures === 1 ? '' : 's'} on ${audited} of ${c.states} states${audited < c.states ? ` (${c.states - audited} not audited)` : ''}`);
  return parts.join('; ') || 'no theme audited';
}

export class ContrastPass {
  private cfg: CrawlConfig;
  private g: Graph;
  private log: (m: string) => void;
  private report!: ContrastReport;
  /** The current theme's probe browser: the only source of pages. Null until a state needs a load. */
  private probe: ProbePage | null = null;
  private startMs = Date.now();

  constructor(private opts: ContrastOptions) {
    this.cfg = opts.config;
    this.g = opts.graph;
    this.log = opts.log ?? ((m) => console.log(m));
  }

  private sessionOver(): boolean {
    return !!this.opts.sessionLimitSec && (Date.now() - this.startMs) / 1000 >= this.opts.sessionLimitSec;
  }

  /** Resumes a report of this snapshot and this CONTRAST_VERSION; anything else starts a new one. */
  private loadOrInit(): void {
    const themes = this.cfg.contrast.themes.map((t) => t.name);
    if (existsSync(this.opts.outFile)) {
      const r = JSON.parse(readFileSync(this.opts.outFile, 'utf8')) as ContrastReport;
      if (r.snapshotId === this.g.snapshot.id && r.contrastVersion === CONTRAST_VERSION) {
        this.report = { ...r, themes: [...new Set([...r.themes, ...themes])], finishedAt: null };
        return;
      }
    }
    this.report = {
      contrastVersion: CONTRAST_VERSION, snapshotId: this.g.snapshot.id, themes, rules: this.cfg.contrast.rules,
      startedAt: new Date().toISOString(), finishedAt: null, skipped: countSkipped({}), blockedRequests: 0, states: {},
    };
  }

  private save(): void {
    this.report.skipped = countSkipped(this.report.states);
    this.report.coverage = contrastCoverage(this.g.states.map((s) => s.id), this.report);
    writeFileAtomic(this.opts.outFile, JSON.stringify(this.report, null, 2));
  }

  async run(): Promise<ContrastReport> {
    // Round-2 review N6: never a signed-in session in the probe browser (no live guard, no relay).
    const refusal = signedInProbeRefusal(this.cfg, 'The contrast pass', 'Run it with a signed-out config of the target.');
    if (refusal !== null) throw new ConfigError(refusal);
    this.loadOrInit();
    const max = this.opts.maxStates ?? this.cfg.contrast.maxStates;
    // The budget goes to states that can be audited: those with an entry URL first (shallowest
    // first), then, if any of it is left, the ones a click reached, which are only recorded as skipped.
    const states = [...this.g.states].sort((a, b) => Number(!a.entryUrl) - Number(!b.entryUrl) || a.depth - b.depth).slice(0, max);
    let stopped = false;
    for (const theme of this.cfg.contrast.themes) {
      const todo = states.filter((s) => !this.report.states[s.id]?.[theme.name]);
      if (!todo.length) continue;
      this.log(`theme ${theme.name}: ${todo.length} states`);
      try {
        for (const st of todo) {
          if (this.sessionOver()) { stopped = true; break; }
          const res = await this.auditState(st, theme);
          if (res === null) { stopped = true; break; }
          (this.report.states[st.id] ??= {})[theme.name] = res;
          this.log(`  ${theme.name} ${st.id} ${st.route}: ${res.status}${res.status === 'ok' ? ` ${res.failures} failing, ${res.needsReview} to review` : res.error ? ` (${res.error})` : ''}`);
          this.save();
        }
      } finally {
        // A theme's settings are fixed per browser context, so each theme gets its own probe.
        await this.closeProbe();
      }
      if (stopped) break;
    }
    if (!stopped) this.report.finishedAt = new Date().toISOString();
    this.save();
    return this.report;
  }

  /**
   * The theme's probe page, opened on first use: the snapshot's viewport, touch and user-agent
   * class, the theme's colour scheme and localStorage entries, contrast.reducedMotion. The probe's
   * allowed origins are the config's alone (its first URL is the config's start URL).
   */
  private async openProbe(theme: ThemeConfig): Promise<ProbePage> {
    if (this.probe) return this.probe;
    const vp = this.g.snapshot.viewport;
    this.probe = await (this.opts.openProbe ?? openProbePage)(this.cfg, {
      url: this.cfg.startUrl,
      viewport: { width: vp.width, height: vp.height, isMobile: vp.isMobile ?? false, hasTouch: vp.hasTouch ?? false },
      device: uaDeviceFor(vp),
      colorScheme: theme.colorScheme ?? 'no-preference',
      reducedMotion: this.cfg.contrast.reducedMotion,
      initScript: themeInitScript(theme) ?? undefined,
      log: this.log,
    });
    return this.probe;
  }

  /** Closes the current probe browser, if any, and adds what it blocked to the report. */
  private async closeProbe(): Promise<void> {
    const probe = this.probe;
    if (!probe) return;
    this.probe = null;
    this.report.blockedRequests += probe.blocked;
    await probe.close().catch(() => {});
  }

  private async collect(page: Page): Promise<RawPage> {
    for (let i = 0; ; i++) {
      try {
        return await collectPage(page, this.cfg.signature.ignoreSelectors);
      } catch (e) {
        // The execution context went away (a client-side redirect): look again, twice at most.
        if (i >= 2) throw e;
        await sleep(200);
      }
    }
  }

  /**
   * Waits until the loaded page stops changing, as the crawler does: network quiet (bounded by
   * settleTimeoutMs), then two identical signatures in a row. The polite pause is before the load,
   * in the probe's goto.
   */
  private async settle(page: Page): Promise<RawPage> {
    const sig = (raw: RawPage): string => signatureOf(signatureParts(raw, this.cfg.signature));
    const deadline = Date.now() + this.cfg.politeness.settleTimeoutMs;
    await page.waitForLoadState('networkidle', { timeout: this.cfg.politeness.settleTimeoutMs }).catch(() => {});
    let raw = await this.collect(page);
    let last = sig(raw);
    while (Date.now() < deadline) {
      await sleep(250);
      raw = await this.collect(page);
      const id = sig(raw);
      if (id === last) break;
      last = id;
    }
    return raw;
  }

  /** The result for one state in one theme; null when the session limit ended the host-load wait. */
  private async auditState(st: State, theme: ThemeConfig): Promise<ContrastResult | null> {
    const res: ContrastResult = { status: 'ok', skip: null, match: null, failures: 0, needsReview: 0, nodes: [], error: null, checkedAt: new Date().toISOString() };
    const skipped = (skip: ContrastSkip, error: string): ContrastResult => ({ ...res, status: 'skipped', skip, error });
    const refused = (e: ProbeRefusedError): ContrastResult => (e.kind === 'unreachable' ? { ...res, status: 'unreachable', error: e.reason } : skipped(SKIP_OF[e.kind], e.reason));
    if (!st.entryUrl) return skipped('no-entry-url', 'no entry URL: a click reached this state, and clicks are never replayed');
    // D4: wait while the host is overloaded; the session limit can end the wait.
    if (!(await waitForLoad(this.cfg.politeness, this.log, undefined, () => this.sessionOver()))) return null;
    try {
      const probe = await this.openProbe(theme);
      // Refused before any request (allowed origins, excludeRoutes, robots.txt) or at a redirect hop.
      await probe.goto(st.entryUrl, { hostLoadWait: false });
      const page = probe.page;
      const raw = await this.settle(page);
      // Where it ended up. A navigation the page started itself was judged (and, if refused, aborted)
      // by the probe; a client-side route change sends no request, so its URL is judged here.
      const landed = probe.navigationRefused ?? (await probe.refusalFor(raw.url));
      if (landed !== null) return refused(landed);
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
      // Legacy mode runs axe in this page. The default mode opens a second, blank page in the
      // context to merge per-frame results; the probe has one page and never loads a sub-frame.
      const axe = await new AxeBuilder({ page }).withRules(this.cfg.contrast.rules).setLegacyMode(true).analyze();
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
      if (this.cfg.contrast.uiLaws) {
        // A failure here never fails the audit: the colour share and primary actions are reported as unknown.
        try {
          res.uiLaws = await this.uiLawsSample(page);
          res.uiLawsError = null;
        } catch (e) {
          res.uiLaws = null;
          res.uiLawsError = (e as Error).message.split('\n')[0];
        }
      }
      return res;
    } catch (e) {
      if (e instanceof ProbeRefusedError) return refused(e);
      // The page redirected itself somewhere the probe refuses while it was still loading.
      const late = this.probe?.navigationRefused ?? null;
      if (late !== null) return refused(late);
      // A load that timed out stays pending in its page, and a failed audit may leave axe mid-run:
      // the next state gets a new probe browser.
      await this.closeProbe();
      return { ...res, status: 'error', error: (e as Error).message.split('\n')[0] };
    }
  }

  /**
   * One viewport screenshot (in memory, never written) and the action boxes of the first viewport,
   * read at the audit's scroll position. Read-only, like the rest of the pass.
   */
  private async uiLawsSample(page: Page): Promise<UiLawsSample> {
    const boxes = (await page.evaluate(ACTION_BOXES_SCRIPT)) as ActionBox[];
    const png = await page.screenshot({ type: 'png', scale: 'css', animations: 'disabled', caret: 'hide' });
    const img = decodePng(png);
    const actions = actionFills(img, boxes).map((a) => ({ ...a, apca: apcaLc(a.fill, a.surround) }));
    return { viewport: { width: img.width, height: img.height }, colours: colourClusters(img), actions, actionsSeen: boxes.length };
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
