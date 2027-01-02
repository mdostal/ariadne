import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** The system library the browser's loader says is missing (Linux), or null. */
export function missingLibrary(stderr: string): string | null {
  return /error while loading shared libraries: ([^:\s]+)/.exec(stderr)?.[1] ?? null;
}

/** Only the URL shortcut downloads a browser; config-driven automation stays explicit. */
export async function ensureChromium(): Promise<void> {
  // Playwright checks both Chromium and its headless shell; existing downloads are reused.
  console.error('Ensuring Playwright Chromium is installed…');
  const require = createRequire(import.meta.url);
  const manifest = require.resolve('playwright/package.json');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [join(dirname(manifest), 'cli.js'), 'install', 'chromium'], { stdio: 'inherit', timeout: 300_000 });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Chromium installation failed (${signal ?? code}); check network access and disk space`));
    });
  });
  if (process.platform !== 'linux') return;
  // A bare server or container lacks Chromium's libraries: say so now, with the command, instead of after the load wait.
  const { chromium } = await import('playwright');
  const r = spawnSync(chromium.executablePath(), ['--version'], { encoding: 'utf8', timeout: 30_000 });
  const missing = missingLibrary(r.stderr ?? '');
  if (missing !== null) {
    const { version } = JSON.parse(readFileSync(manifest, 'utf8')) as { version: string };
    throw new Error(`Chromium cannot start: the system library ${missing} is missing. On Debian or Ubuntu, run this once as root, then crawl again:\n  npx playwright@${version} install-deps chromium`);
  }
}
