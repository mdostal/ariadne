// node run.mjs [probe ...]: for each probe and version, build the copy, mutate it, run the story file (lab crawl
// skipped) through scripts/env.sh, and append a line to summary.txt. Never touches the worktree.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROBES } from './probes.mjs';
const M = '/pantheon/scratch/ariadne/motion-intake-1228/options-offer/mut';
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PROBES);
for (const name of names) {
  const p = PROBES[name];
  for (const v of p.versions) {
    const id = `${name}.${v}`;
    const repo = execFileSync(join(M, 'tools', 'setup.sh'), [id, v], { encoding: 'utf8' }).trim();
    execFileSync(process.execPath, [join(M, 'tools', 'edit.mjs'), join(repo, 'src', p.file), ...p.edits], { stdio: 'inherit' });
    const diff = spawnSync('diff', ['-u', `/pantheon/code/worktrees/ariadne/motion-options-offer/src/${p.file}`, join(repo, 'src', p.file)], { encoding: 'utf8' }).stdout;
    writeFileSync(join(M, `${id}.diff`), diff);
    const r = spawnSync(join(repo, 'scripts', 'env.sh'), ['node', '--import', 'tsx', '--test', '--test-concurrency=1', '--test-skip-pattern=AC1 \\(metric\\)', 'test/motion-offer.test.ts'],
      { cwd: repo, encoding: 'utf8', env: { ...process.env, TMPDIR: '/pantheon/scratch/tmp/offer-swarm' }, maxBuffer: 64 << 20 });
    const out = `${r.stdout}\n${r.stderr}`;
    writeFileSync(join(M, `${id}.run.txt`), out);
    const n = (k) => (out.match(new RegExp(`ℹ ${k} (\\d+)`)) ?? [])[1];
    const failed = [...out.matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]).filter((t) => !t.startsWith('failing tests'));
    const line = `${id}: exit ${r.status}; pass ${n('pass')} fail ${n('fail')} skipped ${n('skipped')}; ${failed.length ? `caught by: ${[...new Set(failed)].join(' | ')}` : 'SURVIVED (no test failed)'}`;
    appendFileSync(join(M, 'summary.txt'), `${line}\n`);
    console.log(line);
  }
}
