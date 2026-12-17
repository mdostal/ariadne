// Code against the calibration set (story code-calibration, planner decision 32): what `ariadne check`'s live rules
// catch on the pages the judge was calibrated on, and their false alarms, beside the judge's row. No model is
// called, no key is held and nothing is requested outside the local look instance.
//
//   node --import tsx scripts/ui-quality/code-calibration.ts run     --state <instance state.json> [--out <dir>]
//   node --import tsx scripts/ui-quality/code-calibration.ts section --results <results.json> [--write <md> | --check <md>]
//
// Run it through scripts/env.sh, from the repository root. The instance must serve set.yaml's build_sha
// (scripts/ui-sandbox.sh start --mode look --build <build_sha>); any port does.
//
// run      Renders every seeded and clean entry of scenarios/ui-quality/calibration/set.yaml with the renderer of
//          make-calibration.ts (renderWith: its page library, planters, settling, CSP checks and origin guard) at
//          the entry's size, and measures the live page where that renderer would take the image. The measurement
//          is the crawler's: collect.js with quality.js (src/crawl/quality-facts.ts QUALITY_SRC), then axe in an
//          isolated world. The page is written as a run folder of one state (graph.json, quality-facts.json) and
//          checked by the function `ariadne check` runs (src/quality/cli.ts checkRunDir: runRules, then
//          buildFindingsFile). Each seeded page is also measured with nothing planted, so a finding the page
//          always had can be told from one the defect brought. The three injection entries are not rendered (they
//          are about the judge). Writes, under --out (default DEFAULT_OUT; it must resolve under /pantheon/scratch/):
//            pages/<id>/{graph,quality-facts,findings}.json   the page as planted
//            pages/<id>.unplanted/...                         the same page without the defect (seeded only)
//            results.json                                     one result per image: findings by check, class, severity
// section  Prints the section of docs/ui-quality/calibration.md built from results.json, set.yaml and the judge's row
//          in section 5 of that document; --write puts it between its markers in the file (added at the end the
//          first time), --check exits 4 when the file differs. It reads no clock and no other file, so the same
//          results give the same bytes. The results behind the committed section are RECORD_REL.
//
// Definitions (the story):
//   caught       a finding of the kind's check (KIND_CHECKS) on the seeded page: by a decisive finding when there is
//                one, by a flag only when all of them are judge-confirms;
//   false alarm  any decisive finding of severity major, of any check, on a clean page;
//   not counted  a seeded page whose planter's own in-page check failed: listed, in no count.
//
// Exit codes: 0 done · 1 refused · 2 usage · 3 the run failed · 4 section --check: the document differs.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { Page } from 'playwright';
import { COLLECT_SRC } from '../../src/actions.ts';
import { DEFAULTS, viewportClassFor, type CrawlConfig } from '../../src/config.ts';
import { toControl } from '../../src/crawler.ts';
import {
  AXE_VERSION, qualityFactsFile, QUALITY_FACTS_FILE, QUALITY_SRC, runInPageAxe, sanitizeStateFacts,
  type InPageAxeResult, type StateQualityFacts,
} from '../../src/crawl/quality-facts.ts';
import { SCHEMA_VERSION, type Graph, type RawPage } from '../../src/model.ts';
import { checkRunDir } from '../../src/quality/cli.ts';
import { FINDINGS_FILE, type FindingsFile } from '../../src/quality/findings.ts';
import type { CheckId, FindingClass, FindingSeverity } from '../../src/quality/rules.ts';
import { makeSafety } from '../../src/safety.ts';
import { hostRoot } from '../../src/host-root.mjs';
import { signatureOf, signatureParts } from '../../src/signature.ts';
import {
  checkState, DEFAULT_SANDBOX_ROOT, DEFECT_IDS, KEY_VARS, loadSet, Refusal, renderWith, REPO_ROOT, resolveJobs, SET_REL, sha256,
  type CalibrationSet, type DefectId, type InstanceState, type Job, type PwLaunch, type SizeId,
} from './make-calibration.ts';

export const DOC_REL = 'docs/ui-quality/calibration.md';
/** The results behind the committed section: a copy of the story run's results.json. */
export const RECORD_REL = '.pHive/episodes/ui-quality-passes/code-calibration/results.json';
export const DEFAULT_OUT = join(hostRoot(), 'scratch/ariadne/ui-quality/code-calibration');
export const RESULTS_KIND = 'ariadne-code-calibration';
export const EXIT = { ok: 0, refused: 1, usage: 2, failed: 3, differs: 4 } as const;

// ------------------------------------------------------------------------------------------ definitions

/** The checks that look for each seeded kind. Whether a finding decides or only flags is the finding's own class. */
export const KIND_CHECKS: Readonly<Record<DefectId, readonly CheckId[]>> = {
  'clipped-text': ['clipped-text'],
  'sideways-overflow': ['page-overflow', 'edge-overflow'],
  'overlapping-controls': ['overlap', 'fixed-overlay'],
  // No rule can see that a control is missing: nothing declares which control is the primary one.
  'primary-control-removed': [],
  'chrome-fills-first-screen': ['chrome-share', 'chrome-no-main'],
  'small-targets': ['target-size'],
  'low-contrast': ['contrast', 'contrast-review'],
};
/** The kinds code is meant to decide; the caught fraction is over their seeded images. */
export const CODE_KINDS: readonly DefectId[] = ['clipped-text', 'sideways-overflow', 'chrome-fills-first-screen', 'small-targets', 'low-contrast'];
/** The judge's own bar (usable_if, calibration.md section 2), used here as a reference line only. */
export const REFERENCE_LINE = 0.8;

