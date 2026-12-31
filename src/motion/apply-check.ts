// `ariadne motion apply --check <url> --patch <dir> [--run <dir>] [--json]` (beta, story motion-picks-apply, D-D;
// docs/motion-offer.md "Applying picks"). Loads a build of the site with the patch applied, once, in the read-only probe
// browser (src/crawl/probe-browser.ts), and reports for each pick of the patch's class-map.json:
//
//   present         how many elements its selectors match (its hook selectors when it has none) and how many carry
//                   its hook; none is a `missing` finding. A selector that does not parse is skipped and said.
//   measured        the computed transition of the element (and its ::before, ::after, ::backdrop): the longest
//                   duration and the properties, against the option's spec (`spec` finding); easing is reported only.
//                   A hook whose classes are on another element (the viewer's dialog, made by its script) is measured
//                   there, after its trigger.
//   reduced motion  the same page again under prefers-reduced-motion: reduce, each trigger driven: every computed
//                   transition-duration of the element, its ::before and ::after, and every animation in it, 1 ms or
//                   less (`reduced-motion` finding otherwise)
//   focus twin      a hover's end state of the spec's properties, then the focus end state reached with Tab (at most
//                   50 presses): they must be equal (`focus` finding)
//   layout          before and after each end state (hover, focus, press), nothing outside the element's container
//                   (its parent) moves by more than 0.5 px; dialogs left out (`layout` finding)
//   motion          when --run has a motion.json (S2), its probes whose control is a selector's key
//
// A private pick is checked for presence only. Selectors, hooks and spec come from class-map.json; no catalogue is
// read. Requests: GET and HEAD only, to the given URL's origin only (refuseRequest; every other one is aborted). A
// loopback URL is the default; any other is loaded only because it was typed here (never one from a file), and the
// report says so. Every step is raced against one deadline (detectTimeoutMs) and the browser is closed on every exit.
// Read only: nothing is written anywhere. Exit 0 no finding, 1 findings, 2 a usage error or a page that cannot be
// checked (it does not load, times out). accessibility_findings counts the reduced-motion, focus and layout findings
// (the story metric motion.apply.accessibility_findings_after).
import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildConfig, ConfigError, signedInProbeRefusal, type CrawlConfig } from '../config.ts';
import { checkProbeUrl, detectTimeoutMs } from '../crawl/breakpoints.ts';
import { openProbePage, ProbeRefusedError, type ProbePage } from '../crawl/probe-browser.ts';
import { MOTION_TRIGGERS, type MotionTrigger } from './catalogue.ts';
import { readMotionFile, type MotionFile, type MotionMeasures } from './contract.ts';
import { applyReason, CLASS_MAP_FILE, CLASS_MAP_KIND, CLASS_MAP_SCHEMA, MAP_CSS_MAX, type ApplyHook, type ApplySelector } from './apply.ts';
import { MOTION_ID_RE } from './picks.ts';
import { ContractReadError, readContractFile } from './read-file.ts';
import { MOTION_USAGE } from './usage.ts';

export const APPLY_CHECK_KIND = 'ariadne-motion-apply-check';
export const APPLY_CHECK_SCHEMA = 1;
/** The most a class-map.json may hold; a larger one is refused unread. */
export const CLASS_MAP_MAX_BYTES = 256 * 1024;
/** Tab presses to reach an element from the keyboard. */
export const TAB_LIMIT = 50;
/** How long one end state may take to settle (its transitions finished). */
const SETTLE_CAP_MS = 2000;

export type CheckFindingType = 'missing' | 'spec' | 'reduced-motion' | 'focus' | 'layout';
const ACCESSIBILITY: readonly CheckFindingType[] = ['reduced-motion', 'focus', 'layout'];

/** One class-map.json entry as the check reads it. */
export interface CheckEntry {
  kind: string;
  option: string;
  source: 'public' | 'private';
  hooks: ApplyHook[];
  classes: string[];
  selectors: ApplySelector[];
  spec: { durationMs: number; properties: string[] } | null;
  trigger: MotionTrigger[];
}

export interface PickReport {
  kind: string;
  option: string;
  source: 'public' | 'private';
  present: { matched: number; hooked: number };
  /** The measured transition (null for a private pick, or one not present). */
  measured: { durationMs: number; properties: string[]; easing: string[] } | null;
  spec: { durationMs: number; properties: string[] } | null;
  notes: string[];
  findings: { type: CheckFindingType; message: string }[];
  /** S2: the run's motion.json probes on this pick's sampled controls. */
  motion?: { id: string; type: string; enter: MotionMeasures }[];
}

