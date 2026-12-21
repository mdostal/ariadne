// The check thresholds (contract C9): scenarios/ui-quality/thresholds.yaml as mobile-projects-harness
// wrote it and mobile-foundation set it (the mobile addendum's values), and its strict reader
// scripts/ui-quality/thresholds.ts. Also the JSON the browser specs get through
// scripts/ui-quality/browser-inputs.ts. YAML is parsed only by the readers; this test edits bytes
// in scratch copies.
// Spec: .pHive/epics/ui-quality-passes/specs/mobile-projects-harness.feature (AC7, AC8)
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ManifestError } from '../scripts/ui-quality/manifest.ts';
import { readThresholds, thresholdValue } from '../scripts/ui-quality/thresholds.ts';
import { browserInputs } from '../scripts/ui-quality/browser-inputs.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(REPO, 'scenarios', 'ui-quality', 'thresholds.yaml');
const SEED_INDEX = join(REPO, 'scenarios', 'ui-quality', 'seed-index.json');

const made: string[] = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});
/** A scratch copy of thresholds.yaml with its text changed by `edit`. */
function edited(edit: (text: string) => string): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-thresholds-'));
  made.push(d);
  const before = readFileSync(FILE, 'utf8');
  const text = edit(before);
  assert.notEqual(text, before, 'the edit changed the file');
  const p = join(d, 'thresholds.yaml');
  writeFileSync(p, text);
  return p;
}
const refused = (p: string, why: RegExp) => assert.throws(() => readThresholds(p), (e: unknown) => e instanceof ManifestError && why.test(e.message));

describe('thresholds.yaml (C9), the mobile addendum values', () => {
  test('holds schema 1, source mobile-addendum and every C9 key and value, with lazy_distance_px as clean-checks-gesture-lazy measured it', () => {
    const t = readThresholds();
    assert.deepEqual(t, {
      schema: 1,
      source: 'mobile-addendum',
      target_min_px: 44,
      target_gap_px: 8,
      text_min_rem: 0.75,
      control_text_min_px_touch: 16,
      sticky_max_fraction: { phone: 0, tablet: 0.34 },
      scroll_owners_max_phone: 1,
      chrome_max_fraction_phone: 0.4,
      map_max_fraction_phone: 0.6,
      lazy_distance_px: 3000,
      exception_rules: { 'inline-link': { min_px: 24, scope: 'global' }, equivalent: { measure: 'mirror', scope: 'per-view' } },
      check_sizes: {
        'check-1': ['phone', 'tablet', 'reflow', 'half-window'],
        'check-2': ['phone', 'tablet', 'tablet-landscape'],
        'check-4': ['phone', 'tablet'],
        'check-5': ['phone', 'tablet'],
        'check-9': ['phone', 'tablet', 'half-window'],
        'check-10': ['phone', 'tablet', 'half-window'],
        'check-11': ['phone'],
      },
    });
  });

  test('thresholdValue: a null threshold reads null, a set one its number, an unknown name throws', () => {
    const t = readThresholds();
    assert.equal(thresholdValue(t, 'lazy_distance_px'), 3000);
    assert.equal(thresholdValue(readThresholds(edited((s) => s.replace(/^lazy_distance_px: 3000$/m, 'lazy_distance_px: null'))), 'lazy_distance_px'), null);
    assert.equal(thresholdValue(t, 'target_min_px'), 44);
    assert.equal(thresholdValue(t, 'sticky_max_fraction.tablet'), 0.34);
    assert.equal(thresholdValue(t, 'exception_rules.inline-link.min_px'), 24);
    assert.throws(() => thresholdValue(t, 'lazy_distanse_px'), /no threshold named/);
    assert.throws(() => thresholdValue(t, 'sticky_max_fraction.zoom'), /no threshold named/);
  });
});

describe('the reader rejects', () => {
  test('an unknown schema', () => refused(edited((s) => s.replace('schema: 1', 'schema: 2')), /unknown schema number 2/));
  test('an unknown top-level key', () => refused(edited((s) => `${s}tap_delay_ms: 300\n`), /unknown key "tap_delay_ms"/));
  test('a missing key', () => refused(edited((s) => s.replace(/^target_gap_px: 8\n/m, '')), /missing key "target_gap_px"/));
  test('an unknown key inside an exception rule', () => refused(edited((s) => s.replace('{ min_px: 24, scope: global }', '{ min_px: 24, scope: global, max_px: 9 }')), /unknown key "max_px" in exception_rules\.inline-link/));
  test('an unknown exception rule', () => refused(edited((s) => s.replace('  equivalent:', '  nested: { min_px: 1, scope: global }\n  equivalent:')), /unknown key "nested" in exception_rules/));
  test('an unknown check in check_sizes', () => refused(edited((s) => s.replace('  check-11: [phone]', '  check-12: [phone]')), /unknown key "check-12" in check_sizes/));
  test('an unknown size id', () => refused(edited((s) => s.replace('check-11: [phone]', 'check-11: [watch]')), /unknown size string "watch"/));
  test('an unknown size in sticky_max_fraction', () => refused(edited((s) => s.replace('{ phone: 0, tablet: 0.34 }', '{ phone: 0, tablet: 0.34, watch: 0 }')), /unknown size "watch"/));
  test('a threshold that is not a number or null', () => refused(edited((s) => s.replace('target_min_px: 44', 'target_min_px: "44px"')), /target_min_px is string/));
  test('a negative threshold', () => refused(edited((s) => s.replace('target_gap_px: 8', 'target_gap_px: -8')), /target_gap_px is number -8/));
  test('a changed fixed value', () => refused(edited((s) => s.replace('measure: mirror', 'measure: copy')), /exception_rules\.equivalent\.measure/));
});

describe('browser-inputs (what the browser specs read)', () => {
  test('the 18 views with where each check runs, the sizes and the thresholds', () => {
    const out = browserInputs();
    assert.equal(out.views.length, 18);
    assert.equal(out.thresholds.lazy_distance_px, 3000);
    assert.equal(out.primary_fallback, '#main');
    assert.deepEqual(out.sizes.phone, { width: 390, height: 844, scale: 2, touch: true });
    const home = out.views.find((v) => v.id === 'home')!;
    assert.deepEqual(home.check_sizes['check-1'], ['phone', 'tablet', 'reflow', 'half-window']);
    assert.deepEqual(home.check_sizes['check-7'], home.sizes, 'C9 is silent on check 7: every size the entry lists');
    assert.equal(out.views.find((v) => v.id === 'guide-card')!.check_sizes['check-8'], undefined, 'guide-card does not list check 8');
    assert.equal(home.page_states, null, 'no seed index passed');
  });

  test('with a seed index: each page state with its clock and filled route', () => {
    const out = browserInputs({ seedIndexPath: SEED_INDEX });
    const job = out.views.find((v) => v.id === 'job')!;
    const running = job.page_states!.find((p) => p.name === 'running')!;
    assert.equal(running.clock, 'restamped');
    assert.equal(running.path, `/jobs/${running.params.id}`);
    const cmp = out.views.find((v) => v.id === 'viewport-compare')!.page_states![0];
    assert.match(cmp.path, /^\/sets\/[^/?]+\/compare\?snapshot=[^&]+&state=[0-9a-f]+$/);
  });
});