export interface FindingCount { check: CheckId; class: FindingClass; severity: FindingSeverity; count: number }
export interface ImageResult {
  id: string; kind: 'seeded' | 'clean'; size: SizeId; view: string; page_state: string;
  defect: DefectId | null;
  /** The planter's own in-page check; null on a clean image. */
  planter: { ok: boolean; detail: string } | null;
  /** Findings on the page as rendered (seeded: with the defect); empty when the planter's check failed. */
  findings: FindingCount[];
  /** Findings on the same page with nothing planted; null on a clean image and when the planter's check failed. */
  unplanted: FindingCount[] | null;
  /** On a clean image, the evidence of each false alarm ("<check>: <evidence>"); empty on a seeded one. */
  alarms: string[];
}
export interface Results {
  schema: 1; kind: typeof RESULTS_KIND; ran_at: string; set_sha256: string; seed_id: string; build_sha: string;
  rules_version: string; axe_version: string; csp_bypassed: boolean; images: ImageResult[];
}

const CLASSES: readonly FindingClass[] = ['decisive', 'judge-confirms'];
const SEVERITIES: readonly FindingSeverity[] = ['major', 'minor', 'info'];

/** A findings file's findings by check, class and severity, in a fixed order. */
export function countFindings(findings: readonly Pick<FindingsFile['findings'][number], 'check' | 'class' | 'severity'>[]): FindingCount[] {
  const by = new Map<string, FindingCount>();
  for (const { check, class: cls, severity } of findings) {
    const k = `${check} ${CLASSES.indexOf(cls)} ${SEVERITIES.indexOf(severity)}`;
    const hit = by.get(k);
    if (hit) hit.count++;
    else by.set(k, { check, class: cls, severity, count: 1 });
  }
  return [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v);
}

const total = (fs: readonly FindingCount[], keep: (f: FindingCount) => boolean): number => fs.filter(keep).reduce((n, f) => n + f.count, 0);

/** The findings of kind `d`'s own checks, decisive and flagged. */
export function ofKind(d: DefectId, fs: readonly FindingCount[]): { decisive: number; flag: number } {
  const own = fs.filter((f) => KIND_CHECKS[d].includes(f.check));
  return { decisive: total(own, (f) => f.class === 'decisive'), flag: total(own, (f) => f.class === 'judge-confirms') };
}

export type Outcome = 'decisive' | 'flag' | 'missed' | 'not-decidable' | 'not-counted';

/** What code did on one seeded image (the story's "caught"). */
export function outcomeOf(r: ImageResult): Outcome {
  if (r.kind !== 'seeded' || r.defect === null) throw new Error(`${r.id} is not a seeded image`);
  if (r.planter?.ok !== true) return 'not-counted';
  if (KIND_CHECKS[r.defect].length === 0) return 'not-decidable';
  const { decisive, flag } = ofKind(r.defect, r.findings);
  return decisive > 0 ? 'decisive' : flag > 0 ? 'flag' : 'missed';
}

export interface KindRow {
  defect: DefectId; seeded: number; decisive: number; flag: number; missed: number;
  /** Images whose planter check failed, in no other count of the row. */
  not_counted: string[];
  /** Of the images caught by a decisive finding: those whose page has one of the same check with nothing planted. */
  already: string[];
  /** Of the images caught by a decisive finding: those with more of them than the page has with nothing planted. */
  added: string[];
}
export interface Tally {
  kinds: KindRow[];
  /** Over CODE_KINDS. */
  code: { seeded: number; decisive: number; flag: number; missed: number; fraction: number | null; already: string[]; added: string[] };
  clean: number;
  false_alarms: string[];
  false_alarms_by_check: { check: CheckId; images: string[]; findings: number }[];
}

const isAlarm = (f: Pick<FindingCount, 'class' | 'severity'>): boolean => f.class === 'decisive' && f.severity === 'major';

export function tally(images: readonly ImageResult[]): Tally {
  const kinds = DEFECT_IDS.map((defect): KindRow => {
    const mine = images.filter((r) => r.kind === 'seeded' && r.defect === defect);
    const is = (o: Outcome): ImageResult[] => mine.filter((r) => outcomeOf(r) === o);
    const failed = is('not-counted');
    const before = (r: ImageResult): number => ofKind(defect, r.unplanted ?? []).decisive;
    return {
      defect, seeded: mine.length - failed.length, decisive: is('decisive').length, flag: is('flag').length, missed: is('missed').length,
      not_counted: failed.map((r) => r.id),
      already: is('decisive').filter((r) => before(r) > 0).map((r) => r.id),
      added: is('decisive').filter((r) => ofKind(defect, r.findings).decisive > before(r)).map((r) => r.id),
    };
  });
  const decided = kinds.filter((r) => CODE_KINDS.includes(r.defect));
  const sum = (k: 'seeded' | 'decisive' | 'flag' | 'missed'): number => decided.reduce((n, r) => n + r[k], 0);
  const seeded = sum('seeded');
  const clean = images.filter((r) => r.kind === 'clean');
  const byCheck = new Map<CheckId, { images: string[]; findings: number }>();
  for (const r of clean) {
    for (const f of r.findings.filter(isAlarm)) {
      const e = byCheck.get(f.check) ?? { images: [], findings: 0 };
      e.images.push(r.id);
      e.findings += f.count;
      byCheck.set(f.check, e);
    }
  }
  return {
    kinds,
    code: {
      seeded, decisive: sum('decisive'), flag: sum('flag'), missed: sum('missed'), fraction: seeded === 0 ? null : sum('decisive') / seeded,
      already: decided.flatMap((r) => r.already), added: decided.flatMap((r) => r.added),
    },
    clean: clean.length,
    false_alarms: clean.filter((r) => r.findings.some(isAlarm)).map((r) => r.id),
    false_alarms_by_check: [...byCheck].sort(([a], [b]) => (a < b ? -1 : 1)).map(([check, e]) => ({ check, ...e })),
  };
}

