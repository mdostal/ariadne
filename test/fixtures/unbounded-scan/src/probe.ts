// Scanner fixture: an opener justified as a whole, like openProbePage (review round 2, N4 cases 7 and 8).
import type { Page } from 'playwright';

export interface Probe {
  page: Page;
  signIn(): Promise<void>;
}

/** unbounded-ok: every caller bounds this open as a whole (the scanner checks each caller). */
export async function openProbe(page: Page): Promise<Probe> {
  await page.goto('http://127.0.0.1:9/');
  return {
    page,
    // Case 7: a method of the object the opener returns is not covered by the opener's justification.
    async signIn(): Promise<void> {
      await page.waitForSelector('#never', { timeout: 0 }); // flag: case 7
    },
  };
}

/** unbounded-ok: its one caller bounds it (the scanner checks every caller). */
export async function selectorCheck(page: Page): Promise<void> {
  // Case 8: an unbounded wait added to a helper justified by its caller. Accepted here; its callers are checked.
  await page.waitForFunction('false', undefined, { timeout: 0 });
}

/** unbounded-ok: its callers bound it; all of them do (a negative control). */
export async function boundedEverywhere(page: Page): Promise<unknown> {
  return page.evaluate('1');
}
