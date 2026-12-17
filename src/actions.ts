// The in-page collector, shared by the guide server and the contrast pass: its source
// (src/browser/collect.js) and one call of it on a page. It only reads the page. The helpers main kept
// here to replay recorded actions and to guard a context's requests are gone: the contrast pass
// replays nothing, and its only pages are the probe browser's (src/crawl/probe-browser.ts).
import { readFileSync } from 'node:fs';
import type { Page } from 'playwright';
import type { RawPage } from './model.ts';

export const COLLECT_SRC = readFileSync(new URL('./browser/collect.js', import.meta.url), 'utf8').trim();

/** unbounded-ok: used only by the contrast pass (src/contrast.ts), never during a crawl session. */
export async function collectPage(page: Page, ignoreSelectors: string[]): Promise<RawPage> {
  return (await page.evaluate(`(${COLLECT_SRC})(${JSON.stringify({ ignoreSelectors })})`)) as RawPage;
}
