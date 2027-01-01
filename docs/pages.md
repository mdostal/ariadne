# `ariadne pages`: contrast and motion on every page

`ariadne pages` measures every page of a repo's websites and apps in a real browser and saves one report. Use it before a big UI change merges, and every so often for a repo with a UI.

```
ariadne pages --config docs/ariadne/pages.json --out docs/ariadne/2026-12-31-pages
```

It writes `report.md` for people and `results.json` for tools. It exits 0 when no finding is open, 1 when one is, and 2 when the command or the config is wrong. The figures are measurements, not an Ariadne score.

## What it measures

Each page is loaded six times: at 390 and 1280 px, with full motion, and with reduced motion in light and in dark.

- **Contrast.** axe-core's WCAG 2 contrast rule, after scrolling the whole page. Where axe can't decide, because a picture or a gradient is behind the text, the text colour is compared with the pixels behind the letters.
- **Motion.** What moves on load, on scroll and after a click, the longest animation and transition, endless loops (also those a script makes), the layout shift, and what still moves with reduced motion.
- **The page itself.** Whether it loads, script errors, and sideways scrolling.

Pages are only read: any request except GET, HEAD and OPTIONS is stopped.

| Finding | When |
|---|---|
| `load` | the page did not load, twice |
| `page-error` | a script on the page threw an error |
| `overflow` | the page scrolls sideways |
| `contrast` | axe measured text below WCAG 2 AA |
| `contrast-pixels` | text over a picture or gradient is below WCAG 2 AA against the pixels behind it |
| `reduced-motion` | something still moves with reduced motion; fades and colour changes don't count |
| `reduced-loop` | an endless loop still runs with reduced motion |
| `reduced-smooth-scroll` | the page still scrolls smoothly with reduced motion |
| `layout-shift` | content jumps by more than 0.1 (Chrome's layout shift score) |

## The config

Keep it in the repo, so the next report covers the same pages. Every path starts at the repo's root.

```json
{
  "repo": "example",
  "sites": [
    { "name": "site", "static": "docs", "mount": "/example/", "themeKey": "example-theme" },
    {
      "name": "app",
      "url": "http://127.0.0.1:43900/",
      "servers": [{ "command": ["node", "docs/ariadne/tools/serve.mjs"], "env": { "PORT": "43900" } }],
      "pages": [
        "",
        "settings",
        { "path": "items/1", "name": "items/1 delete dialog", "click": ["button.delete"], "waitFor": "h1" }
      ]
    }
  ],
  "leftOut": [{ "page": "site/old/print.html", "why": "Only for printing." }],
  "reviewed": [{ "page": "app/settings", "kind": "layout-shift", "on": "page", "why": "The list grows after the person presses Load." }]
}
```

| Field | Meaning |
|---|---|
| `sites[].static` | a folder to serve. Every `.html` file in it is measured; `pages` only adds states, such as an open dialog |
| `sites[].mount` | the path the folder is published under |
| `sites[].url` | the address of an app, instead of `static`. `pages` then lists every page |
| `sites[].servers` | commands that start the app, with `cwd`, `env` and `readyUrl`. They are stopped afterwards |
| `sites[].themeKey` | the localStorage key that holds `light` or `dark`, when the app has its own switch |
| `sites[].storage` | other localStorage values; `{scheme}` becomes `light` or `dark` |
| `pages[].click` | what to click, in order, before measuring. A step that starts with `?` is skipped where the control isn't shown, such as `"?#menu"` for a menu button only phones have |
| `pages[].waitFor` | what must be visible before measuring |
| `leftOut` | pages that are not measured, each with the reason |
| `reviewed` | findings a person looked at and accepted, each with the reason. A `contrast` finding can't be accepted |

An app that needs a sign-in or sample data gets a small server script in the repo that makes the sample data and signs in. Never point the config at real data: the page texts are saved in the report.

## Options

| Option | Meaning |
|---|---|
| `--only <text>` | only pages whose name contains the text. The report says it is partial, so it doesn't count as the repo's report |
| `--widths 390,1280` | the widths |
| `--jobs 2` | pages measured at the same time, up to 4 |
| `--notes <file.md>` | text to put near the top of `report.md` |
| `--root <repo>` | the repo's folder, when it isn't the git checkout the config is in |

Set `ARIADNE_CHROMIUM` to use another Chromium than Playwright's own.
