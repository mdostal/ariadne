// Mask selector syntax check, shared by config validation and the screenshot code.
//
// Pure: no imports at all. src/config.ts depends on it, and src/read (bundled by the UI server)
// depends on src/config.ts, so nothing here may reach Playwright or node:sqlite.

/**
 * Why `selector` may not be used as a mask, or null when it has no Playwright selector syntax.
 *
 * Playwright reads more than CSS in a selector string: `a >> b` chains two selectors, `text=…`,
 * `xpath=…`, `css=…` and `internal:…=` pick an engine, a leading `//` or `..` is XPath and a
 * leading quote is a text match. A mask selector with any of these would be read as something
 * other than the CSS it was written as, so it is refused. The browser's own CSS parser then has
 * the last word (see captureState in src/crawl/screenshot.ts).
 */
export function notPlainCss(selector: string): string | null {
  if (typeof selector !== 'string' || !selector.trim()) return 'it is empty';
  if (selector.includes('>>')) return 'it contains ">>" (a Playwright selector chain)';
  if (/^\s*[a-zA-Z_0-9+:*-]+\s*=/.test(selector)) return 'it starts with a selector engine prefix';
  if (/^\s*(\(*\/\/|\.\.)/.test(selector)) return 'it is XPath';
  if (/^\s*["']/.test(selector)) return 'it starts with a quote (a text selector)';
  return null;
}
