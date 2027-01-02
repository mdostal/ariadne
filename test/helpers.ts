import { canonicalJson, type CrawlConfig } from '../src/config.ts';
import { SCHEMA_VERSION, type Graph, type RawControl, type RawPage, type State } from '../src/model.ts';

/**
 * The object configHash(cfg) hashes (canonicalJson, sha256), written out from the documented rule so
 * the hand-built formulas in the tests share one oracle: minus outDir and role.storageState; a null
 * measureConfig, empty priorityRules and default frontier weights left out; budget fields added after
 * configHash existed left out at their defaults (replayChainLimit 10, hardMaxStates 5000); the
 * run-queue settings (`queue`) always left out; each `suggest` field left out at its default
 * (enabled true, betweennessEvery 25); the post-crawl tool settings (`measure`, `contrast`, `guide`:
 * the digest, the contrast pass and the guide) always left out; `motion` (D22, beta) always left out;
 * politeness.maxLoadWaitSec left out at its default (120); fakeMediaDevices left out at false.
 * The defaults are literals here on purpose: the oracle must not read them from the code it checks.
 */
export function hashedConfigFields(cfg: CrawlConfig): Record<string, unknown> {
  const { outDir: _o, role: { storageState: _s, ...role }, measureConfig, priorityRules, frontier: { plateau, ...frontierWeights }, budget: { replayChainLimit, hardMaxStates, ...budget }, politeness: { maxLoadWaitSec, ...politeness }, queue: _q, suggest, quality, measure: _m, contrast: _c, guide: _g, diff: _d, motion: _mo, pin: _p, safety: { webSocketBlock, webSocketAllowActions, clerkDevHandshake, ...safety }, fakeMediaDevices, ...rest } = cfg;
  // frontier.plateau (crawl-mode-flows) is left out at its default, 25.
  const weights = { ...frontierWeights, ...(plateau !== undefined && plateau !== 25 ? { plateau } : {}) };
  // suggest (flow-suggester) & quality (quality-facts-collector): each field left out at its default.
  const sg = {
    ...(suggest?.enabled !== undefined && suggest.enabled !== true ? { enabled: suggest.enabled } : {}),
    ...(suggest?.betweennessEvery !== undefined && suggest.betweennessEvery !== 25 ? { betweennessEvery: suggest.betweennessEvery } : {}),
  };
  const qf = {
    ...(quality?.facts !== undefined && quality.facts !== true ? { facts: quality.facts } : {}),
    ...(quality?.axe !== undefined && quality.axe !== true ? { axe: quality.axe } : {}),
  };
  return {
    ...rest,
    politeness: { ...politeness, ...(maxLoadWaitSec !== undefined && maxLoadWaitSec !== 120 ? { maxLoadWaitSec } : {}) },
    // D16: safety.webSocketBlock, webSocketAllowActions and clerkDevHandshake are left out at their
    // defaults ([], [] and null); D17: the pin block never counts (the start URL it sets does).
    safety: {
      ...safety, ...(webSocketBlock.length > 0 ? { webSocketBlock } : {}), ...((webSocketAllowActions?.length ?? 0) > 0 ? { webSocketAllowActions } : {}),
      ...(clerkDevHandshake != null ? { clerkDevHandshake } : {}),
    },
    role,
    budget: { ...budget, ...(replayChainLimit !== 10 ? { replayChainLimit } : {}), ...(hardMaxStates !== 5000 ? { hardMaxStates } : {}) },
    ...(measureConfig != null ? { measureConfig } : {}),
    ...(priorityRules.length > 0 ? { priorityRules } : {}),
    ...(canonicalJson(weights) !== canonicalJson({ goal: 1, novelty: 0.5, depthPenalty: 0.1 }) ? { frontier: weights } : {}),
    ...(Object.keys(sg).length > 0 ? { suggest: sg } : {}),
    ...(Object.keys(qf).length > 0 ? { quality: qf } : {}),
    ...(fakeMediaDevices === true ? { fakeMediaDevices } : {}),
  };
}

export function rawControl(over: Partial<RawControl> = {}): RawControl {
  const role = over.role ?? 'button';
  const name = over.name ?? 'Open';
  return {
    key: `${role}|${name}|0`, role, name, nth: 0, tag: role === 'link' ? 'a' : 'button', type: null, href: null,
    target: null, download: false, testId: null, css: 'body > button', inForm: false, isSubmit: false,
    disabled: false, expanded: null, selected: false, options: null, inDialog: false, ignored: false,
    box: { x: 0, y: 0, width: 10, height: 10 }, visibility: 'visible',
    required: null, groupId: null, landmark: null, navLandmark: null,
    ...over,
  };
}

