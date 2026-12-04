// Scanner fixture (test/unbounded-calls.test.ts): the session root. Every line marked with a flag comment (case N) is
// one of the reviewer's eight unbounded calls (review round 2, N4) and must be flagged; nothing else may be.
import type { Locator, Page } from 'playwright';
import { bounded, withTimeout } from './guard.ts';
import { boundedEverywhere, openProbe, selectorCheck } from './probe.ts';

export class Session {
  constructor(private page: Page, private loc: Locator) {}

  async case1(): Promise<void> {
    const ev = this.page.evaluate.bind(this.page); // flag: case 1
    await ev('1'); // flag: case 1, the alias called
  }

  async case2(): Promise<void> {
    await this.page.evaluate.call(this.page, '1'); // flag: case 2
  }

  async case3(): Promise<void> {
    await this.page['evaluate']('1'); // flag: case 3
  }

  async case4(): Promise<void> {
    let later: (() => Promise<unknown>) | null = null;
    await bounded(async () => {
      later = () => this.page.evaluate('1'); // flag: case 4
    });
    await (later as (() => Promise<unknown>) | null)?.();
  }

  async case5(): Promise<void> {
    await new Promise((r) => this.page.once('load', r)); // flag: case 5
  }

  async case6(): Promise<void> {
    const ops = [this.loc.click]; // flag: case 6
    await ops[0].call(this.loc);
  }

  async case7(): Promise<void> {
    const probe = await bounded(() => openProbe(this.page));
    await probe?.signIn();
  }

  async case8(): Promise<void> {
    await bounded(() => selectorCheck(this.page));
    await selectorCheck(this.page); // flag: case 8
  }

  async case7caller(): Promise<void> {
    // The sign-in branch's shape: a new caller of the opener inside a cycle, without a bound.
    await openProbe(this.page); // flag: case 7, new caller
  }

  // ---- negative controls: none of these may be flagged ----

  async guarded(): Promise<void> {
    await bounded(() => this.page.evaluate('1'));
    await withTimeout(this.page.evaluate('1'), 1000, null);
    await bounded(async () => {
      await Promise.all([this.loc].map((l) => l.evaluateAll(() => 1)));
      await (async () => this.page.title())();
    });
    await bounded(() => boundedEverywhere(this.page));
  }

  handlers(): void {
    this.page.on('dialog', (d) => { void d.dismiss(); });
    this.page.on('load', async () => { await this.page.title(); });
    void this.page.evaluate('1');
  }

  async justified(): Promise<void> {
    // unbounded-ok: a fixture line with a reason, accepted as it stands.
    await this.page.evaluate('1');
  }
}
