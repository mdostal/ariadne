// The fixture app's route map, assembled from the page modules. test/fixtures/README.md is the
// catalogue: every route here is listed there with its planted feature and consuming story.
import { v1 } from './v1.ts';
import { v2App } from './v2-app.ts';
import { cookieGates as policyCookieGates, crossOriginRedirects, v2Policy, v2PolicyAssets, v2PolicyHeaders, v2PolicyRedirects, v2PolicyStreams, v2Probes } from './v2-policy.ts';
import { v2Epic2, v2Epic2Assets, crossOriginAssets } from './v2-epic2.ts';
import { depthPages } from './depth.ts';
import { questPages } from './v2-quest.ts';
import { atlasPages } from './v2-atlas.ts';
import { hangPages, hangRoutes as v2HangRoutes } from './v2-hang.ts';
import { contrastPages } from './v2-contrast.ts';
import { reloadPages } from './v2-reload.ts';
import { stuckPages } from './v2-stuck.ts';
import { qualityPages } from './v2-quality.ts';
import { motionAssets, motionPages } from './v2-motion.ts';

/** What a dynamic page may read: its own request URL and the second listener's base URL. */
export interface PageContext {
  url: URL;
  /** Base URL of the cross-origin listener, with a trailing slash. */
  crossOriginUrl: string;
  /** The UDP port the fixture counts packets on (fx.udpPackets): a WebTransport target. */
  udpPort: number;
  /** The build the app is on as the page is served (fx.appVersion): a page may differ from build to build (t-056). */
  appVersion: string | null;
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
 * A path answered with 302 and this Location, or with the given status and Location; `post`
 * overrides both for a non-GET request (a method-dependent redirect).
 */
export type RedirectRoutes = Record<string, string | { status: number; location: string; post?: { status: number; location: string } }>;

/**
 * A response generated as it is sent, never held in memory: `bytes` of zeros as an attachment
 * (as fast as the reader takes them), or an HTML page whose `parts` arrive one per `intervalMs`.
 */
export type StreamRoute =
  | { kind: 'attachment'; bytes: number }
  | { kind: 'html'; head: string; parts: number; intervalMs: number; tail: string };
export type StreamRoutes = Record<string, StreamRoute>;

/**
 * A route that answers its first `served` requests with `body` (an HTML page in the shared shell) and
 * holds later requests open without ever answering: a page that hangs on load (t-042). With
 * `answersFrom`, requests from that index on (0-based) are answered again: it hangs only in between.
 */
export type HangRoutes = Record<string, { served: number; answersFrom?: number; body: HtmlBody | null }>;

/** Extra response headers for an HTML route (header name, lower case, to value). */
export type PageHeaders = Record<string, Record<string, string>>;

/** An HTML route that redirects when the request carries `cookie`, and otherwise sets it. */
export type CookieGates = Record<string, { cookie: string; location: string }>;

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

export const htmlRoutes: HtmlRoutes = joinRoutes<HtmlBody>(v1, v2App, v2Policy, v2Probes, v2Epic2, depthPages, questPages, atlasPages, hangPages, contrastPages, reloadPages, stuckPages, qualityPages, motionPages);
/** Extra response headers per HTML route. */
export const pageHeaders: PageHeaders = v2PolicyHeaders;
export const assetRoutes: AssetRoutes = joinRoutes<Asset>(v2PolicyAssets, v2Epic2Assets, motionAssets);
export const redirectRoutes: RedirectRoutes = v2PolicyRedirects;
export const cookieGates: CookieGates = policyCookieGates;
export const streamRoutes: StreamRoutes = v2PolicyStreams;
export const hangRoutes: HangRoutes = v2HangRoutes;
/** Served only by the second listener; the Location is the path on the app origin, made absolute. */
export const crossOriginRedirectRoutes: RedirectRoutes = crossOriginRedirects;
/** Served only by the second (cross-origin) listener. */
export const crossOriginAssetRoutes: AssetRoutes = crossOriginAssets;

for (const route of Object.keys(pageHeaders)) {
  if (!(route in htmlRoutes)) throw new Error(`fixture headers for ${route}, which is not a page`);
}
for (const route of Object.keys(assetRoutes)) {
  if (route in htmlRoutes) throw new Error(`fixture route ${route} is both a page and an asset`);
}
for (const route of [...Object.keys(redirectRoutes), ...Object.keys(streamRoutes), ...Object.keys(hangRoutes)]) {
  if (route in htmlRoutes || route in assetRoutes) throw new Error(`fixture route ${route} is both a redirect, stream or hang route and a page or asset`);
}