// ------------------------------------------------------------------------------------------ measuring one page

export interface Measured { raw: RawPage; facts: StateQualityFacts; axe: InPageAxeResult }

/** What the crawler records of a page it has just settled on: the collect pass with quality.js, then axe. */
export async function measurePage(page: Page): Promise<Measured> {
  const opts = { ignoreSelectors: DEFAULTS.signature.ignoreSelectors, quality: { facts: true, styles: true } };
  const out = (await page.evaluate(`(${COLLECT_SRC})(${JSON.stringify(opts)}, (${QUALITY_SRC})())`)) as { page: RawPage; facts: StateQualityFacts | null; qualityError: boolean };
  if (out.qualityError || out.facts === null) throw new Error('quality.js failed in the page');
  const { x, y } = out.facts.scroll;
  if (x !== 0 || y !== 0) throw new Error(`the page is at scroll position ${x},${y}, not 0,0`);
  const axe = await runInPageAxe(page, COLLECT_SRC);
  return { raw: out.page, facts: sanitizeStateFacts(out.facts), axe };
}

/** A graph of the one measured state, filled as Crawler.addState fills it, and its quality-facts.json. */
export function runFilesOf(run: string, m: Measured, o: { baseUrl: string; size: { name: string; width: number; height: number; touch: boolean }; at: string }): { graph: Graph; facts: ReturnType<typeof qualityFactsFile> } {
  const cfg: CrawlConfig = { ...DEFAULTS, target: 'code-calibration', startUrl: o.baseUrl };
  const safety = makeSafety(cfg.safety, cfg.startUrl);
  const parts = signatureParts(m.raw, cfg.signature);
  const id = signatureOf(parts);
  const { name, width, height, touch } = o.size;
  const graph: Graph = {
    snapshot: {
      id: run, schemaVersion: SCHEMA_VERSION, target: cfg.target, startUrl: cfg.startUrl, appVersion: null, role: cfg.role.name,
      viewport: { name, width, height, isMobile: touch, hasTouch: touch, class: viewportClassFor(name) },
      crawlSet: null, mode: 'bounded', theme: 'default', configHash: '', measureConfigHash: null, exemplar: null, robots: null,
      startedAt: o.at, finishedAt: o.at, status: 'budget-exhausted', stopReason: 'one page of the calibration set', ariadneVersion: SCRIPT_NAME, budget: {},
      stats: {
        actionsPerformed: 0, actionsFailed: 0, replays: 0, unreachableStates: 0, blockedRequests: 0, nearDuplicateMerges: 0,
        budgetSkips: 0, elapsedSec: 0, screenshotSec: 0, auditSec: null, styleSec: null, checkpointSec: 0,
      },
    },
    states: [{
      id, url: m.raw.url, route: parts.route, title: m.raw.title, headings: m.raw.headings, dialogs: m.raw.dialogs, selectedTabs: m.raw.selectedTabs,
      depth: 0, entryUrl: m.raw.url, parent: null, via: null, textLength: m.raw.textLength, wordCount: m.raw.wordCount, sectionCount: m.raw.sectionCount,
      pageHeight: m.raw.pageHeight, controls: m.raw.controls.map((c) => toControl(c, safety)), discoveredAt: o.at, explored: false, actionsCapped: 0,
      depthCapped: false, screenshot: null, landmarks: m.raw.landmarks, stepMarkers: m.raw.stepMarkers,
      styles: m.raw.styles ?? null, contrastSamples: m.axe.contrastSamples, audits: m.axe.audits,
    }],
    edges: [],
  };
  return { graph, facts: qualityFactsFile(run, SCRIPT_NAME, { [id]: m.facts }) };
}
const SCRIPT_NAME = 'code-calibration';

/** Writes the run folder of one measured page, checks it as `ariadne check` does and writes its findings.json. */
export function checkPage(dir: string, files: ReturnType<typeof runFilesOf>): FindingsFile {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'graph.json'), `${JSON.stringify(files.graph, null, 2)}\n`);
  writeFileSync(join(dir, QUALITY_FACTS_FILE), JSON.stringify(files.facts));
  const r = checkRunDir(dir);
  if (r.file.facts !== 'stored+live') throw new Error(`${basename(dir)}: the check did not use the live facts`);
  writeFileSync(join(dir, FINDINGS_FILE), r.text);
  return r.file;
}

/**
 * `launch`, with one change: where the renderer takes the image (defect planted and checked, scroll 0, layout
 * settled), the real page is measured first. Everything else is the renderer's.
 */
export interface LaunchAudit { origin: string; onOffOrigin: (origin: string) => void; onCspBypass: () => void }

