# Third-party notices

Ariadne includes or serves material from the projects below. Each entry says what is used, under which
licence and where. npm packages are used unmodified, as published, and pinned exactly in the named
`package.json`; packages used only to build and test are not listed.

## Cogulator

- Project: Cogulator: A Cognitive Calculator, <https://github.com/Cogulator/Cogulator>
- Copyright 2014 The MITRE Corporation
- Licence: Apache License, Version 2.0,
  <https://github.com/Cogulator/Cogulator/blob/e1fd3ff4b0ebb69ec2e3bcaa3f93322caab101b0/LICENSE>
  (<http://www.apache.org/licenses/LICENSE-2.0>)
- Commit: `e1fd3ff4b0ebb69ec2e3bcaa3f93322caab101b0`. Upstream has no NOTICE file at that commit.

**What Ariadne uses.** `src/measure/engines/cogulator-operators.ts` holds the resource, name and
time in milliseconds of eleven operators (Look, Think, Cognitive_processor, Click, Hands, Point,
Swipe, Tap, Touch, Type, Wait) copied unchanged from
`packages/modeling-engine/src/default-operators.js`, together with one rule of Cogulator's processor
(Type and Tap are timed per character of their label). The engine that adds them up,
`src/measure/engines/cogulator.ts`, is Ariadne's own code. No Cogulator code is included or run.

Upstream's notice, from its `LICENSE` file:

> This is the copyright work of The MITRE Corporation, and was produced for the U. S. Government
> under Contract Number DTFAWA-10-C-00080.
>
> Copyright 2014 The MITRE Corporation
>
> Approved for Public Release; Distribution Unlimited. 14-0584
>
> Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except
> in compliance with the License. You may obtain a copy of the License at
> http://www.apache.org/licenses/LICENSE-2.0
>
> Unless required by applicable law or agreed to in writing, software distributed under the License
> is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
> or implied. See the License for the specific language governing permissions and limitations under
> the License.

## cytoscape

- **Version:** 3.35.0 (`ui/package.json`)
- **Licence:** MIT. Copyright (c) 2016-2026, The Cytoscape Consortium. The licence text ships in the
  package (`node_modules/cytoscape/LICENSE`).
- **URL:** https://js.cytoscape.org (source: https://github.com/cytoscape/cytoscape.js)
- **Use:** draws the App graph view (`/graph/<snapshot-id>`); bundled into the UI's standalone build
  and served from `/_next/static`.
- **Also:** version 3.35.0 in the root `package.json`, for the static chart site (`ariadne chart`,
  PANT-1389). The site builder copies `dist/cytoscape.min.js` and the package's `LICENSE` (as
  `vendor/cytoscape.LICENSE.txt`) into every site it writes, so a published site carries both.

## elkjs

- **Version:** 0.12.1 (`ui/package.json`)
- **Licence:** EPL-2.0 OR GPL-3.0-or-later (Eclipse Layout Kernel, Kiel University and others).
  It is used unmodified from npm: `elk-api.js` on the page and
  `elk-worker.min.js` in a Web Worker. Its source is available at the URL below.
- **URL:** https://github.com/kieler/elkjs (licence: https://www.eclipse.org/legal/epl-2.0/)
- **Use:** lays out the App graph view in a Web Worker; bundled into the UI's standalone build and
  served from `/_next/static`.
- **Also:** version 0.10.2 in the root `package.json` (EPL-2.0), for the static chart site
  (`ariadne chart`, PANT-1389): it lays the chart out at build time in Node, and the site builder
  copies `lib/elk-api.js`, `lib/elk-worker.min.js`, `lib/elk.bundled.js` and the package's
  `LICENSE.md` (as `vendor/elkjs.LICENSE.md`) into every site it writes. All are unmodified; the
  source is at the URL above.

## driver.js

- **Version:** 1.14.0 (root `package.json`)
- **Licence:** MIT. Copyright (c) Kamran Ahmed. The licence text ships in the package
  (`node_modules/driver.js/license`).
- **URL:** https://driverjs.com (source: https://github.com/nilbuild/driver.js)
- **Use:** highlights the next control for the guide client (`ariadne guide serve`, PANT-1391). The
  guide server serves the package's `driver.js.iife.js` and `driver.css` unmodified at `/driver.js`
  and `/driver.css`. Nothing of it is copied into this repository.

## axe-core and @axe-core/playwright

- **Version:** @axe-core/playwright 4.14.0 (root `package.json`), which brings axe-core 4.14.1
  (pinned in `package-lock.json`)
- **Licence:** MPL-2.0. Copyright (c) Deque Systems, Inc. The licence texts ship in the packages
  (`node_modules/axe-core/LICENSE`, with `LICENSE-3RD-PARTY.txt`, and
  `node_modules/@axe-core/playwright/LICENSE`).
- **URL:** https://www.deque.com/axe/ (source: https://github.com/dequelabs/axe-core and
  https://github.com/dequelabs/axe-core-npm)
- **Use:** the contrast pass (`src/contrast.ts`, PANT-1388) injects axe-core, unmodified, into the
  page it audits and reads the `color-contrast` results. Nothing of it is copied into this
  repository or into any file Ariadne writes. The page is the probe browser's
  (`src/crawl/probe-browser.ts`), inside the crawl safety layers.

