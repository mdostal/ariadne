// ui-read-lib-bridge: the read library inside the production standalone build.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-read-lib-bridge.feature
//
// Runs only against the production standalone server that playwright.config.ts builds and starts
// (never `next dev`: a dev pass can hide a tracing failure). global-setup.ts has crawled the
// fixture app into E2E_RUNS and written the synthetic xss-fixture snapshot.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CrawledLink } from "../app/components/CrawledLink";
import { E2E_ROOT, E2E_RUNS, E2E_SLOT, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, JS_URL, TEXT_PAYLOADS, XSS_SNAPSHOT_ID, XSS_STATE_ID, XSS_TARGET } from "./fixtures/hostile";
import { axe, axeViolationsSoFar } from "./helpers";

const UI = path.resolve(__dirname, "..");
const REPO = path.dirname(UI);
const STANDALONE = path.join(UI, ".next", "standalone");

interface RunsSummary {
  fixture: { id: string; states: number };
  xss: { id: string };
  setA: { id: string; members: Record<string, string> };
}
function runsSummary(): RunsSummary {
  return JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
}

function checkTrace(standalone: string, ui = UI): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [path.join(UI, "scripts", "check-trace.mjs"), "--standalone", standalone, "--ui", ui], { encoding: "utf8" });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** A fresh scratch directory under the e2e root ($TMPDIR, under /pantheon). */
function scratch(name: string): string {
  const d = path.join(E2E_ROOT, "scratch", name);
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
  return d;
}

test.describe("e2e data (global setup)", () => {
  test("make-runs.ts crawled the fixture at desktop (set A's desktop member), maxStates 5, into $TMPDIR/ariadne-ui-e2e/runs", () => {
    // Slot 1 (the default) keeps the root's old name; another slot's root carries its number (env.ts).
    expect(E2E_RUNS).toBe(path.join(process.env.TMPDIR ?? "", E2E_SLOT === 1 ? "ariadne-ui-e2e" : `ariadne-ui-e2e-${E2E_SLOT}`, "runs"));
    const { fixture } = runsSummary();
    expect(fixture.id).toMatch(/^fixture-signed-out-desktop-\d{8}T\d{6}Z$/);
    expect(fixture.states).toBeGreaterThan(0);
    expect(fixture.states).toBeLessThanOrEqual(5);
    const graph = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, fixture.id, "graph.json"), "utf8"));
    expect(graph.snapshot.viewport.class).toBe("desktop");
    expect(graph.snapshot.budget.maxStates).toBe(5);
    expect(graph.states).toHaveLength(fixture.states);
  });

  test("[SEC MOD-1] the synthetic xss-fixture snapshot holds the hostile state and edge; the crawl is untouched", () => {
    const { fixture } = runsSummary();
    const crawled = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, fixture.id, "graph.json"), "utf8"));
    const g = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, XSS_SNAPSHOT_ID, "graph.json"), "utf8"));
    expect(g.snapshot.target).toBe(XSS_TARGET);
    expect(g.snapshot.id).toBe(XSS_SNAPSHOT_ID);
    const s = g.states.find((x: { id: string }) => x.id === XSS_STATE_ID);
    expect(s).toBeTruthy();
    for (const p of TEXT_PAYLOADS) {
      expect(s.title).toContain(p);
      expect(s.headings.some((h: string) => h.includes(p))).toBe(true);
      expect(s.dialogs.some((d: string) => d.includes(p))).toBe(true);
      expect(s.controls.some((c: { name: string }) => c.name.includes(p))).toBe(true);
      expect(s.route).toContain(p);
    }
    expect(s.controls.filter((c: { href: string | null }) => c.href === JS_URL)).toHaveLength(1);
    expect(g.edges.filter((e: { targetUrl: string | null }) => e.targetUrl === JS_URL)).toHaveLength(1);
    // The crawled snapshot is untouched: no payload, same counts.
    expect(JSON.stringify(crawled)).not.toContain("__xss");
    expect(crawled.states).toHaveLength(fixture.states);
    expect(g.states).toHaveLength(crawled.states.length);
  });
});

test.describe("'/' on the production standalone build", () => {
  test("the server under test is the standalone build", () => {
    expect(fs.existsSync(path.join(STANDALONE, "ui", "server.js"))).toBe(true);
    expect(fs.existsSync(path.join(STANDALONE, "ui", ".next", "BUILD_ID"))).toBe(true);
  });

  test("set A's page shows the fixture snapshot as its desktop member, with its viewport, crawl status and state count", async ({ page }) => {
    // ui-crawl-sets-list replaced the bridge's Snapshots section with the crawl sets list (listCrawlSets);
    // pass 1 (option C) moved the members table from that list to the set page.
    const { fixture, setA } = runsSummary();
    const graph = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, fixture.id, "graph.json"), "utf8"));
    await page.goto(`/sets/${setA.id}`);
    await expect(page.getByRole("heading", { level: 1, name: "fixture · signed-out" })).toBeVisible();
    const row = page.locator(`tr[data-snapshot-id="${fixture.id}"]`);
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("rowheader")).toContainText("desktop desktop");
    await expect(row.locator('[data-col="crawl"]')).toHaveText(graph.snapshot.status);
    await expect(row.locator('[data-col="states"]')).toHaveText(String(fixture.states));
  });

  test("zero axe violations (wcag2a, wcag2aa, wcag21a, wcag21aa)", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Needs attention" })).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.goto("/sets");
    await expect(page.getByRole("heading", { level: 1, name: "Crawl sets" })).toBeVisible();
    expect(await axe(page)).toEqual([]);
    console.log(`[metric] ui.axe_violations.snapshots_home = ${axeViolationsSoFar()}`);
  });

  test("[SEC MOD-1] '/sets' lists the synthetic xss-fixture snapshot under Other snapshots and no payload runs", async ({ page }) => {
    armXss(page);
    await page.goto("/sets");
    const row = page.getByRole("region", { name: /^Other snapshots/ }).locator(`tr[data-snapshot-id="${XSS_SNAPSHOT_ID}"]`);
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("cell").nth(1)).toHaveText(`${XSS_TARGET} · signed-out`);
    // '/' shows ids, viewports and counts only, never crawled text, so no payload is expected on it.
    await expectNoXss(page, { shown: [] });
  });
});

