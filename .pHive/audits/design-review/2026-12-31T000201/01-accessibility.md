## Work Report: design-review step 1 (accessibility-critique), motion-offer-page, artifact_target design

Reviewer: accessibility-specialist (Hive design-review, step 1). Date: 2026-12-31.
Worktree: `/pantheon/code/worktrees/ariadne/motion-offer-page` (read only, except this file).

**Verdict: `needs_revision`**

The design is sound underneath. It has a correct heading and landmark outline, real `fieldset`/`legend` groups, an `aria-live` status line, errors tied by `aria-describedby`, status that never relies on colour alone, forced-colours additions, 44 px targets with the coarse-pointer rule, 16 px field text, jump links that move focus to headings, and no smooth scroll. Every contrast number in the brief reproduces exactly. No redesign is needed. One blocking gap and six significant gaps must go into the brief before `implement` starts.

### What was read

- `.pHive/design/motion-offer-page/brief.md`, `wireframe.txt`, `wireframes.html` (markup and CSS), `v1-views/01-desktop-light.png`, `03-mobile-light.png`, `04-mobile-dark.png`, `05-states.png`
- `.pHive/brand/tokens.json` and `tokens.css`. Contrast was recomputed independently with the WCAG 2.x relative-luminance formula.
- The floor: `.pHive/design/ariadne-ui-g1/brief.md` rule (i), and `mobile-addendum.md` 1.1 to 1.15
- The story: `.pHive/epics/motion-grading/stories/motion-offer-page.yaml`
- `.pHive/epics/motion-grading/docs/design-discussion.md` 3.5 (the autoplay rule, which bears on the demos)

---

## Findings

### Blocking

**B1. Rating chips have no visible keyboard focus (WCAG 2.4.7, G1 rule (i) "focus is always visible").**
`wireframes.html` CSS lines 133-138 (`.mo-chip input{position:absolute;opacity:0;inset:0}` and `.mo-chip span{...}`), and `brief.md` §8 "Focus order": "Focus is the 2 px brass ring everywhere (globals)".
The global ring draws on the focused element, which is the input, and the input has `opacity:0`. Nothing draws focus on the visible `span`. A keyboard user who tabs into any of the 14+ rating groups, or arrows between 1 and 5, sees no focus indicator. The only change they see is the chosen fill moving, because arrows also select. The brief's forced-colours line covers `:checked + span` but not focus.
*Fix (spec it in §4 and §8):* `.mo-chip input:focus-visible + span { outline: 2px solid var(--focus-ring-color); outline-offset: 2px; }`. Add the same rule to the forced-colours block with `outline-color: Highlight`. The ring sits in the 4 px gap on `--paper-raised`, which passes (3.55:1 light, 6.53:1 dark). It must never sit directly on the chosen chip's fill: brass on `--btn-solid-bg` is 1.94:1 light and 1.07:1 dark, which fails. Keep the 2 px offset.

### Significant

**S1. The per-kind "Pick" radio group is split across ten cards, so Tab skips every visible "Pick this" control but one (WCAG 2.4.3 focus order, 1.3.1, and APG radio-group pattern).**
`brief.md` §5 "Pick" (one native radio group, `name="pick-<kind>"`, spanning every card plus "No pick for this kind" in the footer), §8 "Groups" and "Focus order" item 3 ("per card … the rating radios and Pick").
A native radio group has one Tab stop, at its checked radio (or its first radio when none is checked). In practice:
- If card 1 is picked, tabbing through cards 2 to 10 never lands on their "Pick this", even though on mobile each one is drawn as a full-width 44 px button (`03-mobile-light.png`). §8's focus order does not match what browsers do.
- The only way to reach another card's Pick is the arrow keys. Each arrow press moves focus across a whole card and also changes the pick. That re-targets "Make it my default", which applies to "the kind's current pick", and the out-of-budget notice appears and disappears in the footer as you go.
- The group has no `legend`, so "No pick for this kind" is announced with no kind name. The page has three of them.
*Fix (design-level, for the ui-designer to decide):* make each card's control a `<button type="button" aria-pressed>` ("Pick Tint and press" / "Picked"), with one pressed button per kind kept by script. Make "No pick for <kind>" a button as well, with `aria-pressed` true when nothing is picked. Each one is then a Tab stop where the eye expects it. If radios are kept, §8 must state the real focus order. Each radio then needs `aria-describedby` pointing to its card's budget badge, and the footer radio needs the kind name in its hidden text.

