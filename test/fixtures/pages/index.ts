// The fixture app's route map, assembled from the page modules. test/fixtures/README.md is the
// catalogue: every route here is listed there with its planted feature and consuming story.
import { v1 } from './v1.ts';
import { v2App } from './v2-app.ts';
import { v2Policy, v2PolicyAssets } from './v2-policy.ts';
import { v2Epic2, v2Epic2Assets, crossOriginAssets } from './v2-epic2.ts';

/** What a dynamic page may read: its own request URL and the second listener's base URL. */
export interface PageContext {
  url: URL;
  /** Base URL of the cross-origin listener, with a trailing slash. */
  crossOriginUrl: string;
}

/** An HTML body (the server wraps it in the shared document shell), static or built per request. */
export type HtmlBody = string | ((ctx: PageContext) => string);
export type HtmlRoutes = Record<string, HtmlBody>;

/** A non-HTML file served as is. */
export interface Asset {
  type: string;
  body: string;
}
export type AssetRoutes = Record<string, Asset>;

/**
 * The pinned standard robots.txt. The Ariadne-crawler group is the one the crawler must pick (its
 * user agent carries the default userAgentSuffix, whose first token is "Ariadne-crawler"); a broken
 * group match falls through to '*', which blocks everything. It exercises a path Disallow, a longer
 * Allow that overrides it, and a path+query rule.
 */
export const ROBOTS_STANDARD = [
  'User-agent: Ariadne-crawler',
  'Disallow: /private/',
  'Allow: /private/public-note',
  'Disallow: /*?draft=',
  '',
  'User-agent: *',
  'Disallow: /',
  '',
].join('\n');

function joinRoutes<T>(...maps: Record<string, T>[]): Record<string, T> {
  const out: Record<string, T> = {};
  for (const m of maps) {
    for (const [route, v] of Object.entries(m)) {
      if (route in out) throw new Error(`fixture route ${route} is defined twice`);
      out[route] = v;
    }
  }
  return out;
}

export const htmlRoutes: HtmlRoutes = joinRoutes<HtmlBody>(v1, v2App, v2Policy, v2Epic2);
export const assetRoutes: AssetRoutes = joinRoutes<Asset>(v2PolicyAssets, v2Epic2Assets);
/** Served only by the second (cross-origin) listener. */
export const crossOriginAssetRoutes: AssetRoutes = crossOriginAssets;

for (const route of Object.keys(assetRoutes)) {
  if (route in htmlRoutes) throw new Error(`fixture route ${route} is both a page and an asset`);
}
