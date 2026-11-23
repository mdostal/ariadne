// Story statematcher-flow-config (C4): TextPattern matching (exact, glob, route, regex), StateMatcher
// AND semantics, the live/stored MatchablePage builders, measure and priorities validation, loading
// the measure config next to a crawl config, hashMeasureConfig, the SEC MOD-9 pattern limits, and the
// read-side staleness target (carry-over).
// Specs: .pHive/epics/ui-complexity-scoring/specs/statematcher-flow-config.feature.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, canonicalJson, ConfigError, configHash, loadConfig, type CrawlConfig } from '../src/config.ts';
import { toControl } from '../src/crawler.ts';
import {
  hashMeasureConfig, loadMeasureConfig, loadPriorities, validateMeasureConfig, validatePriorities, type MeasureConfig,
} from '../src/measure/config.ts';
import {
  literalText, matchablePageFromRaw, matchablePageFromState, matches, matchText, MAX_GLOB_STARS, regexProblem,
  validateStateMatcher, validateTextPattern, type MatchablePage, type StateMatcher,
} from '../src/measure/matcher.ts';
import { measureRun } from '../src/measure/index.ts';
import { foldGroup, LinearRegex, MAX_NFA_STATES } from '../src/measure/linear-regex.ts';
import { measureConfigHash, resolvedMeasureConfig, type ScoresFile } from '../src/measure/scores.ts';
import type { State } from '../src/model.ts';
import { scoresStalenessAtPath } from '../src/read/scores.ts';
import { makeSafety } from '../src/safety.ts';
import { signatureParts } from '../src/signature.ts';
import { writeGraphJson } from '../src/store.ts';
import { rawControl, rawPage, sampleGraph } from './helpers.ts';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-matcher-${prefix}-`));
  made.push(d);
  return d;
}
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const page = (over: Partial<MatchablePage> = {}): MatchablePage => ({
  route: '/', title: '', headings: [], dialogs: [], controls: [], ...over,
});

/** A minimal valid measure config; `over` replaces top-level fields. */
function mc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    measureConfigVersion: 1,
    target: 'fixture',
    flows: [{ id: 'checkout', name: 'Checkout', to: { route: '/checkout' } }],
    presets: {},
    presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' },
    levelsK: 3,
    ...over,
  };
}

/** The ConfigError `fn` throws; fails when it throws anything else or nothing. */
function configError(fn: () => unknown): ConfigError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof ConfigError, `expected a ConfigError, got ${String(e)}`);
    return e;
  }
  assert.fail('expected a ConfigError, nothing was thrown');
}

// ---------- TextPattern ----------

test('AC1: an exact string pattern is equality after normalizeName on both sides, on every name field', () => {
  const p = 'Step 2 of 3';
  assert.equal(matchText(p, 'step 9 of 9', 'name'), true);
  assert.equal(matchText(p, 'Step 2', 'name'), false);
  assert.equal(matchText(p, '  STEP   12 of 30 ', 'name'), true);
  assert.equal(matches({ title: p }, page({ title: 'step 9 of 9' })), true);
  assert.equal(matches({ title: p }, page({ title: 'Step 2' })), false);
  assert.equal(matches({ heading: p }, page({ headings: ['Other', 'step 9 of 9'] })), true);
  assert.equal(matches({ heading: p }, page({ headings: ['Step 2'] })), false);
  assert.equal(matches({ dialog: p }, page({ dialogs: ['step 9 of 9'] })), true);
  assert.equal(matches({ dialog: p }, page({ dialogs: ['Step 2'] })), false);
  assert.equal(matches({ control: { name: p } }, page({ controls: [{ role: 'button', name: 'step 9 of 9' }] })), true);
  assert.equal(matches({ control: { name: p } }, page({ controls: [{ role: 'button', name: 'Step 2' }] })), false);
});

test('AC2: a glob matches any run of characters (including none), case-insensitively; metacharacters are literal', () => {
  assert.equal(matchText('Step * of 3', 'STEP 1 OF 3', 'name'), true);
  assert.equal(matchText('Step * of 3', 'Step 1 of 3 more', 'name'), false, 'the last segment is anchored at the end');
  assert.equal(matchText('Step * of 3', 'Stage 1 of 3', 'name'), false, 'the first segment is anchored at the start');
  assert.equal(matchText('Save*', 'Save', 'name'), true, "'*' matches the empty run");
  assert.equal(matchText('Step*of 3', 'Step of 3', 'name'), true);
  assert.equal(matchText('*inbox*', 'Your Inbox (4)', 'name'), true);
  // Regex metacharacters outside '*' are plain text.
  assert.equal(matchText('a.b (c)+ *', 'A.B (C)+ more', 'name'), true);
  assert.equal(matchText('a.b (c)+ *', 'axb (c)+ more', 'name'), false);
  assert.equal(matchText('a.b (c)+ *', 'a.b cc more', 'name'), false);
  assert.equal(matchText('[x]* ^$', '[x]y ^$', 'name'), true);
  assert.equal(matchText('[x]* ^$', 'x y ^$', 'name'), false);
});

test("a '*' in a crawled name is never a wildcard: literalText folds the subject of name fields", () => {
  assert.equal(literalText('a**b  c'), 'a b c');
  assert.equal(literalText(' * Save * now '), 'Save now');
  assert.equal(literalText('plain'), 'plain');
  assert.equal(matchText('Save now', 'Save * now', 'name'), true);
  assert.equal(matchText(literalText('Rate *****'), 'Rate *****', 'name'), true, 'a pattern built with literalText still matches its source');
  assert.equal(matchText(literalText('Rate *****'), 'Rate this', 'name'), false, 'a sanitised suggestion is not a wildcard');
});

test('AC3: a route pattern tests the lower-cased normalizeRoute output, with no digit folding', () => {
  assert.equal(matchText('/settings/*', '/settings/:id/billing', 'route'), true);
  assert.equal(matchText('/Settings/:id', '/settings/:id', 'route'), true, 'case-insensitive');
  assert.equal(matchText('/v#', '/v2', 'route'), false, 'no normalizeName digit folding on routes');
  assert.equal(matchText('/v2/*', '/v2/campaigns', 'route'), true);
  assert.equal(matchText('/settings', '/settings/:id', 'route'), false, 'exact without a star');
  // A live page's route is normalizeRoute(raw.url): ids fold to :id, ignored params drop.
  const live = matchablePageFromRaw(rawPage({ url: 'https://x.test/settings/123/billing?utm_source=x' }), { ignoreQueryParams: ['^utm_'] });
  assert.equal(live.route, '/settings/:id/billing');
  assert.equal(matches({ route: '/settings/*' }, live), true);
  assert.equal(matches({ route: '/settings/:id/billing' }, live), true);
});

test('AC4: { re, flags } tests the un-normalized subject with flags defaulting to "i"', () => {
  assert.equal(matchText({ re: '^Step \\d of 3$' }, '  step 2 of 3 ', 'name'), true, 'trimmed, case-insensitive by default');
  assert.equal(matchText({ re: '^Step 2', flags: '' }, 'step 2', 'name'), false, 'flags "" is case-sensitive');
  assert.equal(matchText({ re: '^Step 2', flags: '' }, 'Step 2', 'name'), true);
  assert.equal(matchText({ re: '12 items' }, 'You have 12 items', 'name'), true, 'digits are not folded for regex');
  assert.equal(matchText({ re: '^/v2/a$' }, '/v2/a', 'route'), true);
  assert.equal(matchText({ re: '^/V2/A$', flags: '' }, '/v2/a', 'route'), false, 'the route is not lower-cased for regex');
  // Strings starting with '/' are never a regex.
  assert.equal(matchText('/a.c/', '/abc/', 'route'), false);
  assert.equal(matchText('/a.c/', '/a.c/', 'route'), true);
});

test('AC4: an invalid regex fails config validation with the field path', () => {
  const e = configError(() => validateMeasureConfig(mc({ flows: [{ id: 'f', name: 'F', to: { title: { re: '(' } } }] })));
  assert.match(e.message, /flows\[0\]\.to\.title\.re/);
  const p = configError(() => validatePriorities({ prioritiesVersion: 1, target: 'fixture', rules: [{ match: { route: { re: '[' } }, weight: 1 }] }));
  assert.match(p.message, /rules\[0\]\.match\.route\.re/);
});

// ---------- StateMatcher ----------

test('AC5: every present field must match (AND)', () => {
  const m: StateMatcher = { route: '/wizard/*', heading: 'Review' };
  assert.equal(matches(m, page({ route: '/wizard/3', headings: ['Review'] })), true);
  assert.equal(matches(m, page({ route: '/wizard/3', headings: ['Details'] })), false);
  assert.equal(matches(m, page({ route: '/other', headings: ['Review'] })), false);
  const all: StateMatcher = { route: '/a', title: 'T', heading: 'H', dialog: 'D', control: { role: 'button', name: 'Go' } };
  const full = page({ route: '/a', title: 't', headings: ['h'], dialogs: ['d'], controls: [{ role: 'button', name: 'go' }] });
  assert.equal(matches(all, full), true);
  for (const k of ['route', 'title', 'headings', 'dialogs', 'controls'] as const) {
    const broken = { ...full, [k]: k === 'route' ? '/b' : k === 'title' ? 'x' : [] };
    assert.equal(matches(all, broken), false, `${k} must match too`);
  }
});

test('AC5: a matcher with no fields fails validation, and matches nothing', () => {
  assert.match(configError(() => validateMeasureConfig(mc({ flows: [{ id: 'f', name: 'F', to: {} }] }))).message, /flows\[0\]\.to must have at least one/);
  assert.match(configError(() => validateStateMatcher({}, { allowRegex: true }, 'm')).message, /^m must have at least one/);
  assert.equal(matches({}, page()), false);
  // An unknown key is refused, so a typo never silently drops a condition.
  assert.match(configError(() => validateStateMatcher({ route: '/a', titel: 'x' }, { allowRegex: true }, 'm')).message, /m\.titel is not a matcher field/);
  assert.match(configError(() => validateStateMatcher({ control: { role: 'button' } }, { allowRegex: true }, 'm')).message, /m\.control\.name is required/);
});

test('AC5: control matches when any non-hidden control has the role (if set) and a matching name', () => {
  const m: StateMatcher = { control: { role: 'button', name: 'Publish' } };
  const raw = (controls: Parameters<typeof rawControl>[0][]) => matchablePageFromRaw(rawPage({ controls: controls.map(rawControl) }), { ignoreQueryParams: [] });
  assert.equal(matches(m, raw([{ role: 'button', name: 'Publish' }])), true);
  assert.equal(matches(m, raw([{ role: 'button', name: 'Publish', visibility: 'hidden' }])), false, 'a hidden control does not count');
  assert.equal(matches(m, raw([{ role: 'button', name: 'Publish', visibility: 'folded' }])), true, 'a folded control counts');
  assert.equal(matches(m, raw([{ role: 'link', name: 'Publish' }])), false, 'the role must match');
  assert.equal(matches({ control: { name: 'Publish' } }, raw([{ role: 'link', name: 'Publish' }])), true, 'no role: any role');
  assert.equal(matches(m, raw([{ role: 'button', name: 'Save' }, { role: 'link', name: 'Publish' }])), false, 'role and name on the same control');
  assert.equal(matches({ control: { role: 'button', name: 'Pub*' } }, raw([{ role: 'button', name: 'Publish now' }])), true);
});

test('the live page and the stored state project to the same MatchablePage and the same answers', () => {
  const sig = { ignoreQueryParams: ['^utm_'], ignoreSelectors: [], similarityThreshold: 0.85 };
  const raw = rawPage({
    url: 'https://x.test/campaigns/42/new?utm_x=1', title: 'New campaign', headings: ['New campaign', 'Review'], dialogs: ['Confirm'],
    controls: [
      rawControl({ role: 'button', name: 'Publish' }),
      rawControl({ role: 'link', name: 'Back', key: 'link|Back|0' }),
      rawControl({ role: 'button', name: 'Hidden one', key: 'button|Hidden one|0', visibility: 'hidden' }),
      rawControl({ role: 'button', name: 'Ignored one', key: 'button|Ignored one|0', ignored: true }),
    ],
  });
  // The State as Crawler.addState builds it.
  const safety = makeSafety(buildConfig({ target: 't', startUrl: 'https://x.test/' }).safety, 'https://x.test/');
  const st: Pick<State, 'route' | 'title' | 'headings' | 'dialogs' | 'controls'> = {
    route: signatureParts(raw, sig).route, title: raw.title, headings: raw.headings, dialogs: raw.dialogs,
    controls: raw.controls.map((c) => toControl(c, safety)),
  };
  const live = matchablePageFromRaw(raw, sig);
  const stored = matchablePageFromState(st);
  assert.deepEqual(live, stored);
  assert.equal(live.route, '/campaigns/:id/new');
  assert.deepEqual(live.controls.map((c) => c.name), ['Publish', 'Back', 'Ignored one']);
  const matchers: StateMatcher[] = [
    { route: '/campaigns/*' }, { route: { re: ':id' } }, { title: 'new *' }, { heading: 'Review' }, { dialog: 'confirm' },
    { control: { role: 'button', name: 'Publish' } }, { control: { name: 'Hidden one' } }, { route: '/x' }, { heading: { re: '^rev' } },
  ];
  for (const m of matchers) assert.equal(matches(m, live), matches(m, stored), JSON.stringify(m));
});

// ---------- config validation ----------

test('AC6: invalid measure configs throw ConfigError naming the field', () => {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ['duplicate flow id', mc({ flows: [{ id: 'checkout', name: 'A', to: { route: '/a' } }, { id: 'checkout', name: 'B', to: { route: '/b' } }] }), /flows\[1\]\.id "checkout" is a duplicate/],
    ['non-slug id (upper case, underscore)', mc({ flows: [{ id: 'Check_Out', name: 'A', to: { route: '/a' } }] }), /flows\[0\]\.id must match/],
    ['non-slug id (double hyphen)', mc({ flows: [{ id: 'check--out', name: 'A', to: { route: '/a' } }] }), /flows\[0\]\.id must match/],
    ['non-slug id (leading hyphen)', mc({ flows: [{ id: '-a', name: 'A', to: { route: '/a' } }] }), /flows\[0\]\.id must match/],
    ['joined flow with 1 segment', mc({ flows: [{ id: 'j', name: 'J', seam: 'role-switch', segments: [{ role: 'buyer', config: 'b.json', to: { route: '/a' } }] }] }), /flows\[0\]\.segments must list at least 2/],
    ['joined flow with another seam', mc({ flows: [{ id: 'j', name: 'J', seam: 'handoff', segments: [{ role: 'a', config: 'a.json', to: { route: '/a' } }, { role: 'b', config: 'b.json', to: { route: '/b' } }] }] }), /flows\[0\]\.seam must be "role-switch"/],
    ['levelsK 0', mc({ levelsK: 0 }), /levelsK must be an integer >= 1/],
    ['levelsK 0.5', mc({ levelsK: 0.5 }), /levelsK must be an integer >= 1/],
    ['presetFor missing custom', mc({ presetFor: { desktop: 'd', tablet: 't', mobile: 'm' } }), /presetFor\.custom is missing/],
    ['presetFor missing mobile', mc({ presetFor: { desktop: 'd', tablet: 't', custom: 'c' } }), /presetFor\.mobile is missing/],
    ['flow without to', mc({ flows: [{ id: 'f', name: 'F' }] }), /flows\[0\]\.to is required/],
    ['bad via', mc({ flows: [{ id: 'f', name: 'F', to: { route: '/a' }, via: [{ route: '/b' }, {}] }] }), /flows\[0\]\.via\[1\] must have/],
    ['joined segment without config', mc({ flows: [{ id: 'j', name: 'J', seam: 'role-switch', segments: [{ role: 'a', to: { route: '/a' } }, { role: 'b', config: 'b.json', to: { route: '/b' } }] }] }), /flows\[0\]\.segments\[0\]\.config/],
    ['measureConfigVersion 2', mc({ measureConfigVersion: 2 }), /measureConfigVersion must be 1/],
    ['unknown top-level key', mc({ curves: 'x' }), /curves is not a setting/],
  ];
  for (const [name, cfg, re] of cases) {
    assert.match(configError(() => validateMeasureConfig(cfg)).message, re, name);
  }
  // Valid shapes pass: a joined flow with 2 segments, from/via, a regex, levelsK 1.
  const ok = mc({
    levelsK: 1,
    flows: [
      { id: 'checkout', name: 'Checkout', from: { route: '/' }, via: [{ route: '/cart' }], to: { control: { role: 'button', name: 'Pay' } } },
      { id: 'invite-accept', name: 'Invite', seam: 'role-switch', segments: [
        { role: 'owner', config: 'configs/a.json', to: { dialog: 'Invite' } },
        { role: 'guest', config: 'configs/b.json', to: { title: { re: '^welcome' } } },
      ] },
    ],
  });
  assert.equal(validateMeasureConfig(ok), ok);
});

test('AC6: invalid priorities files throw ConfigError naming the field; negative weights are fine', () => {
  const pf = (rules: unknown[]) => ({ prioritiesVersion: 1, target: 'fixture', rules });
  for (const w of [Infinity, -Infinity, Number.NaN, '2', null]) {
    assert.match(configError(() => validatePriorities(pf([{ match: { route: '/a' }, weight: w }]))).message, /rules\[0\]\.weight must be a finite number/, String(w));
  }
  assert.match(configError(() => validatePriorities(pf([{ match: { route: '/a' }, weight: 1 }, { match: { route: '/b' } }]))).message, /rules\[1\]\.weight/);
  assert.match(configError(() => validatePriorities(pf([{ match: { route: '/a', feature: 'x' }, weight: 1 }]))).message, /rules\[0\]\.match must be/);
  assert.match(configError(() => validatePriorities(pf([{ match: {}, weight: 1 }]))).message, /rules\[0\]\.match must be/);
  assert.match(configError(() => validatePriorities({ prioritiesVersion: 1, target: 'Bad Target', rules: [] })).message, /^target must match/);
  const ok = pf([{ match: { route: '/admin/*' }, weight: -2 }, { match: { feature: '/settings|settings' }, weight: 0.5 }, { match: { route: { re: '^/a' } }, weight: 3 }]);
  assert.equal(validatePriorities(ok), ok);
});

// ---------- SEC MOD-9 ----------

/**
 * Wall-clock checks are coarse sanity bounds only: the fastest of several runs against a generous
 * limit, so a loaded machine never fails them. The real guarantee is the step counter below.
 */
const SANITY_MS = 500;
function fastestMs(fn: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let k = 0; k < runs; k++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

/** The most ranges any one compiled character set may hold: a lookup is at most log2 of it, 13 probes. */
const MAX_SET_RANGES = 8192;

/**
 * The deterministic cost bound of one test: at most size x (positions + 1) state visits, the size at
 * most MAX_NFA_STATES, each visit at most one set lookup of at most log2(MAX_SET_RANGES) probes.
 * Returns the steps and whether it matched.
 */
function assertBounded(rx: LinearRegex, subject: string, label: string): { steps: number; matched: boolean } {
  const { steps, positions, matched } = rx.countSteps(subject);
  assert.ok(rx.size <= MAX_NFA_STATES, `${label}: ${rx.size} states`);
  assert.ok(steps <= rx.size * (positions + 1), `${label}: ${steps} steps > ${rx.size} x ${positions + 1}`);
  assert.ok(steps <= MAX_NFA_STATES * (positions + 1), label);
  assert.ok(rx.maxRanges <= MAX_SET_RANGES, `${label}: ${rx.maxRanges} ranges`);
  assert.equal(matched, rx.test(subject), label);
  return { steps, matched };
}

test('[SEC MOD-9] an 8-star glob against a 5,000-character non-matching subject returns false (linear scan, coarse time check)', () => {
  const glob = `/${Array.from({ length: MAX_GLOB_STARS }, () => '*').join('a')}b`;
  assert.equal(glob.split('*').length - 1, 8);
  validateTextPattern(glob, { allowRegex: false });
  const subject = `/${'a'.repeat(5000)}`;
  for (const m of [{ route: glob }, { title: glob }, { heading: glob }, { control: { name: glob } }] as StateMatcher[]) {
    const p = page({ route: subject, title: subject, headings: [subject], controls: [{ role: 'button', name: subject }] });
    assert.equal(matches(m, p), false);
    const ms = fastestMs(() => matches(m, p));
    assert.ok(ms < SANITY_MS, `${JSON.stringify(Object.keys(m))} took ${ms.toFixed(1)} ms`);
  }
});

test("[SEC MOD-9] consecutive '*' collapse to one; more than 8 '*' fails with invalid-config", () => {
  for (const [subject, kind] of [['/a/x/b', 'route'], ['/a/b', 'route'], ['/ab', 'route'], ['/a/x', 'route'], ['Save now', 'name'], ['Save', 'name']] as const) {
    assert.equal(matchText('/a**b', subject, kind), matchText('/a*b', subject, kind), subject);
    assert.equal(matchText('Save***', subject, kind), matchText('Save*', subject, kind), subject);
  }
  validateTextPattern('*a*a*a*a*a*a*a*a', { allowRegex: false }); // 8: allowed
  const nine = configError(() => validateTextPattern('*a*a*a*a*a*a*a*a*', { allowRegex: false }, 'flows[0].to.route'));
  assert.equal(nine.code, 'invalid-config');
  assert.match(nine.message, /flows\[0\]\.to\.route has 9 '\*' wildcards \(at most 8\)/);
  // Doubled stars count once: 9 doubled runs are 9, 8 doubled runs are 8.
  assert.throws(() => validateTextPattern('**a**a**a**a**a**a**a**a**', { allowRegex: false }), /9 '\*'/);
  validateTextPattern('**a**a**a**a**a**a**a**', { allowRegex: false });
  assert.match(configError(() => validateMeasureConfig(mc({ flows: [{ id: 'f', name: 'F', to: { heading: 'a*b*c*d*e*f*g*h*i*j' } }] }))).message, /flows\[0\]\.to\.heading has 9/);
});

test('[SEC MOD-9] { re } is accepted only from tracked config files, never from the overlay form', () => {
  const e = configError(() => validateTextPattern({ re: 'x' }, { allowRegex: false }, 'overlay.flows[0].to.title'));
  assert.match(e.message, /\{ re \} patterns are allowed only in tracked config files/);
  assert.throws(() => validateStateMatcher({ title: { re: 'x' } }, { allowRegex: false }), ConfigError);
  validateTextPattern({ re: 'x' }, { allowRegex: true });
  validateMeasureConfig(mc({ flows: [{ id: 'f', name: 'F', to: { title: { re: '^x' } } }] }));
});

/** The reviewer's polynomial and exponential patterns, each with an adversarial 1000-character subject. */
const HOSTILE: [string, string][] = [
  ['.*.*.*x', 'a'.repeat(1000)],
  ['a*a*a*a*a*a*b', 'a'.repeat(1000)],
  ['\\s*\\s*\\s*\\s*\\s*\\s*\\s*\\s*x', ` ${' '.repeat(998)} `],
  ['[a]*[a]*[a]*[a]*[a]*[a]*b', 'a'.repeat(1000)],
  ['(a*)(a*)(a*)(a*)b', 'a'.repeat(1000)],
  ['a{0,1000}a{0,1000}a{0,1000}b', 'a'.repeat(1000)],
  ['.*of.*of.*of.*done', 'of'.repeat(500)],
  ['.*.*x', 'a'.repeat(1000)],
  ['a*a*b', 'a'.repeat(1000)],
  ['(?:ab)*(?:ab)*(?:ab)*x', 'ab'.repeat(500)],
  ['(a+)+$', `${'a'.repeat(999)}!`],
  ['(a|ab)(a|ab)(a|ab)(a|ab)(a|ab)(a|ab)(a|ab)(a|ab)(a|ab)(a|ab)x', 'ab'.repeat(500)],
  ['a{0,16}a{0,16}a{0,16}a{0,16}a{0,16}a{0,16}a{0,16}a{0,16}a{0,16}a{0,16}b', 'a'.repeat(1000)],
  ['(a|a)*b', 'a'.repeat(1000)],
];

test('[SEC MOD-9] every hostile regex is refused, or is bounded to size x (positions + 1) steps on its adversarial 1000-character subject', () => {
  for (const [re, subject] of HOSTILE) {
    assert.equal(subject.length, 1000, re);
    const why = regexProblem(re, 'i');
    if (why !== null) {
      assert.match(why, /too large/, re);
      assert.throws(() => validateTextPattern({ re }, { allowRegex: true }), ConfigError, re);
      continue;
    }
    const rx = LinearRegex.compile(re, 'i');
    // As matchText runs it: 'route' tests the subject as is, 'name' the trimmed text.
    for (const s of [subject, subject.trim()]) {
      const { matched } = assertBounded(rx, s, re);
      assert.equal(matched, false, re);
    }
    for (const kind of ['name', 'route'] as const) {
      assert.equal(matchText({ re }, subject, kind), false, re);
      const ms = fastestMs(() => matchText({ re }, subject, kind));
      assert.ok(ms < SANITY_MS, `${re} (${kind}) took ${ms.toFixed(1)} ms`);
    }
  }
  // The point of the hostile title: a whole matches() over a page full of it stays fast.
  const title = 'of'.repeat(500);
  const m: StateMatcher = { title: { re: '.*of.*of.*of.*done' }, heading: { re: '(a|ab)(a|ab)(a|ab)x' } };
  assert.equal(matches(m, page({ title, headings: [title, title] })), false);
  assert.ok(fastestMs(() => matches(m, page({ title, headings: [title, title] }))) < SANITY_MS);
});

/** Accepted patterns of every supported shape. */
const CORPUS = [
  '^Step \\d+ of \\d+$', '^/(settings|account)/[^/]+$', '(ab)+', '(?:foo)?bar', '[(+*)]+x', '\\(a+\\)+', '^/v2/campaigns/new/step-[23]$',
  '(?<name>ab)c', 'a{2,3}b+?', '\\bdone\\b', '^\\s*$', '[^a-c]+', '\\w+@\\w+\\.com', 'x|y|z', '(?:a|b)*c', '^$', 'colou?r', '\\Bb',
  '[\\d.]+%', '\\x41\\u0042', 'a.c', '[a-]+', '(a*)*b', '(a|a)*b', '.*of.*of.*done', '^(?:[a-z]+-)*[a-z]+$', 'a{3}', 'a{2,}', '[\\]]', '\\$\\d',
];
const ADVERSARIAL = ['a'.repeat(1000), 'ab'.repeat(500), 'of'.repeat(500), ' '.repeat(1000), 'Step 1 of 3 '.repeat(84).slice(0, 1000), `${'a-'.repeat(499)}!!`, 'x'.repeat(999) + '\n'];

test('[SEC MOD-9] sweep: every accepted corpus pattern stays within its step bound on every adversarial subject, with or without u', () => {
  let worstMs = 0;
  let worstAt = '';
  for (const re of CORPUS) {
    for (const flags of ['i', 'iu', '', 'ms']) {
      assert.equal(regexProblem(re, flags), null, `${re} /${flags}`);
      const rx = LinearRegex.compile(re, flags);
      for (const subject of ADVERSARIAL) {
        assert.equal(assertBounded(rx, subject, `${re} /${flags}`).matched, matchText({ re, flags }, subject, 'route'));
        const ms = fastestMs(() => matchText({ re, flags }, subject, 'route'), 2);
        if (ms > worstMs) { worstMs = ms; worstAt = `${re} /${flags}`; }
      }
    }
  }
  assert.ok(worstMs < SANITY_MS, `worst ${worstMs.toFixed(1)} ms at ${worstAt}`);
});

test('the linear engine answers what RegExp.test() answers on a corpus of patterns and subjects', () => {
  const subjects = [
    '', 'a', 'ab', 'abc', 'aab', 'ABC', 'Step 2 of 3', 'step 12 of 30', '/settings/x', '/account/a/b', 'foobar', 'bar', '(a)(aa)', '+x', 'done',
    'not done yet', 'undone', '   ', 'a@b.com', 'x', 'y', 'q', 'color', 'colour', 'abb', '3.5%', 'AB', 'abc\ndef', 'a-b-c', 'a-', 'aaa', ']', '$5',
    'ofof done', 'of x of y done', 'ſ', 'Ａ', 'é', 'É', 'a\u2028b', 's', 'S', 'k', 'K', '\u212A', 'ß', 'ẞ', 'µ', 'Μ', '_', '\u00a0', '\u{1F600}',
  ];
  const extra = [
    '^a', 'c$', 'b$', '^def', '[a-z]+$', '^[^\\n]*$', '.', 'é', '[à-ÿ]', '\\u{41}', '\\cJ', '\\0', '[\\b]', 'a(?:b|c)d?', '(?:)', 'a|',
    '^s$', '^k$', '^[^a-z]$', '^ß$', '^\\W$', '^[\\w]$', '^[^\\W]$', '^µ$', '^[A-Z]$', '^\\s$', '^.$', '^[^s]$', '^\\D$',
  ];
  for (const re of [...CORPUS, ...extra]) {
    for (const flags of ['i', '', 'm', 's', 'u', 'iu', 'ims']) {
      let native: RegExp;
      try { native = new RegExp(re, flags); } catch { continue; }
      if (regexProblem(re, flags) !== null) continue;
      for (const subj of subjects) {
        const s = subj.slice(0, 1000);
        assert.equal(matchText({ re, flags }, s, 'route'), native.test(s), `/${re}/${flags} on ${JSON.stringify(s)}`);
      }
    }
  }
});

test('[SEC MOD-9] regex refusals: lookaround, backreferences, \\p{}, stateful flags, size; matchText never runs an unvalidated regex', () => {
  for (const re of ['(?=a)b', '(?!a)b', '(?<=a)b', '(?<!a)b']) assert.match(regexProblem(re, 'i') ?? '', /look(ahead|behind) is not supported/, re);
  assert.match(regexProblem('(a)\\1', 'i') ?? '', /backreferences/);
  assert.match(regexProblem('(?<x>a)\\k<x>', 'i') ?? '', /backreferences/);
  assert.match(regexProblem('\\p{L}', 'u') ?? '', /property escapes/);
  for (const f of ['g', 'y', 'v']) assert.match(regexProblem('a', f) ?? '', new RegExp(`flag "${f}" is not allowed`));
  assert.match(regexProblem('a', 'ii') ?? '', /repeated/);
  assert.match(regexProblem('a'.repeat(257), 'i') ?? '', /longer than 256/);
  assert.match(regexProblem('', 'i') ?? '', /empty/);
  assert.match(regexProblem('(', 'i') ?? '', /invalid regex/);
  assert.match(regexProblem('a{0,1000}', 'i') ?? '', /too large .*glob such as "\*of\*done"/);
  assert.equal(regexProblem('a{0,200}', 'i'), null);
  assert.throws(() => matchText({ re: '(?=a)' }, 'a', 'name'), ConfigError);
  assert.throws(() => matchText({ re: 'a{0,5000}' }, 'a', 'name'), ConfigError);
  // A regex tests at most MAX_REGEX_SUBJECT characters.
  assert.equal(matchText({ re: 'x$' }, `${'a'.repeat(1000)}x`, 'route'), false);
  assert.equal(matchText({ re: 'x$' }, `${'a'.repeat(998)}x`, 'route'), true);
});

test('[SEC MOD-9] class cost is bounded: the reviewer\'s large-class patterns stay within the step bound with i, iu and no flags', () => {
  // 240 distinct non-ASCII members, none of them 'a': every state stays live on 1000 x 'a'.
  const members: string[] = [];
  for (let cp = 0x100; members.length < 240; cp++) members.push(String.fromCodePoint(cp));
  const patterns = [`[^${members.join('')}]{0,240}x`, `[^${'\\W'.repeat(60)}]{0,120}x`];
  const subject = 'a'.repeat(1000);
  for (const re of patterns) {
    for (const flags of ['i', 'iu', '']) {
      const label = `${re.slice(0, 12)}… /${flags}`;
      assert.equal(regexProblem(re, flags), null, label);
      const rx = LinearRegex.compile(re, flags);
      const { steps, matched } = assertBounded(rx, subject, label);
      assert.equal(matched, false);
      // Nearly every state stays live: the bound is approached (over 80% of it), not just respected.
      assert.ok(steps > rx.size * 800, `${label}: ${steps} steps, ${rx.size} states (mostly live)`);
      // The same through matchText, the crawler's path; coarse time check only.
      assert.equal(matchText({ re, flags }, subject, 'route'), false);
      const ms = fastestMs(() => matchText({ re, flags }, subject, 'route'));
      assert.ok(ms < SANITY_MS, `${label}: ${ms.toFixed(1)} ms (${rx.size} states, ${rx.maxRanges} ranges)`);
    }
  }
});

test('[SEC MOD-9] generated worst case at the caps (largest class x most states x 1000 characters) stays within the step bound', () => {
  // A class of non-adjacent non-ASCII code points (no two merge into one range), repeated as many
  // times as the state cap allows, inside the 256-character source cap; the subject is a non-ASCII
  // character outside the class, so every state stays live and every test is a binary search.
  for (const [members, reps] of [[120, 4], [80, 120], [40, 200], [8, 240]] as const) {
    const cls = Array.from({ length: members }, (_, k) => String.fromCodePoint(0x4e00 + 2 * k)).join('');
    const re = `[^${cls}]{0,${reps}}!`;
    assert.ok(re.length <= 256, `${members}x${reps}: source ${re.length}`);
    for (const flags of ['i', 'iu', '']) {
      const label = `${members} members x {0,${reps}} /${flags}`;
      assert.equal(regexProblem(re, flags), null, `${label} compiles`);
      const rx = LinearRegex.compile(re, flags);
      assert.ok(rx.maxRanges >= members, `${label}: ${rx.maxRanges} ranges (no merging)`);
      for (const subject of ['丁'.repeat(1000), 'a'.repeat(1000), 'Ω'.repeat(1000)]) {
        assertBounded(rx, subject, label);
        const ms = fastestMs(() => rx.test(subject));
        assert.ok(ms < SANITY_MS, `${label}: ${ms.toFixed(1)} ms (${rx.size} states, ${rx.maxRanges} ranges)`);
      }
    }
  }
  // The densest class the source cap allows, folded under i: still one binary search per visit.
  const dense = `[^${Array.from({ length: 250 }, (_, k) => String.fromCodePoint(0x100 + 2 * k)).join('')}]+!`;
  for (const flags of ['i', 'iu', '']) {
    const rx = LinearRegex.compile(dense, flags);
    assertBounded(rx, 'Ω'.repeat(1000), `dense /${flags}`);
    assert.ok(fastestMs(() => rx.test('Ω'.repeat(1000))) < SANITY_MS, `dense /${flags}`);
  }
});

test('\\c is refused unless an ASCII letter follows, inside and outside a class', () => {
  for (const re of ['\\c1', '[\\c1]', '[\\c_]', 'a\\c', '\\c\u00e9']) {
    let native = true;
    try { new RegExp(re, 'i'); } catch { native = false; }
    const why = regexProblem(re, 'i');
    assert.ok(why !== null, `${re} is refused (native compiles it: ${native})`);
  }
  assert.equal(regexProblem('\\cJ', 'i'), null);
  assert.equal(matchText({ re: '^\\cJ$' }, '\n', 'route'), true);
  assert.equal(matchText({ re: '^[\\cj]$' }, '\n', 'route'), true);
});

test('classes under i fold exactly like RegExp, irregular case pairs included', () => {
  const cases: [string, string, string][] = [
    ['[K]', 'iu', 'k'], ['[K]', 'i', 'k'], ['[\\u212A]', 'iu', 'k'], ['[\\u212A]', 'i', 'k'], ['[k]', 'iu', '\u212A'],
    ['[ſ]', 'iu', 's'], ['[ſ]', 'iu', 'S'], ['[ſ]', 'i', 's'], ['[s]', 'iu', 'ſ'], ['[s]', 'i', 'ſ'],
    ['[ǅ]', 'i', 'ǆ'], ['[ǅ]', 'i', 'Ǆ'], ['[ǅ]', 'iu', 'ǆ'], ['[ǆ]', 'iu', 'ǅ'],
    ['[^ſ]', 'iu', 's'], ['[^ſ]', 'i', 's'], ['[^s]', 'iu', 'ſ'], ['[^K]', 'iu', 'k'],
    ['[ı]', 'iu', 'i'], ['[ı]', 'i', 'I'], ['[İ]', 'iu', 'i'], ['[ß]', 'iu', 'ẞ'], ['[ß]', 'i', 'ẞ'], ['[µ]', 'iu', 'μ'], ['[µ]', 'i', 'Μ'],
    ['[θ]', 'iu', 'ϑ'], ['[ϴ]', 'iu', 'θ'], ['[a-z]', 'iu', 'ſ'], ['[a-z]', 'i', 'ſ'], ['[^a-z]', 'iu', 'K'], ['[à-ÿ]', 'i', 'À'],
    ['ſ', 'iu', 'S'], ['K', 'i', 'k'], ['\\w', 'iu', 'ſ'], ['\\W', 'iu', 'K'], ['[\\W]', 'iu', 's'], ['[^\\W]', 'iu', 'ſ'],
    // Pairs whose upper case is several characters (no single-code-point variant links them).
    ['\u0390', 'iu', '\u1FD3'], ['\u1FD3', 'iu', '\u0390'], ['[\u0390]', 'iu', '\u1FD3'], ['[^\u0390]', 'iu', '\u1FD3'], ['\u0390', 'i', '\u1FD3'],
    ['\u03B0', 'iu', '\u1FE3'], ['[\u1FE3]', 'iu', '\u03B0'], ['\u03B0', 'i', '\u1FE3'],
    ['\uFB05', 'iu', '\uFB06'], ['[\uFB06]', 'iu', '\uFB05'], ['[^\uFB05]', 'iu', '\uFB06'], ['\uFB05', 'i', '\uFB06'],
  ];
  for (const [re, flags, subject] of cases) {
    const want = new RegExp(`^${re}$`, flags).test(subject);
    assert.equal(matchText({ re: `^${re}$`, flags }, subject, 'route'), want, `/^${re}$/${flags} on ${JSON.stringify(subject)} (RegExp: ${want})`);
  }
  // The groups behind it: ſ ~ s and K ~ k only under u; ǅ ~ ǆ ~ Ǆ in both modes.
  assert.deepEqual(foldGroup(0x17f, true), [0x53, 0x73, 0x17f]);
  assert.deepEqual(foldGroup(0x17f, false), [0x17f]);
  assert.deepEqual(foldGroup(0x1c5, false), [0x1c4, 0x1c5, 0x1c6]);
  assert.deepEqual(foldGroup(0x390, true), [0x390, 0x1fd3]);
  assert.deepEqual(foldGroup(0x3b0, true), [0x3b0, 0x1fe3]);
  assert.deepEqual(foldGroup(0xfb05, true), [0xfb05, 0xfb06]);
  assert.deepEqual(foldGroup(0x390, false), [0x390]);
});

/** A small seeded PRNG (mulberry32), so the fuzz is the same on every run. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('differential fuzz, weighted to classes and case-insensitive flags: the linear engine agrees with RegExp', () => {
  const rnd = prng(20261122);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const alphabet = ['a', 'b', 'k', 'K', '\u212A', 's', 'S', 'ſ', 'ǅ', 'ǆ', 'Ǆ', 'ı', 'i', 'I', 'İ', 'ß', 'ẞ', 'µ', 'μ', 'Μ', 'θ', 'ϑ', 'Θ', 'é', 'É', '1', '_', ' ', '-', '\n'];
  const classItem = (): string => pick([
    () => pick(alphabet.filter((c) => c !== '\n' && c !== '-')),
    () => pick(['a-z', 'A-Z', 'à-ÿ', 'Ā-ſ', '0-9', 'ǀ-ǌ', 'ι-ω', 'K-S']),
    () => pick(['\\w', '\\W', '\\d', '\\D', '\\s', '\\S', '\\-', '\\n', '\\u212A', '\\x41', '\\cK']),
  ])();
  const atom = (depth: number): string => pick([
    () => `[${rnd() < 0.4 ? '^' : ''}${Array.from({ length: 1 + Math.floor(rnd() * 4) }, classItem).join('')}]`,
    () => `[${rnd() < 0.4 ? '^' : ''}${Array.from({ length: 1 + Math.floor(rnd() * 4) }, classItem).join('')}]`,
    () => pick(alphabet.filter((c) => c !== '\n' && c !== '-')),
    () => pick(['.', '\\w', '\\W', '\\s', '\\d', '\\b', '\\B', '^', '$']),
    () => (depth < 2 ? `(?:${seq(depth + 1)}|${seq(depth + 1)})` : 'a'),
  ])();
  const quant = (): string => pick(['', '', '', '*', '+', '?', '{0,2}', '{1,3}']);
  const seq = (depth: number): string => Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => {
    const a = atom(depth);
    return /^[\^$]$|^\\[bB]$/.test(a) ? a : a + quant();
  }).join('');
  let pairs = 0;
  for (let n = 0; n < 600; n++) {
    const re = (rnd() < 0.5 ? '^' : '') + seq(0) + (rnd() < 0.5 ? '$' : '');
    const flags = pick(['i', 'i', 'iu', 'iu', '', 'u', 'im', 'is', 'ius']);
    let native: RegExp;
    try { native = new RegExp(re, flags); } catch { continue; }
    if (regexProblem(re, flags) !== null) continue;
    for (let k = 0; k < 40; k++) {
      const subject = Array.from({ length: Math.floor(rnd() * 6) }, () => pick(alphabet)).join('');
      assert.equal(matchText({ re, flags }, subject, 'route'), native.test(subject), `/${re}/${flags} on ${JSON.stringify(subject)}`);
      pairs++;
    }
  }
  assert.ok(pairs > 15000, `${pairs} pairs compared`);
});

test('with the u flag, \\u{41} is an escape, not a {41} quantifier', () => {
  assert.equal(regexProblem('^\\u{41}+$', 'u'), null);
  assert.equal(matchText({ re: '^\\u{41}+$', flags: 'u' }, 'AAA', 'name'), true);
  assert.equal(matchText({ re: '^\\u{41}+$', flags: 'u' }, 'uuu', 'name'), false);
  assert.equal(matchText({ re: '^\\u{41}+$', flags: 'iu' }, 'aaa', 'name'), true);
  assert.equal(matchText({ re: '^\\u{1F600}$', flags: 'u' }, '\u{1F600}', 'name'), true);
  // Without u, \u{41} is 'u' repeated 41 times, as in RegExp.
  assert.equal(matchText({ re: '^\\u{2}$', flags: '' }, 'uu', 'name'), new RegExp('^\\u{2}$', '').test('uu'));
  assert.equal(matchText({ re: '^\\u{2}$', flags: '' }, 'uu', 'name'), true);
});

// ---------- loading and hashing ----------

function writeJson(path: string, v: unknown): string {
  writeFileSync(path, JSON.stringify(v, null, 2));
  return path;
}
const crawlJson = { target: 'fixture', startUrl: 'https://x.test/', outDir: 'runs' };

test('AC8: with no measure config file and no --measure-config, measureConfig is null and configHash is unchanged', () => {
  const dir = tmp('none');
  const path = writeJson(join(dir, 'fixture-signed-out.json'), crawlJson);
  const cfg = loadConfig(path);
  assert.equal(cfg.measureConfig, null);
  // The hash a config had before measure configs existed: a null measureConfig is left out.
  // Empty priorityRules and default frontier weights are left out too (priority-frontier), and so is
  // budget.replayChainLimit at its default (depth-semantics-best-first).
  const { outDir: _o, role: { storageState: _s, ...role }, measureConfig: _m, priorityRules: _p, frontier: _f, budget: { replayChainLimit: _r, ...budget }, ...rest } = cfg;
  assert.equal(configHash(cfg), createHash('sha256').update(canonicalJson({ ...rest, budget, role })).digest('hex'));
  assert.notEqual(configHash(cfg), createHash('sha256').update(canonicalJson({ ...rest, budget, role, measureConfig: null })).digest('hex'));
});

test('a sibling <target>.measure.json is loaded and validated; --measure-config overrides it; configHash covers the content', () => {
  const dir = tmp('sibling');
  const path = writeJson(join(dir, 'fixture-signed-out.json'), crawlJson);
  const before = configHash(loadConfig(path));
  writeJson(join(dir, 'fixture.measure.json'), mc());
  const cfg = loadConfig(path);
  assert.deepEqual(cfg.measureConfig, mc());
  const withFlows = configHash(cfg);
  assert.notEqual(withFlows, before);
  // configHash covers the content, never the path.
  const other = tmp('elsewhere');
  const copy = writeJson(join(other, 'fixture-signed-out.json'), crawlJson);
  writeJson(join(other, 'fixture.measure.json'), mc());
  assert.equal(configHash(loadConfig(copy)), withFlows);
  writeJson(join(other, 'fixture.measure.json'), mc({ flows: [{ id: 'checkout', name: 'Checkout', to: { route: '/pay' } }] }));
  assert.notEqual(configHash(loadConfig(copy)), withFlows);
  // --measure-config replaces the sibling file.
  const flag = writeJson(join(other, 'alt.json'), mc({ levelsK: 5 }));
  assert.equal(loadConfig(path, { measureConfigPath: flag }).measureConfig?.levelsK, 5);
  // A missing --measure-config file, a bad sibling, and a measure config for another target are refused.
  assert.match(configError(() => loadConfig(path, { measureConfigPath: join(other, 'missing.json') })).message, /Cannot read measure config/);
  writeJson(join(dir, 'fixture.measure.json'), mc({ levelsK: 0 }));
  assert.match(configError(() => loadConfig(path)).message, /fixture\.measure\.json: levelsK/);
  writeJson(join(dir, 'fixture.measure.json'), mc({ target: 'other' }));
  assert.match(configError(() => loadConfig(path)).message, /measureConfig\.target "other" is not this config's target "fixture"/);
  writeFileSync(join(dir, 'fixture.measure.json'), '{ nope');
  assert.match(configError(() => loadConfig(path)).message, /not valid JSON/);
});

test('an inline measureConfig together with a measure config file is refused, naming both sources', () => {
  const dir = tmp('both');
  const path = writeJson(join(dir, 'fixture-signed-out.json'), { ...crawlJson, measureConfig: mc() });
  // Inline only: loaded as is.
  assert.deepEqual(loadConfig(path).measureConfig, mc());
  // Inline and a sibling file.
  const sibling = writeJson(join(dir, 'fixture.measure.json'), mc({ levelsK: 4 }));
  const e = configError(() => loadConfig(path));
  assert.equal(e.code, 'invalid-config');
  assert.ok(e.message.includes(`measureConfig inline in ${path}`) && e.message.includes(sibling), e.message);
  // Inline and --measure-config.
  const flag = writeJson(join(tmp('flag'), 'alt.json'), mc({ levelsK: 5 }));
  const f = configError(() => loadConfig(path, { measureConfigPath: flag }));
  assert.ok(f.message.includes(path) && f.message.includes(flag), f.message);
});

test('buildConfig validates an inline measureConfig the same way', () => {
  const cfg: CrawlConfig = buildConfig({ ...crawlJson, measureConfig: mc() as unknown as MeasureConfig });
  assert.equal(cfg.measureConfig?.flows.length, 1);
  assert.match(configError(() => buildConfig({ ...crawlJson, measureConfig: mc({ flows: [{ id: 'X', name: 'x', to: { route: '/' } }] }) as unknown as MeasureConfig })).message, /measureConfig: flows\[0\]\.id/);
});

test('loadMeasureConfig and loadPriorities read tracked files and prefix errors with the path', () => {
  const dir = tmp('load');
  assert.deepEqual(loadMeasureConfig(writeJson(join(dir, 'fixture.measure.json'), mc())), mc());
  const pf = { prioritiesVersion: 1, target: 'fixture', rules: [{ match: { route: { re: '^/admin' } }, weight: -1 }] };
  assert.deepEqual(loadPriorities(writeJson(join(dir, 'fixture.priorities.json'), pf)), pf);
  const bad = writeJson(join(dir, 'bad.priorities.json'), { ...pf, rules: [{ match: { route: '/a' }, weight: Infinity }] });
  // JSON has no Infinity: it is written as null, still not a finite number.
  assert.match(configError(() => loadPriorities(bad)).message, /bad\.priorities\.json: rules\[0\]\.weight must be a finite number/);
});

test('hashMeasureConfig is sha256 of canonicalJson and equals measureConfigHash of the same resolved config', () => {
  const m = validateMeasureConfig(mc());
  const h = hashMeasureConfig(m);
  assert.equal(h, createHash('sha256').update(canonicalJson(m)).digest('hex'));
  // Key order does not matter.
  const reordered = JSON.parse(JSON.stringify({ levelsK: 3, presetFor: m.presetFor, presets: {}, flows: m.flows, target: 'fixture', measureConfigVersion: 1 })) as MeasureConfig;
  assert.equal(hashMeasureConfig(reordered), h);
  assert.equal(measureConfigHash({ ...m, sourcePath: '/pantheon/x/fixture.measure.json' }), h);
  // The placeholder resolved config (no file) hashes like the equivalent measure config.
  const empty = validateMeasureConfig(mc({ flows: [] }));
  assert.equal(hashMeasureConfig(empty), measureConfigHash(resolvedMeasureConfig('fixture')));
  assert.notEqual(hashMeasureConfig(validateMeasureConfig(mc({ levelsK: 4 }))), h);
});

// ---------- carry-over: staleness takes the target from graph.json ----------

test("staleness compares against the measure config of graph.json's target, not scores.json's own claim", () => {
  const run = tmp('stale');
  const g = sampleGraph(); // snapshot.target 't'
  writeGraphJson(g, join(run, 'graph.json'));
  measureRun(run);
  assert.equal(scoresStalenessAtPath(run), null);
  const edit = (fn: (s: ScoresFile) => void): void => {
    const s = JSON.parse(readFileSync(join(run, 'scores.json'), 'utf8')) as ScoresFile;
    fn(s);
    writeFileSync(join(run, 'scores.json'), JSON.stringify(s));
  };
  // A scores.json that claims another target but was hashed for the snapshot's target is current.
  edit((s) => { s.measureConfig = { ...s.measureConfig, target: 'other' }; });
  assert.equal(scoresStalenessAtPath(run), null);
  // One hashed for the target it claims, not the snapshot's, is measure-config-changed.
  edit((s) => { s.measureConfigHash = measureConfigHash(resolvedMeasureConfig('other')); });
  assert.equal(scoresStalenessAtPath(run), 'measure-config-changed');
});
