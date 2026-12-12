// A crawl in a process of its own, for test/crawler-host-pause.test.ts (crawl follow-ups, review A-1):
// the test freezes this process with SIGSTOP, as the host's pause tool freezes a cgroup, and thaws it.
// argv[2]: a JSON file { config: <buildConfig input>, opts: <CrawlOptions extras> }. Every log line is
// printed as "LOG <line>"; the last line is "RESULT <json>" (status, stop reason, stats, state count).
import { readFileSync } from 'node:fs';
import { buildConfig, type CrawlConfigInput } from '../../src/config.ts';
import { Crawler, type CrawlOptions } from '../../src/crawler.ts';

const input = JSON.parse(readFileSync(process.argv[2], 'utf8')) as { config: CrawlConfigInput; opts: Partial<CrawlOptions> };
const { graph, runDir } = await new Crawler({
  viewport: 'desktop', mode: 'full', sessionLimitSec: 600, ...input.opts,
  config: buildConfig(input.config),
  log: (m) => process.stdout.write(`LOG ${m}\n`),
}).run();
const s = graph.snapshot;
process.stdout.write(`RESULT ${JSON.stringify({ status: s.status, stopReason: s.stopReason ?? null, stats: s.stats, states: graph.states.map((x) => x.route), runDir })}\n`);