export interface ApplyCheckReport {
  schema: typeof APPLY_CHECK_SCHEMA;
  kind: typeof APPLY_CHECK_KIND;
  url: string;
  notes: string[];
  picks: PickReport[];
  /** reduced-motion, focus and layout findings: the story metric motion.apply.accessibility_findings_after. */
  accessibility_findings: number;
}

/** A patch folder, run folder or URL the check cannot use: exit 2. */
export class ApplyCheckError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const CLASS_RE = /^-?[_a-zA-Z][\w-]*$/;
const ATTR_RE = /^data-[a-z0-9-]+=[^"'\]\s=]+$/;

/** Reads and checks `<patch>/class-map.json` (bounded, regular file only). Errors name class-map.json, never a path. */
export function readClassMap(patchDir: string): CheckEntry[] {
  const fail = (why: string): never => {
    throw new ApplyCheckError(`${CLASS_MAP_FILE}: ${why}`);
  };
  let text: string | null = null;
  try {
    text = readContractFile(join(patchDir, CLASS_MAP_FILE), CLASS_MAP_MAX_BYTES);
  } catch (e) {
    fail(e instanceof ContractReadError ? e.message : 'cannot be read');
  }
  if (text === null) fail('is not in the --patch folder (give the folder apply wrote)');
  let raw: unknown;
  try {
    raw = JSON.parse(text as string);
  } catch {
    fail('is not valid JSON');
  }
  if (!isObj(raw) || raw.schema !== CLASS_MAP_SCHEMA || raw.kind !== CLASS_MAP_KIND) fail(`is not a ${CLASS_MAP_KIND} file of schema ${CLASS_MAP_SCHEMA}`);
  const r = raw as Obj;
  if (!Array.isArray(r.entries)) fail('entries must be a list');
  if ((r.entries as unknown[]).length === 0) fail('has no entries: nothing to check');
  return (r.entries as unknown[]).map((v, i): CheckEntry => {
    const at = `entries[${i}]`;
    if (!isObj(v)) fail(`${at} must be an object`);
    const e = v as Obj;
    const id = (x: unknown, f: string) => (typeof x === 'string' && MOTION_ID_RE.test(x) ? x : fail(`${at}.${f} must be an id`));
    const source = e.source === 'public' || e.source === 'private' ? e.source : fail(`${at}.source must be public or private`);
    if (!Array.isArray(e.hooks) || e.hooks.length === 0) fail(`${at}.hooks must be a non-empty list`);
    const hooks = (e.hooks as unknown[]).map((h, k): ApplyHook => {
      if (!isObj(h) || (h.type !== 'class' && h.type !== 'attribute')) fail(`${at}.hooks[${k}].type must be class or attribute`);
      const hh = h as Obj;
      const ok = typeof hh.value === 'string' && (hh.type === 'class' ? CLASS_RE.test(hh.value) : ATTR_RE.test(hh.value));
      if (!ok) fail(`${at}.hooks[${k}].value is not a ${hh.type === 'class' ? 'class name' : 'data-x=value attribute'}`);
      return { type: hh.type as ApplyHook['type'], value: hh.value as string };
    });
    const classes = e.classes === undefined ? [] : Array.isArray(e.classes) && e.classes.every((c) => typeof c === 'string' && CLASS_RE.test(c)) ? (e.classes as string[]) : fail(`${at}.classes must be class names`);
    if (!Array.isArray(e.selectors)) fail(`${at}.selectors must be a list`);
    const selectors = (e.selectors as unknown[]).map((s, k): ApplySelector => {
      if (!isObj(s) || typeof s.css !== 'string' || s.css.length > MAP_CSS_MAX || /[{};]|[\u0000-\u001f\u007f]/.test(s.css)) fail(`${at}.selectors[${k}].css must be a selector list (at most ${MAP_CSS_MAX} characters)`);
      const ss = s as Obj;
      const strOrNull = (x: unknown, f: string) => (x === null || x === undefined ? null : typeof x === 'string' && x.length <= 300 ? x : fail(`${at}.selectors[${k}].${f} must be a string or null`));
      return { css: ss.css as string, key: strOrNull(ss.key, 'key'), state: strOrNull(ss.state, 'state') };
    });
    let spec: CheckEntry['spec'] = null;
    if (e.spec !== null && e.spec !== undefined) {
      const sp = isObj(e.spec) ? e.spec : fail(`${at}.spec must be an object or null`);
      const d = sp.durationMs;
      if (typeof d !== 'number' || !Number.isFinite(d) || d < 0) fail(`${at}.spec.durationMs must be a number`);
      if (!Array.isArray(sp.properties) || !sp.properties.every((p) => typeof p === 'string' && /^[a-z-]+$/.test(p))) fail(`${at}.spec.properties must be CSS property names`);
      spec = { durationMs: d as number, properties: [...(sp.properties as string[])] };
    }
    if (source === 'public' && spec === null) fail(`${at}.spec is missing for a public pick`);
    const trigger = e.trigger === undefined ? [] : Array.isArray(e.trigger) && e.trigger.every((t) => (MOTION_TRIGGERS as readonly unknown[]).includes(t)) ? (e.trigger as MotionTrigger[]) : fail(`${at}.trigger must be catalogue triggers`);
    return { kind: id(e.kind, 'kind'), option: id(e.option, 'option'), source, hooks, classes, selectors, spec, trigger };
  });
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** The run's motion.json probes on each entry's sampled controls (their offer keys). */
export function motionJoin(entries: CheckEntry[], motion: MotionFile | null): (PickReport['motion'] | undefined)[] {
  return entries.map((e) => {
    if (!motion) return undefined;
    const keys = new Set(e.selectors.map((s) => s.key).filter((k): k is string => k !== null));
    const probes = motion.probes.filter((p) => p.control !== null && keys.has(p.control));
    return probes.length ? probes.map((p) => ({ id: p.id, type: p.type, enter: p.enter.measures })) : undefined;
  });
}

// The page side: one helper object, installed after each load under a Symbol (it adds no attribute to the page's
// elements). Element references stay in the page; Node passes indexes. Plain JavaScript, sent as text.
const HELPER = `(() => {
  const K = Symbol.for('ariadne.motionApplyCheck');
  if (globalThis[K]) return;
  const els = [];
  const toMs = (v) => { v = String(v).trim(); return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000; };
  const splitTop = (s) => { const out = []; let d = 0; let cur = ''; for (const c of String(s)) { if (c === '(') d++; else if (c === ')') d--; if (c === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else cur += c; } if (cur.trim()) out.push(cur.trim()); return out; };
  const attr = (h) => { const at = h.value.indexOf('='); return [h.value.slice(0, at), h.value.slice(at + 1)]; };
  const hookSel = (h) => h.type === 'class' ? '.' + CSS.escape(h.value) : '[' + attr(h)[0] + '="' + CSS.escape(attr(h)[1]) + '"]';
  const has = (el, h) => h.type === 'class' ? el.classList.contains(h.value) : el.getAttribute(attr(h)[0]) === attr(h)[1];
  // A press checks motion, never navigates or submits: a link or form nobody else handled stays where it is.
  addEventListener('click', (e) => { if (!e.defaultPrevented && e.target instanceof Element && e.target.closest('a[href]')) e.preventDefault(); });
  addEventListener('submit', (e) => e.preventDefault());
  const api = {
    find(e) {
      const skipped = []; const seen = new Set(); const matched = [];
      const sels = e.selectors.length ? e.selectors : e.hooks.map(hookSel);
      for (const s of sels) {
        let list;
        try { list = document.querySelectorAll(s); } catch { skipped.push(s); continue; }
        // Only what is on show: a closed dialog's controls (the viewer's own close button) are not the person's elements.
        for (const el of list) if (!seen.has(el) && el.getClientRects().length > 0) { seen.add(el); matched.push(el); }
      }
      const hooked = matched.filter((el) => e.hooks.some((h) => has(el, h)));
      els.push(hooked[0] ?? null);
      return { index: els.length - 1, skipped, matched: matched.length, hooked: hooked.length };
    },
    measuredFor(i, classes) {
      const t = els[i];
      if (!classes.length || classes.some((c) => t.classList.contains(c))) return i;
      els.push(classes.map((c) => document.querySelector('.' + CSS.escape(c))).find(Boolean) ?? t);
      return els.length - 1;
    },
    point(i) {
      const el = els[i];
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    isActive(i) { return document.activeElement === els[i]; },
    blur() { const a = document.activeElement; if (a && a !== document.body && typeof a.blur === 'function') a.blur(); },
    others(i) {
      const t = els[i]; const box = t.parentElement ?? t;
      els.push([...document.body.querySelectorAll('*')].filter((el) => !box.contains(el) && !el.contains(box) && !el.closest('dialog') && !['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE'].includes(el.tagName)));
      return els.length - 1;
    },
    rects(j) {
      return els[j].map((el) => {
        const r = el.getBoundingClientRect();
        const fixed = getComputedStyle(el).position === 'fixed';
        return [r.left + (fixed ? 0 : scrollX), r.top + (fixed ? 0 : scrollY), r.width, r.height];
      });
    },
    async settle(cap) {
      await Promise.race([Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, cap))]);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
    transitions(i) {
      const el = els[i]; const out = [];
      for (const pseudo of [null, '::before', '::after', '::backdrop']) {
        const cs = getComputedStyle(el, pseudo);
        const props = splitTop(cs.transitionProperty); const durs = splitTop(cs.transitionDuration).map(toMs); const eas = splitTop(cs.transitionTimingFunction);
        props.forEach((p, k) => out.push({ property: p, ms: durs[k % durs.length] || 0, easing: eas[k % eas.length] || '' }));
      }
      return out;
    },
    state(i, props) { const cs = getComputedStyle(els[i]); return Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)])); },
    reduced(i) {
      const el = els[i]; const long = [];
      for (const pseudo of [null, '::before', '::after']) for (const d of splitTop(getComputedStyle(el, pseudo).transitionDuration)) if (toMs(d) > 1) long.push((pseudo || 'the element') + ' has transition-duration ' + d);
      for (const a of el.getAnimations({ subtree: true })) {
        const t = a.effect && a.effect.getComputedTiming();
        const ms = t && typeof t.activeDuration === 'number' ? t.activeDuration : Infinity;
        if (ms > 1) long.push('an animation runs ' + (Number.isFinite(ms) ? Math.round(ms) + ' ms' : 'for ever'));
      }
      return long;
    },
    dialogOpen() { return !!document.querySelector('dialog[open]'); },
  };
  Object.defineProperty(globalThis, K, { value: api });
})()`;

/** Properties whose end state the focus twin compares (those of the spec a person sees move or change). */
const STATE_PROPS = new Set(['transform', 'translate', 'scale', 'rotate', 'opacity', 'box-shadow', 'color', 'background-color', 'border-color', 'outline-color', 'background-size']);

/** One check of one page load, inside the caller's deadline. unbounded-ok: every await here runs inside checkPatch's work, raced against its deadline. */
async function checkOn(probe: ProbePage, url: string, entries: CheckEntry[], config: CrawlConfig): Promise<PickReport[]> {
  const page = probe.page;
  const call = async <T>(expr: string): Promise<T> => (await page.evaluate(`globalThis[Symbol.for('ariadne.motionApplyCheck')].${expr}`)) as T;
  const json = (v: unknown) => JSON.stringify(v);
  const load = async () => {
    let status: number | null = null;
    status = (await probe.goto(url, { hostLoadWait: false }))?.status() ?? null;
    if (status !== null && status >= 400) throw new ApplyCheckError(`${url} answered HTTP ${status}`);
    if (probe.navigationRefused) throw new ApplyCheckError(`${url} navigated away by itself (${probe.navigationRefused.message})`);
    await page.waitForLoadState('networkidle', { timeout: config.politeness.settleTimeoutMs }).catch(() => {});
    await page.evaluate(HELPER);
  };
  const reset = async () => {
    if (await call<boolean>('dialogOpen()')) {
      await page.keyboard.press('Escape');
    }
    await page.mouse.move(0, 0);
    await call('blur()');
    await call(`settle(${SETTLE_CAP_MS})`);
  };
  /** Drives one trigger to its end state; returns a release step, or a finding when the trigger cannot be driven. */
  const drive = async (i: number, trig: MotionTrigger, attributeHook: boolean): Promise<{ release: () => Promise<void>; problem: string | null }> => {
    const none = async () => {};
    if (trig === 'hover') {
      const p = await call<{ x: number; y: number }>(`point(${i})`);
      await page.mouse.move(p.x, p.y);
      return { release: none, problem: null };
    }
    if (trig === 'focus') {
      await call('blur()');
      for (let n = 0; n < TAB_LIMIT; n++) {
        await page.keyboard.press('Tab');
        if (await call<boolean>(`isActive(${i})`)) return { release: async () => call('blur()'), problem: null };
      }
      return { release: async () => call('blur()'), problem: `not reached with Tab in ${TAB_LIMIT} presses, so a keyboard user never sees it` };
    }
    const p = await call<{ x: number; y: number }>(`point(${i})`);
    if (attributeHook) {
      await page.mouse.click(p.x, p.y);
      return { release: none, problem: null };
    }
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    return { release: async () => page.mouse.up(), problem: null };
  };
  const triggersOf = (e: CheckEntry): MotionTrigger[] =>
    (['hover', 'focus', 'press'] as MotionTrigger[]).filter((t) => (t === 'focus' ? e.trigger.includes('focus') || e.trigger.includes('hover') : e.trigger.includes(t)));

  await load();
  const reports: PickReport[] = [];
  for (const e of entries) {
    const found = await call<{ index: number; skipped: string[]; matched: number; hooked: number }>(`find(${json({ selectors: e.selectors.map((s) => s.css), hooks: e.hooks })})`);
    const r: PickReport = {
      kind: e.kind, option: e.option, source: e.source, present: { matched: found.matched, hooked: found.hooked },
      measured: null, spec: e.spec, notes: found.skipped.map((s) => `selector ${JSON.stringify(s)} was skipped: it does not parse`), findings: [],
    };
    reports.push(r);
    if (found.hooked === 0) {
      r.findings.push({ type: 'missing', message: `no element carries its hook (${e.hooks.map((h) => h.value).join(', ')})${found.matched ? `; ${found.matched} matched its selectors` : ''}` });
      continue;
    }
    if (e.source === 'private') {
      r.notes.push('presence only (private)');
      continue;
    }
    const attributeHook = e.hooks.every((h) => h.type === 'attribute');
    const i = found.index;
    const others = await call<number>(`others(${i})`);
    const states: Partial<Record<MotionTrigger, Record<string, string>>> = {};
    const props = (e.spec?.properties ?? []).filter((p) => STATE_PROPS.has(p));
    let measuredAt = -1;
    const movedBy: string[] = [];
    for (const trig of triggersOf(e)) {
      await reset();
      const before = await call<number[][]>(`rects(${others})`);
      const { release, problem } = await drive(i, trig, attributeHook);
      if (problem) r.findings.push({ type: 'focus', message: `${trig}: ${problem}` });
      await call(`settle(${SETTLE_CAP_MS})`);
      const m = await call<number>(`measuredFor(${i}, ${json(e.classes)})`);
      if (measuredAt < 0) {
        measuredAt = m;
        const ts = (await call<{ property: string; ms: number; easing: string }[]>(`transitions(${m})`)).filter((t) => t.ms > 0);
        r.measured = { durationMs: ts.length ? Math.round(Math.max(...ts.map((t) => t.ms)) * 1000) / 1000 : 0, properties: [...new Set(ts.map((t) => t.property))], easing: [...new Set(ts.map((t) => t.easing))] };
      }
      if (!problem) states[trig] = await call<Record<string, string>>(`state(${m}, ${json(props)})`);
      const after = await call<number[][]>(`rects(${others})`);
      const moved = after.map((a, k) => Math.max(...a.map((v, n) => Math.abs(v - (before[k]?.[n] ?? v))))).filter((d) => d > 0.5);
      if (moved.length) movedBy.push(`${trig}: ${moved.length} element${moved.length === 1 ? '' : 's'} (up to ${Math.round(Math.max(...moved) * 10) / 10} px)`);
      await release();
    }
    // One layout finding per pick, naming each end state that moved something.
    if (movedBy.length) r.findings.push({ type: 'layout', message: `outside its container something moved: ${movedBy.join('; ')}` });
    if (e.trigger.includes('hover') && states.hover && states.focus) {
      const differ = props.filter((p) => states.hover![p] !== states.focus![p]);
      if (differ.length) r.findings.push({ type: 'focus', message: `the focus end state is not the hover's (${differ.map((p) => `${p}: hover ${states.hover![p]}, focus ${states.focus![p]}`).join('; ')})` });
    } else if (!e.trigger.includes('hover')) r.notes.push('focus twin: no hover');
    if (r.measured && e.spec) {
      if (Math.abs(r.measured.durationMs - e.spec.durationMs) > 1) r.findings.push({ type: 'spec', message: `its transition lasts ${r.measured.durationMs} ms, the spec ${e.spec.durationMs} ms` });
      const missing = r.measured.properties.includes('all') ? [] : e.spec.properties.filter((p) => !r.measured!.properties.includes(p));
      if (missing.length) r.findings.push({ type: 'spec', message: `it does not transition ${missing.join(', ')} (the spec does)` });
    }
  }

  // The same page under reduced motion: each trigger's end state holds with nothing over 1 ms.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await load();
  for (const [k, e] of entries.entries()) {
    const r = reports[k];
    if (e.source === 'private' || r.present.hooked === 0) continue;
    const found = await call<{ index: number }>(`find(${json({ selectors: e.selectors.map((s) => s.css), hooks: e.hooks })})`);
    const attributeHook = e.hooks.every((h) => h.type === 'attribute');
    for (const trig of triggersOf(e)) {
      await reset();
      const { release } = await drive(found.index, trig, attributeHook);
      const m = await call<number>(`measuredFor(${found.index}, ${json(e.classes)})`);
      const long = await call<string[]>(`reduced(${m})`);
      await release();
      if (long.length) {
        r.findings.push({ type: 'reduced-motion', message: `under reduced motion (${trig}): ${long.slice(0, 3).join('; ')}` });
        break;
      }
    }
  }
  return reports;
}

export interface ApplyCheckDeps {
  /** Tests: the probe browser (default openProbePage). */
  launch?: typeof openProbePage;
  /** The deadline in ms (default detectTimeoutMs of the check's config). */
  checkTimeoutMs?: number;
}

/** Loads `url` and checks each entry. Throws ApplyCheckError (exit 2) when the page cannot be checked; the browser is always closed. */
/** What the report says about the URL itself: a non-loopback host is loaded only because it was typed. */
export function checkNotes(url: string): string[] {
  const u = checkProbeUrl(url);
  return LOOPBACK.has(u.hostname) ? [] : [`${u.host} is not a loopback address: it is loaded only because it was typed on the command line`];
}

export async function checkPatch(url: string, entries: CheckEntry[], deps: ApplyCheckDeps = {}): Promise<{ picks: PickReport[]; notes: string[] }> {
  const u = checkProbeUrl(url);
  const notes = checkNotes(url);
  const config = buildConfig({ target: 'motion-apply-check', startUrl: url });
  const refusal = signedInProbeRefusal(config, 'motion apply --check', 'Check a signed-out build.');
  if (refusal !== null) throw new ApplyCheckError(refusal);
  const origin = u.origin;
  const refuseRequest = (reqUrl: string, method: string): string | null => {
    const m = method.toUpperCase();
    if (m !== 'GET' && m !== 'HEAD') return `${m} (apply --check sends GET and HEAD only)`;
    let o: string;
    try {
      o = new URL(reqUrl).origin;
    } catch {
      return 'not a URL';
    }
    return o === origin ? null : `another origin than ${origin} (apply --check fetches the given URL's origin only)`;
  };
  const timeoutMs = deps.checkTimeoutMs ?? detectTimeoutMs(config);
  let probe: ProbePage | null = null;
  let closed = false;
  const work = (async () => {
    // unbounded-ok: this work is raced against the deadline below (Promise.race([work, stop])).
    const p = await (deps.launch ?? openProbePage)(config, { url, viewport: { width: 1280, height: 800 }, startUrlAsRoot: true, refuseRequest });
    probe = p;
    if (closed) throw new ApplyCheckError('the check was stopped while the browser started');
    // unbounded-ok: this work is raced against the deadline below (Promise.race([work, stop])).
    return checkOn(p, url, entries, config);
  })();
  work.catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  const stop = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ApplyCheckError(`the page timed out: the check did not finish within ${timeoutMs} ms`)), timeoutMs);
  });
  try {
    return { picks: await Promise.race([work, stop]), notes };
  } catch (e) {
    if (e instanceof ApplyCheckError) throw e;
    if (e instanceof ProbeRefusedError) throw new ApplyCheckError(`${url} was not loaded: ${e.reason}${/timed out|timeout/i.test(e.reason) ? ' (the page timed out)' : ''}`);
    const msg = (e as Error)?.message?.split('\n')[0] ?? String(e);
    throw new ApplyCheckError(/timeout|timed out/i.test(msg) ? `the page timed out: ${msg}` : `the page could not be checked: ${msg}`);
  } finally {
    closed = true;
    clearTimeout(timer);
    await (probe as ProbePage | null)?.close();
    void work.then(() => {}, () => {}).finally(() => (probe as ProbePage | null)?.close());
  }
}

