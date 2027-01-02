import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crawlConfigFor, parseCrawlArgv } from '../src/cli/crawl-args.ts';
import { missingLibrary } from '../src/cli/browser-install.ts';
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

test('--max-load sets the load ceiling for one crawl; 0 skips the guard; a bad value is refused', () => {
  const url = 'http://localhost:3000';
  assert.equal(crawlConfigFor(parseCrawlArgv([url, '--max-load', '0'])).politeness.maxLoadAvg, 0);
  assert.equal(crawlConfigFor(parseCrawlArgv([url, '--max-load', '4.5'])).politeness.maxLoadAvg, 4.5);
  for (const bad of ['-1', 'many', '']) assert.throws(() => crawlConfigFor(parseCrawlArgv([url, `--max-load=${bad}`])), /maxLoadAvg/);
});

test('a missing system library is named from the loader error; other output is not', () => {
  assert.equal(missingLibrary('chrome: error while loading shared libraries: libglib-2.0.so.0: cannot open shared object file'), 'libglib-2.0.so.0');
  assert.equal(missingLibrary('Google Chrome for Testing 156.0.8078.4'), null);
});