**S2. The demos inside the frame need their own accessibility contract, and the axe floor reaches them (WCAG conformance requirement 5 "full pages", 2.1.2, 2.4.3, 2.4.7, 3.1.1, 2.2.2, plus G1 rule (i) "zero axe violations").**
`brief.md` §5 "Iframe", §7 "The demo stage stays a neutral stage", §8 "Iframe", and Answers 2 and 3. The story AC1 says "live demos in the sandboxed frame".
The frame label is good: `title="Neutral demo: <option> (<kind>)"` is unique per card, and the frame sits under a visible "Neutral demo" caption. But the frame's content is part of this page for conformance. Playwright's axe builder also scans frames, including cross-origin ones (it reaches them through the browser protocol, not same-origin script), so the catalogue page is inside the "zero axe violations" gate. The brief says nothing about what the catalogue page must do. Specify it, and verify it on the pinned tag (open question 2 already touches this):
- **Getting in and out by keyboard.** `sandbox="allow-scripts"` without `allow-same-origin` does not block focus. Tab enters the frame in DOM order and Tab out of its last control returns to the next control in the parent (the "On this site" link). That holds only if the catalogue page has no `autofocus`, does not call `focus()` on load, and has no keydown handler that swallows Tab or Escape. Write those three rules down and add a Playwright check (Tab in, then Tab out reaches the thumbnail link) to the test step.
- **Focus visible inside the frame.** The parent cannot style the frame's inside. Require a visible focus ring on the catalogue's Play button and on any focusable demo element. Also give the frame edge an outline when focus is inside (`.mo-demo:focus-within` / `iframe:focus`). Verify that this matches in Chromium and Firefox, so the user can see which card's demo holds focus.
- **Names and language.** The catalogue page needs `<html lang>` and a `<title>`. Play needs an accessible name, and "Play Tint and press" is better than a bare "Play". If the demo's "Start" button is focusable, it needs to be reachable so hover and focus motion can be seen by keyboard, but nothing should depend on activating it.
- **Contrast in both stages.** The catalogue's light stage and its `[data-cat-theme='dark']` stage need ≥ 4.5:1 text and ≥ 3:1 control boundaries and focus. This is not covered by tokens.json, because the catalogue has its own palette.
- If the team decides the frame is out of scope for the axe gate, that needs a named exception in the test, like the motion-guard exception. It must never be a silent `exclude`.

**S3. Looping or autoplaying demos are not ruled out (WCAG 2.2.2 Pause, Stop, Hide, Level A).**
`brief.md` §5 "Iframe", §9 last paragraph ("The demos are not chrome: they move only inside the sandboxed frame"), and Answer 2 ("has its own Play button").
The brief says each demo has Play/Replay. It never says a demo does not start on its own, or that it stops within 5 s. The catalogue includes kinds whose options loop ("Loading and progress", "Scroll reveals", page-change entrances; design-discussion 3.5 lists "loop without pause"). With `loading="lazy"`, frames start as they scroll into view, so ten could move at once in one kind. The project's own `motion-autoplay` rule calls this a WCAG 2.2.2 failure.
*Fix:* state in §5 that a demo never plays on load: it rests in its start (or end) state until Play is pressed. A demo that loops after Play must show a Pause/Stop control inside the frame (a button with a /pause|stop/ name or `aria-pressed`). Add it to the catalogue contract in S2.

**S4. "Show demos without motion" cannot do what §5 promises when the OS asks for reduced motion, so its pressed state can be wrong (WCAG 4.1.2 name/role/value state accuracy, 3.2.4 consistency).**
`brief.md` §5 "Show demos without motion" ("A person may un-press it to watch a demo play once"), against "Answers" 2 (the catalogue honours `<html data-motion="reduce">` **and** `prefers-reduced-motion`).
The frame inherits the OS media query. With the OS set to reduce, un-pressing the toggle removes `data-motion="reduce"`, but the catalogue's `reducedMotion()` still reads `prefers-reduced-motion: reduce` and keeps the still end state. The button then says `aria-pressed="false"` while every demo stays still. The per-card "Reduced motion is on" line will be wrong in one direction or the other, depending on which signal drives it.
*Fix (pick one and write it in §5):*
- (a) The demo host passes an explicit `data-motion="full"`, which the catalogue treats as overriding the media query. The card line follows the toggle, not the OS.
- (b) Under OS reduce, the toggle starts pressed and is `aria-disabled`, with the reason "Your system asks for reduced motion".
- (c) Remove the "un-press to watch" promise.
(a) matches the D24 intent ("the demo is content they asked to see").

