import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** Only the URL shortcut downloads a browser; config-driven automation stays explicit. */
export async function ensureChromium(): Promise<void> {
  // Playwright checks both Chromium and its headless shell; existing downloads are reused.
  console.error('Ensuring Playwright Chromium is installed…');
  const require = createRequire(import.meta.url);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [join(dirname(require.resolve('playwright/package.json')), 'cli.js'), 'install', 'chromium'], { stdio: 'inherit', timeout: 300_000 });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Chromium installation failed (${signal ?? code}); check network access and Playwright's Linux system dependencies`));
    });
  });
}