export function rawPage(over: Partial<RawPage> = {}): RawPage {
  return {
    url: 'https://app.test/', title: 'T', headings: [], dialogs: [], selectedTabs: [], textLength: 0, wordCount: 0, sectionCount: 0,
    pageHeight: 800, controls: [], landmarks: null, stepMarkers: null, styles: null, contrastSamples: null,
    ...over,
  };
}

/** A small v2 graph: two states, a blocked edge, and every v2 field null (depthCapped false). */
export function sampleGraph(): Graph {
  const control = (key: string, risk: Graph['states'][0]['controls'][0]['risk'] = null) => ({
    key, role: 'button', name: key, tag: 'button',
    selector: { role: 'button', name: key, nth: 0, testId: null, css: 'button' },
    box: { x: 1, y: 2, width: 3, height: 4 }, visibility: 'visible' as const, disabled: false, inDialog: false,
    href: null, risk, riskReason: risk ? 'test' : null,
    required: null, groupId: null, landmark: null, navLandmark: null,
  });
  // The v2 State fields: nothing collected, not depth-capped.
  const v2 = { depthCapped: false, screenshot: null, landmarks: null, stepMarkers: null, styles: null, contrastSamples: null, audits: null };
  return {
    snapshot: {
      id: 'snap-1', schemaVersion: SCHEMA_VERSION, target: 't', startUrl: 'https://x.test/', appVersion: 'v1',
      role: 'signed-out', viewport: { name: 'desktop', width: 1280, height: 800, class: 'desktop' },
      crawlSet: null, mode: 'bounded', theme: 'default', configHash: 'c'.repeat(64), measureConfigHash: null, exemplar: null, robots: null,
      startedAt: '2026-11-16T00:00:00Z',
      finishedAt: '2026-11-16T00:01:00Z', status: 'complete', stopReason: null, ariadneVersion: '0.1.0',
      budget: { maxStates: 10 },
      stats: { actionsPerformed: 1, actionsFailed: 0, replays: 0, unreachableStates: 0, blockedRequests: 2, nearDuplicateMerges: 0, budgetSkips: 0, elapsedSec: 60, screenshotSec: 0, auditSec: null, styleSec: null, checkpointSec: 0 },
    },
    states: [
      { id: 'a', url: 'https://x.test/', route: '/', title: 'Home', headings: ['Hi'], dialogs: [], selectedTabs: [], depth: 0, entryUrl: 'https://x.test/', parent: null, via: null, textLength: 10, pageHeight: 900, controls: [control('Open'), control('Delete', 'destructive')], discoveredAt: 'x', explored: true, actionsCapped: 0, ...v2 },
      { id: 'b', url: 'https://x.test/', route: '/', title: 'Home', headings: [], dialogs: ['Menu'], selectedTabs: [], depth: 1, entryUrl: null, parent: 'a', via: { type: 'click', controlKey: 'Open', value: null }, textLength: 10, pageHeight: 900, controls: [control('Open'), control('Close'), control('Pricing')], discoveredAt: 'x', explored: true, actionsCapped: 0, ...v2 },
    ],
    edges: [
      { from: 'a', to: 'b', action: { type: 'click', controlKey: 'Open', value: null }, label: 'click Open', activated: true, risk: null, targetUrl: null, note: null },
      { from: 'a', to: null, action: { type: 'click', controlKey: 'Delete', value: null }, label: 'click Delete', activated: false, risk: 'destructive', targetUrl: null, note: 'test' },
    ],
  };
}

/**
 * A state with each audit engine's `sec` set to 0 (quality-facts-collector): `audits.engines.<engine>.sec`
 * is how long the engine took on this run, a run statistic like discoveredAt, so two crawls of the same
 * app compare equal only without it. Everything else in `audits` (rules, counts, boxes, contrast) stays.
 */
export function untimedAudits<T extends Pick<State, 'audits'>>(s: T): T {
  if (s.audits === null) return s;
  const { axe, ibm } = s.audits.engines;
  return {
    ...s,
    audits: {
      ...s.audits,
      engines: { axe: axe === null ? null : { ...axe, sec: 0 }, ibm: ibm === null ? null : { ...ibm, sec: 0 } },
    },
  };
}
