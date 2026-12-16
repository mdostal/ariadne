import http from "node:http";
import { expect, test } from "@playwright/test";
import { BASE_URL, FRAMER_PORT } from "./env";
import { jobStatus, newJobId, raw, stubCalls, writeJob, type RawResponse } from "./helpers";

// [SEC MAJ-1] Every response carries the CSP and isolation headers (ui/lib/security-headers.ts,
// applied by ui/proxy.ts), the UI cannot be framed by another origin, and the app's own pages
// raise no CSP violation. Spec: .pHive/epics/ui-complexity-scoring/specs/ui-scaffold-guards.feature

function directives(csp: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) out.set(name.toLowerCase(), values);
  }
  return out;
}

function assertHeaders(res: RawResponse, what: string): string {
  const csp = res.headers["content-security-policy"];
  expect(typeof csp, `${what}: Content-Security-Policy`).toBe("string");
  const d = directives(csp as string);
  expect(d.get("default-src"), what).toEqual(["'self'"]);
  const script = d.get("script-src") ?? [];
  expect(script[0], what).toBe("'self'");
  const nonce = script.find((v) => /^'nonce-[A-Za-z0-9+/=]{16,}'$/.test(v));
  expect(nonce, `${what}: script-src nonce`).toBeTruthy();
  expect(script, what).not.toContain("'unsafe-inline'");
  expect(script, what).not.toContain("'unsafe-eval'");
  expect(d.get("object-src"), what).toEqual(["'none'"]);
  expect(d.get("base-uri"), what).toEqual(["'none'"]);
  expect(d.get("form-action"), what).toEqual(["'self'"]);
  expect(d.get("frame-ancestors"), what).toEqual(["'none'"]);
  expect(res.headers["x-frame-options"], what).toBe("DENY");
  expect(res.headers["cross-origin-resource-policy"], what).toBe("same-origin");
  expect(res.headers["x-content-type-options"], what).toBe("nosniff");
  expect(res.headers["referrer-policy"], what).toBe("no-referrer");
  const cors = Object.keys(res.headers).filter((h) => h.toLowerCase().startsWith("access-control-allow-"));
  expect(cors, `${what}: no CORS header`).toEqual([]);
  return nonce as string;
}

test.describe("[SEC MAJ-1] CSP and isolation headers on every response", () => {
  test("'/', /api/jobs/<id>, a proxy 403, a proxy 415 and a 404 all carry them", async () => {
    const id = newJobId();
    writeJob(jobStatus(id));
    const cases: [string, Promise<RawResponse>, number][] = [
      ["GET /", raw({ path: "/" }), 200],
      ["GET /api/jobs/<id>", raw({ path: `/api/jobs/${id}` }), 200],
      ["proxy 403", raw({ path: "/", headers: { Host: "evil.example" } }), 403],
      ["proxy 415", raw({ method: "POST", path: `/api/jobs/${id}`, headers: { Origin: BASE_URL, "Content-Type": "text/plain" }, body: "x" }), 415],
      ["proxy 403 (write without Origin)", raw({ method: "POST", path: `/api/jobs/${id}`, headers: { "Content-Type": "application/json" }, body: "{}" }), 403],
      ["404", raw({ path: "/no-such-page" }), 404],
      ["404 API", raw({ path: "/api/jobs/abc" }), 404],
      ["static asset", raw({ path: "/favicon.ico" }), 404],
    ];
    for (const [what, pending, status] of cases) {
      const res = await pending;
      expect(res.status, what).toBe(status);
      assertHeaders(res, what);
    }
  });

  test("the nonce is fresh on every request", async () => {
    const a = assertHeaders(await raw({ path: "/" }), "first");
    const b = assertHeaders(await raw({ path: "/" }), "second");
    expect(a).not.toBe(b);
    // and it is the nonce on the page's own scripts
    const page = await raw({ path: "/" });
    const nonce = assertHeaders(page, "third").slice("'nonce-".length, -1);
    expect(page.body).toContain(`nonce="${nonce}"`);
  });
});

