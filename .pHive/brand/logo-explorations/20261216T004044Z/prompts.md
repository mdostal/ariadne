# Prompts — 20261216T004044Z

Engine: Gemini `gemini-3-pro-image` via scratch script (the openai-image MCP server could not start). 4 variants per direction, each appended "Variation k of 4: explore a distinctly different take within this direction."

## direction-1 — Labyrinth + thread

```
Design a logo mark for a software product. Brand brief:
Ariadne is an open-source tool that walks every screen of a web app, maps it, and scores how complex each screen is, so teams can declutter their UI. Personality: "Ariadne walks the whole labyrinth before you do, then hands you one thread: a calm, exact guide that shows what it measured, how it measured it, and the shortest way through." Tone: calm, exact, candid, quietly mythic. Part of a family of developer tools with a flat paper-and-ink look.
Colours: rose madder #932c66 (the thread, the accent), ink #1e2225, paper #eaecec, verdigris #3c665f as an optional secondary.

Concept direction: A square labyrinth reduced to two bold concentric turns in ink, with one unbroken rose-madder line entering at the outer gap and ending in a solid dot at the centre, flat two-colour geometry with a uniform heavy stroke that stays legible as a 16px favicon.

Requirements: a single simple, original, scalable mark (symbol, optionally with the wordmark "Ariadne" beside or below it), flat vector style, solid colours from the brief, no gradients or photographic texture, no mockups, no extra text, no taglines, centred on a plain off-white background, generous margin, must stay legible at 16px favicon size. Do not imitate any existing company's logo.

model: gemini-3-pro-image
variants: 4
```

## direction-2 — Clew (ball of thread)

```
Design a logo mark for a software product. Brand brief:
Ariadne is an open-source tool that walks every screen of a web app, maps it, and scores how complex each screen is, so teams can declutter their UI. Personality: "Ariadne walks the whole labyrinth before you do, then hands you one thread: a calm, exact guide that shows what it measured, how it measured it, and the shortest way through." Tone: calm, exact, candid, quietly mythic. Part of a family of developer tools with a flat paper-and-ink look.
Colours: rose madder #932c66 (the thread, the accent), ink #1e2225, paper #eaecec, verdigris #3c665f as an optional secondary.

Concept direction: A clew, a ball of thread, drawn as a solid rose-madder circle crossed by two bold ink arcs, with a single loose thread end leaving it and stopping at a small round node, flat and symmetrical with no fine detail so it reads at 16px.

Requirements: a single simple, original, scalable mark (symbol, optionally with the wordmark "Ariadne" beside or below it), flat vector style, solid colours from the brief, no gradients or photographic texture, no mockups, no extra text, no taglines, centred on a plain off-white background, generous margin, must stay legible at 16px favicon size. Do not imitate any existing company's logo.

model: gemini-3-pro-image
variants: 4
```

## direction-3 — A monogram + thread

```
Design a logo mark for a software product. Brand brief:
Ariadne is an open-source tool that walks every screen of a web app, maps it, and scores how complex each screen is, so teams can declutter their UI. Personality: "Ariadne walks the whole labyrinth before you do, then hands you one thread: a calm, exact guide that shows what it measured, how it measured it, and the shortest way through." Tone: calm, exact, candid, quietly mythic. Part of a family of developer tools with a flat paper-and-ink look.
Colours: rose madder #932c66 (the thread, the accent), ink #1e2225, paper #eaecec, verdigris #3c665f as an optional secondary.

Concept direction: A geometric capital A monogram in heavy ink strokes on a square grid whose crossbar is a rose-madder thread that loops once through the letter and ends in a node dot, flat, no gradients and no text, holding its shape at 16px.

Requirements: a single simple, original, scalable mark (symbol, optionally with the wordmark "Ariadne" beside or below it), flat vector style, solid colours from the brief, no gradients or photographic texture, no mockups, no extra text, no taglines, centred on a plain off-white background, generous margin, must stay legible at 16px favicon size. Do not imitate any existing company's logo.

model: gemini-3-pro-image
variants: 4
```


## Refined on 20261216 — direction-1 candidate-1 (later not chosen)

Three `gemini-3-pro-image` edits of `direction-1/1.png` with the instruction in `edits/edit-instruction.txt`.
Also four built SVG mazes (`edits/built-mazes/`, generator `make-maze.py`): perfect mazes whose only route
traces a stepped A, the crossbar a dead-end spur ending at a "knowledge" node.

## Final — direction-3 candidate-0

Redrawn by hand as vector in `../../logo/` (generator `logo/source/build-mark.py`; wordmark is Jost
SemiBold outlined to paths, OFL). No further image-model calls.

## Reproduce

`source/gen-logos.mjs` (first round, from `source/brief.txt` + `source/dirs.txt`) and `source/edit-logo.mjs`
(the 1.1 edits) call the Gemini image API. The key comes only from the environment, e.g.
`portunus resolve --exec env 'GEMINI_API_KEY={{secret:<name>}}' node source/gen-logos.mjs source/brief.txt 3 out 4`.
