#!/usr/bin/env node
// Renders tools/og.html to the 1280x640 social preview: public/og.png (served as /og.png) and
// .github/social-preview.png (GitHub has no API for it; the owner uploads it in the repo settings).
// Uses the Playwright of the repository root (run from site/: node tools/render-og.mjs).
import { chromium } from 'playwright';
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1, colorScheme: 'light' });
await page.goto(new URL('./og.html', import.meta.url).href);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: here('../public/og.png') });
await browser.close();
mkdirSync(here('../../.github'), { recursive: true });
copyFileSync(here('../public/og.png'), here('../../.github/social-preview.png'));
console.log('wrote public/og.png and .github/social-preview.png');
