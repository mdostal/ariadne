// Round-2 review N3: every JSON example in docs/auth.md and docs/pinned-crawls.md is a config the code
// accepts. Each ```json / ```jsonc block is read (comments stripped; a bare `"key": value` fragment
// wrapped in braces), placed where it belongs (a whole config; top-level keys such as `role`; or
// `safety` keys) on a minimal config, and validated by buildConfig (a pinned one through applyPin and
// a pin record in a temporary ARIADNE_HOME). An example that rots fails here.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyPin, buildConfig, DEFAULTS, type CrawlConfigInput } from '../src/config.ts';
import { writePinRecord } from '../src/pin.ts';

const DOCS = ['docs/auth.md', 'docs/pinned-crawls.md'];
const saved = { ARIADNE_HOME: process.env.ARIADNE_HOME, ARIADNE_PIN: process.env.ARIADNE_PIN, ARIADNE_PIN_URL: process.env.ARIADNE_PIN_URL };
const home = mkdtempSync(join(tmpdir(), 'ariadne-docs-'));
after(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(home, { recursive: true, force: true });
});

/** `text` without `//` comments outside strings (jsonc). */
function stripComments(text: string): string {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else out += c;
  }
  return out;
}

/** Every ```json / ```jsonc block of `file`, with its line. */
function examples(file: string): { line: number; text: string }[] {
  const lines = readFileSync(file, 'utf8').split('\n');
  const out: { line: number; text: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*```jsonc?\s*$/.test(lines[i])) continue;
    const start = i + 1;
    let j = start;
    while (j < lines.length && !/^\s*```\s*$/.test(lines[j])) j++;
    out.push({ line: start, text: lines.slice(start, j).join('\n') });
    i = j;
  }
  return out;
}

function parse(text: string): Record<string, unknown> {
  const t = stripComments(text).trim();
  // A trailing comma before a closing brace is jsonc's; JSON.parse refuses it.
  const clean = (s: string): string => s.replace(/,(\s*[}\]])/g, '$1');
  try {
    return JSON.parse(clean(t)) as Record<string, unknown>;
  } catch {
    return JSON.parse(clean(`{${t}}`)) as Record<string, unknown>;
  }
}

const BASE = { target: 'docs-example', startUrl: 'https://social-engine-k8a7s1j03-firefly-events.vercel.app/home' };
const SAFETY_KEYS = new Set(Object.keys(DEFAULTS.safety));
const TOP_KEYS = new Set([...Object.keys(DEFAULTS), 'target', 'startUrl', 'pin', 'role']);

/** The example as a whole config input (before buildConfig). */
function placed(v: Record<string, unknown>): CrawlConfigInput {
  const keys = Object.keys(v);
  if (keys.includes('target')) {
    if (v.pin === undefined) return v as unknown as CrawlConfigInput;
    process.env.ARIADNE_HOME = home;
    delete process.env.ARIADNE_PIN;
    delete process.env.ARIADNE_PIN_URL;
    writePinRecord({
      pinVersion: 1, name: (v.pin as { name: string }).name, repo: 'firefly-events/flayr', pr: 4983, branch: 'release/ariadne-pin-20261203',
      commit: 'a0bafa47a7be53fe48d91a16713fb830065b365d', deploymentId: '8269934091', environment: 'Preview',
      url: 'https://social-engine-k8a7s1j03-firefly-events.vercel.app', branchUrl: null, recordedAt: '2026-12-03T22:00:00.000Z',
    });
    return applyPin(v, 'docs example') as unknown as CrawlConfigInput;
  }
  if (keys.every((k) => SAFETY_KEYS.has(k))) return { ...BASE, safety: v } as CrawlConfigInput;
  if (keys.every((k) => TOP_KEYS.has(k))) return { ...BASE, ...v } as CrawlConfigInput;
  throw new Error(`cannot place an example with keys ${keys.join(', ')}`);
}

for (const file of DOCS) {
  const found = examples(file);
  test(`${file}: has JSON examples`, () => assert.ok(found.length > 0));
  for (const ex of found) {
    test(`${file}:${ex.line}: the JSON example is a config the code accepts`, () => {
      const v = parse(ex.text);
      try {
        buildConfig(placed(v));
      } catch (e) {
        assert.fail(`${file}:${ex.line}: ${(e as Error).message}`);
      }
    });
  }
}

test('the example reader refuses what the code refuses (the round-1 example with `message`)', () => {
  const old = '"webSocketBlock": [{ "url": "^wss://[a-z0-9-]+\\\\.convex\\\\.cloud/", "message": "\\"type\\"\\\\s*:\\\\s*\\"(Mutation|Action)\\"" }]';
  assert.throws(() => buildConfig(placed(parse(old))), /must be \{ url, allowTypes \}/);
});