/** The report's text: one line per pick, then the accessibility count. */
export function applyCheckText(r: ApplyCheckReport): string {
  const lines = r.picks.map((p) => {
    const present = `present ${p.present.hooked} of ${p.present.matched}`;
    const what = p.source === 'private' ? 'presence only (private)' : `measured ${p.measured ? `${p.measured.durationMs} ms` : 'nothing'}, spec ${p.spec ? `${p.spec.durationMs} ms` : 'none'}`;
    return `${p.kind} ${p.option}: ${present}, ${what}: ${p.findings.length ? [...new Set(p.findings.map((f) => f.type))].join(', ') : 'ok'}`;
  });
  return `${lines.join('\n')}\naccessibility findings: ${r.accessibility_findings}\n`;
}

const usage = (line: string): number => {
  console.error(`${line}\nUsage:\n${MOTION_USAGE}`);
  return 2;
};

/** `ariadne motion apply --check <url> --patch <dir> [--run <dir>] [--json]`. */
export async function applyCheckCommand(argv: string[], deps: ApplyCheckDeps = {}): Promise<number> {
  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { check: { type: 'string' }, patch: { type: 'string' }, run: { type: 'string' }, json: { type: 'boolean' } } }));
  } catch (e) {
    return usage((e as Error).message);
  }
  if (positionals.length) return usage('motion apply --check takes no picks file');
  const url = String(values.check ?? '');
  try {
    checkProbeUrl(url);
  } catch (e) {
    return usage(`motion apply --check: ${e instanceof ConfigError ? e.message : 'not a URL'}`);
  }
  if (typeof values.patch !== 'string' || values.patch === '') return usage(`motion apply --check needs --patch <dir>, the folder with the patch's ${CLASS_MAP_FILE}`);
  let entries: CheckEntry[];
  let motion: MotionFile | null = null;
  try {
    entries = readClassMap(resolve(values.patch));
    if (typeof values.run === 'string') {
      const run = resolve(values.run);
      let dir = false;
      try {
        dir = statSync(run).isDirectory();
      } catch {
        dir = false;
      }
      if (!dir) throw new ApplyCheckError('--run is not a run folder');
      try {
        motion = readMotionFile(run);
      } catch (e) {
        throw new ApplyCheckError(`the run's motion.json cannot be read: ${(e as Error).message}`);
      }
    }
  } catch (e) {
    if (!(e instanceof ApplyCheckError)) throw e;
    console.error(`motion apply --check: ${applyReason(e.message, [resolve(values.patch), typeof values.run === 'string' ? resolve(values.run) : null])}`);
    return 2;
  }
  // Said before the browser starts, so a page that cannot be checked still says it.
  for (const n of checkNotes(url)) console.error(`note: ${n}`);
  let result: { picks: PickReport[]; notes: string[] };
  try {
    result = await checkPatch(url, entries, deps);
  } catch (e) {
    if (!(e instanceof ApplyCheckError) && !(e instanceof ConfigError)) throw e;
    console.error(`motion apply --check: ${applyReason(e.message)}`);
    return 2;
  }
  const joined = motionJoin(entries, motion);
  const picks = result.picks.map((p, i) => (joined[i] ? { ...p, motion: joined[i] } : p));
  const report: ApplyCheckReport = {
    schema: APPLY_CHECK_SCHEMA, kind: APPLY_CHECK_KIND, url, notes: result.notes, picks,
    accessibility_findings: picks.reduce((n, p) => n + p.findings.filter((f) => ACCESSIBILITY.includes(f.type)).length, 0),
  };
  if (values.json) console.log(JSON.stringify(report));
  else {
    console.log(applyCheckText(report).trimEnd());
    for (const p of picks) for (const f of p.findings) console.error(`${p.kind} ${p.option}: ${f.type}: ${f.message}`);
    for (const p of picks) for (const n of p.notes) console.error(`${p.kind} ${p.option}: ${n}`);
  }
  return picks.some((p) => p.findings.length) ? 1 : 0;
}
