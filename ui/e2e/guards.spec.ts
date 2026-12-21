import { expect, test } from "@playwright/test";
import { E2E_PORT } from "./env";
import { jobStatus, newJobId, raw, serverLog, stubCalls, writeJob } from "./helpers";

// ui/proxy.ts: the Host check on every method and path, the write guard (Origin, Content-Type)
// before any spawn, forwarding headers, rejection logging, id validation and the jobs projection.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-scaffold-guards.feature

const LOOPBACK = `127.0.0.1:${E2E_PORT}`;
const SELF = `http://${LOOPBACK}`;
const UNKNOWN_ID = "20261120T000000Z-ab12";
const CANCEL = JSON.stringify({ action: "cancel" });

function spawnedFor(id: string): number {
  return stubCalls().filter((c) => c.argv.includes(id)).length;
}

test.describe("Host check on every method and path", () => {
  test("GET with Host evil.example is 403 for a page and for the API", async () => {
    for (const path of ["/", `/api/jobs/${UNKNOWN_ID}`]) {
      const res = await raw({ path, headers: { Host: "evil.example" } });
      expect(res.status, path).toBe(403);
    }
  });

  test("GET with a loopback Host passes: 200 for '/', 404 for an unknown job", async () => {
    for (const host of [LOOPBACK, `localhost:${E2E_PORT}`]) {
      expect((await raw({ path: "/", headers: { Host: host } })).status, host).toBe(200);
      expect((await raw({ path: `/api/jobs/${UNKNOWN_ID}`, headers: { Host: host } })).status, host).toBe(404);
    }
  });

  test("[SEC MIN-4] X-Forwarded-Host (other than the Host) and Forwarded are 403", async () => {
    const variants: Record<string, string>[] = [
      { "X-Forwarded-Host": "evil.example" },
      { "X-Forwarded-Host": `localhost:${E2E_PORT}` },
      { Forwarded: `host=${LOOPBACK}` },
      { Forwarded: "for=192.0.2.1" },
    ];
    for (const headers of variants) {
      expect((await raw({ path: "/", headers })).status, JSON.stringify(headers)).toBe(403);
    }
    // Duplicated, even with the Host's own value (Node joins them, so it no longer equals Host).
    expect((await raw({ path: "/", headers: { "X-Forwarded-Host": [LOOPBACK, LOOPBACK] } })).status).toBe(403);
    // Equal to the Host: Next sets exactly this itself before the proxy runs (D8), so it passes.
    expect((await raw({ path: "/", headers: { "X-Forwarded-Host": LOOPBACK } })).status).toBe(200);
  });

  test("[SEC MIN-4] there is no image optimizer: /_next/image is 400 or 404", async () => {
    const res = await raw({ path: "/_next/image?url=%2Ffavicon.ico&w=64&q=75" });
    expect([400, 404]).toContain(res.status);
  });
});