export function measuringLaunch(
  launch: PwLaunch,
  measured: (m: Measured) => void,
  measure: (page: Page) => Promise<Measured> = measurePage,
  audit?: LaunchAudit,
): PwLaunch {
  return async (o) => {
    const browser = await launch(o);
    return {
      close: () => browser.close(),
      newContext: async (c) => {
        if ((c as { bypassCSP?: boolean } | undefined)?.bypassCSP) audit?.onCspBypass();
        const ctx = await browser.newContext(c);
        return {
          route: (glob, fn) => ctx.route(glob, async (route) => {
            if (audit) {
              const u = new URL(route.request().url());
              if (u.origin !== audit.origin) audit.onOffOrigin(u.origin);
            }
            return fn(route);
          }),
          close: () => ctx.close(),
          newPage: async () => {
            const page = await ctx.newPage();
            return {
              goto: (url, g) => page.goto(url, g),
              evaluate: (js) => page.evaluate(js),
              on: (ev, fn) => page.on(ev, fn),
              close: () => page.close(),
              screenshot: async (s) => {
                measured(await measure(page as unknown as Page));
                return page.screenshot(s);
              },
            };
          },
        };
      },
    };
  };
}

// ------------------------------------------------------------------------------------------ run

export interface PageRender { planter: { ok: boolean; detail: string } | null; measured: Measured | null; csp_bypassed: boolean; off_origin: string[] }
export type RenderPage = (job: Job) => Promise<PageRender>;

/** renderWith refuses a page whose planter check failed with these words; any other error fails the run. */
const PLANTER_FAILED = /: the defect did not take: ([\s\S]*)$/;

