Feature: D24 the motion offer page, /motion/offer/<snapshot id> (motion grading, beta, review UI)
  Story motion-offer-page (epic motion-grading, slice S8, depends on motion-options-offer).
  The review UI gets a beta page that shows a snapshot's motion offer (Q8, motion-offer.json) one kind at a
  time. Each offered kind shows its options. Each option has a live neutral demo in a sandboxed frame, served
  by Ariadne's own demo host on a separate loopback origin from the pinned catalogue checkout (or from the
  judge's private checkout, when it is there). People rate options 1 to 5, pick one per kind, write a note and
  may mark the pick "my default". Save goes through POST /api/motion/picks, which spawns
  `ariadne motion picks --json -- <snapshot id>` with the body on stdin (R15: the UI writes only through the
  CLI). The CLI writes motion-picks.json (Q7) and, for picks marked as a default, the person's
  <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml. People choose; the panel advises (D22, D24).

  Revised after test step 2 (spec drift), 2026-12-31: the wording now follows the lane's settled decisions
  (ARCH.md "After design review round 2", CONTRACT.md, design brief revision 3 section 0b and revision 3.1,
  docs/decisions.md D8 "the motion offer page" and docs/motion-offer.md). Changed: no theme query, the demo
  host's frame-ancestors, the constant "Pick" label and "Picked" badge, the plain "Clear pick" button, 409 for
  a refused existing file, private frames, cache headers and the measured reduced-motion counts. Scenario titles
  are kept where their meaning holds, so ac-map.md still maps by number and title.

  Acceptance criteria (story yaml):
    AC1  Given an offer, when the page opens, then each offered kind shows its options with live demos in the
         sandboxed frame and the page passes test/ui-motion-guard.test.ts
    AC2  Given ratings, a pick and a note per kind, when saved, then motion-picks.json holds them with history
         beside each pick and outsideBudget where it applies
    AC3  Given 'my default' on a pick, when saved, then house-defaults.yaml names it for that kind
    AC4  Given a POST from another origin or without the UI's token, when sent, then it is refused like the
         existing routes
    AC5  Given reduced motion, when a demo shows, then it shows its end state and says so

  Decisions this spec follows (ARCH.md "Revision after research", "Open decisions settled" and "After design
  review round 2", CONTRACT.md, brief revision 3 section 0b and revision 3.1, and the D8 amendment of
  2026-12-31 win over the rest of the design brief and the research brief where they differ):
    - The demo host (src/motion/demo-host.ts) is started inside the UI server process by ui/instrumentation.ts
      register() (nodejs runtime only), listens on 127.0.0.1:0, and publishes its origin as
      ARIADNE_MOTION_DEMO_ORIGIN (src/motion/demo-origin.ts). Its origin is http://127.0.0.1:<demo port>, a
      different origin from the app.
    - The embed view is /public/<commit>/embed/<option id>[?motion=reduce], built from the pinned
      catalogue.html, plus the host's /host/frame.css and /host/frame.js. The page sends no theme query:
      frame.js follows matchMedia('(prefers-color-scheme: dark)') live, sets the stage's dark theme and
      color-scheme on <html>, and frame.css paints the page ground. (The host still accepts an optional
      &theme=light|dark that fixes the stage's theme for direct use; the page never sends it.)
    - The frame posts {type: "ariadne-demo", id, endState: "played" | "forced" | "rest" | "moving", hasPlay}
      once; "moving" means motion is allowed and the demo is live. ("ready" = the first such message.)
    - The demo host's frame-ancestors is the app's own origin only: http://127.0.0.1:<app port>
      http://localhost:<app port>, the app port from PORT (ariadne ui, the standalone server and the e2e server
      set it; Next sets it to the listening port before register()). With no known app port it is 'none' and the
      host logs a warning (fail closed, never a wildcard). http://[::1]:<port> is left out: Chromium rejects [::1]
      as a CSP source (CSP has no IPv6 literal source), and the UI binds 127.0.0.1 only.
    - Public answers (/public/, /host/) carry sandbox allow-scripts. The pinned dist files and LICENSE carry
      Access-Control-Allow-Origin "*" and Cache-Control "private, max-age=86400, immutable" (fixed per commit,
      cached a day and shared by every frame); the embed HTML, /host/* and every refusal are no-store.
    - Private frames: the package's demo page (packages/motion-transitions/demo/index.html, the same page for
      every entry) at /private/embed/<entry id> on the demo host, framed with sandbox
      "allow-scripts allow-same-origin", so it runs with the demo host's own origin, never the app's. Every
      /private/* answer carries sandbox allow-scripts allow-same-origin, Cross-Origin-Resource-Policy
      same-origin, no-store and never Access-Control-Allow-Origin. With no checkout the slot reads
      "No demo: the private package's demo page is not on this machine."
    - "History beside each pick" is Q7's pick.pickedBy (a role) and pick.date; the page shows the catalogue
      history (picked elsewhere, panel mean as advice) beside each option. Q7 schema 1 does not change.
    - AC5: played and forced say "this shows the end state, without movement"; rest says "this demo has no
      still end state; it shows its resting state, without movement". The option's reducedMotion text is
      always shown. Measured at the pin (end-state-counts.json, 179 options): 118 played (every scroll reveal
      among them), 57 forced, 4 rest (kit-press, ha-new-outline-squish, kit-title-morph, kit-navigation-line).
    - axe: the page scan excludes the demo frames by a named exclusion; the embed document gets its own full
      axe scan, opened directly at the demo host URL.
    - Pick is a toggle button per card with the constant visible label "Pick" and the accessible name
      "Pick <option name>" (the option name is hidden text, no aria-label); its state is aria-pressed, and the
      picked card shows a "Picked" badge outside the button ("Picked, not saved" until saved). Pressing it again
      unpicks. Each kind has a plain "Clear pick" button (hidden " for <kind>", no aria-pressed), aria-disabled
      when nothing is picked.
    - Concurrent saves take no lock; each file write is atomic and the last write wins.
    - A refused motion-picks.json turns Save off on the page, and the CLI refuses to overwrite it (exit 1,
      invalid-config). The route answers 409 with field "motion-picks.json" for a refused existing picks file and
      409 with field "house-defaults.yaml" for a refused (or over-limit) house-defaults.yaml; other invalid
      input stays 400.
    - Private picks cannot be house defaults (the UI disables it and the CLI refuses it, 400 field myDefault).
    - Private demo frames are served only when the judge's checkout is present, from
      packages/motion-transitions/demo and dist only, read in place, never copied into the repo.
    - The per-launch UI token does not exist yet (backlog ui-per-launch-token). This route inherits it from
      ui/proxy.ts when it lands; AC4 proves the four checks that exist today.
    - Test fixtures: a small synthetic public catalogue dist (catalogue.html with 3 or 4 option articles in the
      pinned structure, a tiny motion-kit.js, options.css) under test/fixtures/motion-catalogue/dist/, copied
      into the test ARIADNE_HOME deps/motion-catalogue/<pin commit>/. Private checkouts in tests are fakes with
      invented names (test/fixtures/judge/fakes.ts); no test needs the real dostal-tools-internal checkout.

  Where each scenario is tested:
    @node  node:test files under test/ (scripts/env.sh npm test): test/motion-offer-page.test.ts (the story
           metric motion.offer.page_saves comes from it), test/motion-demo-host.test.ts,
           test/ui-guard-exceptions MOTION_DEMO_HOST test, test/ui-ariadne-argv.test.ts and the existing guards.
           Synthetic graphs (runFolder + buildOffer); no crawl.
    @e2e   Playwright under ui/e2e/ (ui/e2e/motion-offer.spec.ts, ui/e2e/headers.spec.ts), with the stub CLI
           in ui/e2e/fixtures/bin/ariadne logging argv and stdin.
  Other tags: @ac1 .. @ac5 per acceptance criterion, @demo-host, @security, @a11y, @theme, @mobile, @edge.

  Background:
    Given a fresh ARIADNE_HOME with the pinned catalogue fetched into deps/motion-catalogue/<pin commit>/
      (the vendored catalogue.json and the synthetic dist fixture)
    And a stored snapshot "snap-1" for target "fixture" whose motion-offer.json was built by buildOffer
      and written by writeMotionOffer
    And the offer has two offered kinds, "solid-buttons" and "rows-lists", each with options, one
      "ask-the-person" kind and one "not-seen" kind
    And the UI is served on 127.0.0.1 and its demo host has published its origin http://127.0.0.1:<demo port>

  # ================================================================ AC1: the page renders the offer

  @ac1 @e2e
  Scenario: Each offered kind shows its options, each with a live demo in a sandboxed frame
    When the person opens /motion/offer/snap-1
    Then the page title is "Motion offer · fixture · Ariadne" and the h1 "Motion offer" carries a "Beta" tag
    And there is one section per offered kind, headed by the kind's name, in the offer's order
    And each section lists exactly the options of that kind in motion-offer.json, in their rank order
    And each option card shows its name, "what you see" text, liveliness, triggers, budget fit in words,
      spec line, picked-elsewhere history and panel score
    And each option card holds exactly one iframe for its demo
    And each demo frame's document reports window.catalogue.ready as true

  @ac1 @e2e @security
  Scenario: Every demo frame is sandboxed with scripts only and points at the demo host origin
    When the person opens /motion/offer/snap-1
    Then every public demo iframe has sandbox exactly "allow-scripts" (no allow-same-origin, no other token)
      (a private entry's frame is the one exception, see "A private demo frame appears only when ...")
    And every demo iframe has referrerpolicy "no-referrer" and loads eagerly (no loading "lazy": only open kinds hold frames)
    And every demo iframe's title is "Demo: <option name>"
    And every demo iframe's src starts with the demo host origin http://127.0.0.1:<demo port>
    And its path is /public/<pin commit>/embed/<option id> with no theme query (the frame follows the OS
      colour scheme itself)
    And the option id in each src is an id from the parsed motion-offer.json
    And no iframe src points at the app's own origin

  @ac1 @e2e
  Scenario: The demo frame loads, then reports its state to its own card only
    When the person opens /motion/offer/snap-1
    Then each demo slot shows the static text "Loading demo…" until its frame posts its first "ariadne-demo" message
      ({type, id, endState: played | forced | rest | moving, hasPlay})
    And after that message the slot shows the frame and no "Loading demo…" text

  @ac1 @e2e @edge @security
  Scenario Outline: A message that is not from that card's own frame, or not well formed, is ignored
    Given the page is open and every demo frame has loaded
    When <sender> posts <message> to the page
    Then no card's state, chip or reduced-motion copy changes

    Examples:
      | sender                                   | message                                                          |
      | the page itself (window.postMessage)     | {type: "ariadne-demo", id: <a shown option id>, endState: "played"} |
      | the frame of option A                    | {type: "ariadne-demo", id: <option B's id>, endState: "played"}  |
      | the frame of option A                    | {type: "ariadne-demo", id: <option A's id>, endState: "teleport"} |
      | the frame of option A                    | {type: "something-else", id: <option A's id>, endState: "rest"}  |
      | the frame of option A                    | the string "ariadne-demo"                                        |

  @ac1 @e2e @edge
  Scenario: A demo that never reports says so and the card still works
    Given the demo host answers the embed document for one option with a page that never posts a message
    When the person opens /motion/offer/snap-1 and the demo timeout passes
    Then that slot shows "The demo did not load. The rest of this card still works; reload the page to try again."
    And that card's rating chips and "Pick" button still work

  @ac1 @e2e
  Scenario: Kinds without options are listed, not offered
    When the person opens /motion/offer/snap-1
    Then a section "Not offered here" lists the "ask-the-person" kind under "Ask the person: the crawl cannot see these"
    And lists the "not-seen" kind under "Not seen on this site"
    And neither kind has option cards or demo frames
    And the section shows the `ariadne motion offer` command with --kinds and a "Copy command" button

  @ac1 @e2e @edge
  Scenario: An offered kind with no fitting option says there is nothing to pick
    Given an offered kind whose options list is empty
    When the person opens the page
    Then that kind's section says "No catalogue option fits this kind yet. There is nothing to pick here; the kind is left out of your picks."
    And it has no "Pick" button, no rating group and no demo frame

  @ac1 @e2e
  Scenario: The page states the beta posture and that people choose
    When the person opens /motion/offer/snap-1
    Then a notice says "You choose. The panel's score is advice only. Only your own house defaults are preselected; someone else's pick is a label."
    And the fact tiles show Target, Snapshot (linked to its overview), Catalogue (tag and short commit),
      Motion measured, House defaults and Private entries

  @ac1 @e2e
  Scenario Outline: The fact tiles reflect the offer
    Given an offer where <condition>
    When the person opens the page
    Then the <tile> tile reads <text>

    Examples:
      | condition                                                     | tile            | text                                         |
      | measured is false                                             | Motion measured | "Not measured"                               |
      | measured is true and motion.json stats give n of m states, p probes | Motion measured | "Yes: n of m states, p probes"          |
      | houseDefaults.present is false                                | House defaults  | "None yet"                                   |
      | houseDefaults.present is true for n kinds                     | House defaults  | "Present (n kinds)"                          |
      | private.status is "skipped" with a reason                     | Private entries | "Skipped: no private checkout on this machine" (never the reason) |
      | private.status is "failed" with a reason                      | Private entries | "Failed: the private checkout could not be read" (never the reason) |
      | private.status is "merged" with n entries, m spotted here      | Private entries | "Merged: n named, m spotted here"           |
      | private.status is "merged" and pinned is false                | Private entries | ends with " · checkout not pinned"           |

  # ---------------------------------------------------------------- AC1: preselection and history

  @ac1 @e2e
  Scenario: Only the person's own house defaults are preselected
    Given an offer where option "H" of solid-buttons has preselected true (rank.houseDefault 0)
    And option "P" of solid-buttons has the highest panel mean and preselected false
    And there is no motion-picks.json
    When the person opens the page
    Then the "Pick" button of "H" is pressed (aria-pressed true), "H" shows the "Picked" badge
      and carries the badge "Your house default"
    And the "Pick" button of "P" is not pressed
    And in rows-lists, where no option is preselected, no "Pick" button is pressed
      and its "Clear pick" button is aria-disabled

  @ac1 @e2e @edge
  Scenario: The panel mean never preselects, whatever its value
    Given an offer with no house defaults, where one option has panelMean 10 and is picked elsewhere three times
    When the person opens the page
    Then no "Pick" button on the page is pressed and no card shows the "Picked" badge
    And that option shows "Panel: 10 of 10 (advice)" and its three picked-elsewhere labels

  @ac1 @e2e
  Scenario: A saved pick wins over a house default on load
    Given motion-picks.json picks option "S" for solid-buttons and the house default for solid-buttons is "H"
    When the person opens the page
    Then the "Pick" button of "S" is pressed and that of "H" is not
    And the saved ratings are checked and the saved note is in the note field

  @ac1 @e2e
  Scenario: History is shown beside each option as labels and advice
    Given an option whose picked list holds {site: "a.example", date: "2026-11-02", pickedBy: "client"}
      and whose rank.panelMean is 7.9
    When the person opens the page
    Then the card shows "Picked elsewhere: a.example · 2026-11-02 · client"
    And it shows "Panel: 7.9 of 10 (advice)"
    And an option with no picks shows "Not picked elsewhere yet" and with no panel mean shows "No panel score yet"
    And no person's name appears in any history label (pickedBy is a role)

  # ---------------------------------------------------------------- AC1: the site's screenshot

  @ac1 @e2e
  Scenario: Each kind shows the site's own screenshot of the element through the existing screenshot route
    Given solid-buttons has samples whose first state is "s-home"
    When the person opens the page
    Then the solid-buttons section holds one "Your site" figure whose image src is /api/screenshot/snap-1/s-home
    And the image is the whole screenshot scaled to fit (object-fit contain, no top crop), loaded eagerly while its kind is open, with alt text naming the page and the sample
    And the image links to the full-size screenshot in a new tab, and the caption names the sample's role, name and path and links to the state page
    And the figure sits beside the option list (sticky) from 1101 px and at the top of the kind below that
    And each option card of that kind holds a short text pointer to "Your site" and no image
    And no option card contains an a[href]

  @ac1 @e2e @edge @security
  Scenario: A sample state that is not a state id builds no screenshot URL
    Given an offer whose first sample state for a kind is "../../etc" (it fails isStateId)
    When the person opens the page
    Then that kind shows no screenshot and no request is made to /api/screenshot for it
    And the rest of the kind still renders

  # ---------------------------------------------------------------- AC1: private entries

  @ac1 @e2e
  Scenario: Private entries are listed under their kind with what is known about them
    Given an offer with private.status "merged" and a private entry {id: "invented-hold", name: "Invented hold",
      kind: "solid-buttons", spotted: 3}
    When the person opens the page
    Then the solid-buttons section has an h3 "Private" with a card for "Invented hold"
    And the card carries the tag "Private", the warn badge "No public budget label; counted as outside the budget"
      and "Spotted here: 3"
    And the card has a rating group and a "Pick" button
    And a private entry whose name is null is shown by its id

  @ac1 @e2e @demo-host
  Scenario: A private demo frame appears only when the judge's checkout is present
    Given the fake judge checkout is present with packages/motion-transitions/demo/index.html
    When the person opens the page
    Then the private card's frame src is the package's demo page on the demo host origin,
      /private/embed/<entry id>, never the app's origin
    And the frame has sandbox exactly "allow-scripts allow-same-origin", so it runs with the demo host's own
      origin (a different origin from the app, which it cannot read)
    And it has the same referrerpolicy, loading and title attributes as a public frame
    But given no judge checkout
    Then the private card shows "No demo: the private package's demo page is not on this machine." and no iframe

  # ---------------------------------------------------------------- AC1: strings are text, never markup

  @ac1 @e2e @security
  Scenario Outline: Every Q7 and Q8 string is rendered as text
    Given <field> holds the string `<img src=x onerror="window.__xss=1">`
    When the person opens the page
    Then the page shows that string literally as text
    And the page DOM contains no img element with src "x"
    And window.__xss is undefined

    Examples:
      | field                                              |
      | an option name in motion-offer.json (also in its frame title) |
      | an option's "sees" text in motion-offer.json       |
      | a kind name in motion-offer.json                   |
      | a sample name, path and css in motion-offer.json   |
      | a private entry name in motion-offer.json          |
      | private.reason in motion-offer.json (never shown: the tile says a plain sentence) |
      | a picked-elsewhere site in motion-offer.json       |
      | the target in motion-offer.json                    |
      | a saved note in motion-picks.json                  |

  # ---------------------------------------------------------------- AC1: page states

  @ac1 @e2e
  Scenario: No offer yet
    Given snapshot "snap-1" exists but has no motion-offer.json
    When the person opens /motion/offer/snap-1
    Then the page shows "No motion offer for this snapshot yet." with the command `ariadne motion offer snap-1`
      and a "Copy command" button
    And no demo frame, rating, pick or Save control is shown
    And nothing is spawned and nothing is written

  @ac1 @e2e
  Scenario: The pinned catalogue was never fetched
    Given deps/motion-catalogue/<pin commit>/ is absent
    When the person opens the page
    Then a notice at the top names `scripts/env.sh scripts/motion-catalogue.sh`
    And every demo slot reads "No demo: the pinned catalogue is not fetched." and holds no iframe
    And the page fetches nothing from the network and never runs the fetch script

  @ac1 @e2e @security
  Scenario Outline: A refused offer file shows the refusal and no paths
    Given motion-offer.json is <bad file>
    When the person opens the page
    Then a panel with role "alert" says "Could not read this snapshot's motion offer." and names
      `ariadne motion offer snap-1`
    And no option, frame or Save control is shown
    And the page text holds no ARIADNE_HOME path, no $HOME path and no runs-root path
    And the file is unchanged

    Examples:
      | bad file                                               |
      | a symbolic link to a valid offer                       |
      | larger than 8 MiB                                      |
      | not JSON                                               |
      | schema 2                                               |
      | for another run id                                     |
      | built for a catalogue commit other than the pin        |

  @ac1 @e2e
  Scenario: Saved picks that cannot be read keep the page usable but turn Save off
    Given motion-picks.json is malformed (or a symbolic link, or over 1 MiB, or another schema)
    When the person opens the page
    Then a warn notice says "Your saved picks could not be read. The page starts from your house defaults."
    And "Save picks" is aria-disabled with "Changes here cannot be saved" beside it
    And ratings and picks can still be changed on the page

  @ac1 @e2e @edge
  Scenario Outline: An unknown or malformed snapshot id is the house 404
    When the person opens /motion/offer/<id>
    Then the response status is 404 and the house 404 page shows
    And nothing is spawned

    Examples:
      | id                   |
      | no-such-snapshot     |
      | ..%2F..%2Fetc        |
      | %00                  |

  # ---------------------------------------------------------------- AC1: the page stays inside the UI motion guard

  @ac1 @node
  Scenario: The page's own CSS and markup pass the UI motion guard unchanged
    Given the page files under ui/app/motion/offer/ (page.tsx, its client components and offer.css)
    When test/ui-motion-guard.test.ts runs unchanged
    Then it passes
    And offer.css holds no transition, animation or @keyframes and only existing tokens
    And test/ui-source-guards, ui-network-surface-guard and ui-read-bridge pass unchanged
    And ui/ keeps exactly the top-level folders app, e2e, lib and scripts

  @ac1 @node
  Scenario: No file under ui/ imports or inlines the catalogue's CSS or JS
    When the MOTION_DEMO_HOST test searches every file under ui/
    Then none mentions motion-kit, options.css, catalogue.html or a data-cat- attribute
    And the demo host's handler and its frame.css and frame.js live outside ui/

  @ac1 @node
  Scenario: The named guard exception MOTION_DEMO_HOST exists and is checked
    When test/ui-guard-exceptions.ts is loaded
    Then it exports MOTION_DEMO_HOST with reason D24, as its own entry and not inside MOTION_EXCEPTIONS
    And its test proves the demo host serves only files from the pinned catalogue checkout
      (motion-kit/catalogue/dist and LICENSE), the embed view, /host/frame.css, /host/frame.js
      and the private package's demo page and its demo/ and dist/ files
    And its test proves the app's CSP frame-src equals the demo host origin

  @ac1 @e2e @security
  Scenario: The app's CSP gains frame-src for the demo origin only
    When the person requests /motion/offer/snap-1 (and any other page)
    Then the Content-Security-Policy holds "frame-src http://127.0.0.1:<demo port>" and no other frame-src source
    And every other directive is exactly as before (headers.spec), including frame-ancestors 'none'
    And X-Frame-Options is still DENY

  # ================================================================ AC1: the demo host

  @ac1 @node @demo-host @security
  Scenario: The demo host listens on 127.0.0.1 only, on its own port
    When the UI server starts (ariadne ui, npm start or the standalone e2e server)
    Then ui/instrumentation.ts has started one demo host in the same process, on 127.0.0.1 with an ephemeral port
    And /proc/net/tcp shows that port bound to 127.0.0.1 only, not 0.0.0.0 and not ::
    And the registry getter returns http://127.0.0.1:<that port>, a different origin from the app's

  @ac1 @node @demo-host @security
  Scenario Outline: The demo host answers GET and HEAD only
    When a <method> request is sent to a public file the host serves
    Then it is refused with status 405 and an Allow header of "GET, HEAD"
    And nothing is read from disk for it

    Examples:
      | method  |
      | POST    |
      | PUT     |
      | DELETE  |
      | PATCH   |
      | OPTIONS |

  @ac1 @node @demo-host @security
  Scenario Outline: The demo host answers only a loopback Host with its own port
    When a GET for a public file is sent with Host <host>
    Then the answer status is <status>

    Examples:
      | host                         | status |
      | 127.0.0.1:<demo port>        | 200    |
      | localhost:<demo port>        | 200    |
      | evil.example                 | 403    |
      | evil.example:<demo port>     | 403    |
      | 127.0.0.1:<another port>     | 403    |
      | 127.0.0.1                    | 403    |
      | (no Host header)             | 403    |

  @ac1 @node @demo-host @security
  Scenario Outline: The demo host serves only allowlisted paths
    When a GET is sent for <path>
    Then the answer is 404 with no file content and no file-system path in the body

    Examples:
      | path                                                                  |
      | /public/<pin commit>/../../../etc/passwd                              |
      | /public/<pin commit>/%2e%2e/%2e%2e/configs/dostal-tools.json          |
      | /public/<pin commit>/motion-kit/catalogue/dist/<a symlink to a file outside dist> |
      | /public/<pin commit>/.git/config                                       |
      | /public/<pin commit>/motion-kit/catalogue/src/<a file outside dist>   |
      | /public/<another 40-hex commit>/motion-kit/catalogue/dist/catalogue.html |
      | /public/not-a-commit/motion-kit/catalogue/dist/catalogue.html         |
      | /public/<pin commit>/motion-kit/catalogue/dist/no-such-file.js        |
      | /public/<pin commit>/embed/no-such-option                             |
      | /private/<a file outside packages/motion-transitions/demo and dist>   |
      | /private/../.git/HEAD                                                 |
      | /                                                                     |
      | /anything-else                                                        |

  @ac1 @node @demo-host
  Scenario: The demo host serves the pinned public files
    When a GET is sent for /public/<pin commit>/motion-kit/catalogue/dist/<a file in the fixture dist>
      and for /public/<pin commit>/LICENSE
    Then each answers 200 with the file's exact bytes and a Content-Type for its extension
    And a HEAD for the same path answers 200 with the same headers and no body

  @ac1 @node @demo-host @security
  Scenario: Every demo host response carries the strict headers
    When any response is sent by the demo host, a 200, 404, 403 or 405 among them
    Then its Content-Security-Policy is exactly:
      default-src 'none'; script-src 'self' <sha256 of each inline script in the served document>;
      style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none';
      form-action 'none'; base-uri 'none'; frame-ancestors http://127.0.0.1:<app port> http://localhost:<app port>;
      sandbox <sandbox>
      where <sandbox> is "allow-scripts" on every public answer (/public/, /host/ and refusals outside /private/)
      and "allow-scripts allow-same-origin" on every /private/* answer, refusals included
    And frame-ancestors holds no http://[::1]:* source: Chromium rejects [::1] as a CSP source (CSP has no IPv6
      literal source), and the UI binds 127.0.0.1 only
    And X-Content-Type-Options is "nosniff" and Referrer-Policy is "no-referrer"
    And the pinned dist files and LICENSE carry Cache-Control "private, max-age=86400, immutable" (fixed per
      commit, cached a day), while the embed HTML, /host/*, every /private/* answer and every refusal carry
      Cache-Control "no-store"
    And every /private/* answer carries Cross-Origin-Resource-Policy "same-origin"

  @ac1 @node @demo-host @security
  Scenario: Access-Control-Allow-Origin is sent on public files only
    When the host answers a public static file under /public/<pin commit>/
    Then it carries Access-Control-Allow-Origin "*"
    But a /private/ file, a 403, a 404 and a 405 carry no Access-Control-Allow-Origin header

  @ac1 @node @demo-host
  Scenario: The embed view shows one option only, with no autofocus and no autoplay
    Given the fixture catalogue.html holds four option articles, one of them with an autofocus attribute
    When a GET is sent for /public/<pin commit>/embed/<option B> (no query, as the page sends it)
    Then the document holds exactly one article.cat-option, the one for option B
    And it holds no autofocus attribute anywhere
    And it links /host/frame.css and /host/frame.js
    And its inline script bodies are byte-identical to the pinned page's, so their sha256 values match the CSP
    And the document has a lang attribute and a <title>
    And frame.js turns whenVisible autoplay off, so nothing moves until Play is pressed

  @ac1 @node @demo-host
  Scenario Outline: The embed view follows the theme and reduced-motion query
    # The page sends only ?motion=reduce (or nothing); with no theme query frame.js follows the OS colour scheme
    # live. The optional theme query fixes the stage's theme for direct use and is never sent by the page.
    When a GET is sent for /public/<pin commit>/embed/<option B><query>
    Then <outcome>

    Examples:
      | query                       | outcome                                                                  |
      | (none)                      | <html> has no data-motion="reduce" and the stage has no data-cat-theme="dark" (frame.js sets it from the OS scheme) |
      | ?motion=reduce              | <html> has data-motion="reduce" and the stage has no data-cat-theme="dark" in the served HTML |
      | ?theme=light                | <html> has no data-motion="reduce" and the stage has no data-cat-theme="dark" |
      | ?theme=dark                 | the stage has data-cat-theme="dark"                                     |
      | ?theme=light&motion=reduce  | <html> has data-motion="reduce"                                         |
      | ?theme=dark&motion=reduce   | <html> has data-motion="reduce" and the stage has data-cat-theme="dark" |

  @ac1 @node @demo-host
  Scenario: Private demo files are served only while the judge's checkout is present
    Given the fake judge checkout is present
    When a GET is sent for /private/<a file under packages/motion-transitions/demo or dist>
    Then it answers 200 with that file's bytes, read from the checkout (never copied into the repo or ARIADNE_HOME)
    And /private/embed/<entry id> answers the package's demo page, demo/index.html, the same page for every entry
    And every /private/* answer carries sandbox allow-scripts allow-same-origin, Cross-Origin-Resource-Policy
      "same-origin", Cache-Control "no-store" and no Access-Control-Allow-Origin
    And privateDemoAvailable() is true
    But when the checkout is absent the same GET answers 404 and privateDemoAvailable() is false
    And the host resolves the checkout without importing modules that compute import.meta.url paths at load

  # ================================================================ AC2: saving ratings, picks and notes

  @ac2 @node
  Scenario: A save writes motion-picks.json with ratings, one pick per kind and a note per kind
    Given the offer for snap-1 with offered kinds solid-buttons and rows-lists
    And a POST body that rates three options, picks one option in each kind, gives each kind a note
      and says pickedBy "client"
    When the body goes through POST /api/motion/picks to `ariadne motion picks --json -- snap-1`
    Then the CLI exits 0 and prints one ok envelope
    And <run>/motion-picks.json exists with schema 1, kind "ariadne-motion-picks", run "snap-1"
      and catalogue.commit equal to the pin
    And it holds the three ratings, exactly one pick for each offered kind and each kind's note
    And each pick has pickedBy "client" and a date equal to the CLI's own clock date (YYYY-MM-DD)
    And the file passes parseMotionPicks
    And motion.offer.page_saves equals the number of offered kinds (the story metric's target)

  @ac2 @node
  Scenario Outline: outsideBudget and trips come from the option's budget label
    Given a pick of <option>
    When it is saved
    Then the saved pick has outsideBudget <outside> and trips <trips>

    Examples:
      | option                                                     | outside | trips                                  |
      | a public option whose budget fits                          | false   | []                                     |
      | a public option whose label trips max-duration and scale-range | true | ["max-duration", "scale-range"] (the label's ids, in its order) |
      | a private entry                                            | true    | []                                     |

  @ac2 @node @edge
  Scenario Outline: A body whose budget fields disagree with the label is refused and nothing is written
    Given a pick of <option> sent with <fields>
    When it is saved
    Then the answer is 400 with code "invalid-config"
    And motion-picks.json and house-defaults.yaml are unchanged (absent stays absent)

    Examples:
      | option                                  | fields                                    |
      | a public option outside the budget      | outsideBudget false, trips []             |
      | a public option inside the budget       | outsideBudget true, trips ["max-travel"]  |
      | a private entry                         | outsideBudget false, trips []             |
      | a private entry whose id is a public catalogue option id | outsideBudget true, trips [] |

  @ac2 @e2e
  Scenario: The page saves through the route and shows history beside each pick
    Given the person opens /motion/offer/snap-1
    When they rate options, press "Pick" on one option per kind, write a note per kind,
      choose "Picking as: client" and press "Save picks"
    Then the stub CLI log shows argv ["motion", "picks", "--json", "--", "snap-1"] and the JSON body on stdin
    And the status line says "✓ Saved at hh:mm: 2 picks, r ratings, d defaults."
    And each kind's summary says "Picked <name> · fits the budget" (or "· outside the budget") and "saved"
    And beside each pick the page shows who picked it (the role) and the date
    And after a reload the same picks are pressed, the ratings checked and the notes filled

  @ac2 @e2e
  Scenario: An out-of-budget pick says so before and after saving
    When the person picks an option whose label trips max-duration
    Then the kind's summary says "Outside the budget: longer than 320 ms. When you save it, it is marked as outside the budget. It changes no check."
    And once saved it says "Outside the budget: longer than 320 ms. It is saved and marked as outside the budget. It changes no check."
    And picking a private entry says "No public budget label; counted as outside the budget."

  @ac2 @e2e
  Scenario: One pick per kind, and a kind may have none
    Given "Pick" is pressed on option A of solid-buttons
    When the person presses "Pick" on option B of the same kind
    Then B is pressed and shows the "Picked" badge, and A is not, so at most one option per kind is pressed
    When the person presses B's button again
    Then nothing is picked in that kind, no card shows the "Picked" badge and "Clear pick" is aria-disabled
    When the person picks B again and presses the plain "Clear pick" button (no aria-pressed)
    Then nothing is picked in that kind and focus stays on "Clear pick"
    And a save then holds no pick for that kind, while its ratings are still saved

  @ac2 @e2e
  Scenario: Unsaved changes are shown and guarded
    Given the page has just loaded (or just saved)
    When the person changes a rating, a pick, a note, the default or "Picking as"
    Then the status says "● Unsaved changes: n", the jump list's Save entry and the phone bar mirror it
    And each changed kind's summary says "not saved" and its picked card's badge says "✓ Picked, not saved"
    And "Saved at" is no longer shown
    And leaving the page (reload, BackLink) asks first (beforeunload and the in-app link guard)

  @ac2 @e2e
  Scenario: While saving the control stays put and busy
    When the person presses "Save picks" and the CLI has not answered yet
    Then the button reads "Saving…", is aria-disabled and keeps focus
    And the save region is aria-busy

  @ac2 @node @e2e @edge
  Scenario Outline: Invalid input is refused with a field-level 400 and nothing is written
    Given a POST body with <problem>
    When it is sent to /api/motion/picks
    Then the answer is 400 with code "invalid-config" and field <field>
    And no CLI is spawned when the route's own parse finds it (stub log empty), and otherwise the CLI writes nothing
    And motion-picks.json and house-defaults.yaml are unchanged
    And on the page the bad field gets aria-invalid, a message tied with aria-describedby, and focus moves to it

    Examples:
      | problem                                                   | field      |
      | a rating of 0, 6 or 2.5                                   | rating     |
      | two ratings for the same kind and option                  | rating     |
      | two picks for one kind                                    | picks      |
      | a kind id that is not a catalogue kind                    | kind       |
      | a public option that does not fit its kind                | option     |
      | an option id that does not match the id rule              | option     |
      | a source other than public or private                     | source     |
      | pickedBy "Mathew" (a name, not one of owner, client, user, team) | pickedBy |
      | a note of 301 characters                                  | note       |
      | a note that is the empty string                           | note       |
      | a note holding a control or line-separator character      | note       |
      | a note holding an e-mail address, query, cookie text or a credential | note |
      | a key outside the allowed set (for example "date" or "path") | body    |
      | a body that is not a JSON object                          | body       |
      | a body that is not valid UTF-8 JSON                       | body       |

  @ac2 @node @edge
  Scenario: A note of exactly 300 characters is saved
    Given a pick whose note is 300 printable characters
    When it is saved
    Then motion-picks.json holds the note exactly

  @ac2 @node
  Scenario: The picks file is written atomically and privately
    Given an existing valid motion-picks.json
    When a new save succeeds
    Then motion-picks.json is replaced whole by the new content, with mode 0600
    And no temporary file is left in the run folder
    And the writer checked its text with parseMotionPicks before renaming it into place

  @ac2 @node @e2e @edge
  Scenario Outline: A partial save names what was written and never says nothing was written
    Given a save with a pick marked "my default"
    And every check on motion-picks.json and house-defaults.yaml passes
    And the house-defaults.yaml write itself then fails with <failure>
    When the save is sent
    Then the CLI exits 1 with code "<code>", field "house-defaults.yaml" and written ["motion-picks.json"]
    And its message says motion-picks.json was written and never says "nothing written"
    And the route answers <status> with only that field, code and written list, never a path or the CLI's text
    And motion-picks.json holds the new picks and house-defaults.yaml is unchanged
    And the page marks the picks saved and says, in fixed words, that house-defaults.yaml was not written

    Examples:
      | failure                              | code           | status |
      | the file refused after the check     | invalid-config | 409    |
      | a disk error                         | internal       | 500    |

  @ac2 @node @edge
  Scenario Outline: An existing picks file the reader refuses is never overwritten
    Given <run>/motion-picks.json is <bad file>
    When a valid save is sent
    Then the CLI exits 1 with code "invalid-config" and the route answers 409 with field "motion-picks.json"
    And the file (or the link's target) is byte-identical afterwards
    And house-defaults.yaml is unchanged

    Examples:
      | bad file                                 |
      | malformed JSON                           |
      | schema 2                                 |
      | a symbolic link to another file          |
      | larger than 1 MiB                        |
      | a FIFO                                   |

  @ac2 @node @edge
  Scenario: A save for a snapshot that does not exist is not found
    When a valid body is sent for snapshot "no-such-snapshot"
    Then the answer is 404 with code "not-found" and nothing is written anywhere

  @ac2 @node @security
  Scenario: The CLI takes an id only, bounds stdin, and never echoes it
    When `ariadne motion picks --json -- <arg>` runs with ARIADNE_CALLER=ui
    Then a path or anything that is not a snapshot id resolved under the runs root is refused
    And stdin larger than 1 MiB is refused with nothing written
    And the envelope never contains the stdin text, a note, or a home path
    And the route's answer carries only the envelope's code, never the CLI's message or stderr

  @ac2 @node
  Scenario: The UI's CLI allowlist grows by exactly one pair and stdin is bounded
    When test/ui-ariadne-argv.test.ts runs
    Then ALLOWED_COMMANDS equals the previous list plus ["motion", "picks"] and nothing else
    And runAriadne delivers the body on stdin, bounded by the route's cap, with buildArgv's argv rules unchanged
    And a real-CLI round trip writes a valid motion-picks.json
    And `ariadne help motion` still starts with the offer line, and `ariadne motion picks` without --json exits 2

  @ac2 @node @edge
  Scenario: Two saves at once leave a complete, valid file (last write wins)
    When two valid saves for snap-1 run at the same time
    Then motion-picks.json is one of the two bodies, whole, and passes parseMotionPicks
    And house-defaults.yaml, when written, passes readHouseDefaults
    And neither CLI fails with a half-written file

  # ================================================================ AC3: 'my default' writes house-defaults.yaml

  @ac3 @node
  Scenario: 'my default' on a pick names it first for that kind
    Given no house-defaults.yaml exists
    And a save whose solid-buttons pick is public option "X" with myDefault true
    When it is saved
    Then <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml exists with schema 1, mode 0600
    And its defaults map solid-buttons to a list whose first id is "X"
    And readHouseDefaults reads it without warnings, and houseDefaultsFor gives "X" rank 0 for solid-buttons
    And rebuilding the offer marks "X" preselected with rank.houseDefault 0
    And motion-picks.json records myDefault true on that pick

  @ac3 @node
  Scenario: Other kinds and other entries are kept
    Given house-defaults.yaml maps solid-buttons to [A, X, B] and rows-lists to [R1, R2]
    When a save marks "X" as the default for solid-buttons
    Then solid-buttons becomes [X, A, B] (X moved first, not duplicated)
    And rows-lists is still [R1, R2]
    And schema is still 1 and no other key appears

  @ac3 @node @edge
  Scenario: Ids and kinds that look like YAML scalars round-trip as strings
    Given house-defaults.yaml holds quoted entries "true", "null", "1e3" and "yes" under some kind
    When a save marks another option as a default
    Then those entries are still there as the same strings after the write (keys and ids are quoted)
    And readHouseDefaults reads them as strings

  @ac3 @node
  Scenario: A save without 'my default' leaves house-defaults.yaml alone
    Given house-defaults.yaml exists (or does not)
    When a save has no pick with myDefault true
    Then house-defaults.yaml is byte-identical (or still absent)

  @ac3 @node
  Scenario: Only the two named files are written
    When a save with one myDefault pick succeeds
    Then the only files created or changed under the run folder and ARIADNE_HOME are
      <run>/motion-picks.json and <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml
    And house-defaults.yaml is written atomically (no temporary file left)

  @ac3 @node @edge
  Scenario: A private pick cannot be a house default
    Given a save whose pick is a private entry with myDefault true
    When it is sent
    Then the CLI refuses it (route answer 400, code "invalid-config", field "myDefault")
    And neither motion-picks.json nor house-defaults.yaml is written

  @ac3 @e2e
  Scenario: The default checkbox is only offered for a public pick
    When no option of a kind is picked
    Then "Make it my default" is disabled with "Pick an option first"
    When a private entry is picked
    Then it is disabled with "house defaults hold public catalogue options only"
    When a public option is picked and the box is checked
    Then the save line says it also writes house-defaults.yaml, and the saved status counts the default

  @ac3 @node @edge
  Scenario Outline: An existing house-defaults.yaml that is refused is never overwritten
    Given house-defaults.yaml is <bad file>
    When a save with a myDefault pick is sent
    Then the CLI exits 1 and the route answers 409 with code "invalid-config" and field "house-defaults.yaml"
    And house-defaults.yaml is byte-identical and motion-picks.json is not written
    And the message names house-defaults.yaml, never its path under the home folder

    Examples:
      | bad file                                  |
      | not valid YAML                            |
      | schema 2                                  |
      | holding an unknown top-level key          |
      | with defaults that is not a mapping       |
      | with a kind whose value is not a list of strings |

  @ac3 @node @edge
  Scenario: A write that would exceed the house-defaults limits is refused
    Given house-defaults.yaml near 256 KiB or 20000 nodes
    When a save would make it larger than either limit
    Then it is refused (route 409, field "house-defaults.yaml") and the file is unchanged

  # ================================================================ AC4: writes from elsewhere are refused

  @ac4 @e2e @security
  Scenario Outline: A write that fails a proxy check is refused like the existing POST routes, and nothing is spawned
    Given the stub CLI log is empty and snap-1 has no motion-picks.json
    When a POST with a valid body is sent to /api/motion/picks with <request>
    Then the answer status is <status>
    And the stub CLI log is still empty
    And no motion-picks.json or house-defaults.yaml is written

    Examples:
      | request                                               | status |
      | Origin http://evil.example                            | 403    |
      | Origin null                                           | 403    |
      | no Origin header                                      | 403    |
      | Sec-Fetch-Site cross-site                             | 403    |
      | Content-Type text/plain                               | 415    |
      | Content-Type application/x-www-form-urlencoded        | 415    |
      | Host evil.example and Origin http://evil.example      | 403    |
      | Host evil.example:<ui port>                           | 403    |
      | a Forwarded or X-Forwarded-Host header                | 403    |

  @ac4 @e2e @security
  Scenario: A demo frame cannot write
    Given a demo frame (sandboxed, opaque origin)
    When its script sends a POST to the app's /api/motion/picks
    Then the request carries Origin null and is refused with 403 (the frame's CSP connect-src 'none' also blocks it)
    And nothing is spawned or written

  @ac4 @node @e2e @security
  Scenario: An oversized body is refused before any spawn
    When a POST to /api/motion/picks has a body (or a Content-Length) larger than the route's cap
    Then the answer is 413 with code "invalid-config" and field "body"
    And nothing is spawned and nothing is written

  @ac4 @e2e @edge
  Scenario Outline: Other methods on the save route do nothing
    When a <method> request is sent to /api/motion/picks
    Then it is not handled as a save (405, or the proxy's refusal for a write)
    And nothing is spawned

    Examples:
      | method |
      | GET    |
      | PUT    |
      | DELETE |

  @ac4 @node @security
  Scenario: Every write route passes the same proxy checks, so the save route will get the UI token with them
    Given the per-launch UI token does not exist yet (backlog ui-per-launch-token)
    When the proxy matcher and the write-route list are checked
    Then /api/motion/picks is covered by ui/proxy.ts exactly as /api/priorities, /api/measure, /api/queue,
      /api/goto and /api/flows are, with no route-specific bypass
    And the route itself adds no origin or token logic of its own
    And when the token check lands in proxy.ts it refuses a POST to /api/motion/picks without the token,
      as it does for the others, with no change to this route

  # ================================================================ AC5: reduced motion shows the end state and says so

  @ac5 @e2e
  Scenario Outline: Under the OS reduced-motion setting each demo shows its end state, or says it has none
    Given the browser context has reducedMotion "reduce"
    When the person opens the page and the frame of <demo> has loaded
    Then the frame's src has ?motion=reduce (and no theme query) and its document's <html> has data-motion="reduce"
    And the frame reports endState <endState>
    And no animation in the frame is running after that report
    And the card shows the chip <chip> outside the frame
    And the card says <copy>
    And the option's reducedMotion text is shown after it
    And across the real pinned catalogue (179 options, end-state-counts.json) the reports are 118 played (every
      scroll reveal among them), 57 forced and 4 rest (kit-press, ha-new-outline-squish, kit-title-morph,
      kit-navigation-line), as docs/motion-offer.md states; the fixture covers one option per row

    Examples:
      | demo                                    | endState | chip                  | copy                                                                                                    |
      | an option with play()                   | played   | "End state shown"     | "Reduced motion is on: this shows the end state, without movement."                                     |
      | a hover or focus option without play()  | forced   | "End state shown"     | "Reduced motion is on: this shows the end state, without movement."                                     |
      | a press-only option without play()      | rest     | "Resting state shown" | "Reduced motion is on: this demo has no still end state; it shows its resting state, without movement." |
      | a scroll option (a scroll reveal)       | played   | "End state shown"     | "Reduced motion is on: this shows the end state, without movement."                                     |

  @ac5 @e2e
  Scenario: A forced end state applies the hover and focus rules without hovering
    Given reduced motion and a hover option whose :hover rule sits inside @media (hover: hover)
      (and one whose :focus-within rule styles a ::before)
    When its frame has loaded
    Then the stage target carries data-mk-end
    And its computed style equals the style it has when hovered (or focused) with motion off

  @ac5 @e2e
  Scenario: A private demo under reduced motion shows its resting state, with no reducedMotion text
    Given reduced motion and a private entry with a demo frame
    When it has loaded
    Then the card shows "Resting state shown" and "Reduced motion is on: this demo has no still end state;
      it shows its resting state, without movement." and no other reduced-motion sentence

  @ac5 @e2e
  Scenario: The page toggle turns the demos to their end states
    Given the OS does not ask for reduced motion
    And "Show demos without motion" is not pressed (aria-pressed false)
    When the person presses it
    Then it is pressed (aria-pressed true) with a ✓ icon
    And every frame reloads with ?motion=reduce and reports its endState, and each card shows its chip and copy
    When the person presses it again
    Then the frames reload without motion=reduce and the chips and reduced-motion copy go away

  @ac5 @e2e
  Scenario: Under the OS setting the toggle is pressed, disabled and says why
    Given the browser context has reducedMotion "reduce"
    When the person opens the page
    Then "Show demos without motion" is aria-pressed true and aria-disabled true
    And beside it the page says "On, because your system asks for reduced motion."
    And pressing it changes nothing

  @ac5 @e2e
  Scenario: Without reduced motion the demos wait for Play
    Given no reduced-motion setting and the toggle not pressed
    When the page has loaded every frame
    Then no animation is running in any frame until Play (or the demo's own trigger) starts it
    And no card shows a case chip or reduced-motion copy

  # ================================================================ Accessibility (supports AC1, AC2, AC5)

  @ac1 @a11y @e2e
  Scenario: Keyboard reaches every control in a sensible order
    When the person tabs through the page
    Then the order is the header and snapshot link, the jump list and its toggle, then per kind the linked
      screenshot, "Note and default ↓" and "Clear pick", then per card the frame's own stops,
      the rating radios and "Pick", then the kind's note, default checkbox and "Next: <kind> ↓",
      then "Not offered here", "Picking as" and "Save picks"
    And Tab moves into each frame and back out of it
    And inside a frame the demo target is focusable (the keyboard twin of hover), not only Play
    And no frame takes focus on load
    And the per-card picture is not a tab stop

  @ac2 @a11y @e2e
  Scenario: Rating chips are a radio group with a visible focus ring
    When the person tabs to an option's rating group
    Then it is a fieldset with legend "Rate <option> (1 to 5)", with "Not rated" checked by default
    And arrow keys move within that option's group only
    And the focused chip's visible square shows the focus-ring outline with a 2 px offset (:focus-visible)

  @ac2 @a11y @e2e
  Scenario: "Pick" is a toggle button with a full name
    When the person focuses an option's Pick button
    Then it is a button of type "button" with the visible label "Pick" and the accessible name
      "Pick <option name>" (the option name is hidden text, no aria-label), with aria-pressed false
    And it is described by its card's budget badge
    When they press it with Enter or Space
    Then aria-pressed is true, its visible label still reads "Pick" (with a ✓ icon), the card shows a "Picked"
      badge outside the button, and the kind's summary (aria-live polite) announces the pick

  @ac1 @a11y @e2e
  Scenario Outline: The page has no axe violations, with the demo frames excluded by name
    Given the page in <scheme> colour scheme<reduced>
    When axe scans /motion/offer/snap-1 with the demo iframes excluded by the named frame exclusion
    Then there are no violations

    Examples:
      | scheme | reduced                       |
      | light  |                               |
      | dark   |                               |
      | light  | and reducedMotion "reduce"    |

  @ac1 @a11y @e2e @demo-host
  Scenario Outline: The embed document passes its own axe scan
    Given the browser's colour scheme is <scheme>
    When axe scans http://127.0.0.1:<demo port>/public/<pin commit>/embed/<option id> opened directly (no theme query)
    Then there are no violations
    And the document has a lang attribute and a non-empty <title>

    Examples:
      | scheme |
      | light  |
      | dark   |

  @ac1 @a11y @e2e
  Scenario: Errors and states are announced without relying on colour
    Given the page in each of its states (refused offer, unsaved, saving, saved, field error)
    When it is inspected with the accessibility tree
    Then the refused-offer panel uses role "alert", the save status and each kind's summary are aria-live polite
    And picked, chosen rating, budget fit, toggle and unsaved state each carry words or a ✓/● icon besides colour
    And icons are aria-hidden so screen readers hear only the words

  # ================================================================ Light, dark and mobile

  @ac1 @theme @e2e
  Scenario Outline: The page and its frames follow the colour scheme
    Given the browser's colour scheme is <scheme>
    When the person opens the page
    Then no demo frame's src has a theme query
    And each frame follows <scheme> itself: frame.js sets color-scheme on <html> and, in dark, data-cat-theme="dark"
      on the stage
    And each frame's background is the theme's paper colour from the first paint (no white flash)
    And the picked card shows the --verdigris-soft wash and the thread edge
    And a screenshot of the desktop page is taken for visual QA

    Examples:
      | scheme |
      | light  |
      | dark   |

  @ac1 @theme @e2e @edge
  Scenario: Changing the colour scheme while the page is open updates the frames
    Given the page is open in light
    When the colour scheme changes to dark
    Then each frame follows it live, without a reload and without a theme query
      (frame.js's matchMedia('(prefers-color-scheme: dark)') listener)

  @ac1 @mobile @e2e
  Scenario Outline: The page works on a phone
    Given a <width> px wide viewport in <scheme>
    When the person opens the page
    Then there is no sideways scroll
    And the cards take one column and each demo frame is full width and 312 px tall, never scaled
    And the rating chips, "Pick", "Clear pick" and the footer links are at least 44 px tall
    And the jump list is a "Kinds" disclosure, open on first load
    And the sticky save bar holds "Kinds", "Save picks" and the "Picking as" select
    And only one Save region and one "Save picks" button exist in the accessibility tree

    Examples:
      | width | scheme |
      | 390   | light  |
      | 390   | dark   |
      | 320   | light  |

  @ac1 @mobile @e2e @edge
  Scenario: On a short or zoomed screen the save bar is not sticky
    Given a viewport 500 px tall or less (for example 320 x 256 CSS px)
    When the person scrolls the page
    Then the save bar sits at the end of the page and does not cover the content

  @ac1 @e2e
  Scenario: On desktop the demo slot is a fixed 312 px at full card width
    Given a 1440 px wide viewport
    When the person opens the page
    Then each demo frame is 312 px tall at the card's full width and has no transform or zoom

  # ================================================================ The fold (orchestrator ruling 2026-12-31, PR #71)
  # Each offered kind is a native <details>; its <summary> holds the kind's heading, its option count, the current
  # pick and that pick's rating. The page was 28k px tall on desktop and 60k px on a phone.

  @ac1 @e2e @fold
  Scenario: The first kind and any kind with a house default or a saved pick start open
    Given an offer whose first kind holds a house default and whose second kind has neither
    When the person opens the page
    Then the first kind's fold is open and the second kind's fold is closed
    Given an offer with no house defaults and no saved picks
    Then only the first kind's fold is open
    Given a saved pick in the second kind
    When the page is opened again
    Then the second kind's fold is open too, with its saved pick pressed

  @ac1 @e2e @fold
  Scenario: A closed kind loads no demo frame
    Given a kind whose fold is closed
    Then the DOM holds no iframe under that kind (0) and no "Your site" picture, and no request goes to its demos
    When the person opens it
    Then its public frames load and report
    When the person closes it
    Then its frames are gone from the DOM (0 iframes), and reopening loads them again

  @ac1 @a11y @e2e @fold
  Scenario: The fold's summary is a keyboard toggle with no animation
    Given the focus on a closed kind's summary
    When the person presses Enter
    Then the kind opens
    When the person presses Space
    Then it closes, and the summary keeps the focus with a visible focus ring, in forced colours too
    And no animation runs on the page when it opens or closes
    And the kind's name stays an h2 inside the summary and names the kind's region

  @ac2 @e2e @fold
  Scenario: The summary shows the kind's pick and its rating as they change
    Given the house default picked and not rated in the first kind, and no pick in the second
    Then the first kind's summary says "Picked: <option> · not rated · not saved" and the second says "No pick"
    When the person picks an option in the second kind and rates it 4
    Then its summary says "Picked: <option>" and "rated 4"; a rating on another option does not change it
    When the rating goes back to "Not rated", the summary says "not rated"; after "Clear pick" it says "No pick"
    And a saved pick with a saved rating of 4 shows "Picked: <option> · rated 4"

  @ac2 @e2e @fold
  Scenario: Save keeps and posts a closed kind's unsaved changes
    Given the person picked, rated and wrote a note in a kind and then closed it
    Then the closed kind holds no frame, its summary still shows the pick, and "Unsaved changes: 3" counts them
    When the person saves
    Then the body sent to the CLI holds that kind's pick, note and rating
    And the kind stays closed, and reopened it shows what was saved

  @ac1 @e2e @fold
  Scenario Outline: A jump link opens a closed kind before focusing its heading
    Given the second kind's fold is closed
    When the person follows <link>
    Then the kind opens, its heading has the focus and its frames load

    Examples:
      | link                                          |
      | its row in the side jump list                 |
      | "Next: <kind> ↓" at the end of the first kind |
      | its row in the phone Kinds sheet (390 px)     |

  @ac2 @e2e @fold
  Scenario: A refused field in a closed kind opens the kind and takes the focus
    Given a note holding an e-mail address in a kind whose fold is closed
    When the person saves and the CLI refuses the note
    Then the status says "Not saved: 1 note needs a change (<kind>). Nothing was written."
    And the kind's fold is open and the note has the focus, marked aria-invalid, with its error under it

  # Independent review of PR #71 (2026-12-31): ui/e2e/motion-offer-ac.spec.ts, describe "PR #71 review".

  @ac2 @e2e @edge @review
  Scenario: A saved pick the rebuilt offer no longer holds is not restored, and saving still works
    Given motion-picks.json holds a private pick and its rating for a kind
    And the offer was built again without the private checkout, so the kind lists no private entry
    When the page opens
    Then that kind is open with no pick, and says "Your saved pick “<id>” is no longer offered here; pick again or leave it."
    And its note and default are empty
    When the person saves
    Then the body sent holds neither the stale pick nor its rating, and the status says "Saved at"

  @ac2 @e2e @review
  Scenario: A refusal marks the field in the kind it names
    Given notes in the first and the second kind, and the second kind's fold closed
    When the person saves and the refusal names field "note", list "picks", pick 1 and kind <second kind>
    Then the status says "Not saved: 1 note needs a change (<second kind>). Nothing was written."
    And the second kind opens and its note has the focus, marked aria-invalid, with its error under it
    And the first kind's note is not marked

  @ac2 @e2e @review
  Scenario: Leaving with unsaved changes asks first; leaving with none does not
    Given no unsaved changes
    Then following an in-app link leaves at once, and closing the page asks nothing
    Given an unsaved pick
    When the person follows an in-app link
    Then the browser asks "You have unsaved changes. Leave this page without saving them?"
    And dismissing it keeps the page and the pick; accepting it leaves
    And closing the page fires the browser's beforeunload dialog

  @ac1 @e2e @security @review
  Scenario: The private merge's reason and note never reach the browser
    Given an offer whose private.reason and private.note hold a planted string
    When the page is fetched
    Then neither the HTML nor the page data holds it, and the tile says "Failed: the private checkout could not be read"

  @ac2 @e2e @review
  Scenario: An edit made while a save is in flight is still unsaved after the save
    Given the CLI answers late
    When the person saves and rates an option while "Saving…" shows
    Then the body sent holds no rating, the status says "Saved at"
    And "Unsaved changes: 1" shows beside it and in the jump list

  @ac2 @ac3 @e2e @review
  Scenario: Clearing a pick clears its note and default, on screen and in the save
    Given the house default picked, with a note and "my default" checked
    When the person presses "Clear pick" (or presses the picked option's Pick again)
    Then the note is empty and "my default" is unchecked, and a pick made later starts with neither
    When the person saves
    Then the body sent holds no pick for that kind

  @ac3 @e2e @edge @review
  Scenario: A house-defaults.yaml past its size limit says so
    Given the CLI refuses house-defaults.yaml with reason "too-large" (409)
    When the person saves
    Then the status says "✕ Not saved: these defaults would make house-defaults.yaml larger than its size limit, so it was not changed. Nothing was written; mark fewer picks as your default."
    And a house-defaults.yaml refused without that reason still says it could not be read