test.describe("[SEC MAJ-1] the UI cannot be framed", () => {
  let framer: http.Server;
  let jobId: string;

  test.beforeAll(async () => {
    jobId = newJobId();
    writeJob(jobStatus(jobId, { state: "running", startedAt: "2026-11-20T10:15:04Z", progress: { phase: "crawl", done: 3, total: 10 } }));
    // A second local origin (another port) serving a page that frames the UI.
    framer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html lang="en"><head><title>framer</title></head><body>` +
          `<iframe id="home" title="home" src="${BASE_URL}/"></iframe>` +
          `<iframe id="job" title="job" src="${BASE_URL}/jobs/${jobId}"></iframe>` +
          `</body></html>`,
      );
    });
    await new Promise<void>((resolve) => framer.listen(FRAMER_PORT, "127.0.0.1", resolve));
  });

  test.afterAll(async () => {
    await new Promise<void>((resolve) => framer.close(() => resolve()));
  });

  test("'/' and '/jobs/<id>' do not render inside a frame from another origin, and nothing is spawned", async ({ page }) => {
    const before = stubCalls().length;
    const uiResponses: number[] = [];
    page.on("response", (r) => {
      if (r.url().startsWith(BASE_URL)) uiResponses.push(r.status());
    });
    await page.goto(`http://127.0.0.1:${FRAMER_PORT}/`);
    await page.waitForLoadState("load");
    // The browser did fetch both documents (so the test is not passing on a network error) ...
    await expect.poll(() => uiResponses.length).toBeGreaterThanOrEqual(2);
    // ... and refused to render them.
    const frames = page.frames().filter((f) => f !== page.mainFrame());
    expect(frames.length).toBe(2);
    for (const frame of frames) {
      expect(frame.url().startsWith(BASE_URL), `frame stays off the UI origin: ${frame.url()}`).toBe(false);
      const text = await frame.evaluate(() => document.body?.innerText ?? "").catch(() => "");
      expect(text).not.toContain("Ariadne");
      expect(text).not.toContain("Cancel");
      expect(await frame.locator("main#main").count().catch(() => 0)).toBe(0);
    }
    await page.waitForTimeout(1500);
    expect(stubCalls().length).toBe(before);
  });
});

test.describe("[SEC MAJ-1] no CSP violation on the app's own pages", () => {
  test("'/' and '/jobs/<id>' load and hydrate with no CSP violation", async ({ page }) => {
    const id = newJobId();
    writeJob(jobStatus(id, { state: "running", startedAt: "2026-11-20T10:15:04Z", progress: { phase: "crawl", done: 3, total: 10 } }));
    const violations: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text());
    });
    page.on("pageerror", (e) => violations.push(`pageerror: ${e.message}`));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => console.error(`Content-Security-Policy violation: ${e.violatedDirective} ${e.blockedURI}`));
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Needs attention" })).toBeVisible();
    await page.goto(`/jobs/${id}`);
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "3");
    // One poll round-trip proves the client bundle hydrated and ran under the policy.
    await page.waitForResponse((r) => r.url().endsWith(`/api/jobs/${id}`) && r.request().method() === "GET");
    expect(violations).toEqual([]);
  });
});

test.describe("[SEC MAJ-1] Next's own path normalization", () => {
  // skipTrailingSlashRedirect (next.config.mjs) sends trailing-slash requests to the proxy, so they
  // get the full header set and no redirect. Next still answers a request target with `//` or `\`
  // with its own 308 before the proxy runs (no config switch exists); D8 records why that is
  // acceptable: the Location is always a same-origin path, and following it gets the full set.

  test("a trailing slash reaches the proxy: full headers, no redirect, 404 or 200", async () => {
    const id = newJobId();
    writeJob(jobStatus(id));
    for (const path of ["/jobs/", `/jobs/${id}/`, `/api/jobs/${id}/`, "/no-such-page/"]) {
      const res = await raw({ path });
      expect([200, 404], path).toContain(res.status);
      expect(res.headers.location, path).toBeUndefined();
      assertHeaders(res, path);
    }
    // and a hostile Host on it is refused by the proxy, not redirected first
    expect((await raw({ path: "/jobs/", headers: { Host: "evil.example" } })).status).toBe(403);
  });

  test("'//' and '\\' paths: Next's 308 points to a same-origin path whose response has the full headers", async () => {
    for (const path of ["//", "//evil.example", "///evil.example/", "/jobs//x", "/\\evil.example", "/\\/evil.example"]) {
      const res = await raw({ path });
      expect(res.status, path).toBe(308);
      const location = String(res.headers.location);
      expect(location, path).toMatch(/^\/(?![\/\\])/); // a path on this origin, never scheme-relative
      expect(res.body, path).not.toContain("<html");
      const followed = await raw({ path: location });
      expect([200, 404], `${path} -> ${location}`).toContain(followed.status);
      assertHeaders(followed, `${path} -> ${location}`);
    }
  });

  test("absolute-form request target (raw clients only; D8 residual): no app content is served", async () => {
    // Browsers send absolute-form only to a configured forward proxy, never to an origin server.
    const res = await raw({ path: "http://evil.example/" });
    expect(res.status).not.toBe(200);
    expect(res.body).not.toContain("<html");
    expect(res.body).not.toContain("Ariadne");
  });
});
