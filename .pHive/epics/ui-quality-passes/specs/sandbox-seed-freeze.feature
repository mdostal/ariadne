# Story: sandbox-seed-freeze (epic ui-quality-passes, step 2)
# A frozen, indexed and archived seed: `scripts/ui-sandbox.sh seed` builds <root>/seed (home/, runs/,
# seed-index.json, contract C16) once, freezes it under seed_id and archives it; `start` serves fixture data
# from a verified copy of it (contract C6 seed_id).
#
# Files:
#   scripts/ui-sandbox.sh                  the `seed` verb; `start` verifies, copies and restamps
#   ui/e2e/fixtures/make-sandbox-seed.ts   the nine generators, the worst-case generator, the larger crawl
#   test/ui-sandbox-seed.test.ts           this story's tests (stand-in seeds; no crawl)
#   scenarios/ui-quality/seed.id           the committed id of the frozen seed
#   scenarios/ui-quality/seed-index.json   a committed copy of the frozen seed's index
#
# Test homes: test/ui-sandbox-seed.test.ts runs every scenario below except those tagged @real, which the
# story's test step runs once by hand on the real seed and records in the story report.

Feature: One seed, built once, verified on every start

  Background:
    Given a sandbox root <root> under /pantheon
    And the seed folder is <root>/seed
    And the archive folder is /pantheon/shared/ariadne/ui-quality/seed-archive (a folder of the test's own under $TMPDIR in tests)
    And the committed id is the one line of scenarios/ui-quality/seed.id at HEAD (<root>/seed.id for a test root)

  # ---------------------------------------------------------------- what seed runs

  @real
  Scenario: seed runs the generators, then the larger crawl, and records its budget
    Given no seed and no archive
    When `scripts/env.sh scripts/ui-sandbox.sh seed` runs
    Then make-runs, make-table-set, make-compare-set, make-features-set, make-flows-set, make-graph-color-set,
      make-overview-set, make-suggestions-set, make-tree-snapshot and make-worst-case-set run, in that order,
      into the seed's runs/ and home/
    And then the fixture app is crawled as one crawl set at desktop, tablet and mobile at the budget written in
      ui/e2e/fixtures/make-sandbox-seed.ts, and that set is measured
    And the budget is printed, and recorded with the wall time and the load average in <root>/seed-build.json

  Scenario: the seed crawl has a lock and a home of its own
    Given a canary folder handed in as the caller's ARIADNE_HOME
    When seed runs a generator
    Then the generator's ARIADNE_LOCK is <seed folder>/crawl.lock and its ARIADNE_HOME is <seed folder>/home
    And its ARIADNE_RUNS is <seed folder>/runs
    And nothing in its environment names /pantheon/shared/ariadne/home/crawl.lock or the canary
    And the canary has the same listing before and after

  Scenario: the seed generator refuses an environment outside the seed folder
    When make-sandbox-seed.ts runs with ARIADNE_LOCK, ARIADNE_HOME or ARIADNE_RUNS not inside its seed folder
    Then it exits non-zero before it writes anything or starts a crawl

  # ---------------------------------------------------------------- the seed and its index

  Scenario: the finished seed holds three things
    When the seed is listed
    Then it holds exactly home/, runs/ and seed-index.json
    And the index has schema 1, seed_id and sets
    And every page-state key of the worst-case generator's summary is under sets.worst-case with its params and clock unchanged
    And the page states of the other generators and the crawl are under sets.default
    And every params value names an id that exists in the seed
    And home.loaded, progress.loaded and not-found.loaded have empty params

  Scenario: an index entry naming an id the seed does not hold is refused
    Given a generator summary whose entry names a snapshot id that is not under runs/
    When seed indexes it
    Then seed exits non-zero with seed-params-missing and leaves no seed

  Scenario: seed_id is a hash over the seed's file hashes
    Given a seed
    When seed_id is recomputed: SHA-256 of the sorted lines "<path> <file SHA-256>" for every file under home/ and runs/,
      then the line "seed-index.json <SHA-256 of the index with seed_id blanked>"
    Then it equals the seed_id in seed-index.json
    And changing one byte of any file changes it

  Scenario: the frozen seed is read-only
    Then every folder of the seed has mode 0500 and every file 0400

  # ---------------------------------------------------------------- no-op, restore, refusal to regenerate

  Scenario: a second seed is a no-op
    Given a seed that verifies
    When seed runs again
    Then it exits 0, runs no generator and no crawl
    And every file of the seed and the archive keeps its hash and modification time

  Scenario: a seed that no longer verifies is never regenerated
    Given a seed one of whose files was altered
    When seed runs
    Then it exits non-zero with seed-mismatch and runs no generator

  Scenario: the archive is kept outside the working scratch
    Given a frozen seed
    Then the archive folder holds <seed_id>.tar and <seed_id>.sha256, the second holding the SHA-256 of the first

  Scenario: a lost seed is restored from its archive with the same id
    Given a frozen seed and its archive
    And the seed folder is deleted
    When seed runs
    Then the seed is back, runs no generator, has the same seed_id and passes start's verification

  Scenario: a damaged archive is refused
    Given an archive whose bytes differ from its .sha256, or that holds a link or a path outside home/, runs/ and seed-index.json
    When seed restores from it
    Then it exits non-zero with archive-corrupt and leaves no seed

  Scenario: no seed is regenerated while an archive exists
    Given no seed and an archive whose id is not the committed one
    When seed runs
    Then it does not generate a new seed

  # ---------------------------------------------------------------- start

  Scenario: start refuses a seed that does not verify
    Given a seed in which one file was altered, or removed, after freezing
    When start runs
    Then it exits non-zero with seed-mismatch, serves nothing and leaves no instance

  Scenario: start refuses a self-consistent seed whose id is not the committed one [SEC MAJ-2]
    Given a self-consistent seed whose seed_id differs from the committed id
    When start runs
    Then it exits non-zero with seed-mismatch and serves nothing

  Scenario: start refuses without a committed id
    Given a seed and no committed id
    When start runs
    Then it exits non-zero with seed-id-not-committed

  Scenario: start writes seed_id
    Given an intact seed
    When start runs
    Then state.json's seed_id is the seed's id

  Scenario: content_sha256 is taken after the copy and the restamp [SEC MAJ-2]
    Given an instance started from the seed
    Then a fresh content hash of the untouched instance equals state.json's content_sha256
    And start has no option that names a source folder for a fixture instance

  Scenario: only restamped entries change, and only in the instance
    Given a seed whose index marks one job entry clock restamped and another clock static
    When an instance is started
    Then the restamped job's heartbeatAt in <instance>/home is within a few seconds of the start time
    And every static job file is byte-identical to the seed's
    And no file in the seed folder changed

  Scenario: no set.json path leads out of the instance [SEC MIN-2]
    Given an instance started from the seed
    Then no runDir or configPath string of any set.json under <instance>/runs resolves outside the instance
    And a seed whose set.json names an absolute runDir outside the instance is refused with set-path-outside-instance

  Scenario: two instances from one seed
    When two instances are started from one seed
    Then they listen on two different ports
    And each has its own copy under <instance>/home and <instance>/runs
    And both state files carry the same seed_id
    And the same route returns the same body from both

  # ---------------------------------------------------------------- the manifest and the record

  Scenario: the view manifest's keys are all in the seed index
    Given the committed copy of the frozen seed's index, whose seed_id is the committed id
    When loadManifest({ seedIndexPath }) reports cross-references
    Then no page-state key is invalid: the 15 route views find theirs under worst-case, the three non-route views under default

  @real
  Scenario: the first real seed is recorded
    Then the story report records the crawl budget, the crawl's wall time with the load average, the states per member,
      and the sizes on disk of the seed and its archive
    And a disk budget was written before the crawl started and the free space under /pantheon was checked against it
