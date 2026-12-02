// Writes the Suggestions panel's e2e crawl sets (./suggestions-set.ts) into a runs root:
//
//   node --import tsx ui/e2e/fixtures/make-suggestions-set.ts <runsDir>   (from the repo root)
//
// For each set: sets/<id>/set.json, and per member a graph.json (five states, the evidence states) plus,
// where the member has them, suggestions.json (C6, built with the suggester's own suggestionId, scoreOf and
// suggestionsFile, so the read library accepts it) and features.json. Not measured.
// ui/e2e/suggestions.spec.ts runs it in beforeAll and removes what it wrote in afterAll, so the specs that
// count crawl sets on '/' never see it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import type { StateMatcher } from "../../../src/measure/matcher.ts";
import { scoreOf, suggestionId, suggestionsFile, type Suggestion } from "../../../src/measure/suggest.ts";
import type { Graph } from "../../../src/model.ts";
import { sampleGraph } from "../../../test/helpers.ts";
import {
  EMPTY_MEMBERS, EMPTY_SET_ID, EMPTY_TARGET, FIXTURE_SEEN_AT, SUGG_MEMBERS, SUGG_SET_ID, SUGG_TARGET, suggStateId, type FixtureSuggestion, type SuggMember,
} from "./suggestions-set.ts";

const CREATED_AT = "2026-11-24T00:00:00.000Z";
const STATES = 5;
const sha256 = (b: string): string => createHash("sha256").update(b).digest("hex");

function graphOf(m: SuggMember, setId: string, target: string): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  g.snapshot = {
    ...g.snapshot, id: m.id, target, role: "signed-out", crawlSet: setId, startUrl: "http://127.0.0.1/",
    viewport: { name: m.viewport.name, width: m.viewport.width, height: m.viewport.height, class: m.viewport.class },
  };
  g.states = Array.from({ length: STATES }, (_, i) => ({
    ...base, id: suggStateId(m, i), route: i === 0 ? "/" : `/s${i}`, title: `State ${i + 1}`, url: `http://127.0.0.1${i === 0 ? "/" : `/s${i}`}`,
    parent: null, via: null, depth: 0, explored: true, actionsCapped: 0, depthCapped: false,
  }));
  g.edges = [];
  return g;
}

/** A valid C6 Suggestion of member `m`: its evidence states are the member's first states. */
export function suggestionOf(s: FixtureSuggestion, m: SuggMember): Suggestion {
  const evidence = s.rules.map((rule, i) => ({ rule, stateId: suggStateId(m, i), detail: s.detail ?? `${rule}: ${s.name}` }));
  const to = s.to as StateMatcher;
  return {
    id: suggestionId(to, s.routePrefix), routePrefix: s.routePrefix, name: s.name, from: s.from as StateMatcher, to, evidence,
    featureId: s.featureId, score: scoreOf(evidence), firstSeenAt: s.firstSeenAt ?? FIXTURE_SEEN_AT, snapshotId: m.id,
  };
}

function featuresOf(m: SuggMember, graphText: string): unknown {
  const features = Object.entries(m.features ?? {}).map(([id, name]) => ({
    id, name, routePrefix: id.split("|")[0], navLabel: name, states: [] as string[], flows: [] as string[],
    coverage: { complete: 0, partial: 0, unexplored: 0, ratio: 0 },
  }));
  return { featuresVersion: 1, snapshotId: m.id, graphHash: sha256(graphText), derivedAt: CREATED_AT, features, unassigned: [] };
}

function writeSet(root: string, setId: string, target: string, members: SuggMember[]): void {
  const setDir = join(root, "sets", setId);
  if (existsSync(setDir)) throw new Error(`make-suggestions-set: ${setDir} exists`);
  for (const m of members) {
    const dir = join(root, m.id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const graphText = JSON.stringify(graphOf(m, setId, target), null, 2);
    writeFileSync(join(dir, "graph.json"), graphText);
    if (m.suggestions) {
      const file = suggestionsFile(m.id, setId, m.suggestions.map((s) => suggestionOf(s, m)));
      writeFileSync(join(dir, "suggestions.json"), JSON.stringify(file, null, 2));
    }
    if (m.features) writeFileSync(join(dir, "features.json"), JSON.stringify(featuresOf(m, graphText), null, 2));
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: setId, target, role: "signed-out", mode: "bounded", configPath: `configs/${target}.json`,
    configHash: "0".repeat(64), createdAt: CREATED_AT, viewports: members.map((m) => m.viewport), status: "complete", breakpoints: null,
    members: members.map((m) => ({ viewportName: m.viewport.name, snapshotId: m.id, runDir: join(root, m.id), status: "complete" as const })),
  };
  mkdirSync(setDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(setDir, "set.json"), JSON.stringify(manifest, null, 2));
}

export function makeSuggestionsSets(runsDir: string): { setId: string; emptySetId: string } {
  const root = resolve(runsDir);
  writeSet(root, SUGG_SET_ID, SUGG_TARGET, SUGG_MEMBERS);
  writeSet(root, EMPTY_SET_ID, EMPTY_TARGET, EMPTY_MEMBERS);
  return { setId: SUGG_SET_ID, emptySetId: EMPTY_SET_ID };
}

const runsArg = process.argv[2];
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-suggestions-set\.ts$/.test(process.argv[1])) {
  if (!runsArg) {
    console.error("usage: node --import tsx ui/e2e/fixtures/make-suggestions-set.ts <runsDir>");
    process.exit(2);
  }
  console.log(JSON.stringify(makeSuggestionsSets(runsArg)));
}
