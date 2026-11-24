// Writes the flows views' e2e crawl sets (./flows-set.ts) into a runs root, and the flows test curves
// into an ARIADNE_HOME:
//
//   node --import tsx ui/e2e/fixtures/make-flows-set.ts <runsDir> <home> <fromSnapshotId>        (from the repo root)
//
// Per "flw" member: a graph.json whose states are copies of <fromSnapshotId>'s start state (its screenshot
// file copied per state, except a state marked noScreenshot) with the flows set's ids, routes, titles,
// dialogs and controls; a fresh scores.json (graphHash, measureConfigHash, measureVersion and
// registryVersion match what the read library checks, so no member reads stale) whose flows block holds
// one FlowRecord per flow, timed by the engines measure runs (ENGINES in src/measure/leaves/path-cost.ts:
// engine A, then engine B, ui-engine-ab) under the member's preset in force, with the path.* leaves
// counted from the path and an engine's failure on a flow in timingErrors, as measure writes them (a
// member marked olderMeasure is timed by engine A only, as scores.json was before engine B); and
// sets/<id>/set.json. Set "flx": desktop measured with
// flowsError and flows {}, mobile crawled and not measured. Set "fla": auto flows only. Set "fl6": six
// desktop-class members, with one extra flow whose step carries a corrupt segment number.
// <home>/curves/scoring-curves@1-flows.json anchors path.steps@flow at desktop only.
//
//   node --import tsx ui/e2e/fixtures/make-flows-set.ts --quantiles <runsDir> <home> <class>
//
// Prints flowQuantiles for the flows set's members of <class>, run node-side through the read library
// over the e2e roots, so the spec checks the UI's colour against the library, not a copy of its formula.
//
//   node --import tsx ui/e2e/fixtures/make-flows-set.ts --remove <runsDir> <home>
//
// Removes everything the first mode wrote.
import { createHash } from "node:crypto";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import { contentHashOf } from "../../../src/measure/curves-store.ts";
import type { Anchor, CurvesFile } from "../../../src/measure/curves.ts";
import { DEFAULT_PRESETS } from "../../../src/measure/engines/klm.ts";
import type { FlowPath, PathStep, PathTiming } from "../../../src/measure/engines/types.ts";
import { ENGINES } from "../../../src/measure/leaves/path-cost.ts";
import { REGISTRY } from "../../../src/measure/leaves/registry.ts";
import {
  MEASURE_VERSION, measureConfigHash, SCORES_VERSION, scoresJsonText, type FlowRecord, type LeafValue, type ResolvedMeasureConfig, type ScoresFile,
} from "../../../src/measure/scores.ts";
import type { Control, Graph, ViewportClass } from "../../../src/model.ts";
import { ensurePrivateDir } from "../../../src/paths.ts";
import { createReadApi } from "../../../src/read/index.ts";
import { writeGraphJson } from "../../../src/store.ts";
import {
  AC_CONTROL, classOf, CORRUPT_SEGMENT_FLOW, DECLS, ENGINE_ERROR, FL6_MEMBERS, FL6_SET_ID, FL6_TARGET, FLA_MEMBERS, FLA_SET_ID, FLA_TARGET,
  FLOW_CURVES, FLOWS, FLW_MEMBERS, FLW_SET_ID, FLW_TARGET, FLX_FLOWS_ERROR, FLX_MEMBERS, FLX_SET_ID, FLX_TARGET, PRESET_FOR, STATES,
  type FxControl, type FxFlow, type FxMember, type FxState,
} from "./flows-set.ts";

/** The repo root: the spec runs this file with the repo root as its working directory. */
const REPO = process.cwd();
const PATH_IDS = REGISTRY.leaves.filter((d) => d.level === "flow").map((d) => d.id);

/** The declared flows each target was measured with: fla declares none (auto flows only). */
function declsOf(target: string): unknown[] {
  if (target === FLW_TARGET) return DECLS;
  if (target === FL6_TARGET) return [...DECLS, { id: CORRUPT_SEGMENT_FLOW.id, name: CORRUPT_SEGMENT_FLOW.name, to: { route: "/billing" } }];
  return [];
}

function measureConfig(target: string): ResolvedMeasureConfig {
  return {
    measureConfigVersion: 1, target, sourcePath: `configs/${target}.measure.json`,
    flows: declsOf(target) as ResolvedMeasureConfig["flows"], presets: {}, presetFor: { ...PRESET_FOR }, levelsK: 3,
  };
}

