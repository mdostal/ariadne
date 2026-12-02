// Writes the worst-case crawl set (./worst-case-set.ts; story seed-worst-case-fixture) into a runs root and
// an ARIADNE_HOME, from the repo root:
//
//   node --import tsx ui/e2e/fixtures/make-worst-case-set.ts <runsDir> <homeDir> <fromSnapshotId>
//
// <fromSnapshotId> is a crawled snapshot under <runsDir> (make-runs.ts writes one: set A's desktop member);
// only its start state's screenshot file is used, copied once per state (except the states worst-case-set.ts
// marks without a screenshot), as make-compare-set.ts does. Everything else is built from constants.
//
// Under <runsDir>: sets/<id>/set.json of the eight sets, and per member a graph.json, screens/<state>.<ext>,
// and where worst-case-set.ts says so a fresh scores.json (graphHash, measureConfigHash, measureVersion and
// registryVersion match what the read library checks; every state-level leaf at its scopes; app leaves;
// flows timed by measure's ENGINES), features.json, walkthroughs.json and suggestions.json (built with the
// suggester's own functions). A stale member's graph.json is rewritten after its scores (other bytes, same
// graph). set.json records each member's runDir as its snapshot id (run directories resolve by snapshot id;
// an absolute path would make two runs differ). The damaged files hold a write cut short.
// Under <homeDir>: jobs/, queue/ and targets/<target>/overlay.json, every folder 0700 and every file 0600
// (ensurePrivateDir and writePrivateAtomic, src/paths.ts).
//
// Nothing here reads the clock or draws a random value: every id and time is a constant, so two runs with the
// same source snapshot write identical files. It writes nothing when any path it would write exists.
//
// Prints one line per page-state key ("<key>  <clock>  <params>"), the empty states it does not provide with
// the reason, and each damaged file with the keys it serves; the last line is the summary as JSON:
//   { "seed": "worst-case", "pageStates": { "<view>.<state>": { "params": {...}, "clock": "static" | "restamped" } },
//     "notProvided": [{ "key", "text", "reason" }], "damaged": [{ "file", "serves", "note"? }], "sets": [...] }
// sandbox-seed-freeze copies pageStates into seed-index.json under sets.worst-case (C16).
//
// Not wired into ui/e2e/global-setup.ts or any spec: the browser suite's runs root is unchanged.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import { priorityId, validateOverlay, type Overlay } from "../../../src/crawl/overlay-format.ts";
import type { QueueJob } from "../../../src/crawl/queue-types.ts";
import type { JobStatus } from "../../../src/jobs.ts";
import { DEFAULT_PRESETS } from "../../../src/measure/engines/klm.ts";
import type { FlowPath, PathStep, PathTiming } from "../../../src/measure/engines/types.ts";
import { ENGINES } from "../../../src/measure/leaves/path-cost.ts";
import { REGISTRY } from "../../../src/measure/leaves/registry.ts";
import {
  MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, scoresJsonText,
  type FlowRecord, type LeafValue, type ResolvedMeasureConfig, type ScoresFile,
} from "../../../src/measure/scores.ts";
import { suggestionsFile } from "../../../src/measure/suggest.ts";
import type { Control, Graph, State, ViewportClass } from "../../../src/model.ts";
import { ensurePrivateDir, writePrivateAtomic } from "../../../src/paths.ts";
import { sampleGraph } from "../../../test/helpers.ts";
import { suggestionOf } from "./make-suggestions-set.ts";
import type { SuggMember } from "./suggestions-set.ts";
import {
  APP_VALUES, DAMAGED, DAMAGED_FEATURES_TEXT, DAMAGED_GRAPH_TEXT, DAMAGED_JOB_TEXT, DAMAGED_OVERLAY, DECLS, FEATURES, flowIdOf, FLOWS,
  HAND_VALUES, JOB_DAMAGED, JOBS, NOT_PROVIDED, PAGE_STATES, PRESET_FOR, PRIORITIES, QUEUE_ARGS, QUEUE_MAX_CHUNKS, REJECTED_SUGGESTION,
  stateId, STATES, SUGGESTIONS, UNASSIGNED, WALKTHROUGHS, WC_BROKEN_ID, WC_DAMAGED_TARGET, WC_EMPTY_TARGET, WC_SEED_NAME, WC_SET_ID,
  WC_SETS, WC_TARGET, WC_TIME, type PageState, type Raw, type WcFlow, type WcMember, type WcSet, type WcState,
} from "./worst-case-set.ts";