## colorjs.io

- **Version:** 0.7.1 (root `package.json`)
- **Licence:** MIT. Copyright (c) 2021 Lea Verou, Chris Lilley. The licence text ships in the
  package (`node_modules/colorjs.io/LICENSE`).
- **URL:** https://colorjs.io (source: https://github.com/color-js/color.js)
- **Use:** computes the APCA Lc of a failing element's colours in the contrast pass
  (`src/contrast.ts`), in Node only. Nothing of it is served or copied.

## odiff-bin

- **Version:** 4.5.1 (root `package.json`)
- **Licence:** MIT. Copyright (c) 2021 Dmitriy Kovalenko. The published package carries no licence
  file; the text is upstream's `LICENSE`
  (<https://github.com/dmtrKovalenko/odiff/blob/main/LICENSE>), reproduced below.
- **URL:** https://github.com/dmtrKovalenko/odiff
- **Use:** `ariadne diff` runs its prebuilt binary through the package's Node API to count changed
  pixels between the two runs' own screenshots of a matched screen and to write the diff image
  (`src/diff-pixels.ts`, PANT-3584). Nothing from it is bundled into the UI or a chart site.

> MIT License
>
> Copyright (c) 2021 Dmitriy Kovalenko
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute,
> sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
> NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
> OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
> CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Vercel Web Interface Guidelines

- Project: Web Interface Guidelines, <https://github.com/vercel-labs/web-interface-guidelines>
- Copyright (c) 2025 Vercel Labs
- Licence: MIT,
  <https://github.com/vercel-labs/web-interface-guidelines/blob/434b7f91364665f2f733b310ec54809bf8f37937/LICENSE>
- Commit: `434b7f91364665f2f733b310ec54809bf8f37937`

**What Ariadne uses.** The beta motion check `motion-transition-all` (docs/graph-schema.md, Q5) is
built on one guideline from the README's Animations section, quoted in its docs and evidence text:
"Never `transition: all`." The check itself is Ariadne's own code; no Vercel code is included or run.

Upstream's licence:

> MIT License
>
> Copyright (c) 2025 Vercel Labs
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute,
> sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
> NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
> OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## dostal-tools motion catalogue

- Project: dostal-tools, <https://github.com/mdostal/dostal-tools>
- Copyright (c) 2026 Mathew Dostal
- Licence: MIT,
  <https://github.com/mdostal/dostal-tools/blob/f394dc9760dd8b1c6d5a2bbcb40905fbf4a4b76d/LICENSE>
- Tag: `motion-catalogue-v1`; commit: `f394dc9760dd8b1c6d5a2bbcb40905fbf4a4b76d` (`configs/motion-catalogue.json`)
- Files: `motion-kit/catalogue/dist/catalogue.json` and `motion-kit/budget.json`

**What Ariadne uses.** Both files are copied unchanged, byte for byte, into
`test/fixtures/motion-catalogue/` (`catalogue.json` and `budget.json`). They are test data only:
`test/motion-catalogue.test.ts` reads them with the strict reader in `src/motion/catalogue.ts` and checks
that `budget.json` holds the limits of Ariadne's own UI motion guard (`motionBudget` in
`test/ui-motion-guard.test.ts`) and that each option's budget label agrees with that guard (D24).
`scripts/motion-catalogue.sh` fetches the same commit into `<ARIADNE_HOME>/deps/motion-catalogue/` for the
byte-for-byte check.

**What a motion patch carries.** `ariadne motion apply` (beta) writes a patch for a person to apply to their own
site. Its `motion.css` and `motion.js` carry MIT catalogue code from that commit (each picked option's `use.css`
and `use.js`, and `motion-kit.js` when a pick imports it) with the licence header above, tag and commit. Ariadne
itself runs none of it: it reads the files as text, and only the person's site (or `ariadne motion apply --check`
loading that site in a browser) runs them. No other dostal-tools code is included.

Upstream's licence:

> MIT License
>
> Copyright (c) 2026 Mathew Dostal
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute,
> sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
> NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
> OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Jost, Source Sans 3 and Source Code Pro (fonts)

- **Version:** @fontsource-variable/jost 5.3.1, @fontsource-variable/source-sans-3 5.3.2 and
  @fontsource-variable/source-code-pro 5.3.2 (`ui/package.json`)
- **Licence:** SIL Open Font License 1.1, with the copyright lines each package states. The licence
  texts, as each package ships them, are in `licenses/fonts/` (`jost-OFL.txt`, `source-sans-3-OFL.txt`,
  `source-code-pro-OFL.txt`).
- **URL:** https://fontsource.org (sources: https://github.com/indestructible-type/Jost,
  https://github.com/adobe-fonts/source-sans, https://github.com/adobe-fonts/source-code-pro)
- **Use:** the brand faces of the UI (display, body and mono; `.pHive/brand/brand-system.yaml`).
  `ui/app/layout.tsx` imports each package's variable-weight stylesheet; the build copies the WOFF2
  files unmodified into `/_next/static/media`, so they are served from the UI itself (its CSP allows
  `font-src 'self'` only).
