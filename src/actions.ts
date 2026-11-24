// Page actions shared by the crawler and the contrast pass: find a recorded control again, perform
// a recorded action, and install the network guards (analytics and mutating requests blocked).
import { readFileSync } from 'node:fs';
import type { BrowserContext, ElementHandle, Page } from 'playwright';
import type { CrawlConfig } from './config.ts';
import type { ActionRef, Control, RawPage } from './model.ts';

export const COLLECT_SRC = readFileSync(new URL('./browser/collect.js', import.meta.url), 'utf8').trim();

export async function collectPage(page: Page, ignoreSelectors: string[]): Promise<RawPage> {
  return (await page.evaluate(`(${COLLECT_SRC})(${JSON.stringify({ ignoreSelectors })})`)) as RawPage;
}

export async function findControl(page: Page, key: string, css?: string, href?: string | null): Promise<ElementHandle<Element> | null> {
  const findBase = key.slice(0, key.lastIndexOf('|'));
  const h = await page.evaluateHandle(`(${COLLECT_SRC})(${JSON.stringify({ findKey: key, findBase, findCss: css ?? null, findHref: href ?? null })})`);
  const el = h.asElement();
  if (!el) {
    await h.dispose();
    return null;
  }
  return el as ElementHandle<Element>;
}

export type PerformResult = { ok: true } | { ok: false; error: string };

/** Performs a recorded action. `known` is the control as recorded on the source state, if any. */
export async function performAction(page: Page, a: ActionRef, known?: Control): Promise<PerformResult> {
  if (a.type === 'navigate') {
    await page.goto(a.value!, { waitUntil: 'domcontentloaded' });
    return { ok: true };
  }
  let el = a.controlKey ? await findControl(page, a.controlKey, known?.selector.css, known?.href) : null;
  if (!el && a.controlKey) {
    // Client-rendered pages may re-render right after a load; look once more after a beat.
    await page.waitForTimeout(1000);
    el = await findControl(page, a.controlKey, known?.selector.css, known?.href);
  }
  if (!el) return { ok: false, error: 'control not found' };
  try {
    await el.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    if (a.type === 'click') {
      await el.click({ timeout: 5000 });
    } else if (a.type === 'select') {
      await el.selectOption(a.value!, { timeout: 5000 });
    } else if (a.type === 'type') {
      // Fill only. Never press Enter: typing must not submit anything.
      await el.fill(a.value ?? '', { timeout: 5000 });
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message.split('\n')[0] };
  } finally {
    await el.dispose().catch(() => {});
  }
}

/** Aborts third-party analytics and (unless allowed) every non-GET/HEAD/OPTIONS request. */
export async function installRequestGuards(context: BrowserContext, cfg: CrawlConfig, onBlocked: () => void): Promise<void> {
  const blockRes = cfg.safety.blockRequestPatterns.map((p) => new RegExp(p, 'i'));
  const mutAllow = cfg.safety.mutatingAllowPatterns.map((p) => new RegExp(p, 'i'));
  await context.route('**/*', (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method().toUpperCase();
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    if (blockRes.some((r) => r.test(url)) || (cfg.safety.blockMutatingRequests && mutating && !mutAllow.some((r) => r.test(url)))) {
      onBlocked();
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  const wsRules = wsGuard(cfg.safety.webSocketBlock);
  if (wsRules.guards.length) {
    await context.routeWebSocket((u) => wsRules.guards.some((g) => g.url.test(u.href)), (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => {
        if (wsRules.drop(ws.url(), m)) {
          onBlocked();
          return;
        }
        server.send(m);
      });
      server.onMessage((m) => ws.send(m));
    });
  }
}

/** Compiled WebSocket guard rules: which sockets to intercept, and which client frames to drop. */
export function wsGuard(rules: { url: string; message: string }[]) {
  const guards = rules.map((r) => ({ url: new RegExp(r.url, 'i'), message: new RegExp(r.message, 'i') }));
  return {
    guards,
    /** True when a client-to-server frame on `url` must not reach the server. Binary frames pass:
     * the rules match text protocols (Convex sends JSON). */
    drop(url: string, frame: string | Buffer): boolean {
      if (typeof frame !== 'string') return false;
      return guards.some((g) => g.url.test(url) && g.message.test(frame));
    },
  };
}