const sha256 = (b: string | Buffer): string => createHash("sha256").update(b).digest("hex");
const STATE_LEAVES = REGISTRY.leaves.filter((d) => d.level === "state");
const APP_LEAVES = REGISTRY.leaves.filter((d) => d.level === "app");
const PATH_IDS = REGISTRY.leaves.filter((d) => d.level === "flow").map((d) => d.id);

/** The source snapshot's start-state screenshot: its bytes, its fields and its extension. */
interface Shot { bytes: Buffer; meta: NonNullable<State["screenshot"]>; ext: "png" | "webp" }

function sourceShot(root: string, fromSnapshotId: string): Shot {
  const from = JSON.parse(readFileSync(join(root, fromSnapshotId, "graph.json"), "utf8")) as Graph;
  const start = from.states.find((s) => s.parent === null) ?? from.states[0];
  if (!start?.screenshot) throw new Error(`make-worst-case-set: ${fromSnapshotId}'s start state has no screenshot`);
  return {
    bytes: readFileSync(join(root, fromSnapshotId, start.screenshot.path)),
    meta: start.screenshot,
    ext: start.screenshot.path.endsWith(".png") ? "png" : "webp",
  };
}

// ---------- graph ----------

/** The box of a state's k-th control: a grid four wide. */
const boxOf = (k: number) => ({ x: 40 + (k % 4) * 320, y: 160 + Math.floor(k / 4) * 64, width: 280, height: 40 });
const tagOf = (role: string): string => (role === "link" ? "a" : role === "textbox" ? "input" : "button");
const urlOf = (route: string): string => `http://127.0.0.1:1${route.startsWith("/xss/") ? "/xss" : route}`;

function controlsOf(base: Control, s: WcState): Control[] {
  const named = s.controls.map((x) => ({ key: x.key, role: x.role, name: x.name, risk: x.risk ?? null, href: x.href ?? null }));
  const filler = Array.from({ length: s.filler }, (_, n) => ({
    key: `row-${n + 1}`, role: "link" as const, name: `${s.route === "/help" ? "Article" : "Row"} ${n + 1}`, risk: null, href: `${s.route === "/" ? "" : s.route}/item-${n + 1}`,
  }));
  return [...named, ...filler].map((x, k) => ({
    ...structuredClone(base), key: x.key, role: x.role, name: x.name, tag: tagOf(x.role),
    selector: { role: x.role, name: x.name, nth: 0, testId: null, css: tagOf(x.role) },
    box: boxOf(k), visibility: "visible", disabled: false, inDialog: s.dialogs.length > 0 && k < s.controls.length,
    href: x.role === "link" ? x.href : null, risk: x.risk, riskReason: x.risk === "form-submit" ? "submit control inside a form" : x.risk ? "name" : null,
  }) as Control);
}

