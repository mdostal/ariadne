// A reporter for ui/playwright.sandbox.config.ts (story mobile-projects-harness). At the end of a run it
// lists what a pass/fail count hides:
//   - each test skipped for a null threshold (C9), with the threshold's name: never counted as holding;
//   - each test skipped because the instance serves no URL for its view (a null viewer_url or
//     guide_host_url in the state file);
//   - each check that failed as a C8 file expects, by file;
// and the run's wall time with the 1-minute load average at its start and end (the sweep's record).
import os from "node:os";
import type { FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";
import { EXPECTED_FAILURE, NOT_SERVED, NULL_THRESHOLD } from "./known-failures";

export default class SweepReporter implements Reporter {
  private started = 0;
  private loadStart = 0;
  private readonly nullSkips: string[] = [];
  private readonly notServed: string[] = [];
  private readonly expected = new Map<string, Set<string>>();

  printsToStdio(): boolean {
    return false;
  }

  onBegin(): void {
    this.started = Date.now();
    this.loadStart = os.loadavg()[0];
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const title = `[${test.parent.project()?.name ?? "?"}] ${test.title}`;
    for (const a of [...test.annotations, ...result.annotations]) {
      if (a.type === NULL_THRESHOLD && result.status === "skipped") this.nullSkips.push(`${title}: ${a.description ?? ""}`);
      if (a.type === NOT_SERVED && result.status === "skipped") this.notServed.push(`${title}: ${a.description ?? ""}`);
      if (a.type === EXPECTED_FAILURE && result.status === "passed") {
        const [file, what] = (a.description ?? "").split(" :: ");
        // Playwright reports an annotation added while the test runs on the result and on the test.
        const runs = this.expected.get(file) ?? new Set<string>();
        runs.add(`[${test.parent.project()?.name ?? "?"}] ${what ?? test.title}`);
        this.expected.set(file, runs);
      }
    }
  }

  onEnd(result: FullResult): void {
    const lines: string[] = [];
    const uniq = (xs: string[]) => [...new Set(xs)].sort();
    if (this.nullSkips.length > 0) {
      lines.push(`Skipped for a null threshold (thresholds.yaml); never counted as holding: ${uniq(this.nullSkips).length}`);
      for (const l of uniq(this.nullSkips)) lines.push(`  - ${l}`);
    }
    if (this.notServed.length > 0) {
      lines.push(`Skipped, the instance serves no URL for the view: ${uniq(this.notServed).length}`);
      for (const l of uniq(this.notServed)) lines.push(`  - ${l}`);
    }
    if (this.expected.size > 0) {
      const runs = [...this.expected.values()].reduce((n, l) => n + l.size, 0);
      lines.push(`Failed as a known-failure file expects: ${runs} check run(s) under ${this.expected.size} file(s)`);
      for (const [file, list] of [...this.expected.entries()].sort()) lines.push(`  - ${file}: ${uniq([...list]).join("; ")}`);
    }
    const wall = ((Date.now() - this.started) / 1000).toFixed(1);
    lines.push(`Sandbox run ${result.status}: wall ${wall} s; 1-minute load average ${this.loadStart.toFixed(2)} at start, ${os.loadavg()[0].toFixed(2)} at end (${os.cpus().length} cores)`);
    process.stdout.write(`\n${lines.join("\n")}\n`);
  }
}
