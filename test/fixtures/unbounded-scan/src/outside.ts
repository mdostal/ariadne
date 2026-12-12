// Scanner fixture: a module no session root imports. Its unbounded call is listed as outside, not flagged.
import type { Page } from 'playwright';

export async function outsideOnly(page: Page): Promise<void> {
  await page.evaluate('1'); // flag-if-root: outside
}