function graphOf(set: WcSet, m: WcMember, shot: Shot): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  const baseControl = base.controls[0];
  const id = m.snapshotId as string;
  const has = (i: number): boolean => m.states.includes(i);
  const parentOf = (i: number): number | null => {
    const f = STATES[i].from;
    return f && has(f.state) ? f.state : null;
  };
  const depthOf = (i: number): number => {
    const p = parentOf(i);
    return p === null ? 0 : depthOf(p) + 1;
  };
  g.snapshot = {
    ...g.snapshot, id, target: set.target, role: set.role, crawlSet: set.id, startUrl: "http://127.0.0.1:1/", mode: set.mode, configHash: "0".repeat(64),
    viewport: { name: m.vp.name, width: m.vp.width, height: m.vp.height, class: m.vp.class }, startedAt: set.createdAt, finishedAt: set.createdAt,
    status: m.status === "pending" ? "interrupted" : m.status, budget: { maxStates: 50 },
  };
  const controls = new Map<number, Control[]>();
  g.states = m.states.map((i) => {
    const s = STATES[i];
    const cs = controlsOf(baseControl, s);
    controls.set(i, cs);
    const p = parentOf(i);
    const cov = m.coverage?.[i];
    const sid = stateId(set.prefix, i);
    return {
      ...structuredClone(base), id: sid, url: urlOf(s.route), route: s.route, title: s.title, headings: [s.title], dialogs: [...s.dialogs],
      selectedTabs: [...s.selectedTabs], depth: depthOf(i), entryUrl: p === null ? urlOf(s.route) : null, parent: p === null ? null : stateId(set.prefix, p),
      via: p === null ? null : { type: "click", controlKey: s.from!.control, value: null }, textLength: s.pageHeight * 3, pageHeight: s.pageHeight,
      controls: cs, discoveredAt: WC_TIME, explored: cov !== "unexplored", actionsCapped: cov === "partial" ? 2 : 0, depthCapped: false,
      screenshot: m.noScreenshot.includes(i) ? null : { ...shot.meta, path: `screens/${sid}.${shot.ext}` },
    };
  });
  g.edges = [];
  for (const i of m.states) {
    const p = parentOf(i);
    const from = STATES[i].from;
    if (p !== null && from) {
      const name = controls.get(p)?.find((x) => x.key === from.control)?.name ?? from.control;
      g.edges.push({
        from: stateId(set.prefix, p), to: stateId(set.prefix, i), action: { type: "click", controlKey: from.control, value: null },
        label: `click ${name}`, activated: true, risk: null, targetUrl: null, note: null,
      });
    }
  }
  for (const i of m.states) {
    for (const x of controls.get(i) ?? []) {
      if (!x.risk) continue;
      g.edges.push({
        from: stateId(set.prefix, i), to: null, action: { type: "click", controlKey: x.key, value: null },
        label: `click ${x.name}`, activated: false, risk: x.risk, targetUrl: null, note: `blocked: ${x.risk}`,
      });
    }
  }
  return g;
}

// ---------- scores ----------

function leafValue(raw: Raw, coverage: LeafValue["coverage"]): LeafValue | null {
  if (raw === null) return null;
  if (raw === "n/a") return { value: null, status: "n/a", coverage, error: null };
  if (raw === "failed") return { value: null, status: "failed", coverage, error: "fixture: failed on purpose" };
  return { value: raw, status: "ok", coverage, error: null };
}

/** A generated ok value for leaf `li` of the state at graph position `pos`, inside the leaf's bounds. */
function generated(d: (typeof STATE_LEAVES)[number], li: number, pos: number, scope: string): number {
  if (d.unit === "boolean") return (pos + li) % 2;
  if (d.bounds) return d.bounds[0] + (((pos * 3 + li) % 11) / 10) * (d.bounds[1] - d.bounds[0]);
  return (pos + 1) * (li + 1) + (scope === "page" ? 1 : 0);
}

function measureConfigOf(target: string): ResolvedMeasureConfig {
  if (target !== WC_TARGET) return resolvedMeasureConfig(target);
  return {
    measureConfigVersion: 1, target, sourcePath: `configs/${target}.measure.json`,
    flows: DECLS as ResolvedMeasureConfig["flows"], presets: {}, presetFor: { ...PRESET_FOR }, levelsK: 3,
  };
}

const ok = (value: number, coverage: "complete" | "partial"): LeafValue => ({ value, status: "ok", coverage, error: null });