function controlOf(base: Control, c: FxControl): Control {
  return {
    ...structuredClone(base), key: c.key, role: c.role, name: c.name, tag: c.role === "link" ? "a" : c.role === "textbox" ? "input" : "button",
    box: { ...c.box }, visibility: "visible", disabled: false, inDialog: false, href: c.href ?? null,
    risk: c.risk ?? null, riskReason: c.risk === "form-submit" ? "submit control inside a form" : c.risk ? "name" : null,
  } as Control;
}

const ok = (value: number, coverage: "complete" | "partial"): LeafValue => ({ value, status: "ok", coverage, error: null });

/**
 * One FlowRecord at `member`, timed by measure's ENGINES (engine A only for an olderMeasure member) with
 * the member's preset in force, and the reason of each engine that threw on it (timingErrors). A flow
 * marked timingFailed keeps the recorded engine A failure (ENGINE_ERROR) and no timings, as before.
 */
function record(flow: FxFlow, member: FxMember, controls: Map<string, Control>, viewport: FlowPath["viewport"]): { rec: FlowRecord; errors: Record<string, string> } {
  const at = flow.at[classOf(member)];
  if ("error" in at) {
    const leaves = Object.fromEntries(PATH_IDS.map((id) => [id, { value: null, status: "n/a", coverage: "complete", error: at.error } as LeafValue]));
    return { rec: { id: flow.id, name: flow.name, kind: flow.kind, status: "not-found", path: null, fewestHops: null, leaves, timings: {} }, errors: {} };
  }
  const steps: PathStep[] = at.steps.map((s) => ({
    from: s.from, to: s.to, action: { type: s.type, controlKey: s.control, value: s.value ?? null },
    control: s.control ? controls.get(s.control) ?? null : null, blocked: s.blocked === true, segment: s.segment ?? 0,
  }));
  const path: FlowPath = { flowId: flow.id, steps, seams: at.seams ?? [], viewport };
  const preset = DEFAULT_PRESETS[PRESET_FOR[classOf(member)]];
  const ctx = { choiceSec: () => at.choiceSec ?? 0.42 };
  const timings: Record<string, PathTiming> = {};
  const errors: Record<string, string> = {};
  for (const make of member.olderMeasure ? ENGINES.slice(0, 1) : ENGINES) {
    const engine = make(ctx);
    try {
      timings[engine.id] = engine.time(path, preset);
    } catch (e) {
      errors[engine.id] = e instanceof Error ? e.message : String(e);
    }
  }
  const timing = timings.A;
  if (!timing) throw new Error(`make-flows-set: engine A did not time ${flow.id}: ${errors.A}`);
  const coverage = at.partial ? "partial" : "complete";
  const fewestHops = steps.length;
  const counts: Record<string, number> = {
    "path.steps": steps.length,
    "path.clicks": steps.filter((s) => s.action.type === "click").length,
    "path.typing": steps.reduce((n, s) => n + (s.action.type === "type" ? (s.action.value ?? "").length : 0), 0),
    "path.selects": steps.filter((s) => s.action.type === "select").length,
    "path.scrolls": timing.operators.filter((o) => o.op === "SCROLL").length,
    "path.screens": new Set(steps.flatMap((s) => (s.to === null ? [s.from] : [s.from, s.to]))).size,
    "path.branches": at.branches,
    "path.fewestHops": fewestHops,
  };
  const leaves: Record<string, LeafValue> = {};
  for (const id of PATH_IDS) {
    if (id === "path.seconds") {
      leaves[id] = at.timingFailed ? { value: null, status: "failed", coverage, error: ENGINE_ERROR } : ok(timing.seconds, coverage);
    } else {
      leaves[id] = ok(counts[id], coverage);
    }
  }
  return {
    rec: {
      id: flow.id, name: flow.name, kind: flow.kind, status: "resolved", path, fewestHops,
      leaves: leaves as FlowRecord["leaves"], timings: at.timingFailed ? {} : timings,
    },
    errors: at.timingFailed ? {} : errors,
  };
}

