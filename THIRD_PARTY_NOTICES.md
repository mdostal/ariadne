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

## elkjs

- **Version:** 0.12.1 (`ui/package.json`)
- **Licence:** EPL-2.0 OR GPL-3.0-or-later (Eclipse Layout Kernel, Kiel University and others).
  It is used unmodified from npm: `elk-api.js` on the page and
  `elk-worker.min.js` in a Web Worker. Its source is available at the URL below.
- **URL:** https://github.com/kieler/elkjs (licence: https://www.eclipse.org/legal/epl-2.0/)
- **Use:** lays out the App graph view in a Web Worker; bundled into the UI's standalone build and
  served from `/_next/static`.
