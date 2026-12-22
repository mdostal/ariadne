// [ledger-correction] A session settled whole at the worst case is repriced once from its measured tokens: a
// `corrected` line replaces its settled usd in the sum, and the cut-off calls are charged at the worst case as
// `<id>-worst`, as settleSplit would have done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { correct, LedgerError, parseLine, readHost, readLimits, sumLines, priceOf, type LedgerPaths } from '../scripts/ui-quality/ledger.ts';

const SETTLED = '{"schema":1,"ts":"2026-12-21T02:03:37.151Z","session_id":"baseline-first-grade-x","phase":"settled","story":"baseline-first-grade","kind":"judge","provider":"google","model":"gemini-4-hydrogen","calls":385,"input_tokens":932940,"output_tokens":354927,"usd":23.1,"estimated":true}';
const RESERVED = '{"schema":1,"ts":"2026-12-21T01:07:24.710Z","session_id":"baseline-first-grade-x","phase":"reserved","story":"baseline-first-grade","kind":"judge","provider":"google","model":"gemini-4-hydrogen","calls":1960,"input_tokens":0,"output_tokens":0,"usd":8.190399,"estimated":true}';

function setup(lines: string[]): { paths: LedgerPaths; done: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'ariadne-ledger-correct-'));
  execFileSync('git', ['init', '-q', root]);
  writeFileSync(join(root, '.gitignore'), '.scratch/\n');
  mkdirSync(join(root, 'scenarios', 'ui-quality'), { recursive: true });
  writeFileSync(join(root, 'scenarios', 'ui-quality', 'spend-limits.json'), '{"schema":1,"ceiling_usd":100,"max_cost_per_call_usd":0.06}\n');
  const dir = join(root, '.scratch', 'host');
  mkdirSync(dir, { recursive: true });
  const host = join(dir, 'spend-ledger.jsonl');
  writeFileSync(host, lines.map((l) => `${l}\n`).join(''));
  chmodSync(host, 0o600);
  return { paths: { host, repoRoot: root }, done: () => rmSync(root, { recursive: true, force: true }) };
}

test('correct reprices the measured part and charges the cut-off calls at the worst case', () => {
  const { paths, done } = setup([RESERVED, SETTLED]);
  try {
    const limits = readLimits(paths.repoRoot);
    assert.equal(sumLines(readHost(paths.host, limits)), 23.1);
    const out = correct(paths, 'baseline-first-grade-x', 20);
    assert.deepEqual(out.map((l) => [l.session_id, l.phase, l.calls, l.usd, l.estimated]), [
      ['baseline-first-grade-x', 'corrected', 365, priceOf('gemini-4-hydrogen', 932940, 354927), false],
      ['baseline-first-grade-x-worst', 'reserved', 20, 1.2, true],
      ['baseline-first-grade-x-worst', 'settled', 20, 1.2, true],
    ]);
    const lines = readHost(paths.host, limits);
    assert.equal(sumLines(lines), Number((priceOf('gemini-4-hydrogen', 932940, 354927)! + 1.2).toFixed(6)));
    // Every line keeps C14's exact shape.
    for (const raw of readFileSync(paths.host, 'utf8').trim().split('\n')) assert.doesNotThrow(() => parseLine(raw));
    // Once only.
    assert.throws(() => correct(paths, 'baseline-first-grade-x', 20), (e: unknown) => e instanceof LedgerError && e.rule === 'corrected-twice');
  } finally {
    done();
  }
});

test('correct refuses a measured settlement, a missing one, and a raise', () => {
  const measured = SETTLED.replace('"usd":23.1,"estimated":true', '"usd":4.061382,"estimated":false');
  const a = setup([RESERVED, measured]);
  try {
    assert.throws(() => correct(a.paths, 'baseline-first-grade-x', 0), (e: unknown) => e instanceof LedgerError && e.rule === 'not-estimated');
    assert.throws(() => correct(a.paths, 'nope', 0), (e: unknown) => e instanceof LedgerError && e.rule === 'no-settlement');
  } finally {
    a.done();
  }
  const small = SETTLED.replace('"calls":385', '"calls":70').replace('"usd":23.1', '"usd":4.2');
  const b = setup([RESERVED, small]);
  try {
    assert.throws(() => correct(b.paths, 'baseline-first-grade-x', 5), (e: unknown) => e instanceof LedgerError && e.rule === 'over-reservation');
  } finally {
    b.done();
  }
});

test('a corrected line that raises its session or has other tokens is a bad line', () => {
  const bad = SETTLED.replace('"phase":"settled"', '"phase":"corrected"').replace('"estimated":true', '"estimated":false').replace('"usd":23.1', '"usd":30');
  const { paths, done } = setup([RESERVED, SETTLED, bad]);
  try {
    assert.throws(() => readHost(paths.host, readLimits(paths.repoRoot)), (e: unknown) => e instanceof LedgerError && e.rule === 'bad-line');
  } finally {
    done();
  }
});