/** One FlowRecord of `f` at member `m` (null: an auto flow that does not reach a state of this member), timed by measure's ENGINES. */
function recordOf(f: WcFlow, set: WcSet, m: WcMember, controls: Map<number, Control[]>): { rec: FlowRecord; errors: Record<string, string> } | null {
  const id = flowIdOf(f, set.prefix);
  const resolved = f.steps.length > 0 && f.steps.every((s) => m.states.includes(s.from) && (s.to === null || m.states.includes(s.to)));
  if (!resolved) {
    if (f.kind === "auto") return null;
    const leaves = Object.fromEntries(PATH_IDS.map((pid) => [pid, { value: null, status: "n/a", coverage: "complete", error: f.notFound } as LeafValue]));
    return { rec: { id, name: f.name, kind: f.kind, status: "not-found", path: null, fewestHops: null, leaves: leaves as FlowRecord["leaves"], timings: {} }, errors: {} };
  }
  const viewport = { name: m.vp.name, width: m.vp.width, height: m.vp.height, class: m.vp.class as ViewportClass };
  const steps: PathStep[] = f.steps.map((s) => ({
    from: stateId(set.prefix, s.from), to: s.to === null ? null : stateId(set.prefix, s.to),
    action: { type: s.type, controlKey: s.control, value: s.value ?? null },
    control: controls.get(s.from)?.find((x) => x.key === s.control) ?? null, blocked: s.blocked === true, segment: 0,
  }));
  const path: FlowPath = { flowId: id, steps, seams: [], viewport };
  const preset = DEFAULT_PRESETS[PRESET_FOR[m.vp.class]];
  const timings: Record<string, PathTiming> = {};
  const errors: Record<string, string> = {};
  for (const make of ENGINES) {
    const engine = make({ choiceSec: () => 0.42 });
    try {
      timings[engine.id] = engine.time(path, preset);
    } catch (e) {
      errors[engine.id] = e instanceof Error ? e.message : String(e);
    }
  }
  const timing = timings.A;
  if (!timing) throw new Error(`make-worst-case-set: engine A did not time ${id}: ${errors.A}`);
  const coverage = f.partial ? "partial" : "complete";
  const counts: Record<string, number> = {
    "path.steps": steps.length,
    "path.clicks": steps.filter((s) => s.action.type === "click").length,
    "path.typing": steps.reduce((n, s) => n + (s.action.type === "type" ? (s.action.value ?? "").length : 0), 0),
    "path.selects": steps.filter((s) => s.action.type === "select").length,
    "path.scrolls": timing.operators.filter((o) => o.op === "SCROLL").length,
    "path.screens": new Set(steps.flatMap((s) => (s.to === null ? [s.from] : [s.from, s.to]))).size,
    "path.branches": f.branches,
    "path.fewestHops": steps.length,
  };
  const leaves: Record<string, LeafValue> = {};
  for (const pid of PATH_IDS) leaves[pid] = ok(pid === "path.seconds" ? timing.seconds : counts[pid], coverage);
  return {
    rec: { id, name: f.name, kind: f.kind, status: "resolved", path, fewestHops: steps.length, leaves: leaves as FlowRecord["leaves"], timings },
    errors,
  };
}

