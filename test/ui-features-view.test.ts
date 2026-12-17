// ui-features-view: the Features view's pure helpers (ui/lib/features-view.ts): the ?sort= and ?member=
// checks, the row order (ties by feature id) and the placement of walkthroughs, each exactly once.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-features-view.feature
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SORT, featuresQuery, parseSort, pickMember, placeWalkthroughs, sortRows } from '../ui/lib/features-view.ts';

test('parseSort accepts only <states|ratio>:<asc|desc>; anything else is the default (state count descending)', () => {
  assert.deepEqual(DEFAULT_SORT, { col: 'states', dir: 'desc' });
  assert.deepEqual(parseSort('ratio:asc'), { col: 'ratio', dir: 'asc' });
  assert.deepEqual(parseSort('states:asc'), { col: 'states', dir: 'asc' });
  for (const bad of [undefined, '', 'ratio', 'ratio:up', 'name:asc', ' ratio:asc', 'ratio:asc\n', ['ratio:asc'], '<script>']) {
    assert.deepEqual(parseSort(bad), DEFAULT_SORT, String(bad));
  }
});

test('pickMember: no ?member= is the first crawled member; an exact name picks it; anything else is unknown', () => {
  const members = [
    { name: 'desktop', snapshotId: null },
    { name: 'tablet', snapshotId: 't' },
    { name: 'mobile', snapshotId: 'm' },
  ];
  assert.deepEqual(pickMember(members, undefined), { kind: 'member', member: members[1] });
  assert.deepEqual(pickMember(members, 'mobile'), { kind: 'member', member: members[2] });
  assert.deepEqual(pickMember(members, 'desktop'), { kind: 'member', member: members[0] });
  for (const bad of ['Mobile', 'nope', '', ['mobile'], ['mobile', 'tablet']]) assert.deepEqual(pickMember(members, bad), { kind: 'unknown' });
  assert.deepEqual(pickMember([{ name: 'desktop', snapshotId: null }], undefined), { kind: 'member', member: { name: 'desktop', snapshotId: null } });
  assert.deepEqual(pickMember([], undefined), { kind: 'none' });
});

test('sortRows orders by state count or ratio in either direction, ties by feature id ascending', () => {
  const rows = [
    { id: 'b', states: 2, ratio: 0.5 },
    { id: 'a', states: 2, ratio: 0.5 },
    { id: 'c', states: 4, ratio: 0.25 },
    { id: 'd', states: 1, ratio: 1 },
  ];
  const ids = (s: Parameters<typeof sortRows>[1]): string[] => sortRows(rows, s).map((r) => r.id);
  assert.deepEqual(ids({ col: 'states', dir: 'desc' }), ['c', 'a', 'b', 'd']);
  assert.deepEqual(ids({ col: 'states', dir: 'asc' }), ['d', 'a', 'b', 'c']);
  assert.deepEqual(ids({ col: 'ratio', dir: 'desc' }), ['d', 'a', 'b', 'c']);
  assert.deepEqual(ids({ col: 'ratio', dir: 'asc' }), ['c', 'a', 'b', 'd']);
  assert.deepEqual(rows.map((r) => r.id), ['b', 'a', 'c', 'd'], 'the input is not modified');
});

test('placeWalkthroughs puts each walkthrough exactly once: on its feature, else not tied (null, unknown id, no inventory)', () => {
  const walks = [
    { flowId: 'a', featureId: 'f1' },
    { flowId: 'b', featureId: null },
    { flowId: 'c', featureId: 'gone' },
    { flowId: 'd', featureId: 'f1' },
    { flowId: 'e', featureId: 42 },
  ];
  const { byFeature, untied, malformed } = placeWalkthroughs(walks, new Set(['f1', 'f2']));
  assert.equal(malformed, 0);
  assert.deepEqual(byFeature.get('f1')?.map((x) => x.index), [0, 3]);
  assert.equal(byFeature.has('f2'), false);
  assert.deepEqual(untied.map((x) => x.index), [1, 2, 4]);
  const all = [...[...byFeature.values()].flat(), ...untied].map((x) => x.index).sort();
  assert.deepEqual(all, [0, 1, 2, 3, 4]);
  // No feature inventory: every walkthrough is not tied.
  assert.deepEqual(placeWalkthroughs(walks, new Set()).untied.map((x) => x.index), [0, 1, 2, 3, 4]);
});

test('placeWalkthroughs counts entries that are not records as malformed and keeps file positions for the rest', () => {
  const entries = [{ flowId: 'a', featureId: 'f1' }, null, 'junk', 7, [], { flowId: 'b', featureId: null }];
  const { byFeature, untied, malformed } = placeWalkthroughs(entries, new Set(['f1']));
  assert.equal(malformed, 4);
  assert.deepEqual(byFeature.get('f1')?.map((x) => x.index), [0]);
  assert.deepEqual(untied.map((x) => x.index), [5]);
  const shown = [...byFeature.values()].flat().length + untied.length;
  assert.equal(shown + malformed, entries.length, 'every entry is either shown once or counted');
});

test('featuresQuery keeps the member and a non-default sort, URL-encoded', () => {
  assert.equal(featuresQuery('tablet', DEFAULT_SORT), '?member=tablet');
  assert.equal(featuresQuery('1920x1080', { col: 'ratio', dir: 'asc' }), '?member=1920x1080&sort=ratio%3Aasc');
});
