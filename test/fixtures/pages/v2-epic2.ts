// Pages for viewport detection (a 900 px breakpoint from a same-origin and a cross-origin sheet) and
// for Epic 2 (low contrast, small tap targets, a11y issues, an inconsistent-styles page with a
// consistent twin). None is linked from the hub: tests start at the page they need.
import type { AssetRoutes, HtmlRoutes } from './index.ts';

/** The same 900 px rule in both sheets; only where the sheet comes from differs. */
const breakpointCss = `.layout { display: block; }
.side { display: none; }
.menu-toggle { display: inline-block; }
@media (min-width: 900px) {
  .layout { display: flex; gap: 24px; }
  .side { display: block; width: 220px; }
  .menu-toggle { display: none; }
}
`;

function responsive(sheetHref: string, title: string): string {
  return `<link rel="stylesheet" href="${sheetHref}">
    <main><h1>${title}</h1>
    <div class="layout">
      <nav class="side" aria-label="Sections"><a href="/v2/">Hub</a> <a href="/v2/help">Help</a></nav>
      <div class="content"><button type="button" class="menu-toggle" aria-label="Sections menu">Menu</button><p>Below 900 px the side nav hides and a menu button shows.</p></div>
    </div></main>`;
}

// Shared structure for the style twins: identical markup, only the styling differs.
function styleTwin(title: string, s: { h1: string; h2: string; p: string[]; btn: string[]; link: string[] }): string {
  return `<main><h1 style="${s.h1}">${title}</h1>
    <h2 style="${s.h2}">Plans</h2>
    <p style="${s.p[0]}">Pick the plan that fits your team.</p>
    <p style="${s.p[1]}">Every plan includes reports and exports.</p>
    <div><button type="button" style="${s.btn[0]}">Preview</button> <button type="button" style="${s.btn[1]}">Duplicate</button> <button type="button" style="${s.btn[2]}">Export</button></div>
    <p><a href="/v2/help" style="${s.link[0]}">Read the guide</a> <a href="/v2/" style="${s.link[1]}">Back to hub</a></p></main>`;
}

const cleanBtn = 'font:500 14px/20px Arial,sans-serif;padding:8px 16px;border-radius:6px;border:1px solid #1f4fd8;background:#1f4fd8;color:#fff';
const cleanText = 'font:400 16px/24px Arial,sans-serif;color:#222';
const cleanLink = 'font:400 16px/24px Arial,sans-serif;color:#1f4fd8';

export const v2Epic2: HtmlRoutes = {
  '/v2/responsive': responsive('/v2/static/responsive.css', 'Responsive layout'),
  '/v2/responsive-xo': ({ crossOriginUrl }) => responsive(`${crossOriginUrl}x/breakpoints.css`, 'Responsive layout (cross-origin sheet)'),

  // One planted issue per block. The tap targets are 16x16 px, 4 px apart.
  '/v2/a11y': `<main><h1>Accessibility issues</h1>
    <img id="no-alt" src="/v2/static/logo.svg" width="48" height="48">
    <p><input id="unlabeled" name="unlabeled"></p>
    <p><button type="button" id="icon-only"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/></svg></button></p>
    <div id="low-contrast" style="color:#999;background:#aaa;padding:16px;font-size:16px">Low contrast text on a grey block.</div>
    <div id="tap-targets" style="display:flex;gap:4px;margin-top:16px">
      <button type="button" aria-label="Zoom in" style="box-sizing:border-box;width:16px;height:16px;padding:0;border:0;margin:0;font-size:10px;line-height:16px">+</button>
      <button type="button" aria-label="Zoom out" style="box-sizing:border-box;width:16px;height:16px;padding:0;border:0;margin:0;font-size:10px;line-height:16px">-</button>
      <button type="button" aria-label="Reset zoom" style="box-sizing:border-box;width:16px;height:16px;padding:0;border:0;margin:0;font-size:10px;line-height:16px">0</button>
    </div></main>`,

  // Many fonts, sizes, colours, radii and paddings for the same roles.
  '/v2/styles-messy': styleTwin('Messy styles', {
    h1: 'font:700 31px Georgia,serif;color:#c00',
    h2: 'font:400 17px Courier New,monospace;color:#0a0',
    p: ['font:400 13px Verdana,sans-serif;color:#333', 'font:italic 400 19px Times New Roman,serif;color:#556'],
    btn: [
      'font:700 12px Verdana,sans-serif;padding:2px 5px;border-radius:0;border:2px solid #000;background:#ff0;color:#000',
      'font:400 18px Georgia,serif;padding:12px 30px;border-radius:20px;border:0;background:#0a0;color:#fff',
      'font:500 15px Courier New,monospace;padding:6px 9px;border-radius:3px;border:1px dashed #c0c;background:#fff;color:#c0c',
    ],
    link: ['font:400 14px Arial,sans-serif;color:#00f;text-decoration:underline', 'font:700 20px Georgia,serif;color:#f60;text-decoration:none'],
  }),
  // The same markup with one font, a small type scale, one accent colour and one button style.
  '/v2/styles-clean': styleTwin('Clean styles', {
    h1: 'font:700 32px/40px Arial,sans-serif;color:#222',
    h2: 'font:700 24px/32px Arial,sans-serif;color:#222',
    p: [cleanText, cleanText],
    btn: [cleanBtn, cleanBtn, cleanBtn],
    link: [cleanLink, cleanLink],
  }),
};

export const v2Epic2Assets: AssetRoutes = {
  '/v2/static/responsive.css': { type: 'text/css', body: breakpointCss },
  '/v2/static/logo.svg': {
    type: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="#1f4fd8"/></svg>`,
  },
};

/** Served only by the cross-origin listener (no CORS headers, so its cssRules are unreadable). */
export const crossOriginAssets: AssetRoutes = {
  '/x/breakpoints.css': { type: 'text/css', body: breakpointCss },
};