test.describe("write guard before any spawn", () => {
  test("cross-origin, non-loopback Host, missing Origin, cross-site Sec-Fetch-Site and text/plain POSTs are refused and never spawn the CLI", async () => {
    const id = newJobId();
    writeJob(jobStatus(id, { state: "running", startedAt: "2026-11-20T10:15:04Z" }));
    const path = `/api/jobs/${id}`;
    // Earlier specs (measure, App overview's "Measure this snapshot") spawn the stub on purpose: count
    // only the calls made during this test.
    const before = stubCalls().length;
    const cases: [Record<string, string>, number][] = [
      [{ Origin: "http://evil.example", "Content-Type": "application/json" }, 403],
      [{ Host: `evil.example:${E2E_PORT}`, Origin: `http://evil.example:${E2E_PORT}`, "Content-Type": "application/json" }, 403],
      [{ "Content-Type": "application/json" }, 403], // no Origin at all
      [{ Origin: "null", "Content-Type": "application/json" }, 403],
      [{ Origin: SELF, "Sec-Fetch-Site": "cross-site", "Content-Type": "application/json" }, 403],
      [{ Origin: SELF, "Sec-Fetch-Site": "same-site", "Content-Type": "application/json" }, 403],
      [{ Origin: SELF, "Sec-Fetch-Site": "none", "Content-Type": "application/json" }, 403],
      [{ Origin: SELF, "Content-Type": "text/plain" }, 415],
      [{ Origin: SELF, "Sec-Fetch-Site": "same-origin", "Content-Type": "text/plain" }, 415],
    ];
    for (const [headers, status] of cases) {
      const res = await raw({ method: "POST", path, headers, body: CANCEL });
      expect(res.status, JSON.stringify(headers)).toBe(status);
    }
    expect(spawnedFor(id)).toBe(0);
    expect(stubCalls().slice(before)).toEqual([]);
  });

  test("[SEC MOD-3] a Server Action POST to '/' (text/plain or multipart) is 415 and nothing runs", async () => {
    const before = stubCalls().length;
    for (const type of ["text/plain;charset=UTF-8", "multipart/form-data; boundary=x"]) {
      const res = await raw({
        method: "POST",
        path: "/",
        headers: { Origin: SELF, "Sec-Fetch-Site": "same-origin", "Next-Action": "x", "Content-Type": type },
        body: '["$K1"]',
      });
      expect(res.status, type).toBe(415);
      // and without an Origin it never gets that far
      const bare = await raw({ method: "POST", path: "/", headers: { "Next-Action": "x", "Content-Type": type }, body: '["$K1"]' });
      expect(bare.status, type).toBe(403);
    }
    expect(stubCalls().slice(before)).toEqual([]);
  });

  test("the control: a same-origin JSON POST with Sec-Fetch-Site same-origin reaches the CLI exactly once", async () => {
    const id = newJobId();
    writeJob(jobStatus(id));
    const res = await raw({
      method: "POST",
      path: `/api/jobs/${id}`,
      headers: { Origin: SELF, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" },
      body: CANCEL,
    });
    expect(res.status).toBe(200);
    expect(stubCalls().filter((c) => c.argv.includes(id))).toEqual([{ argv: ["jobs", "cancel", "--json", "--", id], caller: "ui" }]);
  });

  test("[SEC MIN-3] each rejection writes one stderr line with time, method, path, Host, Origin and reason, never the body", async () => {
    const marker = `SECRET-BODY-MARKER-${Date.now()}`;
    const before = serverLog().length;
    const res = await raw({
      method: "POST",
      path: `/api/jobs/${UNKNOWN_ID}`,
      headers: { Origin: "http://evil.example", "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel", note: marker }),
    });
    expect(res.status).toBe(403);
    await expect.poll(() => serverLog().length - before).toBe(1);
    const line = serverLog()[before];
    expect(line).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /);
    expect(line).toContain('method="POST"');
    expect(line).toContain(`path="/api/jobs/${UNKNOWN_ID}"`);
    expect(line).toContain(`host="${LOOPBACK}"`);
    expect(line).toContain('origin="http://evil.example"');
    expect(line).toContain('reason="cross-origin request rejected"');
    expect(serverLog().join("\n")).not.toContain(marker);
  });
});

test.describe("job id validation and the jobs projection", () => {
  test("malformed ids are 404", async () => {
    for (const id of ["../x", "..%2Fx", "abc", "a".repeat(300)]) {
      const res = await raw({ path: `/api/jobs/${id}` });
      expect(res.status, id.slice(0, 20)).toBe(404);
    }
    expect((await raw({ path: `/jobs/abc` })).status).toBe(404);
  });

  test("[SEC MIN-3] GET /api/jobs/<id> has no error.message and lastRunDir is the run id", async () => {
    const id = newJobId();
    writeJob(
      jobStatus(id, {
        state: "failed",
        finishedAt: "2026-11-20T10:16:00Z",
        lastRunDir: "/pantheon/somewhere/runs/run-123",
        error: { code: "internal", message: "RAW-ERROR-TEXT /etc/passwd" },
      }),
    );
    const res = await raw({ path: `/api/jobs/${id}` });
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.error).toEqual({ code: "internal" });
    expect(body.lastRunDir).toBe("run-123");
    expect(res.body).not.toContain("RAW-ERROR-TEXT");
    expect(res.body).not.toContain("/pantheon/");
  });
});