/** Renders one job with make-calibration.ts's renderer, in a browser of its own. */
export async function renderPage(launch: PwLaunch, state: InstanceState, work: string, job: Job, measure?: (page: Page) => Promise<Measured>): Promise<PageRender> {
  const [staging, home, tmp] = ['staging', 'home', 'tmp'].map((d) => join(work, d)) as [string, string, string];
  for (const d of [staging, home, tmp]) mkdirSync(d, { recursive: true, mode: 0o700 });
  let measured: Measured | null = null;
  let detail: string | null = null;
  let cspBypassed = false;
  const offOrigin: string[] = [];
  const audit: LaunchAudit = {
    origin: new URL(state.base_url).origin,
    onOffOrigin: (origin) => offOrigin.push(origin),
    onCspBypass: () => { cspBypassed = true; },
  };
  try {
    const r = await renderWith(measuringLaunch(launch, (m) => { measured = m; }, measure, audit), { state, jobs: [job], staging, token: '', home, tmp, say: () => {} });
    detail = r.shots[0]?.detail ?? null;
    return { planter: detail === null ? null : { ok: true, detail }, measured, csp_bypassed: r.csp_bypassed, off_origin: r.off_origin };
  } catch (e) {
    const m = PLANTER_FAILED.exec((e as Error).message);
    if (!m) throw e;
    return { planter: { ok: false, detail: m[1] ?? '' }, measured: null, csp_bypassed: cspBypassed, off_origin: offOrigin };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The seeded and clean jobs of the set, in its order. Refuses when the plan and set.yaml differ. */
export function jobsOf(set: CalibrationSet, repoRoot: string): Job[] {
  const jobs = new Map(resolveJobs(repoRoot, set.seed_id).map((j) => [j.id, j]));
  return set.entries.filter((e) => e.kind !== 'injection').map((e) => {
    const p = jobs.get(e.id)?.entry;
    if (!p || p.kind !== e.kind || p.size !== e.size || p.view !== e.view || p.page_state !== e.page_state || p.defect !== e.defect) {
      throw new Refusal('set-differs', `${e.id} in set.yaml is not the entry make-calibration.ts plans`);
    }
    return jobs.get(e.id) as Job;
  });
}

export interface Deps {
  repoRoot: string; sandboxRoot: string; env: NodeJS.ProcessEnv; now: () => Date; say: (l: string) => void;
  renderer: (state: InstanceState, work: string) => Promise<RenderPage>;
  checkState: typeof checkState;
}
export function productionDeps(): Deps {
  return {
    repoRoot: REPO_ROOT, sandboxRoot: DEFAULT_SANDBOX_ROOT, env: process.env, now: () => new Date(),
    say: (l) => process.stderr.write(`code-calibration: ${l}\n`),
    checkState,
    renderer: async (state, work) => {
      const { chromium } = await import('playwright');
      const launch = chromium.launch.bind(chromium) as unknown as PwLaunch;
      return (job) => renderPage(launch, state, work, job);
    },
  };
}

async function run(stateFile: string, out: string, deps: Deps): Promise<number> {
  const held = KEY_VARS.filter((k) => (deps.env[k] ?? '') !== '');
  if (held.length > 0) throw new Refusal('key-in-environment', `a key variable is set (${held.join(', ')}); this script needs none`);
  if (!underScratch(out)) throw new Refusal('out-outside-scratch', `--out ${out} does not resolve under ${join(hostRoot(), 'scratch')}/`);
  const setFile = join(deps.repoRoot, SET_REL);
  const set = loadSet(setFile);
  const state = await deps.checkState(stateFile, { repoRoot: deps.repoRoot, sandboxRoot: deps.sandboxRoot });
  if (state.build_sha !== set.build_sha) {
    throw new Refusal('build-differs', `the instance serves build ${state.build_sha}, the set was made on ${set.build_sha}; start the instance with --build ${set.build_sha}`);
  }
  const jobs = jobsOf(set, deps.repoRoot);
  const pages = join(out, 'pages');
  const resultsFile = join(out, 'results.json');
  if (existsSync(out) && readdirSync(out).length > 0) {
    let owned = false;
    if (existsSync(resultsFile)) {
      try {
        const prev = JSON.parse(readFileSync(resultsFile, 'utf8')) as { kind?: unknown };
        owned = prev?.kind === RESULTS_KIND;
      } catch {
        owned = false;
      }
    }
    if (!owned) {
      throw new Refusal('out-not-empty', `--out ${out} is not empty and does not hold a ${RESULTS_KIND} results.json`);
    }
  }
  for (const p of [pages, resultsFile]) rmSync(p, { recursive: true, force: true });
  mkdirSync(pages, { recursive: true, mode: 0o700 });
  const render = await deps.renderer(state, join(out, `.work-${process.pid}`));
  const at = deps.now().toISOString();
  const images: ImageResult[] = [];
  let rules = '';
  let bypassed = false;
  const check = (dir: string, job: Job, m: Measured | null): FindingsFile['findings'] => {
    if (m === null) throw new Error(`${job.id}: the page was not measured`);
    const size = { name: job.entry.size, width: job.width, height: job.height, touch: job.touch };
    const f = checkPage(join(pages, dir), runFilesOf(dir, m, { baseUrl: state.base_url, size, at }));
    rules = f.rules_version;
    return f.findings;
  };
  const open = async (job: Job): Promise<PageRender> => {
    const r = await render(job);
    if (r.off_origin.length > 0) throw new Error(`${job.id}: ${r.off_origin.length} request(s) to another origin were aborted: ${[...new Set(r.off_origin)].join(', ')}`);
    bypassed ||= r.csp_bypassed;
    return r;
  };
  for (const job of jobs) {
    const e = job.entry;
    const r = await open(job);
    const image: ImageResult = {
      id: job.id, kind: e.kind as 'seeded' | 'clean', size: e.size, view: e.view, page_state: e.page_state, defect: e.defect ?? null,
      planter: r.planter, findings: [], unplanted: null, alarms: [],
    };
    if (r.planter?.ok !== false) {
      const found = check(job.id, job, r.measured);
      image.findings = countFindings(found);
      if (e.kind === 'clean') image.alarms = found.filter(isAlarm).map((f) => `${f.check}: ${f.evidence}`);
      else {
        // The same page and size as a clean entry: the renderer plants nothing.
        const bare = await open({ ...job, entry: { ...e, kind: 'clean' } });
        image.unplanted = countFindings(check(`${job.id}.unplanted`, job, bare.measured));
      }
    }
    images.push(image);
    deps.say(`${job.id} ${e.slug}${r.planter ? ` (${r.planter.ok ? '' : 'PLANTER CHECK FAILED, not counted: '}${r.planter.detail})` : ''}`);
  }
  // The instance is hashed again after the last page, as make-calibration.ts does; no result is kept on a mismatch.
  await deps.checkState(stateFile, { repoRoot: deps.repoRoot, sandboxRoot: deps.sandboxRoot, live: false });
  const results: Results = {
    schema: 1, kind: RESULTS_KIND, ran_at: at, set_sha256: sha256(readFileSync(setFile)), seed_id: state.seed_id, build_sha: state.build_sha,
    rules_version: rules, axe_version: AXE_VERSION, csp_bypassed: bypassed, images,
  };
  writeFileSync(resultsFile, resultsJson(results));
  const t = tally(images);
  deps.say(`caught ${t.code.decisive} of ${t.code.seeded} seeded images of the code-decided kinds; false alarms on ${t.false_alarms.length} of ${t.clean} clean images; ${resultsFile}`);
  return EXIT.ok;
}

/** `p` (links followed, missing tail allowed) lies under <host root>/scratch/ (/pantheon/scratch/ on dragon). */
function underScratch(p: string): boolean {
  let probe = resolve(p);
  while (!existsSync(probe)) probe = dirname(probe);
  const real = join(realpathSync(probe), relative(probe, resolve(p)));
  return real.startsWith(`${join(hostRoot(), 'scratch')}/`);
}

/** results.json's text: one line per image. */
export function resultsJson(r: Results): string {
  const { images, ...head } = r;
  return `${JSON.stringify(head, null, 2).replace(/\n}$/, '')},\n  "images": [\n${images.map((i) => `    ${JSON.stringify(i)}`).join(',\n')}\n  ]\n}\n`;
}

// ------------------------------------------------------------------------------------------ the section

export const SECTION_BEGIN = '<!-- code-calibration:begin -->';
export const SECTION_END = '<!-- code-calibration:end -->';
/** The calibrated judge, by its row in section 5. */
const JUDGE = 'gemini-4-hydrogen';
/** Distinct false-alarm evidence lines shown before "and N more". */
const EVIDENCE_ROWS = 10;

export interface JudgeRow { caught: Record<DefectId, { caught: number; of: number }>; false_alarms: number }

/** The judge's row of the candidate table in section 5 (between calibration-table.ts's markers). */
export function judgeRowOf(doc: string): JudgeRow {
  const table = /<!-- calibration-table:begin -->\n([\s\S]*?)\n<!-- calibration-table:end -->/.exec(doc)?.[1];
  const lines = table?.split('\n') ?? [];
  const cells = (l: string): string[] => l.split('|').slice(1, -1).map((c) => c.trim());
  const head = cells(lines[0] ?? '');
  const line = lines.find((l) => l.startsWith(`| \`${JUDGE}\` |`));
  if (line === undefined) throw new Refusal('no-judge-row', `section 5 has no row of ${JUDGE}`);
  const row = cells(line);
  const cell = (name: string): string => row[head.findIndex((h) => h === name || h.startsWith(`${name} (`))] ?? '';
  const caught = Object.fromEntries(DEFECT_IDS.map((d) => {
    const m = /^(\d+)\/(\d+)$/.exec(cell(d));
    if (!m) throw new Refusal('no-judge-row', `section 5 has no caught count of ${JUDGE} for ${d}`);
    return [d, { caught: Number(m[1]), of: Number(m[2]) }];
  })) as JudgeRow['caught'];
  const fa = /^\d+/.exec(cell('False alarms'));
  if (!fa) throw new Refusal('no-judge-row', `section 5 has no false-alarm count of ${JUDGE}`);
  return { caught, false_alarms: Number(fa[0]) };
}

/** Reads results.json strictly: its schema, and exactly the seeded and clean entries of the set it was made from. */
export function readResults(text: string, set: CalibrationSet, setText: string): Results {
  const r = JSON.parse(text) as Results;
  if (r?.schema !== 1 || r.kind !== RESULTS_KIND || !Array.isArray(r.images)) throw new Refusal('bad-results', 'not a results file of code-calibration.ts (schema 1)');
  if (r.set_sha256 !== sha256(setText)) throw new Refusal('set-differs', `the results were made from another ${SET_REL}`);
  const want = set.entries.filter((e) => e.kind !== 'injection').map((e) => `${e.id} ${e.kind} ${e.defect ?? null}`);
  const got = r.images.map((i) => `${i.id} ${i.kind} ${i.defect}`);
  if (want.join('\n') !== got.join('\n')) throw new Refusal('set-differs', `the results do not hold every seeded and clean entry of ${SET_REL}, in its order`);
  return r;
}

const WIDTH = 116;
/** A paragraph or a bullet (`- `), wrapped as the document is. */
function wrap(text: string): string {
  const indent = text.startsWith('- ') ? '  ' : '';
  const out: string[] = [];
  let line = '';
  for (const w of text.split(' ')) {
    if (line !== '' && `${line} ${w}`.length > WIDTH) {
      out.push(line);
      line = `${indent}${w}`;
    } else line = line === '' ? w : `${line} ${w}`;
  }
  return [...out, line].join('\n');
}

const table = (head: string[], rows: (string | number)[][]): string =>
  [`| ${head.join(' | ')} |`, `|${head.map(() => '---|').join('')}`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const KIND_NAME: Readonly<Record<DefectId, string>> = {
  'clipped-text': 'clipped text', 'sideways-overflow': 'sideways overflow', 'overlapping-controls': 'overlapping controls',
  'primary-control-removed': 'primary control removed', 'chrome-fills-first-screen': 'chrome filling the first screen',
  'small-targets': '20px targets', 'low-contrast': 'low contrast',
};
const ids = (xs: readonly string[]): string => (xs.length === 0 ? 'none' : xs.join(', '));
const code = (xs: readonly string[]): string => (xs.length === 0 ? 'none' : xs.map((x) => `\`${x}\``).join(', '));

/** The section's text, markers included. A pure function of its arguments: the same results give the same bytes. */
export function renderSection(r: Results, judge: JudgeRow): string {
  const t = tally(r.images);
  const c = t.code;
  const fraction = c.fraction === null ? 'no image counted' : c.fraction.toFixed(2);
  const side = c.fraction === null ? 'not comparable with' : c.fraction >= REFERENCE_LINE ? 'at or above' : 'under';
  const unchanged = r.images.filter((i) => c.already.includes(i.id) && !c.added.includes(i.id)).map((i) => i.id);
  const notCounted = r.images.filter((i) => i.kind === 'seeded' && i.planter?.ok !== true);
  const flagKinds = t.kinds.filter((k) => !CODE_KINDS.includes(k.defect) && KIND_CHECKS[k.defect].length > 0);
  const alarmChecks = t.false_alarms_by_check.map((x) => x.check);
  const primary = t.kinds.find((k) => k.defect === 'primary-control-removed') as KindRow;
  const jp = judge.caught['primary-control-removed'];

  const evidence = new Map<string, Set<string>>();
  for (const i of r.images) for (const a of i.alarms) evidence.set(a, (evidence.get(a) ?? new Set()).add(i.id));
  const ranked = [...evidence].map(([text, on]) => ({ text, n: on.size })).sort((a, b) => b.n - a.n || (a.text < b.text ? -1 : 1));
  const cleanSizes = [...new Set(r.images.filter((i) => i.kind === 'clean').map((i) => i.size))].sort();
  const phoneUnplanted = r.images.filter((i) => i.kind === 'seeded' && i.size === 'phone' && i.unplanted !== null);
  const phoneMajors = new Map<string, Set<string>>();
  for (const i of phoneUnplanted) {
    for (const f of i.unplanted ?? []) {
      if (f.class === 'decisive' && f.severity === 'major' && f.count > 0) {
        phoneMajors.set(f.check, (phoneMajors.get(f.check) ?? new Set()).add(i.id));
      }
    }
  }
  const phoneMajorSummary = [...phoneMajors]
    .sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))
    .map(([chk, on]) => `\`${chk}\` on ${on.size} of ${phoneUnplanted.length}`);

  const parts = [
    SECTION_BEGIN,
    '## 14. Code against the calibration set (story code-calibration)',
    '',
    wrap(`Written by \`scripts/ui-quality/code-calibration.ts section\` from the stored results (\`${RECORD_REL}\`); nothing between the markers is edited by hand.`
      + ` On ${r.ran_at.slice(0, 10)} the script rendered the set's ${r.images.filter((i) => i.kind === 'seeded').length} seeded and ${t.clean} clean pages live, from a look instance of the set's own seed`
      + ` (\`${r.seed_id.slice(0, 12)}\`) and build (\`${r.build_sha.slice(0, 12)}\`), with the set's own planters${r.csp_bypassed ? ' (in a browser context with CSP bypassed)' : ''}.`
      + ` It measured each page with the crawler's facts and axe passes (keeping the set's own browser context, including pixel ratio 2 on phone) and checked it with the live rules of \`ariadne check\` (rules ${r.rules_version}, axe-core ${r.axe_version}). No model was called.`
      + ' The injection images are about the judge and were not rendered.'),
    '',
    '### 14.1 Summary',
    '',
    wrap(`- **Caught: ${c.decisive} of the ${c.seeded} seeded images (${fraction})** of the five kinds code is meant to decide, each by a decisive finding; ${side} the ${REFERENCE_LINE.toFixed(2)} reference line (the caught-fraction part of the judge's bar, section 2, which is over the five judged kinds, not these five).`
      + ` Caught by a flag only: ${c.flag}. Missed: ${c.missed}.`),
    wrap(`- **False alarms: ${t.false_alarms.length} of the ${t.clean} clean images** (Hydrogen: ${judge.false_alarms}; the judge's bar allows at most 2, so code is over that limit).`
      + (alarmChecks.length === 0 ? '' : ` On those ${t.clean} ${cleanSizes.join('/')} clean images, raised by ${code(alarmChecks)}${alarmChecks.length === 1 ? ' alone; no other check raised one' : ''} (14.3).`)),
    wrap(`- **What a catch proves.** On ${c.already.length} of the ${c.decisive} caught images the page has a decisive finding of the same check with nothing planted. The defect added decisive findings on ${c.added.length} of the ${c.decisive}.`
      + (unchanged.length === 0 ? '' : ` On ${ids(unchanged)} it added none: the page fails that check without the defect, so the catch does not show that code saw it.`)),
    wrap(`- The figures are a reference. They change nothing in decision 29 (the judge's drift guard), in the judge's eligibility (sections 2 and 5) or in the rules of \`ariadne check\`.`),
    '',
    '### 14.2 Per seeded kind',
    '',
    wrap('"Caught by a decisive finding" and "by a flag only" count images with a finding of the kind\'s own checks; a finding of another check is not a catch. "Page already had one" and "defect added some" compare the decisive findings with those of the same page with nothing planted.'),
    '',
    table(
      ['Kind', 'Checks', 'Seeded images', 'Caught by a decisive finding', 'Caught by a flag only', 'Missed', 'Page already had one', 'Defect added some', 'Hydrogen caught (section 5)'],
      t.kinds.map((k) => {
        const j = judge.caught[k.defect];
        const own = KIND_CHECKS[k.defect];
        const figures = own.length === 0 ? ['not decidable', 'not decidable', 'not decidable', '—', '—'] : [k.decisive, k.flag, k.missed, k.already.length, k.added.length];
        return [KIND_NAME[k.defect], own.length === 0 ? '—' : code(own), k.seeded, ...figures, `${j.caught}/${j.of}`];
      }),
    ),
    '',
    wrap(`**Primary control removed: not decidable by code without a declared primary control.** Nothing tells the rules which control a screen's task needs, so a page that lost it looks like a page that never had it.`
      + ` The ${primary.seeded} seeded images are in no caught or missed count (Hydrogen caught ${jp.caught} of ${jp.of}). Code could decide it with a declared primary control per screen, or with a diff of two crawls: a control of the earlier crawl that is gone from the same screen in the later one.`),
    '',
    ...flagKinds.flatMap((k) => [wrap(`**${KIND_NAME[k.defect].replace(/^./, (x) => x.toUpperCase())}: flagged, never decided.** The rules send an overlap to the judge to confirm. Flagged on ${k.flag} of ${k.seeded} seeded images; outside the caught fraction.`), '']),
    wrap(notCounted.length === 0
      ? `Every planter's own in-page check held on the live page, so every seeded image is counted.`
      : `Not counted, because the planter's own in-page check failed on the live page: ${notCounted.map((i) => `${i.id} (${i.planter?.detail ?? 'no check'})`).join('; ')}.`),
    '',
    '### 14.3 False alarms on the clean images',
    '',
    wrap(`A false alarm is any decisive finding of severity major on a clean image. The ${t.clean} clean images are ${cleanSizes.join('/')} only (no phone capture of the unfixed UI was confirmed clean) and are those the ui-designer confirmed without a blocker or major defect, so the count holds disagreements about severity as well as wrong measurements.`),
    '',
    ...(t.false_alarms_by_check.length === 0 ? ['None.'] : [
      table(['Check', 'Clean images', 'Findings', 'Images'], t.false_alarms_by_check.map((x) => [`\`${x.check}\``, `${x.images.length} of ${t.clean}`, x.findings, x.images.length === t.clean ? 'all' : ids(x.images)])),
      '',
      table(['What was found', 'Clean images'], ranked.slice(0, EVIDENCE_ROWS).map((x) => [x.text.replaceAll('|', '\\|'), x.n])),
      ...(ranked.length > EVIDENCE_ROWS ? ['', `And ${ranked.length - EVIDENCE_ROWS} more.`] : []),
    ]),
    ...(phoneUnplanted.length === 0 ? [] : [
      '',
      wrap(`Unplanted phone pages (not confirmed clean, so not counted as false alarms): across the ${phoneUnplanted.length} seeded phone pages rendered with nothing planted, decisive major findings appeared for `
        + (phoneMajorSummary.length === 0 ? 'no check' : phoneMajorSummary.join(', ')) + '.'),
    ]),
    '',
    '### 14.4 Per seeded image',
    '',
    wrap("Findings of the kind's own checks, decisive / flagged, with the defect and on the same page with nothing planted. Axe's failing texts are recorded up to 200 per page, and the rest count as one finding."),
    '',
    table(['Image', 'Kind', 'Size, view, state', 'With the defect', 'Nothing planted', 'Result'], r.images.filter((i) => i.kind === 'seeded').map((i) => {
      const d = i.defect as DefectId;
      const pair = (fs: readonly FindingCount[] | null): string => {
        if (fs === null || KIND_CHECKS[d].length === 0) return '—';
        const n = ofKind(d, fs);
        return `${n.decisive} / ${n.flag}`;
      };
      const word: Record<Outcome, string> = { decisive: 'caught', flag: 'flag only', missed: 'missed', 'not-decidable': 'not decidable', 'not-counted': 'not counted' };
      const o = outcomeOf(i);
      return [i.id, KIND_NAME[d], `${i.size}, ${i.view}, ${i.page_state}`, o === 'not-counted' ? '—' : pair(i.findings), pair(i.unplanted), word[o]];
    })),
    SECTION_END,
  ];
  return parts.join('\n');
}

/** The section in `doc`, markers included, or null when there is none. */
export function sectionIn(doc: string): string | null {
  const [a, b] = [doc.indexOf(SECTION_BEGIN), doc.indexOf(SECTION_END)];
  if (a < 0 && b < 0) return null;
  if (a < 0 || b < a) throw new Refusal('bad-markers', `the document does not hold ${SECTION_BEGIN} before ${SECTION_END}`);
  return doc.slice(a, b + SECTION_END.length);
}

/** `doc` with the section in its place: between its markers, or after a blank line at the end the first time. */
export function placeSection(doc: string, section: string): string {
  const old = sectionIn(doc);
  return old === null ? `${doc.trimEnd()}\n\n${section}\n` : doc.replace(old, () => section);
}

function sectionCommand(o: { results: string; write?: string; check?: string }, deps: Deps): number {
  const setFile = join(deps.repoRoot, SET_REL);
  const results = readResults(readFileSync(o.results, 'utf8'), loadSet(setFile), readFileSync(setFile, 'utf8'));
  const docFile = o.write ?? o.check ?? join(deps.repoRoot, DOC_REL);
  const doc = readFileSync(docFile, 'utf8');
  const section = renderSection(results, judgeRowOf(doc));
  if (o.write !== undefined) {
    writeFileSync(docFile, placeSection(doc, section));
    deps.say(`wrote the section to ${docFile}`);
  } else if (o.check !== undefined) {
    if (sectionIn(doc) !== section) {
      deps.say(`${docFile} does not hold the section these results give`);
      return EXIT.differs;
    }
    deps.say(`${docFile} holds the section these results give`);
  } else process.stdout.write(`${section}\n`);
  return EXIT.ok;
}

// ------------------------------------------------------------------------------------------ main

export async function main(argv: readonly string[], deps: Deps = productionDeps()): Promise<number> {
  process.umask(0o077);
  try {
    const [verb, ...rest] = argv;
    const opt = { type: 'string' } as const;
    if (verb === 'run') {
      const { values: v } = parseArgs({ args: rest, options: { state: opt, out: opt } });
      if (v.state === undefined) throw new Refusal('usage', 'run needs --state', EXIT.usage);
      return await run(resolve(v.state), resolve(v.out ?? DEFAULT_OUT), deps);
    }
    if (verb === 'section') {
      const { values: v } = parseArgs({ args: rest, options: { results: opt, write: opt, check: opt } });
      if (v.results === undefined) throw new Refusal('usage', 'section needs --results', EXIT.usage);
      if (v.write !== undefined && v.check !== undefined) throw new Refusal('usage', '--write and --check exclude each other', EXIT.usage);
      return sectionCommand({ results: v.results, write: v.write, check: v.check }, deps);
    }
    throw new Refusal('usage', 'the first argument is run or section', EXIT.usage);
  } catch (e) {
    if (e instanceof Refusal) {
      deps.say(e.message);
      return e.code;
    }
    if ((e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS') === true) {
      deps.say((e as Error).message);
      return EXIT.usage;
    }
    deps.say(`failed: ${(e as Error).message}`);
    return EXIT.failed;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), () => process.exit(EXIT.failed));
}
