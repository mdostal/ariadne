import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import type { Graph } from "../../../src/model.ts";
import { HTML_PAYLOAD } from "./hostile";
import { makeTableSet } from "./make-table-set";
import { DESKTOP_STATES, TABLE_DESKTOP_ID, TABLE_MOBILE_ID, TABLE_SET_ID } from "./table-set";

export const SECRET = "viewer-fixture-private-value";
export const HOSTILE_NAME = `Voice ${HTML_PAYLOAD}\u202E mode`;
export const ONE_SET = "quality-one-signed-out-set-20261205T000000Z";
const ONE_RUN = "quality-one-signed-out-desktop-20261205T000000Z";
export const [FLAGGED, RANDOM, SKIPPED] = DESKTOP_STATES;
export const DECIDED = { id: "d000000000000004", route: "/confirm" };
export const UNSAMPLED = { id: "d000000000000005", route: "/other" };
export const REPRESENTATIVE = { id: "d000000000000006", route: "/home" };

export function makeQualitySet(root: string, source: string) {
  makeTableSet(root);
  const put = (dir: string, name: string, doc: unknown) => writeFileSync(join(dir, name), JSON.stringify(doc));
  const desktop = join(root, TABLE_DESKTOP_ID);
  const mobile = join(root, TABLE_MOBILE_ID);
  const graph = JSON.parse(readFileSync(join(desktop, "graph.json"), "utf8")) as Graph;
  const base = JSON.parse(readFileSync(join(root, source, "graph.json"), "utf8")) as Graph;
  const screenshot = base.states.find((s) => s.screenshot)?.screenshot;
  if (!screenshot) throw new Error("Missing local fixture screenshot");
  const height = Math.floor(screenshot.height * 0.6);
  const y = screenshot.height - height;
  graph.snapshot.viewport.height = height;
  mkdirSync(join(desktop, "screens"));
  const ext = screenshot.path.endsWith(".png") ? "png" : "webp";
  const path = `screens/${FLAGGED.id}.${ext}`;
  copyFileSync(join(root, source, screenshot.path), join(desktop, path));
  const flagged = graph.states.find((s) => s.id === FLAGGED.id)!;
  flagged.screenshot = { ...screenshot, path };
  flagged.controls = [];
  for (const state of [DECIDED, UNSAMPLED, REPRESENTATIVE]) {
    graph.states.push({ ...flagged, ...state, title: state.route, screenshot: null });
  }
  put(desktop, "graph.json", graph);

  const findings = {
    schema: 1, kind: "ariadne-quality-findings", run: TABLE_DESKTOP_ID, rules_version: "1.0.0",
    target: "table", member: graph.snapshot.viewport, signed_in: false, facts: "stored", excluded: [],
    undecided: { "missing-h1": { "heading-level": 3 }, "target-size": { "target-spacing": 2 } },
    findings: [
      { state: FLAGGED.id, path: `/checkout?token=${SECRET}`, check: "overlap", class: "judge-confirms", severity: "minor",
        boxes: [{ x: 5, y: 5, width: 56, height: 60 }, { x: 35, y: 35, width: 80, height: 60 }], evidence: `Overlaps "${HOSTILE_NAME}" by 15×30` },
      { state: FLAGGED.id, path: "/checkout", check: "target-size", class: "decisive", severity: "major",
        boxes: [{ x: 245, y: 55, width: 20, height: 20 }], evidence: "Target is 20×20 px", typedValue: SECRET },
      { state: FLAGGED.id, path: "/checkout", check: "missing-main", class: "decisive", severity: "info", boxes: [],
        evidence: "No main landmark" },
      { state: SKIPPED.id, path: "/confirm", check: "missing-main", class: "decisive", severity: "info", boxes: [],
        evidence: `Set-Cookie: __session=${SECRET}` },
    ].map((row, index) => ({ id: `q-${String(index).padStart(12, "0")}`, controls: [], tiles: [], ...row })),
  };
  const tile = { index: 0, y: 0, aligned: "top", asked: ["cleanliness", "readability"], report: "fixture-report.json",
    cells: [{ criterion: "cleanliness", median: 3, range: [2, 4], status: "scored" },
      { criterion: "readability", median: null, range: null, status: "unscored" }],
    counted: [{ criterion: "readability", severity: "major", region: "Beside the primary button", text: HOSTILE_NAME }] };
  put(desktop, "findings.json", findings);
  put(desktop, "judged.json", {
    schema: 1, kind: "ariadne-judged-states", run: TABLE_DESKTOP_ID, session_id: "local-session", story: "viewer-findings",
    model: { provider: "fixture", model: "expected-model", reported: "fixture-model" },
    settings_sha256: "0".repeat(64), overlay_sha256: "0".repeat(64), simman_sha: "0".repeat(40),
    judged_at: "2026-12-05T00:00:00Z", spend_usd: 0.125, images: 4,
    states: [
      { state: FLAGGED.id, path: `/checkout?q=${SECRET}`, reason: "flagged", flags: ["overlap"],
        tiles: [tile, { ...tile, index: 1, y, aligned: "bottom" }] },
      { state: RANDOM.id, path: "/cart", reason: "random", flags: [], tiles: [tile] },
      { state: REPRESENTATIVE.id, path: "/home", reason: "representative", flags: [], tiles: [tile] },
    ],
    not_judged: [
      { state: SKIPPED.id, reason: "same-screen", detail: `same screen as ${FLAGGED.id}` },
      { state: DECIDED.id, reason: "decided-by-code", detail: `decisive findings (target-size); same screen as ${FLAGGED.id}` },
      { state: UNSAMPLED.id, reason: "owner-excluded", detail: "left out by the owner-approved selection representatives" },
    ],
    criteria_not_judged: [{ criterion: "touch-comfort", reason: "No touch calibration" }],
  });
  put(mobile, "findings.json", { schema: 99, kind: "ariadne-quality-findings" });
  put(mobile, "judged.json", { schema: 1, kind: `bad-kind-${SECRET}` });

  const set = JSON.parse(readFileSync(join(root, "sets", TABLE_SET_ID, "set.json"), "utf8")) as CrawlSetManifest;
  const oneDir = join(root, "sets", ONE_SET);
  const oneRun = join(root, ONE_RUN);
  mkdirSync(oneDir);
  mkdirSync(oneRun);
  put(oneRun, "graph.json", { ...graph, snapshot: { ...graph.snapshot, id: ONE_RUN, target: "quality-one", crawlSet: ONE_SET } });
  put(oneRun, "findings.json", { ...findings, run: ONE_RUN, target: "quality-one" });
  put(oneDir, "set.json", {
    ...set, id: ONE_SET, target: "quality-one", viewports: set.viewports.slice(0, 1),
    members: [{ ...set.members[0], snapshotId: ONE_RUN, runDir: oneRun }],
  });
  return {
    height, y, imageHeight: screenshot.height,
    cleanup: () => {
      for (const dir of [desktop, mobile, oneDir, oneRun, join(root, "sets", TABLE_SET_ID)]) rmSync(dir, { recursive: true, force: true });
    },
  };
}