function scoresOf(set: WcSet, m: WcMember, graphText: string, controls: Map<number, Control[]>): ScoresFile {
  const id = m.snapshotId as string;
  const hand = set.id === WC_SET_ID && m.vp.name === "desktop" ? HAND_VALUES : {};
  const partialCrawl = Object.keys(m.coverage ?? {}).length > 0;
  const states: ScoresFile["states"] = {};
  m.states.forEach((i, pos) => {
    const cov = m.coverage?.[i] ?? "complete";
    const leaves: ScoresFile["states"][string]["leaves"] = {};
    STATE_LEAVES.forEach((d, li) => {
      const set2 = hand[i]?.[d.id];
      const byScope: Partial<Record<"fold" | "page" | "whole", LeafValue>> = {};
      for (const scope of d.scopes) {
        const raw: Raw = set2 ? set2[scope === "fold" ? 0 : 1] : generated(d, li, pos, scope);
        const v = leafValue(raw, scope === "whole" ? cov : null);
        if (v) byScope[scope] = v;
      }
      if (Object.keys(byScope).length > 0) leaves[d.id] = byScope;
    });
    states[stateId(set.prefix, i)] = { route: STATES[i].route, title: STATES[i].title, coverage: cov, leaves };
  });
  const app: ScoresFile["app"] = { leaves: {}, completenessByFeature: {} };
  if (m.states.length > 0) {
    for (const d of APP_LEAVES) {
      const v = APP_VALUES[d.id];
      if (v !== undefined) app.leaves[d.id] = ok(v, partialCrawl ? "partial" : "complete");
    }
  }
  if (m.features === "ok") {
    for (const f of FEATURES) {
      const mine = f.states.filter((i) => m.states.includes(i));
      if (mine.length === 0) continue;
      const counts = { complete: 0, partial: 0, unexplored: 0 };
      for (const i of mine) counts[m.coverage?.[i] ?? "complete"] += 1;
      app.completenessByFeature[f.id] = counts;
    }
  }
  const records = m.flows ? FLOWS.map((f) => recordOf(f, set, m, controls)).filter((r) => r !== null) : [];
  const timingErrors = Object.fromEntries(records.filter((r) => Object.keys(r.errors).length > 0).map((r) => [r.rec.id, r.errors]));
  const mc = measureConfigOf(set.target);
  return {
    scoresVersion: SCORES_VERSION, snapshotId: id, crawlSet: set.id, viewportClass: m.vp.class,
    graphHash: sha256(graphText), measureConfigHash: measureConfigHash(mc), measureConfig: mc,
    measureVersion: MEASURE_VERSION, registryVersion: REGISTRY.registryVersion, measuredAt: WC_TIME,
    states, flows: Object.fromEntries(records.map((r) => [r.rec.id, r.rec])),
    ...(Object.keys(timingErrors).length > 0 ? { timingErrors } : {}),
    app,
  };
}

// ---------- features, walkthroughs, suggestions ----------

function featuresOf(set: WcSet, m: WcMember, graphText: string): unknown {
  const features = FEATURES.flatMap((f) => {
    const mine = f.states.filter((i) => m.states.includes(i));
    if (mine.length === 0) return [];
    const counts = { complete: 0, partial: 0, unexplored: 0 };
    for (const i of mine) counts[m.coverage?.[i] ?? "complete"] += 1;
    return [{
      id: f.id, name: f.name, routePrefix: f.routePrefix, navLabel: f.navLabel, states: mine.map((i) => stateId(set.prefix, i)), flows: [] as string[],
      coverage: { ...counts, ratio: counts.complete / mine.length },
    }];
  });
  const unassigned = UNASSIGNED.filter((i) => m.states.includes(i)).map((i) => stateId(set.prefix, i));
  return { featuresVersion: 1, snapshotId: m.snapshotId, graphHash: sha256(graphText), derivedAt: WC_TIME, features, unassigned };
}

function walkthroughsOf(set: WcSet, m: WcMember): unknown {
  return {
    walkthroughsVersion: 1, snapshotId: m.snapshotId,
    walkthroughs: WALKTHROUGHS.map((w) => ({
      flowId: w.flowId, status: w.status, reachedState: w.reachedState === null ? null : stateId(set.prefix, w.reachedState), path: [],
      statesExplored: w.statesExplored, fallbackUsed: w.fallbackUsed, featureId: w.featureId,
    })),
  };
}

/** The member as make-suggestions-set.ts's suggestionOf takes it: evidence states are this set's first states. */
function suggMember(set: WcSet, m: WcMember): SuggMember {
  return {
    id: m.snapshotId as string, statePrefix: set.prefix, suggestions: null, features: null,
    viewport: { name: m.vp.name, width: m.vp.width, height: m.vp.height, class: m.vp.class as "desktop" | "tablet" | "mobile", isMobile: m.vp.isMobile, hasTouch: m.vp.hasTouch, source: "preset" },
  };
}

// ---------- writing ----------

const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

