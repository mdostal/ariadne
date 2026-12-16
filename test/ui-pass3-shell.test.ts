// Pass 3 (shell and lists): the Jobs tab count never calls a stalled job "running", and the Sets list's
// "change since the previous crawl" is computed from the listing the page already reads (the next older
// readable set of the same target and role). Pure functions: ui/lib/nav-counts.ts, ui/lib/sets-list.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobsCount } from '../ui/lib/nav-counts.ts';
import { changeWords, groupSets } from '../ui/lib/sets-list.ts';
import type { CrawlSetListing } from '../ui/lib/read.ts';

test('jobsCount: stalled jobs first in the warning style, else running, queued or both', () => {
  assert.equal(jobsCount(0, 0, 0), null);
  assert.deepEqual(jobsCount(3, 2, 0), { n: 2, warn: true, words: ' not responding, 1 running' });
  assert.deepEqual(jobsCount(4, 2, 1), { n: 2, warn: true, words: ' not responding, 1 running, 1 queued' });
  assert.deepEqual(jobsCount(2, 2, 0), { n: 2, warn: true, words: ' not responding' });
  assert.deepEqual(jobsCount(1, 0, 0), { n: 1, warn: false, words: ' running' });
  assert.deepEqual(jobsCount(2, 0, 2), { n: 2, warn: false, words: ' queued' });
  assert.deepEqual(jobsCount(3, 0, 2), { n: 3, warn: false, words: ' active: 1 running, 2 queued' });
});

const set = (id: string, target: string, role: string, createdAt: string, states: number[]): CrawlSetListing =>
  ({
    readable: true, id, target, role, createdAt, mode: 'full', viewports: [], members: states.map((n, i) => ({ id: `${id}-${i}`, states: n, coverage: { complete: n, partial: 0, unexplored: 0 } })),
  }) as unknown as CrawlSetListing;

test('groupSets: each set\'s change against the previous crawl of the same target and role', () => {
  const listing = [
    set('c', 'shop', 'signed-out', '2026-12-03T00:00:00Z', [10, 4]),
    set('x', 'shop', 'signed-in', '2026-12-02T12:00:00Z', [3]),
    set('b', 'shop', 'signed-out', '2026-12-02T00:00:00Z', [20]),
    set('a', 'shop', 'signed-out', '2026-12-01T00:00:00Z', [20]),
    set('z', 'blog', 'signed-out', '2026-12-01T00:00:00Z', [5]),
  ];
  const groups = groupSets(listing, () => ({}) as never, () => false);
  const rows = Object.fromEntries(groups.flatMap((g) => g.rows).map((r) => [r.id, r]));
  const change = (id: string) => (rows[id].readable ? rows[id].change : undefined);
  assert.equal(change('c')?.delta, -6);
  assert.equal(change('b')?.delta, 0);
  assert.equal(change('a'), null);
  assert.equal(change('x'), null, 'another role is not the previous crawl');
  assert.equal(change('z'), null);
  assert.match(changeWords({ delta: -6, when: '12-02 00:00' }), /^6 fewer states than the previous crawl \(12-02 00:00\)$/);
  assert.equal(changeWords({ delta: 1, when: 'w' }), '1 more state than the previous crawl (w)');
  assert.equal(changeWords({ delta: 0, when: 'w' }), 'as many states as the previous crawl (w)');
});
