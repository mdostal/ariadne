import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseReviewRound, runReviewRound, type ReviewRunner } from '../src/review/round.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = (...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });

test('ariadne review --help names the config and the repo', () => {
  const r = cli('review', '--help');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ariadne review --config <file> --repo <name>/);
  assert.doesNotMatch(r.stdout, /oss-audit|auriga|gigradar/);
});

test('the 2026-12-31 config repeats one repo from the file alone', () => {
  const file = parseReviewRound(readFileSync(join(REPO, 'configs/reviews/2026-12-31.json'), 'utf8'));
  const oss = file.repos.find((r) => r.name === 'oss-audit');
  assert.equal(file.date, '2026-12-31');
  assert.equal(file.passes, 3);
  assert.ok(oss);
  assert.match(oss.changeNote, /no actionable visual defect/);
  assert.equal(oss.targets.length, 1);
  assert.equal(oss.targets[0].url, 'http://127.0.0.1:43905/');
  const source = readFileSync(join(REPO, 'src/review/round.ts'), 'utf8');
  assert.doesNotMatch(source, /oss-audit|auriga|gigradar|rolodex|consus/);
});

test('a config file starts the server, runs the passes and writes that repo note', async () => {
  const root = mkdtempSync(join(tmpdir(), 'review-round-'));
  const port = 18000 + (process.pid % 1000);
  const page = join(root, 'site');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<h1>fixture</h1>\n');
  const config = {
    date: '2026-12-31',
    passes: 2,
    viewports: ['390x844', '1280x900'],
    repos: [
      {
        name: 'fixture-repo',
        changeNote: 'Fixture note that must come from the config.',
        outDir: 'out/fixture-repo',
        targets: [{
          surface: 'page',
          url: `http://127.0.0.1:${port}/`,
          server: {
            command: [process.execPath, '-e', `require('http').createServer((q,s)=>{s.end('ok')}).listen(${port},'127.0.0.1')`],
            cwd: 'site',
            readyUrl: `http://127.0.0.1:${port}/`,
          },
        }],
      },
      { name: 'other', changeNote: 'Other repo note that must not appear.', outDir: 'out/other', targets: [{ surface: 'page', url: 'http://127.0.0.1:9/' }] },
    ],
  };
  const calls: string[] = [];
  const runner: ReviewRunner = async (args) => {
    calls.push(args[0]);
    if (args[0] === 'crawl') {
      const configPath = args[args.indexOf('--config') + 1];
      const crawl = JSON.parse(readFileSync(configPath, 'utf8')) as { outDir: string };
      const run = join(crawl.outDir, 'member');
      mkdirSync(run, { recursive: true });
      writeFileSync(join(run, 'graph.json'), '{}\n');
    }
    if (args[0] === 'check') {
      writeFileSync(join(args[1], 'findings.json'), `${JSON.stringify({
        member: { width: 390 },
        findings: [{ severity: 'minor', check: 'target-size', evidence: 'fixture evidence' }],
      })}\n`);
    }
  };
  const report = await runReviewRound(parseReviewRound(JSON.stringify(config)), {
    repo: 'fixture-repo',
    workspace: root,
    ariadneDir: REPO,
    runner,
    log: () => {},
    readyTimeoutMs: 5_000,
  });
  const text = readFileSync(report, 'utf8');
  assert.match(text, /Fixture note that must come from the config/);
  assert.match(text, /2026-12-31/);
  assert.match(text, /target-size/);
  assert.doesNotMatch(text, /Other repo note/);
  assert.deepEqual(calls.filter((c) => c === 'check').length, 2);
  const res = await fetch(`http://127.0.0.1:${port}/`).then(() => 'up', () => 'down');
  assert.equal(res, 'down');
});