function write(path: string, data: string | Buffer): void {
  writePrivateAtomic(path, data);
}

function writeMember(root: string, set: WcSet, m: WcMember, shot: Shot): void {
  const dir = ensurePrivateDir(join(root, m.snapshotId as string));
  const g = graphOf(set, m, shot);
  const shots = g.states.filter((s) => s.screenshot !== null);
  if (shots.length > 0) ensurePrivateDir(join(dir, "screens"));
  for (const s of shots) write(join(dir, s.screenshot!.path), shot.bytes);
  const graphText = json(g);
  const controls = new Map<number, Control[]>(m.states.map((i, pos) => [i, g.states[pos].controls]));
  let finalGraph = graphText;
  if (m.scores !== "none") {
    write(join(dir, "scores.json"), scoresJsonText(scoresOf(set, m, graphText, controls)));
    // A stale member: the same graph in other bytes after measure, so its scores read "graph changed".
    if (m.scores === "stale") finalGraph = `${JSON.stringify(g)}\n`;
  }
  write(join(dir, "graph.json"), finalGraph);
  if (m.features === "ok") write(join(dir, "features.json"), json(featuresOf(set, m, finalGraph)));
  if (m.features === "damaged") write(join(dir, "features.json"), DAMAGED_FEATURES_TEXT);
  if (m.walkthroughs) write(join(dir, "walkthroughs.json"), json(walkthroughsOf(set, m)));
  if (m.suggestions) {
    const sm = suggMember(set, m);
    write(join(dir, "suggestions.json"), json(suggestionsFile(sm.id, set.id, SUGGESTIONS.map((s) => suggestionOf(s, sm)))));
  }
}

function manifestOf(set: WcSet): CrawlSetManifest {
  return {
    setVersion: 1, id: set.id, target: set.target, role: set.role, mode: set.mode, configPath: `configs/${set.target}.json`,
    configHash: "0".repeat(64), createdAt: set.createdAt,
    viewports: set.members.map((m) => ({ ...m.vp })),
    members: set.members.map((m) => ({ viewportName: m.vp.name, snapshotId: m.snapshotId, runDir: m.snapshotId, status: m.status })),
    status: set.status, breakpoints: null,
  };
}

function jobStatusOf(j: (typeof JOBS)[number]): JobStatus {
  return {
    id: j.id, kind: j.kind, state: j.state, cycle: 0, queuedAt: j.queuedAt, startedAt: j.startedAt, finishedAt: j.finishedAt, pid: null,
    heartbeatAt: j.heartbeatAt, cancelRequested: j.cancelRequested, member: j.member, lastRunDir: j.lastRunDir, exitCode: j.exitCode,
    error: j.error, progress: j.progress, checkpointSec: null,
  };
}

function overlayOf(target: string, withRules: boolean): Overlay {
  const rejected = suggestionOf(SUGGESTIONS.find((s) => s.key === REJECTED_SUGGESTION)!, suggMember(WC_SETS[0], WC_SETS[0].members[0])).id;
  const o: Overlay = {
    overlayVersion: 1, target, updatedAt: WC_TIME,
    priorities: withRules ? PRIORITIES.map((p) => ({ id: priorityId(p.match), match: p.match, weight: p.weight, source: p.source, at: WC_TIME })) : [],
    acceptedFlows: [],
    suggestionStatus: withRules ? { [rejected]: { status: "rejected", priority: null, at: WC_TIME } } : {},
  };
  validateOverlay(o, target);
  return o;
}

/** Every path this generator writes at its top level, so it refuses before writing anything. */
function topPaths(root: string, home: string): string[] {
  return [
    ...WC_SETS.map((s) => join(root, "sets", s.id)),
    ...WC_SETS.flatMap((s) => s.members.flatMap((m) => (m.snapshotId ? [join(root, m.snapshotId)] : []))),
    join(root, WC_BROKEN_ID),
    ...JOBS.map((j) => join(home, "jobs", `${j.id}.json`)),
    join(home, "jobs", `${JOB_DAMAGED}.json`),
    ...JOBS.map((j) => join(home, "queue", `${j.id}.json`)),
    ...[WC_TARGET, WC_EMPTY_TARGET, WC_DAMAGED_TARGET].map((t) => join(home, "targets", t, "overlay.json")),
  ];
}

