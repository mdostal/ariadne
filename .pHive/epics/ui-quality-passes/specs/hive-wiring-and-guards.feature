# Story hive-wiring-and-guards (epic ui-quality-passes, step 4).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/hive-wiring-and-guards.yaml. Paths are repository paths; "relative path" in a guard report is
# relative to the ui/ root that was scanned (the real ui/ or a temporary copy of it).
# Tests: test/ui-source-guards.test.ts, test/ui-motion-guard.test.ts (exceptions in
# test/ui-guard-exceptions.ts); AC1 and AC2 are checked by reading the two .pHive files.
Feature: Hive wiring for a built UI, source guards that walk the tree, and a guard on motion
  Every later UI story adds files under ui/. A file is guarded because it exists, not because someone
  named it, and the locked rule "nothing animates beyond the progress bar" has a check.

  # ---------- AC1: the project profile ----------
  Scenario: The profile says the UI is built
    Given .pHive/project-profile.yaml after the story
    When line 7 is read
    Then it says the UI is built
    And it does not say "not built yet" or "CLI only today"

  Scenario: Next.js is a framework, not a plan
    Given .pHive/project-profile.yaml
    When tech_stack is read
    Then tech_stack.frameworks lists Next.js beside playwright
    And tech_stack.planned no longer lists Next.js

  Scenario: The three interface paths are named
    Given .pHive/project-profile.yaml
    When the ui_plan block is read
    Then it names ui/, src/viewer and src/guide-client

  # ---------- AC2: the three concerns ----------
  Scenario Outline: A new concern is complete
    Given .pHive/cross-cutting-concerns.yaml parses as YAML
    When the concern with id <id> is read
    Then it has a name, a description, applies_when, a planning_prompt and an implementation_checklist

    Examples:
      | id                  |
      | ui-sandbox-only     |
      | mobile-clean-checks |
      | ui-guard-coverage   |

  Scenario: The three existing concerns are unchanged
    Given the concerns file at 3cd84ec and after the story
    When documentation, crawl-safety and snapshot-schema-sync are compared
    Then each is byte for byte the same

  # ---------- AC3: the walk ----------
  Scenario: The inline-style, colour-literal and palette-token guards walk ui/app and ui/lib
    Given the real ui/ tree
    When the guards run
    Then they read every ts, tsx and css file under ui/app and ui/lib (outside build output)
    And no named file list (TABLE_SOURCES, NEW_SOURCES) bounds them
    And they assert that the walk saw at least one file in ui/app and one in ui/lib
    And they print the number of files walked, which equals "git ls-files ui/app ui/lib | wc -l"
    And they report nothing

  Scenario: A palette token outside the ten fails
    Given a temporary copy of ui/app and ui/lib
    When a new stylesheet references var(--score-9)
    Then the guard reports "palette token: <relative path>"

  Scenario: A palette token declared outside globals.css fails
    Given a temporary copy of ui/app and ui/lib
    When a new stylesheet declares --score-1
    Then the guard reports "palette token declared outside globals.css: <relative path>"

  # ---------- AC4: the exception list ----------
  Scenario: The inline-style exceptions are exactly the three ScreenshotOverlay style props
    Given test/ui-guard-exceptions.ts
    When its inline-style section is read
    Then it holds three entries, all in ui/app/components/ScreenshotOverlay.tsx, at lines 187, 200 and 319
      (at 7567073), each with a reason
    And on the real tree each entry matches exactly one style prop

  Scenario: The colour-literal exceptions are exactly the five named files
    Given test/ui-guard-exceptions.ts
    When its colour-literal section is read
    Then it names exactly ui/app/globals.css, ui/app/components/graph.css, ui/app/components/ScreenshotOverlay.css,
      ui/app/sets/[setId]/flows/flows.css and ui/app/components/AppGraph.tsx, each with a reason
    And on the real tree each of them holds a colour literal

  Scenario: A fourth style prop fails, even in ScreenshotOverlay.tsx
    Given a temporary copy of ui/app and ui/lib
    When a fourth `style={` is added to ScreenshotOverlay.tsx, with the same text as an excepted one
    Then the guard reports "inline style: app/components/ScreenshotOverlay.tsx"

  # ---------- AC5: planted source violations ----------
  Scenario Outline: A planted file is caught with no list or exception edited
    Given a temporary copy of ui/app and ui/lib that scans clean
    When <path> is planted holding <code>
    Then the guard reports exactly "<rule>: <path>"
    And test/ui-guard-exceptions.ts and the test files are unchanged

    Examples:
      | path                    | code                                         | rule           |
      | app/planted-i.tsx       | export const I = () => <div style={{}} />;  | inline style   |
      | lib/planted-j.ts        | export const J = "#ff0000";                  | colour literal |
      | app/planted-k.css       | .k { color: rgb(255 0 0); }                  | colour literal |

  # ---------- AC6: the motion guard ----------
  Scenario: The tree at the base passes the motion guard
    Given ui/ outside node_modules, .next, test-results and playwright-report
    When test/ui-motion-guard.test.ts walks it
    Then it reports nothing
    And the only motion it meets is .job-bar .sweep in ui/app/globals.css: the rule, its @keyframes
      job-sweep and its reduced-motion override, each a written exception with a reason

  Scenario: React's transitions are not motion
    Given a file that calls useTransition and startTransition
    When the motion guard scans it
    Then it reports nothing

  # ---------- AC7: planted motion examples ----------
  Scenario Outline: Each motion pattern is caught and named with its file
    Given a temporary copy of ui/ that scans clean
    When <path> is planted holding <code>
    Then the motion guard reports exactly "<rule>: <path>"

    Examples:
      | path                        | code                                                            | rule                    |
      | app/planted-transition.css  | .x { transition: opacity 0.2s; }                                | transition              |
      | app/planted-animation.css   | .y { animation: spin 1s linear infinite; }                      | animation               |
      | app/planted-scroll.css      | html { scroll-behavior: smooth; }                               | scroll-behavior: smooth |
      | lib/planted-smooth.ts       | el.scrollIntoView({ behavior: "smooth" })                       | behavior: "smooth"      |
      | lib/planted-animate.ts      | el.animate([{ opacity: 0 }, { opacity: 1 }], 200)               | .animate(               |

  Scenario: A second animation in globals.css itself is caught
    Given a temporary copy of ui/
    When a rule with another selector and an animation is appended to app/globals.css
    Then the motion guard reports "animation: app/globals.css"

  # ---------- AC8: the suite and the bounds of the change ----------
  Scenario: The suite holds and the change stays in its files
    Given the story's changes
    When "scripts/env.sh npm test" and "scripts/env.sh npm run typecheck" finish
    Then both exit 0
    And no file under ui/ or src/ changed
    And git status shows only the story's seven files, beside its spec and step markers

  # ---------- Review fixes (review of 755bed5: NEEDS_FIXES) ----------
  Scenario Outline: A colour literal in an excepted file, outside its allowance, fails
    Given a temporary copy of ui/app and ui/lib
    When <code> is appended to <path>
    Then the guard reports "colour literal: <path>"

    Examples:
      | path                                  | code                                             |
      | app/components/AppGraph.tsx           | a literal outside the twelve fallback lines      |
      | app/components/AppGraph.tsx           | a second copy of an excepted fallback line       |
      | app/components/graph.css              | a literal in a rule, not a token declaration     |
      | app/globals.css                       | a literal in a rule, not a token declaration     |
      | app/sets/[setId]/flows/flows.css      | a literal beside a token declaration on one line |
      | app/components/ScreenshotOverlay.css  | a third copy of an excepted literal line         |

  Scenario: A new token declaration in a token stylesheet is allowed
    Given a temporary copy of ui/app and ui/lib
    When a rule declaring --graph-node-ring: #123456 is appended to graph.css
    Then the guard reports nothing

  Scenario Outline: Every spelling of a style prop is an inline style
    Given a temporary copy of ui/app and ui/lib
    When a file holding <form> is planted
    Then the guard reports "inline style: <relative path>"
    And a variable named style is not reported

    Examples:
      | form                         |
      | style={…}                    |
      | style ={…}                   |
      | style= {…}                   |
      | style= with { on a new line  |
      | el.style = {…}               |

  Scenario Outline: The other kinds of motion are caught
    Given a temporary copy of ui/ that scans clean
    When a file holding <example> is planted
    Then the motion guard reports exactly "<rule>: <path>"

    Examples:
      | example                                                | rule                    |
      | <animate>, <animateTransform>, <animateMotion>, <set attributeName> | SVG animation |
      | @view-transition, view-transition-name, startViewTransition(, <ViewTransition>, viewTransition: true in next.config.mjs | view transition |
      | "transition":, WebkitTransition:, style["transition"], TRANSITION: | transition   |
      | setProperty("animation-duration", …), Animation-Name:  | animation               |
      | el.style.scrollBehavior = "smooth", style["scrollBehavior"] = "smooth" | scroll-behavior: smooth |
      | cy.animation(…), animate: true                         | cytoscape animation     |
      | cy.animate(…)                                          | .animate(               |

  Scenario: ui/ has exactly the top-level source folders the guards expect
    Given ui/
    When its top-level folders other than build output, dependencies, test reports and public are listed
    Then they are exactly app, e2e, lib and scripts
    And a new folder such as ui/components is seen and fails the assertion
