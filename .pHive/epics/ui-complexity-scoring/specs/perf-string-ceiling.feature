# Performance audit (Epic 1 post-exec), major finding / Recommended Change 1.
# Source: .pHive/specialist-phases/performance-audit/ui-complexity-scoring/audit.md
# Whole-graph JSON.stringify hits V8's maximum string length (2^29-24 chars) below the old
# 20,000-state default: graph.json (pretty) between 8,200 and 8,500 states, checkpoint.json between
# 13,600 and 13,750 states at flayr desktop density. Streaming the writes is deferred to t-046.

Feature: Full mode stays below the whole-graph serialization limit

  Rule: budget.hardMaxStates defaults to 5,000 and may not exceed 5,000

    Scenario: The default ceiling is 5,000
      Given a config without budget.hardMaxStates
      When it is built
      Then budget.hardMaxStates is 5000 and MAX_HARD_MAX_STATES is 5000
      And hardStateCeiling of a budget without hardMaxStates is 5000

    Scenario: A ceiling above 5,000 is refused with the limit and the reason
      Given a config with budget.hardMaxStates 5001, 20000 or 1000000
      When it is built
      Then it fails invalid-config with a message naming "up to 5000"
      And the message says graph.json and checkpoint.json would pass V8's maximum string length

    Scenario: configHash is unchanged for a default config
      Given the default config and the config with hardMaxStates 5000
      Then both hash to 888a02c1e51b762436501771debdc13722ba9c9404d016971b44520c3995dbe1
      And a non-default hardMaxStates (500) still changes the hash
      And test/helpers.ts hashedConfigFields leaves hardMaxStates out at 5000

  Rule: A crawl stops before a whole-graph write can pass the string limit (size-ceiling)

    Scenario: The size estimate stops the crawl gracefully
      Given a crawl whose string limit is injected small (CrawlOptions.stringLimitChars)
      When the last checkpoint.json string reaches 80% of that limit
      Then exploring stops at the next safe point
      And the snapshot is budget-exhausted with a stopReason starting "size-ceiling"
      And the final checkpoint.json and graph.json are written and parse as JSON
      And readGraphJson reads the graph.json

    Scenario: A write that would pass the limit never throws out of the crawler
      Given a checkpoint.json string longer than the string limit
      When the crawler writes the checkpoint
      Then it keeps the previous checkpoint.json, logs the refusal and stops with size-ceiling
      And no RangeError escapes the crawl

    Scenario: graph.json falls back to compact JSON when the pretty form would pass the limit
      Given a graph whose pretty JSON is longer than the limit and whose compact JSON fits
      When writeGraphJson writes it
      Then graph.json holds the compact JSON, which parses to the same graph

    Scenario: A resume of a size-capped member stops at once
      Given a member that stopped with size-ceiling
      When it is resumed with the same limit
      Then it stops before any browser or request, budget-exhausted size-ceiling, with no new state

    Scenario: The run queue treats size-ceiling as finished
      Given a queued full-mode job whose member stops with size-ceiling
      When the worker runs a cycle
      Then the member is budget-exhausted in set.json, the job is done, and no further cycle runs it

  Rule: The size is max(characters, UTF-8 bytes) (review fix round 1)
    # Node's readFileSync(path, 'utf8') refuses a file over V8's string limit in UTF-8 bytes
    # (ERR_STRING_TOO_LONG), which a non-ASCII graph reaches before it does in characters.

    Scenario: A CJK site stops on bytes before characters
      Given a crawl of a CJK site with an injected limit L (a character and a byte limit)
      When checkpoint.json reaches 80% of L in bytes while still under 80% in characters
      Then the crawl stops budget-exhausted with a stopReason starting "size-ceiling"
      And checkpoint.json and graph.json are at most L bytes and read back
      And a resume, seeded from the checkpoint's byte size, stops at once and reads it back

    Scenario: Readers decode from bytes
      Given a graph.json of more UTF-8 bytes than V8's string limit but fewer characters
      Then readFileSync(path, 'utf8') throws ERR_STRING_TOO_LONG
      And readGraphJson reads it (readFileSync(path).toString('utf8'))

    Scenario: The injected limit is validated
      Given stringLimitChars 0, -1, 1.5, NaN or Infinity
      Then the Crawler is refused with ConfigError
      And a limit above MAX_JSON_CHARS is held to MAX_JSON_CHARS