export interface WorstCaseSummary {
  seed: string;
  sets: string[];
  pageStates: Record<string, PageState>;
  notProvided: typeof NOT_PROVIDED;
  damaged: typeof DAMAGED;
}

export function makeWorstCaseSet(runsDir: string, homeDir: string, fromSnapshotId: string): WorstCaseSummary {
  const root = resolve(runsDir);
  const home = resolve(homeDir);
  const taken = topPaths(root, home).find((p) => existsSync(p));
  if (taken) throw new Error(`make-worst-case-set: ${taken} exists`);
  const shot = sourceShot(root, fromSnapshotId);

  // runs/
  for (const set of WC_SETS) {
    for (const m of set.members) if (m.snapshotId) writeMember(root, set, m, shot);
    const setDir = ensurePrivateDir(join(ensurePrivateDir(join(root, "sets")), set.id));
    write(join(setDir, "set.json"), set.setJsonText ?? json(manifestOf(set)));
  }
  write(join(ensurePrivateDir(join(root, WC_BROKEN_ID)), "graph.json"), DAMAGED_GRAPH_TEXT);

  // home/
  ensurePrivateDir(home);
  const jobs = ensurePrivateDir(join(home, "jobs"));
  const queue = ensurePrivateDir(join(home, "queue"));
  for (const j of JOBS) {
    write(join(jobs, `${j.id}.json`), json(jobStatusOf(j)));
    if (j.queue === false) continue;
    const q: QueueJob = {
      jobVersion: 1, id: j.id, kind: "crawl-set-chunk", target: WC_TARGET, setId: j.queue.setId, createdAt: j.queuedAt, createdBy: j.queue.createdBy,
      args: [...QUEUE_ARGS], repeat: { until: "frontier-empty", maxChunks: QUEUE_MAX_CHUNKS },
    };
    write(join(queue, `${j.id}.json`), json(q));
  }
  write(join(jobs, `${JOB_DAMAGED}.json`), DAMAGED_JOB_TEXT);
  const targets = ensurePrivateDir(join(home, "targets"));
  write(join(ensurePrivateDir(join(targets, WC_TARGET)), "overlay.json"), json(overlayOf(WC_TARGET, true)));
  write(join(ensurePrivateDir(join(targets, WC_EMPTY_TARGET)), "overlay.json"), json(overlayOf(WC_EMPTY_TARGET, false)));
  write(join(ensurePrivateDir(join(targets, WC_DAMAGED_TARGET)), "overlay.json"), json(DAMAGED_OVERLAY));

  return { seed: WC_SEED_NAME, sets: WC_SETS.map((s) => s.id), pageStates: PAGE_STATES, notProvided: NOT_PROVIDED, damaged: DAMAGED };
}

const args = process.argv.slice(2);
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-worst-case-set\.ts$/.test(process.argv[1])) {
  const [runs, home, fromId] = args;
  if (!runs || !home || !fromId || args.length !== 3) {
    console.error("usage: node --import tsx ui/e2e/fixtures/make-worst-case-set.ts <runsDir> <homeDir> <fromSnapshotId>");
    process.exit(2);
  }
  const summary = makeWorstCaseSet(runs, home, fromId);
  for (const [key, e] of Object.entries(summary.pageStates)) console.log(`${key}  ${e.clock}  ${JSON.stringify(e.params)}`);
  for (const n of summary.notProvided) console.log(`not provided: ${n.key} ("${n.text}"): ${n.reason}`);
  for (const d of summary.damaged) console.log(`damaged: ${d.file} serves ${d.serves.join(", ")}${d.note ? ` (${d.note})` : ""}`);
  console.log(JSON.stringify(summary));
}