test.describe("CrawledLink (SEC MOD-1)", () => {
  const render = (url: string | null) => renderToStaticMarkup(createElement(CrawledLink, { url }));

  test("links http: and https: URLs with rel=noopener noreferrer", () => {
    for (const url of ["https://example.com/a?b=1", "http://127.0.0.1:3000/x"]) {
      const html = render(url);
      expect(html).toMatch(/^<a /);
      expect(html).toContain(`rel="noopener noreferrer"`);
      expect(html).toContain(`href="${url.replace(/&/g, "&amp;")}"`);
    }
  });

  test("renders anything else as plain text, never as a link", () => {
    for (const url of [JS_URL, "JavaScript:alert(1)", " javascript:alert(1)", "data:text/html,<b>x</b>", "vbscript:x", "//evil.example/", "/relative", "not a url", "", null]) {
      const html = render(url);
      expect(html, String(url)).not.toContain("<a");
      expect(html, String(url)).not.toContain("href");
    }
    // Markup in the text is escaped, never parsed.
    expect(render(`javascript:${TEXT_PAYLOADS[0]}`)).toContain("&lt;img");
  });
});

test.describe("trace check (check-trace.mjs) against copies of the real build", () => {
  test("passes on the real standalone output", () => {
    const r = checkTrace(STANDALONE);
    expect(r.out).toContain("check-trace: ok");
    expect(r.out).toContain("read library found");
    expect(r.status).toBe(0);
  });

  test("fails when a planted `import 'node:sqlite'` is in a server chunk of a scratch copy", () => {
    const copy = path.join(scratch("trace-copy"), "standalone");
    fs.cpSync(STANDALONE, copy, { recursive: true, verbatimSymlinks: true });
    expect(checkTrace(copy).status).toBe(0);
    const chunks = path.join(copy, "ui", ".next", "server", "chunks");
    const chunk = fs.readdirSync(chunks).find((f) => f.endsWith(".js") && fs.readFileSync(path.join(chunks, f), "utf8").includes('"READ_API_VERSION"'));
    expect(chunk).toBeTruthy();
    fs.appendFileSync(path.join(chunks, chunk as string), "\nimport 'node:sqlite';\n");
    const r = checkTrace(copy);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`ui/.next/server/chunks/${chunk} contains "node:sqlite"`);
    fs.rmSync(path.dirname(copy), { recursive: true, force: true });
  });

  test("[server-only] a client component that imports ui/lib/read.ts fails `next build`", () => {
    test.setTimeout(300_000);
    const root = scratch("client-facade");
    const ui = path.join(root, "ui");
    for (const f of ["app", "lib", "public", "proxy.ts", "next.config.mjs", "package.json", "tsconfig.json", "next-env.d.ts"]) {
      if (fs.existsSync(path.join(UI, f))) fs.cpSync(path.join(UI, f), path.join(ui, f), { recursive: true });
    }
    fs.cpSync(path.join(REPO, "src"), path.join(root, "src"), { recursive: true });
    // Turbopack resolves nothing outside its root, so node_modules is copied, not linked: a reflink
    // (copy-on-write) copy where the filesystem supports it, so the real node_modules is never shared.
    fs.cpSync(path.join(UI, "node_modules"), path.join(ui, "node_modules"), { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
    fs.mkdirSync(path.join(ui, "app", "facade-client"));
    fs.writeFileSync(
      path.join(ui, "app", "facade-client", "page.tsx"),
      '"use client";\nimport { listSnapshots } from "@/lib/read";\nexport default function P() { return <p>{listSnapshots().length}</p>; }\n',
    );
    // The static half of the check sees it too.
    const stat = checkTrace(STANDALONE, ui);
    expect(stat.out).toContain("ui/app/facade-client/page.tsx is a client module and imports ui/lib/read.ts (server-only)");
    const r = spawnSync(process.execPath, [path.join(UI, "node_modules", "next", "dist", "bin", "next"), "build"], {
      cwd: ui,
      encoding: "utf8",
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", XDG_CONFIG_HOME: path.join(ui, ".next", "cache", "config"), FORCE_COLOR: "0", NO_COLOR: "1" },
      timeout: 280_000,
    });
    // Playwright forces colour in its workers; strip any escape codes Next still prints.
    const out = `${r.stdout}${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
    expect(r.status, out).not.toBe(0);
    expect(out).toContain("'server-only' cannot be imported from a Client Component module");
    expect(out).toContain("./ui/app/facade-client/page.tsx [Client Component Browser]");
    fs.rmSync(root, { recursive: true, force: true });
  });
});
