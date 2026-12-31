# Motion catalogue fixtures (D24, story motion-catalogue-pin)

`catalogue.json` and `budget.json` are copied byte for byte from the public dostal-tools repo
(<https://github.com/mdostal/dostal-tools>, MIT, Copyright (c) 2026 Mathew Dostal), tag
`motion-catalogue-v1`, commit `f394dc9760dd8b1c6d5a2bbcb40905fbf4a4b76d`, the pin in
`configs/motion-catalogue.json`:

| File | Upstream path | Bytes | sha256 |
|---|---|---|---|
| `catalogue.json` | `motion-kit/catalogue/dist/catalogue.json` | 860955 | `bb0b8d214cfa48397ee632d2690d376cbd83433cbf520bbe54e247e5bfa63258` |
| `budget.json` | `motion-kit/budget.json` | 2039 | `ee33ee5d46b5a006e34b4da12e59e32cd119e7ad57c66705d10818fc0ef8c09d` |

Never edit them by hand: a wrong option label is reported upstream, not fixed here. To bump the pin, change
`tag` and `commit` in `configs/motion-catalogue.json`, run `scripts/env.sh scripts/motion-catalogue.sh`, and copy
the two files from the folder it prints. `test/motion-catalogue.test.ts` checks the bytes against that folder when
it is present. The notice is in `THIRD_PARTY_NOTICES.md` ("dostal-tools motion catalogue").

## The synthetic dist fixture (story motion-offer-page)

`dist/` and `LICENSE` are **not** copied from dostal-tools: they are a small synthetic stand-in for the pinned
checkout's `motion-kit/catalogue/dist/` folder and its `LICENSE`, written for Ariadne's tests of the demo host
(`src/motion/demo-host.ts`) and the offer page. `dist/catalogue.html` follows the pinned page's structure (one
`<article class="cat-option" data-option="<id>">` per option with a `.cat-stage[data-cat-stage]`, a hidden
`data-cat-play` button, the `?only=` classic script and the setup module that sets `window.catalogue`) with four
options whose ids are in `catalogue.json`: `kit-bounce` (hover rule inside `@media (hover: hover)`, an `autofocus`
attribute, a `whenVisible` autoplay), `kit-press` (press only), `new-rows-undo-strip` (has `play()`) and
`new-rows-hover-edge` (a `:focus-within::before` rule). `test/helpers/motion-catalogue-home.ts`
(`seedPinnedCatalogue`) copies it, with `catalogue.json` and `budget.json`, into a test
`ARIADNE_HOME/deps/motion-catalogue/<pin commit>/`.
