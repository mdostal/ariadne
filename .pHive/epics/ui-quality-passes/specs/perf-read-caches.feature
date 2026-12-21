Feature: t-048 read caches checked by stat before hashing, and summarizeRun kept across listings

  Scenario: Stat before hash (AC 1)
    Given a scores.json or graph.json whose sha256 was recorded on an earlier read
    When the file is requested again
    Then it is opened through openIn() and stamped with fstat on that descriptor (device, inode, size, mtimeNs, ctimeNs)
    And the recorded sha256 is used when the stamp is unchanged and settled, without reading a byte
    And the sha256 stays the key of scoredCache, parsedCache, quantilesCache and graphTargets

  Scenario: A warm states-table read hashes nothing (AC 2)
    Given a measured crawl-set member whose files have not changed
    When loadScores and then leafQuantiles run twice
    Then hashCounter shows 0 bytes hashed by the second pair
    And ui/e2e/perf/read-cache-budget.spec.ts asserts `read-warm-bytes-hashed` (<= 0) on a perf instance

  Scenario Outline: A same-size rewrite is hashed again (AC 3)
    Given a cached scores.json
    When it is rewritten with other content of the same size <how>
    Then the next read hashes it again and serves the new content

    Examples:
      | how                                                     |
      | in place, on the same inode, with the mtime put back    |
      | by an atomic rename                                      |
      | in place less than a second after the last change       |

  Scenario: Listings keep each run's summary (AC 4)
    Given listRuns, listCrawlSets or listSnapshots was called once
    When it is called again with unchanged files
    Then no graph.json, scores.json or checkpoint.json content is read and no byte is hashed
    When one run's graph.json, scores.json or checkpoint.json changes
    Then that run alone is read and summarised again
    And staleness is judged on every call, so an overlay change shows without any run file changing

  Scenario: Symlinks still refused (AC 5)
    Given a warm cache
    When scores.json or graph.json is swapped for a symlink out of the runs root
    Then loadScores is NotFoundError, the listing drops the snapshot or counts scores as absent, as before

  Scenario: Guards hold (AC 6)
    Then the import-graph tests, the export allowlist of src/read/index.ts and the configHash pin are unchanged

  Scenario: Staleness never served for other bytes (AC 7)
    Given a measured snapshot
    When graph.json changes after the measure
    Then loadScores and the listing report 'graph-changed', and the measured bytes read as current again