function writeMember(
  root: string, setId: string, target: string, m: FxMember, from: Graph, states: readonly FxState[], scores: "flows" | "flows-error" | "none",
  flows: readonly FxFlow[] = FLOWS,
): void {
  const start = from.states.find((s) => s.parent === null) ?? from.states[0];
  if (!start?.screenshot) throw new Error("make-flows-set: the source start state has no screenshot");
  const baseControl = start.controls[0];
  if (!baseControl) throw new Error("make-flows-set: the source start state has no control");
  const shotFile = join(root, from.snapshot.id, start.screenshot.path);
  const ext = start.screenshot.path.endsWith(".png") ? "png" : "webp";
  const dir = ensurePrivateDir(join(root, m.snapshotId));
  ensurePrivateDir(join(dir, "screens"));
  const g = structuredClone(from);
  const viewport = { name: m.name, width: m.width, height: m.height, class: classOf(m) as ViewportClass };
  g.snapshot = { ...g.snapshot, id: m.snapshotId, target, crawlSet: setId, viewport };
  const controls = new Map<string, Control>([[AC_CONTROL.key, controlOf(baseControl, AC_CONTROL)]]);
  g.states = states.map((s, i) => {
    const path = `screens/${s.id}.${ext}`;
    if (!s.noScreenshot) cpSync(shotFile, join(dir, path));
    const cs = s.controls.map((c) => controlOf(baseControl, c));
    for (const c of cs) controls.set(c.key, c);
    return {
      ...structuredClone(start), id: s.id, route: s.route, title: s.title, url: `http://127.0.0.1:1${s.route.startsWith("/xss/") ? "/xss" : s.route}`,
      dialogs: s.dialogs ?? [], selectedTabs: [], headings: [s.title], parent: i === 0 ? null : states[0].id, via: null, depth: i === 0 ? 0 : 1,
      explored: true, actionsCapped: 0, depthCapped: false, controls: cs,
      screenshot: s.noScreenshot ? null : { ...start.screenshot!, path },
    };
  });
  g.edges = [];
  const graphPath = join(dir, "graph.json");
  writeGraphJson(g, graphPath);
  if (scores === "none") return;
  const mc = measureConfig(target);
  const records = scores === "flows" ? flows.map((f) => record(f, m, controls, viewport)) : [];
  const timingErrors = Object.fromEntries(records.filter((r) => Object.keys(r.errors).length > 0).map((r) => [r.rec.id, r.errors]));
  const file: ScoresFile = {
    scoresVersion: SCORES_VERSION, snapshotId: m.snapshotId, crawlSet: setId, viewportClass: classOf(m),
    graphHash: createHash("sha256").update(readFileSync(graphPath)).digest("hex"),
    measureConfigHash: measureConfigHash(mc), measureConfig: mc,
    measureVersion: MEASURE_VERSION, registryVersion: REGISTRY.registryVersion, measuredAt: "2026-11-23T00:00:00.000Z",
    states: Object.fromEntries(states.map((s) => [s.id, { route: s.route, title: s.title, coverage: "complete" as const, leaves: {} }])),
    flows: Object.fromEntries(records.map((r) => [r.rec.id, r.rec])),
    ...(scores === "flows-error" ? { flowsError: FLX_FLOWS_ERROR } : {}),
    ...(Object.keys(timingErrors).length > 0 ? { timingErrors } : {}),
    app: { leaves: {}, completenessByFeature: {} },
  };
  writeFileSync(join(dir, "scores.json"), scoresJsonText(file));
}

function writeSet(root: string, setId: string, target: string, members: readonly FxMember[]): void {
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: setId, target, role: "signed-out", mode: "bounded", configPath: `configs/${target}.json`,
    configHash: "0".repeat(64), createdAt: "2026-11-23T00:00:00.000Z", status: "complete", breakpoints: null,
    viewports: members.map((m) => ({
      name: m.name, width: m.width, height: m.height, class: classOf(m), source: "preset" as const, isMobile: classOf(m) !== "desktop", hasTouch: classOf(m) !== "desktop",
    })),
    members: members.map((m) => ({ viewportName: m.name, snapshotId: m.snapshotId, runDir: join(root, m.snapshotId), status: "complete" as const })),
  };
  const setDir = ensurePrivateDir(join(root, "sets", setId));
  writeFileSync(join(setDir, "set.json"), JSON.stringify(manifest, null, 2));
}

