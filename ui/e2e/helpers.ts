import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { JobStatus } from "../../src/jobs.ts";
import { E2E_HOME, E2E_PORT, SERVER_LOG, STUB_LOG } from "./env";

export interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * One request with raw node:http, so Host, Origin and Content-Type go out exactly as a hostile page
 * or a rebinding attack would send them. `Host` defaults to 127.0.0.1:<port>.
 */
export function raw(opts: { method?: string; path: string; headers?: Record<string, string | string[]>; body?: string }): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: E2E_PORT,
        path: opts.path,
        method: opts.method ?? "GET",
        headers: { Host: `127.0.0.1:${E2E_PORT}`, ...opts.headers },
        setHost: false,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
      },
    );
    req.on("error", reject);
    req.end(opts.body);
  });
}

export interface StubCall {
  argv: string[];
  caller: string | null;
}

/** Every invocation of the stub CLI so far. */
export function stubCalls(): StubCall[] {
  const text = fs.existsSync(STUB_LOG) ? fs.readFileSync(STUB_LOG, "utf8") : "";
  return text
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as StubCall);
}

/** The server's stderr lines so far. */
export function serverLog(): string[] {
  return (fs.existsSync(SERVER_LOG) ? fs.readFileSync(SERVER_LOG, "utf8") : "").split("\n").filter(Boolean);
}

let seq = 0;
/** A fresh, valid job id: 20261120T<hhmmss>Z-<rand4>. */
export function newJobId(): string {
  seq += 1;
  const n = (Date.now() % 1_000_000) + seq;
  const hhmmss = String(n % 240000).padStart(6, "0");
  const rand = Math.random().toString(36).slice(2, 6).padEnd(4, "0");
  return `20261120T${hhmmss}Z-${rand}`;
}

export function jobStatus(id: string, over: Partial<JobStatus> = {}): JobStatus {
  return {
    id,
    kind: "crawl-set-chunk",
    state: "queued",
    cycle: 1,
    queuedAt: "2026-11-20T10:15:02Z",
    startedAt: null,
    finishedAt: null,
    pid: null,
    heartbeatAt: null,
    cancelRequested: false,
    member: "tablet 768x1024",
    lastRunDir: null,
    exitCode: null,
    error: null,
    progress: null,
    checkpointSec: null,
    ...over,
  };
}

/** Writes ARIADNE_HOME/jobs/<id>.json atomically, as the job's owner would. */
export function writeJob(job: JobStatus): void {
  const file = path.join(E2E_HOME, "jobs", `${job.id}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(job));
  fs.renameSync(`${file}.tmp`, file);
}

export function readJob(id: string): JobStatus {
  return JSON.parse(fs.readFileSync(path.join(E2E_HOME, "jobs", `${id}.json`), "utf8")) as JobStatus;
}

/** Running total of axe violations over every scan in this worker (the story's metric). */
let axeTotal = 0;
export function axeViolationsSoFar(): number {
  return axeTotal;
}

/** An axe scan with the story's tags; returns the violations (id and target) for a readable assertion. */
export async function axe(page: Page): Promise<{ id: string; nodes: string[] }[]> {
  // Next streams <title> in its own Suspense boundary, so under load it can land after the body is
  // visible; scanning first fails document-title on a race, not on the page. Wait for it briefly, and
  // let axe report a page that really has no title.
  await page.waitForFunction(() => document.title.trim() !== "", null, { timeout: 10_000 }).catch(() => {});
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  axeTotal += result.violations.length;
  return result.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target.join(" ")) }));
}
