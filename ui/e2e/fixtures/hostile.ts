// SEC MOD-1: hostile crawled data, planted once for every view's e2e. Titles, headings, dialog and
// control names, routes, control hrefs and edge targetUrls come from the crawled app, so a view
// must show them as literal text and never as markup or a live `javascript:` link.
//
// make-runs.ts writes a separate synthetic snapshot (target XSS_TARGET) holding these strings; the
// crawled fixture snapshot is untouched. Every view spec that shows crawled data loads the page with
// armXss(page) first and ends with expectNoXss(page). Stories that later add crawl sets, features
// or suggestions to the e2e data put HOSTILE_TEXT in one feature name and one suggestion name.
//
// This file has no runtime dependency on @playwright/test (assertions use node:assert), because
// make-runs.ts imports it from plain Node.
import assert from "node:assert/strict";
import type { Page } from "@playwright/test";
import type { Graph } from "../../../src/model.ts";

/** Markup that runs script when it is parsed as HTML. */
export const HTML_PAYLOAD = "<img src=x onerror=window.__xss=1>";
/** Breaks out of an attribute and opens a script element. */
export const SCRIPT_PAYLOAD = '"><script>window.__xss=1</script>';
/** A crawled href or targetUrl that runs script when it becomes a link. */
export const JS_URL = "javascript:window.__xss=1";
/** Both text payloads in one string: what the synthetic state's names and texts contain. */
export const HOSTILE_TEXT = `Hostile ${HTML_PAYLOAD} ${SCRIPT_PAYLOAD}`;
/** The text payloads a view must show literally. */
export const TEXT_PAYLOADS: readonly string[] = [HTML_PAYLOAD, SCRIPT_PAYLOAD];

export const XSS_TARGET = "xss-fixture";
/** The synthetic snapshot's id (and run directory name), by the `<target>-<role>-<viewport>-<stamp>` rule. */
export const XSS_SNAPSHOT_ID = "xss-fixture-signed-out-desktop-20261121T000000Z";
/** The synthetic state holding the hostile strings: the crawl's start state, renamed. */
export const XSS_STATE_ID = "0123456789abcdef";

/**
 * The synthetic snapshot, built from a copy of a crawled graph so it is a valid v2 graph. Its start
 * state becomes XSS_STATE_ID and gets HOSTILE_TEXT in its title, a heading, a dialog name and a
 * control name, and both payloads in its route; that control's href and one of the state's edges'
 * targetUrl become JS_URL. The crawled graph passed in is not modified.
 */
export function hostileGraph(crawled: Graph): Graph {
  const g = structuredClone(crawled);
  const start = g.states.find((s) => s.parent === null) ?? g.states[0];
  assert.ok(start, "the crawled graph has a state");
  const oldId = start.id;
  const rename = (id: string | null): string | null => (id === oldId ? XSS_STATE_ID : id);
  for (const s of g.states) s.parent = rename(s.parent);
  for (const e of g.edges) {
    e.from = rename(e.from) as string;
    e.to = rename(e.to);
  }
  start.id = XSS_STATE_ID;

  g.snapshot.id = XSS_SNAPSHOT_ID;
  g.snapshot.target = XSS_TARGET;
  g.snapshot.crawlSet = null;

  start.title = HOSTILE_TEXT;
  start.headings = [HOSTILE_TEXT, ...start.headings];
  start.dialogs = [HOSTILE_TEXT, ...start.dialogs];
  start.route = `/xss/${HTML_PAYLOAD}${SCRIPT_PAYLOAD}`;
  const control = start.controls[0];
  assert.ok(control, "the crawled start state has a control");
  control.name = HOSTILE_TEXT;
  control.href = JS_URL;
  const edge = g.edges.find((e) => e.from === XSS_STATE_ID);
  assert.ok(edge, "the crawled start state has an edge");
  edge.targetUrl = JS_URL;
  return g;
}

const dialogs = new WeakMap<Page, string[]>();

/** Starts recording dialogs (alert, confirm, prompt) on `page`. Call it before the first navigation. */
export function armXss(page: Page): void {
  if (dialogs.has(page)) return;
  const seen: string[] = [];
  dialogs.set(page, seen);
  page.on("dialog", (d) => {
    seen.push(`${d.type()}: ${d.message()}`);
    void d.dismiss().catch(() => {});
  });
}

/**
 * Asserts no payload ran on `page`: window.__xss is undefined, no dialog fired since armXss(page),
 * and each string in `shown` (default: both text payloads) is visible as literal text. A view that
 * shows no crawled text (the home page lists only ids, viewports and counts) passes `shown: []`.
 */
export async function expectNoXss(page: Page, opts: { shown?: readonly string[] } = {}): Promise<void> {
  const seen = dialogs.get(page);
  assert.ok(seen, "armXss(page) was called before the page loaded");
  assert.equal(await page.evaluate(() => typeof (window as { __xss?: unknown }).__xss), "undefined", "window.__xss is undefined");
  assert.deepEqual(seen, [], "no dialog fired");
  const text = await page.locator("body").innerText();
  for (const s of opts.shown ?? TEXT_PAYLOADS) assert.ok(text.includes(s), `the page shows ${JSON.stringify(s)} as literal text`);
}