**S5. Out-of-budget notice and "Your pick" changes are not announced (WCAG 4.1.3 Status messages).**
`brief.md` §5 "Out-of-budget notice" ("shown in the footer as soon as the pick is outside the budget, before any save") and §3 "kind footer". `05-states.png` panel G.
The notice appears in response to a pick, but in the kind footer, up to ten cards below the focused control. Screen-reader users get no word of it. The same is true of the "Your pick: <name>" line. The card's budget badge carries the fact, but only if the user happens to read it before picking.
*Fix:* make the footer's "Your pick" line and the notice one `aria-live="polite"` region per kind ("Your pick for Solid buttons: Bounce. Outside the budget: longer than 320 ms, scales past 0.95-1.05."). Also give each Pick control `aria-describedby` pointing to its card's budget badge, so the fact is heard before choosing. This combines with the S1 fix.

**S6. Tab-stop load per card, and ten identical thumbnail links per kind (WCAG 2.4.1 bypass blocks, 2.4.4 link purpose; mobile addendum spirit).**
`brief.md` §3 "Option card" item 5 ("On this site": a small `ScreenshotThumb` of **the same sample state**), §4 "Screenshots", and §8 "Focus order" item 3.
Each card has the frame's stops (demo target plus Play, which is two, and Firefox can add the frame document itself), a thumbnail link, the rating group and Pick. That is about 5 stops per card, so about 50 per kind and about 150 before Save on a three-kind page. The per-card thumbnail is a link ("Open state") to the same state URL as the kind screenshot above it, and to the same URL on every card. Ten links with the same name and the same target add nothing for keyboard or screen-reader users. The jump list's "Save" link is a good bypass on desktop. The mobile `<details>` jump list has no Save entry (`wireframe.txt` B, `03-mobile-light.png`).
*Fix:* render the per-card "On this site" crop as a non-interactive `<img>`. Give it `alt=""` because the kind screenshot above carries the description and link, or a short alt if it ever shows a different sample. Keep one "Open state" link per kind. Ask the catalogue page to keep its demo target out of the Tab order when its trigger is not focus (Play carries hover and press demos). Add "Save picks" to the mobile jump list.

**S7. The sticky phone save bar can take a large share of a zoomed or short viewport (WCAG 1.4.10 Reflow, 2.4.11 at 2.2 if adopted).**
`brief.md` §3 "Mobile" (sticky save bar with button, status and "Writes …" line, plus safe-area padding), `wireframes.html` line 163, `03-mobile-light.png` (about 100 px tall).
The 720 px condition is keyed on width, so a 1280×1024 desktop at 400 % zoom gets the phone layout in a 320×256 CSS px viewport. A bar about 100 px tall then covers about 40 % of the height. `scroll-padding-bottom` keeps focus visible but leaves very little reading area. At 320×640 (`narrow`) it is about 16 %, which is acceptable.
*Fix:* add `@media (max-height: 32rem)` to drop `position: sticky` (the panel then sits at the end of the page, as on desktop), or collapse the bar to the button and status only. State in §3 where "Picking as" lives in the phone layout. Today it appears only in the desktop panel. Also state that only one "Save picks" button and one Save region exist in the accessibility tree at any width.

### Cosmetic

