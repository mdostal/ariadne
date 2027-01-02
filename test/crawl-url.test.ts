import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crawlConfigFor, parseCrawlArgv } from '../src/cli/crawl-args.ts';
import { DEFAULTS } from '../src/config.ts';

test('URL crawl derives a safe target and retains the normal safety defaults', () => {
  const args = parseCrawlArgv(['http://localhost:3000/path', '--max-states', '2', '--viewports', 'desktop,mobile']);
  const cfg = crawlConfigFor(args);
  assert.equal(cfg.target, 'localhost');
  assert.equal(cfg.startUrl, 'http://localhost:3000/path');
  assert.equal(cfg.role.name, 'signed-out');
  assert.equal(cfg.budget.maxStates, 2);
  assert.deepEqual(cfg.safety, DEFAULTS.safety);
  assert.deepEqual(cfg.politeness, DEFAULTS.politeness);
  assert.deepEqual(args.viewports, ['desktop', 'mobile']);
});

test('URL shortcut refuses ambiguity, credentials and non-web targets before any writes', () => {
  for (const argv of [
    ['file:///etc/passwd'], ['not-a-url'], ['https://user:password@example.com'],
    ['http://localhost', 'http://example.com'],
    ['http://localhost', '--config', 'app.json'],
    ['http://localhost', '--resume-set', 'some-set'],
    ['http://localhost', '--measure-config', 'measure.json'],
    ['http://localhost', '--priorities', 'priorities.json'],
  ]) assert.throws(() => parseCrawlArgv(argv));
  assert.throws(() => parseCrawlArgv(['http://localhost'], { queued: true }));
  assert.throws(() => crawlConfigFor(parseCrawlArgv(['http://localhost', '--max-states', '0'])));
});

test('URL target supports IPv6 and DNS names without invalid slug characters', () => {
  assert.equal(crawlConfigFor(parseCrawlArgv(['http://[::1]:3000'])).target, '1');
  assert.equal(crawlConfigFor(parseCrawlArgv(['https://my.app.example'])).target, 'my-app-example');
});
