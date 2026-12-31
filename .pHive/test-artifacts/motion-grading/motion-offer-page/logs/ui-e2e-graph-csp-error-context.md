# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: graph.spec.ts >> [SEC MAJ-1] CSP >> the graph page's CSP is ui-scaffold-guards' policy plus worker-src 'self' only
- Location: e2e/graph.spec.ts:669:7

# Error details

```
Error: expect(received).toEqual(expected) // deep equality

- Expected  - 0
+ Received  + 3

@@ -15,10 +15,13 @@
      "'self'",
    ],
    "frame-ancestors": Array [
      "'none'",
    ],
+   "frame-src": Array [
+     "http://127.0.0.1:39771",
+   ],
    "img-src": Array [
      "'self'",
    ],
    "object-src": Array [
      "'none'",
```

# Test source

```ts
  576 |     await expect(routes).toHaveCount(0);
  577 |     await expect(canvas(page)).toBeVisible();
  578 |     await expect(page).toHaveURL(/[?&]nodes=states(&|$)/);
  579 |     // A colour in the URL opens Explore by itself.
  580 |     await page.goto(`/graph/${GRAPH_ID}?scope=page`);
  581 |     await expect(page.locator("[data-graph-explore]")).toHaveJSProperty("open", true);
  582 |   });
  583 | 
  584 |   // mobile-app-graph (mobile addendum 3.1): the phone layout opens on the List pane; the Routes graph shows
  585 |   // when chosen, in the Map pane. The phone's own assertions are ui/e2e/mobile/app-graph.spec.ts.
  586 |   test("on a phone the list is the default pane, the verdict tops it, and the route graph shows when chosen", async ({ browser, baseURL }) => {
  587 |     const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  588 |     try {
  589 |       const page = await context.newPage();
  590 |       const res = await page.goto(`/graph/${GRAPH_ID}`);
  591 |       expect(res?.status()).toBe(200);
  592 |       await expect(page.locator("[data-graph-list]")).toBeVisible();
  593 |       await expect(page.locator("[data-route-graph]")).toHaveCount(0);
  594 |       await expect(canvas(page)).toBeHidden();
  595 |       await expect(page.locator(".graph-list [data-verdict-sentence]")).toBeVisible();
  596 |       // The hotspots sit in View options, closed on load.
  597 |       await expect(page.locator('[data-hotspot="hub"]')).toBeHidden();
  598 |       await page.locator("[data-view-options] > summary").click();
  599 |       await expect(page.locator('[data-hotspot="hub"]')).toBeVisible();
  600 |       // An explicit Nodes choice shows the route graph in the Map pane.
  601 |       await page.goto(`/graph/${GRAPH_ID}?nodes=routes&pane=map`);
  602 |       await expect(page.locator("[data-route-graph]")).toBeVisible();
  603 |       await expect(page.locator("[data-graph-list]")).toBeHidden();
  604 |     } finally {
  605 |       await context.close();
  606 |     }
  607 |   });
  608 | 
  609 |   test("at 720 (the phone layout) the list comes first; in the Map pane Skip to graph reaches the canvas", async ({ page }) => {
  610 |     await page.setViewportSize({ width: 720, height: 900 });
  611 |     await page.goto(`/graph/${GRAPH_ID}`);
  612 |     await expect(page.locator("[data-graph-list]")).toBeVisible();
  613 |     await expect(canvas(page)).toBeHidden();
  614 |     // Not laid out while the List pane hides it (app-graph.phone.layout-on-show).
  615 |     await expect(canvas(page)).toHaveAttribute("data-layout", "idle");
  616 |     await page.locator('[data-pane-link="map"]').click();
  617 |     await expect(page).toHaveURL(/[?&]pane=map(&|$)/);
  618 |     await expect(canvas(page)).toHaveAttribute("data-layout", "ready", { timeout: 60_000 });
  619 |     await expect(page.locator("[data-graph-list]")).toBeHidden();
  620 |     const skip = page.locator("[data-skip-graph]");
  621 |     await skip.focus();
  622 |     await expect(skip).toBeVisible();
  623 |     await page.keyboard.press("Enter");
  624 |     await expect(page).toHaveURL(/#graph-drawing$/);
  625 |     await expect(page.locator("#graph-drawing")).toBeFocused();
  626 |   });
  627 | });
  628 | 
  629 | // ---------- SEC MOD-1 ----------
  630 | 
  631 | test.describe("[SEC MOD-1] hostile crawled text", () => {
  632 |   test("the hostile state's title and route render as literal text; a javascript: target stays plain text", async ({ page }) => {
  633 |     armXss(page);
  634 |     await openGraph(page, XSS_SNAPSHOT_ID);
  635 |     const g = graphOf(XSS_SNAPSHOT_ID);
  636 |     const hostile = g.states.find((s) => s.id === XSS_STATE_ID)!;
  637 |     await expect(item(page, XSS_STATE_ID)).toContainText(HOSTILE_TEXT);
  638 |     await item(page, XSS_STATE_ID).click();
  639 |     const d = page.locator("[data-graph-details]");
  640 |     await expect(d.locator('[data-fact="title"]')).toHaveText(HOSTILE_TEXT);
  641 |     await expect(d.locator('[data-fact="route"]')).toHaveText(hostile.route);
  642 |     await expect(d.locator("[data-blocked]")).toContainText(JS_URL);
  643 |     // No javascript: link anywhere; every crawled link is http(s) with rel="noopener noreferrer".
  644 |     await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);
  645 |     const links = await d.locator("a[href]").evaluateAll((els) => els.map((e) => ({ href: e.getAttribute("href") ?? "", rel: e.getAttribute("rel") })));
  646 |     const crawled = links.filter((l) => !l.href.startsWith("/"));
  647 |     expect(crawled.length).toBeGreaterThan(0);
  648 |     for (const l of crawled) {
  649 |       expect(/^https?:\/\//.test(l.href), l.href).toBe(true);
  650 |       expect(l.rel, l.href).toBe("noopener noreferrer");
  651 |     }
  652 |     await expectAxeClean(page, "hostile graph");
  653 |     await expectNoXss(page, { shown: [HOSTILE_TEXT, hostile.route, JS_URL] });
  654 |   });
  655 | });
  656 | 
  657 | // ---------- SEC MAJ-1 ----------
  658 | 
  659 | function directives(csp: string): Map<string, string[]> {
  660 |   const out = new Map<string, string[]>();
  661 |   for (const part of csp.split(";")) {
  662 |     const [name, ...values] = part.trim().split(/\s+/);
  663 |     if (name) out.set(name.toLowerCase(), values);
  664 |   }
  665 |   return out;
  666 | }
  667 | 
  668 | test.describe("[SEC MAJ-1] CSP", () => {
  669 |   test("the graph page's CSP is ui-scaffold-guards' policy plus worker-src 'self' only", async () => {
  670 |     const { fixture } = runs();
  671 |     const res = await raw({ path: `/graph/${fixture.id}`, headers: { Accept: "text/html" } });
  672 |     expect(res.status).toBe(200);
  673 |     const d = directives(res.headers["content-security-policy"] as string);
  674 |     const nonce = (d.get("script-src") ?? [])[1];
  675 |     expect(nonce).toMatch(/^'nonce-[A-Za-z0-9+/=]{16,}'$/);
> 676 |     expect(Object.fromEntries(d)).toEqual({
      |                                   ^ Error: expect(received).toEqual(expected) // deep equality
  677 |       "default-src": ["'self'"],
  678 |       "script-src": ["'self'", nonce],
  679 |       "style-src": ["'self'", nonce],
  680 |       "img-src": ["'self'"],
  681 |       "font-src": ["'self'"],
  682 |       "connect-src": ["'self'"],
  683 |       "worker-src": ["'self'"],
  684 |       "object-src": ["'none'"],
  685 |       "base-uri": ["'none'"],
  686 |       "form-action": ["'self'"],
  687 |       "frame-ancestors": ["'none'"],
  688 |     });
  689 |   });
  690 | 
  691 |   test("load, worker layout, select, 2 hops, toggle and fit raise no CSP violation", async ({ page }) => {
  692 |     const violations: string[] = [];
  693 |     page.on("console", (m) => {
  694 |       if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text());
  695 |     });
  696 |     page.on("pageerror", (e) => violations.push(`pageerror: ${e.message}`));
  697 |     await page.addInitScript(() => {
  698 |       document.addEventListener("securitypolicyviolation", (e) => console.error(`Content-Security-Policy violation: ${e.violatedDirective} ${e.blockedURI}`));
  699 |     });
  700 |     await openGraph(page, GRAPH_ID);
  701 |     await clickNode(page, synthetic.states[1].id);
  702 |     await openExplore(page);
  703 |     await page.getByRole("radio", { name: "2 hops" }).check();
  704 |     await page.getByRole("checkbox", { name: /Show inferred edges/ }).check();
  705 |     await page.getByRole("checkbox", { name: /Show inferred edges/ }).uncheck();
  706 |     await page.getByRole("button", { name: "Fit" }).click();
  707 |     // Window resizes: Cytoscape resizes its canvases through the CSSOM, never a style attribute.
  708 |     for (const size of [{ width: 800, height: 700 }, { width: 1920, height: 1080 }, { width: 800, height: 700 }]) {
  709 |       await page.setViewportSize(size);
  710 |       await expect(canvas(page)).toHaveAttribute("data-layout", "ready");
  711 |       // Fit until Cytoscape has picked up the new size: every node then lies inside the resized canvas.
  712 |       await expect.poll(async () => {
  713 |         await page.getByRole("button", { name: "Fit" }).click();
  714 |         const box = (await canvas(page).boundingBox())!;
  715 |         return [...(await positions(page)).values()].every((p) => p.x >= 0 && p.x <= box.width && p.y >= 0 && p.y <= box.height);
  716 |       }).toBe(true);
  717 |     }
  718 |     await page.keyboard.press("Escape");
  719 |     await expect(canvas(page)).toHaveAttribute("data-selected", "");
  720 |     // Cytoscape's own <style> element was never inserted (the nonce CSP would have blocked it): the id it
  721 |     // looks for is the component's hidden marker.
  722 |     await expect(page.locator("style#__________cytoscape_stylesheet")).toHaveCount(0);
  723 |     await expect(page.locator("span#__________cytoscape_stylesheet")).toHaveCount(1);
  724 |     expect(violations).toEqual([]);
  725 |   });
  726 | 
  727 |   test("a cached second visit (positions read from IndexedDB) raises no CSP violation (t-047)", async ({ page }) => {
  728 |     const violations: string[] = [];
  729 |     page.on("console", (m) => {
  730 |       if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text());
  731 |     });
  732 |     page.on("pageerror", (e) => violations.push(`pageerror: ${e.message}`));
  733 |     await page.addInitScript(() => {
  734 |       document.addEventListener("securitypolicyviolation", (e) => console.error(`Content-Security-Policy violation: ${e.violatedDirective} ${e.blockedURI}`));
  735 |     });
  736 |     await openGraph(page, GRAPH_ID);
  737 |     await expect(canvas(page)).toHaveAttribute("data-layout-cache", "stored");
  738 |     await openGraph(page, GRAPH_ID);
  739 |     await expect(canvas(page)).toHaveAttribute("data-layout-cache", "hit");
  740 |     await expect(canvas(page)).toHaveAttribute("data-layout-runs", "0");
  741 |     await clickNode(page, synthetic.states[1].id);
  742 |     await page.getByRole("button", { name: "Fit" }).click();
  743 |     await page.keyboard.press("Escape");
  744 |     expect(violations).toEqual([]);
  745 |   });
  746 | });
  747 | 
  748 | // ---------- perf-graph-layout-cache (t-047): positions kept in the browser by the graph's hash ----------
  749 | // Spec: .pHive/epics/ui-quality-passes/specs/perf-graph-layout-cache.feature. Each test has a fresh
  750 | // browser context (an empty IndexedDB); a second visit in the same test reuses it on purpose.
  751 | 
  752 | test.describe("[t-047] the layout position cache", () => {
  753 |   const DB = "ariadne-graph-layout";
  754 |   const STORE = "positions";
  755 |   type Entry = { key: string; n: unknown; xy: unknown; at: number };
  756 | 
  757 |   /** Every stored entry, read in the page. */
  758 |   const entries = (page: Page): Promise<Entry[]> =>
  759 |     page.evaluate(
  760 |       ([db, store]) =>
  761 |         new Promise<Entry[]>((resolve, reject) => {
  762 |           const open = indexedDB.open(db);
  763 |           open.onerror = () => reject(open.error);
  764 |           open.onsuccess = () => {
  765 |             const d = open.result;
  766 |             if (!d.objectStoreNames.contains(store)) {
  767 |               d.close();
  768 |               return resolve([]);
  769 |             }
  770 |             const req = d.transaction(store, "readonly").objectStore(store).getAll();
  771 |             req.onsuccess = () => {
  772 |               d.close();
  773 |               resolve(req.result as Entry[]);
  774 |             };
  775 |             req.onerror = () => reject(req.error);
  776 |           };
```