- **C1. Labels repeated per kind.** `brief.md` §3 kind footer, §8 "Groups". "Note on your pick (optional)" and "No pick for this kind" appear once per kind with the same accessible name. Add the kind as visually hidden text: "Note on your pick for Solid buttons", "No pick for Solid buttons" (2.4.6). "Make it my default for <kind>" already does this.
- **C2. `title` carries the full `linear()` easing.** `brief.md` §3 "Option card" item 4. A `title` cannot be reached by keyboard or touch and is read inconsistently. Put the full value in visually hidden text after "linear(spring)", or use a `<details>`.
- **C3. Glyphs in announced text.** `brief.md` §5 "Save" and §10. The live status line and the error text start with "✓" and "✕", which screen readers read as "check mark" and "multiplication x". Render them through `Icon` with `aria-hidden`, so the words carry the meaning, as G1 rule (j) does.
- **C4. "Not rated" chosen state.** `wireframes.html` line 138, `brief.md` §5 "Rating". The chosen "Not rated" differs from an unchosen one only by a dashed versus solid 1 px border. The fix for B1 makes focus clear, but consider a check icon or the filled treatment the numbers get, so the default state reads at a glance and in forced colours.
- **C5. "Demo did not load" detection.** `brief.md` §6. A sandboxed cross-origin frame fires `load` even for an error page and never fires `error`. Without a `postMessage` "ready" handshake and a timeout, the slot cannot switch to the dashed message. Keyboard and screen-reader users would then tab into a browser error page still titled "Neutral demo: …". Note it for the implementation lane.
- **C6. Page `<title>`.** Not specified (2.4.2). Suggest "Motion offer · <target> · Ariadne".
- **C7. Thin focus-ring margins on tinted fills (all pass).** Brass ring on `--verdigris-soft` 3.04:1, `--neutral-state-bg` 3.10:1, `--madder-soft` 3.14:1, `--warn-bg` 3.14:1, `--crit-bg` 3.05:1 (light). All pass 3:1. Do not lighten those fills further, and keep the 2 px offset everywhere the ring could touch a `--btn-solid-bg` fill (see B1).

### Contrast check (recomputed from `tokens.json` / `tokens.css`)

Every pair in `brief.md` §7 reproduces exactly. Examples, light / dark:

| Pair | Light | Dark |
|---|---|---|
| steel-text on paper | 5.15 | 6.85 |
| field-border on paper | 3.95 | 5.32 |
| focus-ring on paper | 3.27 | 7.08 |
| focus-ring on paper-raised | 3.55 | 6.53 |
| warn-text on warn-bg | 5.42 | 6.97 |
| madder-text on madder-soft | 6.08 | 6.78 |
| btn-solid-ink on btn-solid-bg | 7.52 | 7.59 |
| crit-text on crit-bg | 5.68 | 5.37 |

Extra pairs checked:

| Pair | Light | Dark | Use |
|---|---|---|---|
| steel-text on madder-soft | 4.94 | 6.12 | passes |
| `--crit` on crit-bg | 4.28 | 5.37 | border only, passes 3:1 |
| `--hair` on paper-raised | 1.47 | 1.36 | stays decorative, as the brief says |
| focus-ring on btn-solid-bg | 1.94 | 1.07 | fails; see B1 and C7 |

The brand palette creates no text-contrast barrier on this page. The open contrast question is the catalogue's own stage colours (S2).

## Changes Made

None. This was a read-only design critique. The only file written is this report.

## Remaining Issues

These need design-level decisions (ui-designer and owner), not code remediation:
- **S1:** Pick as `aria-pressed` buttons or as radios with a documented focus order.
- **S4:** which reduced-motion override model to use.
- **S2 / S3:** a written accessibility contract for the catalogue's `catalogue.html?only=` page in dostal-tools (focus, names, `lang`, no autofocus, no autoplay, pause for loops, stage contrast), verified on the pinned tag, plus a decision on whether the axe gate scans the frame. Open question 2 should be reopened to cover this.
- **S7:** sticky-bar behaviour at short heights, and where "Picking as" goes on phones.

B1, S5, S6 and the cosmetic items are brief edits the designer can make directly.

## Summary

The motion offer page meets most of the G1 accessibility floor on paper: semantic outline, labelled groups, live status, accessible errors, not-colour-alone cues, forced colours, 44 px and coarse-pointer targets, 16 px touch type, and verified token contrast in both themes. The demo frame is labelled well, and nothing about `sandbox="allow-scripts"` blocks keyboard entry or exit. One confirmed AA failure is built into the specified CSS: rating chips show no focus (B1). Six significant gaps remain:
- The Pick radio group spans ten cards, so Tab skips most "Pick this" controls (S1).
- The catalogue page inside the frame has no accessibility contract, and the axe gate reaches it (S2).
- Autoplaying or looping demos are not ruled out (S3).
- "Show demos without motion" cannot override an OS reduce setting as promised (S4).
- Out-of-budget notices appear without being announced (S5).
- Tab-stop load, from ten identical thumbnail links per kind (S6).
- The sticky save bar is too tall in a zoomed, short viewport (S7).

None needs a redesign. Verdict: **needs_revision**.
