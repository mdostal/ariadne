Feature: The view manifest (contracts C1 and C15)
  One YAML file per view under scenarios/ui-quality/views/, the sizes table
  scenarios/ui-quality/sizes.yaml, and scripts/ui-quality/manifest.ts, the only reader of both.

  Background:
    Given the committed files under scenarios/ui-quality/

  Scenario: Eighteen entries, one file each, no personas
    When the loader reads scenarios/ui-quality/views/
    Then it returns exactly 18 entries with the ids home, set, features, flows-table, flow-detail,
      suggestions, viewport-compare, states-table, state-detail, app-overview, app-graph, progress, job,
      priorities, not-found, viewer-graph, viewer-table and guide-card
    And each file is named "<id>.yaml"
    And each file has "schema: 1"
    And no file has a "personas" key

  Scenario: The route walk matches route files to entries by source
    Given the 15 entries of kind route
    When the test walks ui/app/**/page.tsx plus ui/app/not-found.tsx
    Then every route file is the source of exactly one entry
    And every route entry's source is one of those files

  Scenario: A route file with no entry fails the walk and is named
    Given a scratch copy of ui/app with one extra page.tsx
    When the walk runs over the copy
    Then the check fails
    And the failure names the extra file

  Scenario: Field shapes of every entry
    When each entry is validated
    Then kind is route, viewer or guide
    And page_states maps each state name to the seed-index key "<view id>.<state name>"
    And primary is a non-empty selector
    And scroll_stops is a list of fractions from 0 to 1 that starts with 0
    And sizes, checks and tests are lists
    And exceptions and budgets are lists that may be empty

  Scenario: The three non-route entries
    When their checks and sizes are read
    Then viewer-graph and viewer-table list checks 1, 2, 3, 7 and 8
    And guide-card lists checks 1, 2, 3 and 7
    And all three list the sizes desktop and phone

  Scenario Outline: The loader rejects a bad view file and names the file and the reason
    Given a scratch views folder holding a copy of state-detail.yaml changed by <change>
    And a thresholds file supplied by the test whose exception_rules are inline-link and equivalent
    When the loader reads it
    Then it throws
    And the message names the file
    And the message names <reason>

    Examples:
      | change                                               | reason                |
      | adding the key "colour: red"                         | unknown key "colour"  |
      | setting "schema: 2"                                  | unknown schema 2      |
      | adding the size id "watch" to sizes                  | unknown size "watch"  |
      | adding the key "personas: [phone-check-in]"          | the personas key      |
      | giving its exception the rule "nearby"               | unknown rule "nearby" |

  Scenario: The loader refuses a file over 64 KiB
    Given a scratch views folder holding a 65 KiB view file
    When the loader reads it
    Then it throws and names the file and the size limit

  Scenario: The walk sees every route file name Next.js accepts
    Given a scratch copy of ui/app with a page.js, a page.jsx, a page.ts and a nested not-found.tsx
    When the walk runs over the copy
    Then each of the four is named as a route file with no entry

  Scenario: An alias bomb is refused quickly and by name
    Given a view file under 4 KiB holding nine levels of nine aliases each
    When the loader reads it
    Then it throws a ManifestError naming the file and the node budget within 2 seconds

  Scenario: Only regular files are read, and JSON targets are bounded
    Given a view file, a YAML file and a budgets file that are links to /dev/zero
    And a seed index over 1 MiB
    When the loader reads each
    Then it refuses each without reading it and names the file

  Scenario: Messages never serialise a parsed value
    Given a view file whose schema is a 5000-character string
    When the loader reads it
    Then the message describes the value by type and at most 80 characters

  Scenario: primary and the page states without it
    Then check 11 and capture use an entry's primary where it matches and #main otherwise
    And every view file says so

  Scenario: Cross-references without their target files are not yet checkable
    Given no seed index, thresholds file or budgets file is passed
    When the loader builds the cross-reference report for the committed files
    Then every page-state key, exception rule and budget id is reported "not yet checkable"
    And none of them is reported "valid"
    And every size id is reported "valid" against sizes.yaml

  Scenario: Cross-references against stand-in target files
    Given a stand-in seed index, thresholds file and budgets file written by the test
    When the loader builds the cross-reference report
    Then a page-state key present under the entry's seed set is "valid" and one absent is "invalid"
    And an exception rule that is a key of exception_rules is "valid" and one that is not is "invalid"
    And a budget id present in budgets.json is "valid" and one absent is "invalid"

  Scenario: The loader is the only reader of the manifest files
    When the repository's code is searched for a reader of scenarios/ui-quality/views/ or sizes.yaml
      and for an import of the YAML parser
    Then no file but scripts/ui-quality/manifest.ts names a manifest path or imports the parser
    And a script that parses its own YAML through the exported readYaml passes the search
    And a planted file that imports the parser or names a manifest path is found

  Scenario: Page states per brief rule (g)
    Given each route entry
    When its page_states are read
    Then it lists each of empty, error, partial coverage, stale and not-measured that its view renders
      and stored data selectable by route parameters can show, and the job states where the view has them
    And a comment in the file names each state the view has that no seed can select by route parameters
      (the root-wide empty and error states of home and progress), and that loading and the route-level
      error boundary do not exist

  Scenario: The sizes table
    When scenarios/ui-quality/sizes.yaml is loaded
    Then it has "schema: 1"
    And exactly these eight ids with these values:
      | id               | width | height | scale | touch |
      | desktop          | 1440  | 900    | 1     | false |
      | desktop-suite    | 1280  | 720    | 1     | false |
      | phone            | 390   | 844    | 2     | true  |
      | tablet           | 768   | 1024   | 2     | true  |
      | tablet-landscape | 1024  | 768    | 2     | true  |
      | half-window      | 720   | 900    | 1     | false |
      | reflow           | 320   | 844    | 2     | true  |
      | zoom             | 720   | 450    | 2     | false |

  Scenario: Route template fill and the manifest hash
    Given the entry viewport-compare and seed-index params for snapshotId, setId and stateId
    When its route template is filled
    Then every "{name}" part is replaced by the URI-encoded param
    And a missing param throws and names it
    And the manifest's SHA-256 is stable across two loads and changes when one file's bytes change

  Scenario: [SEC MIN-3] The parser is pinned and used safely
    Then package.json names js-yaml at an exact version with no range
    And the loader parses with the parser's default schema and no custom tag
    And the loader refuses a file over 64 KiB

  Scenario: The finished story
    When "scripts/env.sh npm test" and "scripts/env.sh npm run typecheck" run
    Then both exit 0
    And "npm ci" succeeds from the committed package-lock.json
    And "git status --porcelain" shows only the files listed in files_to_modify