/** The test curves with one extra anchor, path.steps@flow at desktop, as FLOW_CURVES. */
function writeCurves(home: string): void {
  const base = JSON.parse(readFileSync(join(REPO, "test", "fixtures", "curves", "scoring-curves@0-test.json"), "utf8")) as CurvesFile;
  const sample = Object.values(base.anchors)[0] as Anchor;
  const { contentHash: _h, ...rest } = base;
  const file = {
    ...rest, name: FLOW_CURVES, version: 1,
    anchors: { ...base.anchors, "path.steps@flow|desktop|whole": { ...structuredClone(sample), curve: "log-normal" as const, simple: 2, typical: 6 } },
  };
  const dir = ensurePrivateDir(join(ensurePrivateDir(home), "curves"));
  writeFileSync(join(dir, `${FLOW_CURVES}.json`), JSON.stringify({ ...file, contentHash: contentHashOf(file) }, null, 2), { mode: 0o600 });
}

const allPaths = (root: string, home: string): string[] => [
  ...[FLW_SET_ID, FLX_SET_ID, FLA_SET_ID, FL6_SET_ID].map((id) => join(root, "sets", id)),
  ...[...FLW_MEMBERS, ...FLX_MEMBERS, ...FLA_MEMBERS, ...FL6_MEMBERS].map((m) => join(root, m.snapshotId)),
  join(home, "curves", `${FLOW_CURVES}.json`),
];

export function removeFlowsSet(runsDir: string, home: string): void {
  for (const p of allPaths(resolve(runsDir), resolve(home))) rmSync(p, { recursive: true, force: true });
}

export function makeFlowsSet(runsDir: string, home: string, fromSnapshotId: string): { setId: string; members: Record<string, string> } {
  const root = resolve(runsDir);
  if (existsSync(join(root, "sets", FLW_SET_ID))) throw new Error(`make-flows-set: ${FLW_SET_ID} exists`);
  const from = JSON.parse(readFileSync(join(root, fromSnapshotId, "graph.json"), "utf8")) as Graph;
  for (const m of FLW_MEMBERS) writeMember(root, FLW_SET_ID, FLW_TARGET, m, from, STATES, "flows");
  writeSet(root, FLW_SET_ID, FLW_TARGET, FLW_MEMBERS);
  for (const m of FLX_MEMBERS) writeMember(root, FLX_SET_ID, FLX_TARGET, m, from, STATES.slice(0, 1), m.name === "desktop" ? "flows-error" : "none");
  writeSet(root, FLX_SET_ID, FLX_TARGET, FLX_MEMBERS);
  for (const m of FLA_MEMBERS) writeMember(root, FLA_SET_ID, FLA_TARGET, m, from, STATES, "flows", FLOWS.filter((f) => f.kind === "auto"));
  writeSet(root, FLA_SET_ID, FLA_TARGET, FLA_MEMBERS);
  for (const m of FL6_MEMBERS) writeMember(root, FL6_SET_ID, FL6_TARGET, m, from, STATES, "flows", [...FLOWS, CORRUPT_SEGMENT_FLOW]);
  writeSet(root, FL6_SET_ID, FL6_TARGET, FL6_MEMBERS);
  writeCurves(home);
  return { setId: FLW_SET_ID, members: Object.fromEntries(FLW_MEMBERS.map((m) => [m.name, m.snapshotId])) };
}

const args = process.argv.slice(2);
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-flows-set\.ts$/.test(process.argv[1])) {
  if (args[0] === "--quantiles") {
    const [runs, home, viewportClass] = args.slice(1);
    if (!runs || !home || !viewportClass) {
      console.error("usage: make-flows-set.ts --quantiles <runsDir> <home> <class>");
      process.exit(2);
    }
    const api = createReadApi({ runsRoot: resolve(runs), home: resolve(home), curvesRepo: null });
    console.log(JSON.stringify(api.flowQuantiles(FLW_SET_ID, { viewportClass: viewportClass as ViewportClass })));
  } else if (args[0] === "--remove") {
    const [runs, home] = args.slice(1);
    if (!runs || !home) {
      console.error("usage: make-flows-set.ts --remove <runsDir> <home>");
      process.exit(2);
    }
    removeFlowsSet(runs, home);
  } else {
    const [runs, home, fromId] = args;
    if (!runs || !home || !fromId) {
      console.error("usage: node --import tsx ui/e2e/fixtures/make-flows-set.ts <runsDir> <home> <fromSnapshotId>");
      process.exit(2);
    }
    console.log(JSON.stringify(makeFlowsSet(runs, home, fromId)));
  }
}
