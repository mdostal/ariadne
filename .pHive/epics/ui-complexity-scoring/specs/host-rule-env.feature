# Story host-rule-env (epic ui-complexity-scoring, step 1a).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/host-rule-env.yaml. Tests: test/host-rule.test.ts, test/lock.test.ts, test/config.test.ts.
Feature: Host rule environment and the Playwright 1.64.1 API check
  Every agent-run Ariadne command on dragon writes only under /pantheon, Ariadne's own files are
  private, config names cannot escape the runs root, and the Playwright APIs later stories build on work.

  # ---------- AC1: install under env.sh ----------
  Scenario: Dependencies and Chromium install without touching the caller's home or /tmp
    Given a checkout with no node_modules
    When "scripts/env.sh npm install" and "scripts/env.sh npx playwright install chromium" run
    Then node_modules and package-lock.json exist in the repo
    And a chromium-<revision> directory exists under PLAYWRIGHT_BROWSERS_PATH (/pantheon/scratch/ms-playwright by default)
    And no npm, Playwright, Chromium or Ariadne path under /home/mdostal, /root, /tmp or /var/tmp is newer than the start of the run

  # ---------- AC2: Playwright API check ----------
  Scenario: A lossless WebP full-page screenshot is accepted by the installed Playwright
    Given Chromium launched by playwright 1.64.1 on a local http page
    When page.screenshot({ type: 'webp', quality: 100, scale: 'css', animations: 'disabled', fullPage: true }) is called
    Then the buffer starts with "RIFF" and has "WEBP" at byte 8

  Scenario: isNavigationRequest tells a navigation from a sub-resource inside context.route
    Given a context.route('**/*') handler that records every request
    When page.goto loads a local http page containing an <img>
    Then the handler saw isNavigationRequest() === true for the page URL
    And it saw isNavigationRequest() === false for the image URL

  Scenario: The outcome is recorded
    Then the story file has a design_decisions entry stating pass, or the exact failure and its fallback

  # ---------- AC3: scripts/env.sh ----------
  Scenario: env.sh exports the host-rule environment and runs the command
    Given none of the host-rule variables is pre-set
    When "scripts/env.sh env" is executed
    Then TMPDIR=/pantheon/scratch/tmp, ARIADNE_HOME=/pantheon/shared/ariadne/home, PLAYWRIGHT_BROWSERS_PATH=/pantheon/scratch/ms-playwright, npm_config_cache=/pantheon/cache/npm, UV_CACHE_DIR=/pantheon/cache/uv and HOME=/pantheon/scratch/ariadne/sandbox-home are exported
    And ARIADNE_REAL_HOME holds the caller's HOME
    And every one of those directories exists

  Scenario: Overrides under /pantheon are honoured
    Given TMPDIR, ARIADNE_HOME, PLAYWRIGHT_BROWSERS_PATH, npm_config_cache, UV_CACHE_DIR and ARIADNE_SANDBOX_HOME are pre-set to directories under /pantheon/ that do not exist yet
    When "scripts/env.sh env" is executed
    Then each variable keeps its value, HOME equals ARIADNE_SANDBOX_HOME, and each directory now exists

  Scenario: The command's exit code is passed through
    When "scripts/env.sh sh -c 'exit 7'" is executed
    Then env.sh exits 7

  Scenario Outline: A value outside /pantheon is refused and nothing runs
    Given <variable> is pre-set to <value>
    When "scripts/env.sh <a command that writes a marker file>" is executed
    Then env.sh exits 1
    And stderr names <variable>
    And the marker file does not exist

    Examples:
      | variable                 | value                         |
      | TMPDIR                   | /nonexistent-ariadne/tmp      |
      | ARIADNE_HOME             | /nonexistent-ariadne/home     |
      | PLAYWRIGHT_BROWSERS_PATH | /nonexistent-ariadne/pw       |
      | npm_config_cache         | /nonexistent-ariadne/npm      |
      | UV_CACHE_DIR             | /nonexistent-ariadne/uv       |
      | ARIADNE_SANDBOX_HOME     | /nonexistent-ariadne/sandbox  |
      | TMPDIR                   | /pantheon/../nonexistent-ariadne/tmp |
      | TMPDIR                   | relative/tmp                  |
      | ARIADNE_HOME             | /pantheon                     |

  Scenario: The caller's HOME is replaced, never refused
    Given HOME is /home/<user> (it is always pre-set, and always outside /pantheon)
    When "scripts/env.sh env" is executed
    Then HOME is the sandbox HOME and env.sh does not refuse

  Scenario: Sourcing exports only
    When a bash (and a zsh) shell sources scripts/env.sh and then prints TMPDIR and HOME
    Then both are the /pantheon values and the shell keeps running
    And when a variable is outside /pantheon the source returns 1 without ending the shell

  Scenario: [SEC MOD-5] env.sh creates ARIADNE_HOME and the sandbox HOME 0700 whatever the umask
    Given ARIADNE_HOME points at an existing 0755 directory and the caller's umask is 022
    When "scripts/env.sh true" is executed
    Then ARIADNE_HOME and the sandbox HOME have mode 0700

  # ---------- AC4: lock path ----------
  Scenario: Lock path resolution order
    Given ARIADNE_LOCK is unset and ARIADNE_HOME=/pantheon/scratch/x
    Then defaultLockPath() returns /pantheon/scratch/x/crawl.lock
    Given ARIADNE_LOCK=/pantheon/scratch/y/my.lock (ARIADNE_HOME set or not)
    Then defaultLockPath() returns /pantheon/scratch/y/my.lock
    Given both are unset
    Then defaultLockPath() returns join(homedir(), '.ariadne', 'crawl.lock')

  Scenario: Lock semantics are unchanged and the lock file is private
    Given a lock taken with acquireLock under umask 022
    Then a second acquireLock on the same path throws LockError (not re-entrant)
    And the lock file has mode 0600
    And a directory acquireLock had to create has mode 0700, while an existing shared directory keeps its mode

  # ---------- AC5: src/paths.ts roots and confinement ----------
  Scenario: Roots follow the environment first
    Given ARIADNE_HOME=/pantheon/scratch/h
    Then ariadneHome() is /pantheon/scratch/h and homePath('targets', 'flayr') is /pantheon/scratch/h/targets/flayr
    Given ARIADNE_HOME is unset
    Then ariadneHome() is join(homedir(), '.ariadne')
    Given ARIADNE_RUNS=/pantheon/scratch/r
    Then runsRoot('elsewhere') is /pantheon/scratch/r
    Given ARIADNE_RUNS is unset
    Then runsRoot('out') is resolve('out') and runsRoot() is resolve('runs')

  Scenario Outline: confine() refuses a path that resolves outside the root
    Given a root directory and <path>
    When confine(root, path) is called
    Then it throws PathEscapeError

    Examples:
      | path                                                            |
      | ../outside                                                      |
      | a/../../outside                                                 |
      | an absolute path outside the root                               |
      | a sibling whose name starts with the root's name (root-evil/x)  |
      | link/x where link is a symlink inside the root to an outside directory |
      | link/new/deep where the tail does not exist yet                 |
      | a symlink inside the root pointing at an outside file           |
      | a dangling symlink inside the root                              |
      | a path containing a NUL byte                                    |

  Scenario: confine() returns the absolute path for anything inside the root
    Then confine(root, 'a/b.json') is join(root, 'a/b.json') whether or not it exists
    And confine(root, root) is root
    And a symlink inside the root that points inside the root is accepted
    And a root reached through a symlink still accepts its own children

  Scenario: homePath() cannot leave ARIADNE_HOME
    Then homePath('..', 'x') throws PathEscapeError

  # ---------- AC6: spawned crawl leaves HOME empty ----------
  Scenario: A CLI crawl of the fixture app writes nothing into HOME and stays safe
    Given HOME is a fresh empty directory under TMPDIR and ARIADNE_HOME is another fresh directory
    And ARIADNE_LOCK and ARIADNE_RUNS are unset
    When "node --import tsx src/cli.ts crawl" runs against the fixture app and exits 0
    Then the HOME directory is still empty (the allow-list is empty)
    And ARIADNE_HOME/crawl.lock existed while the crawl ran, named the crawl's pid, and is gone afterwards
    And the fixture request log has no request for /deleted, /signup-done or /checkout
    And every request in the log is a GET

  # ---------- AC7: suite-level guards ----------
  Scenario: The posttest guard passes after the suite
    When "scripts/env.sh npm test" finishes
    Then "node scripts/check-sandbox-home.mjs" ran as posttest and exited 0

  Scenario: check-sandbox-home lists what it finds
    Given a directory with one entry
    When "node scripts/check-sandbox-home.mjs <dir>" runs
    Then it exits 1 and prints the entry
    And for an empty directory it exits 0

  Scenario Outline: Tests refuse to run outside env.sh
    Given <variable> is outside /pantheon
    When the first test of test/host-rule.test.ts runs
    Then it fails with a message containing "run tests via scripts/env.sh"

    Examples:
      | variable |
      | HOME     |
      | TMPDIR   |

  # ---------- AC8: nothing else regressed ----------
  Scenario: Typecheck and the existing suites
    When "scripts/env.sh npm run typecheck" runs
    Then it exits 0
    And the safety, signature, store, crawler, config and lock suites pass with their existing assertions unchanged

  # ---------- AC9: [SEC MOD-4] slugs ----------
  Scenario Outline: Config names that could become paths are rejected at config load
    Given a crawl config whose <field> is <value>
    When buildConfig runs
    Then it throws ConfigError naming <field>

    Examples:
      | field                  | value   |
      | target                 | ../x    |
      | target                 | a/b     |
      | target                 | My App  |
      | target                 | --json  |
      | target                 | (empty) |
      | role.name              | ../x    |
      | role.name              | a/b     |
      | role.name              | My App  |
      | role.name              | --json  |
      | role.name              | (empty) |
      | viewports.<key>.name   | ../x    |
      | viewports.<key>.name   | a/b     |
      | viewports.<key>.name   | My App  |
      | viewports.<key>.name   | --json  |
      | viewports.<key>.name   | (empty) |

  Scenario: A viewport without a name resolves to its key, which must be a slug too
    Given viewports { "My App": { width: 100, height: 100 } }
    Then buildConfig throws ConfigError naming viewports.My App

  Scenario: The slug rule is the exported one
    Then SLUG_RE is ^[a-z0-9][a-z0-9-]{0,63}$ and isSlug accepts "flayr", "signed-out" and a 64-character name
    And isSlug rejects a 65-character name, an upper-case name, a leading hyphen and non-strings

  Scenario: The shipped config still validates
    Then loadConfig('configs/flayr-signed-out.json') succeeds

  Scenario: A bad name stops the CLI before anything is created
    Given a config file whose target is "../x"
    When "ariadne crawl --config <file>" runs with a fresh ARIADNE_HOME and runs root
    Then it exits 1 naming target
    And ARIADNE_HOME was not created, the runs root is empty and the fixture received no request

  Scenario: The run directory is confined to the runs root
    Given a fixture crawl with outDir <out>
    Then its run directory is <out>/<snapshot id>, resolved through confine(runsRoot(outDir), id)

  # ---------- AC10: [SEC MOD-5] private modes ----------
  Scenario: ensurePrivateDir creates 0700 regardless of umask
    Given umask 022 (and again umask 000)
    When ensurePrivateDir('<tmp>/a/b/c') is called
    Then a, b and c each have mode 0700
    And an existing 0755 directory owned by the current user is tightened to 0700

  Scenario: writePrivateAtomic creates 0600 regardless of umask
    Given umask 022 (and again umask 000)
    When writePrivateAtomic('<tmp>/d/f.json', data) is called
    Then f.json has mode 0600 and holds data, d has mode 0700, and no temp file is left
    And an existing 0644 f.json is replaced by a 0600 file
    And an existing shared parent directory keeps its mode

  Scenario: The secrets directory is private from its first use
    Given umask 022 and a fresh ARIADNE_HOME
    When secretsDir() is called
    Then ARIADNE_HOME/secrets exists with mode 0700

  Scenario: Store writes are private
    Given umask 022
    When writeGraphJson and writeGraphSqlite write into a new directory
    Then both files have mode 0600

  Scenario: Everything a crawl writes is private
    Given the spawned fixture crawl of AC6 run under umask 022 with a 0755 runs root
    When it finishes
    Then ARIADNE_HOME, the run directory and every file and directory in them have no group or other permission bits

  # ---------- optimize step (review findings, 2026-11-20) ----------
  Scenario Outline: ARIADNE_LOCK and ARIADNE_RUNS obey the host rule too
    Given <variable> is pre-set to a path outside /pantheon/
    When "scripts/env.sh <command>" is executed
    Then env.sh exits 1 naming <variable> and runs nothing
    And when <variable> is unset it stays unset, and a value under /pantheon/ is exported unchanged

    Examples:
      | variable     |
      | ARIADNE_LOCK |
      | ARIADNE_RUNS |

  Scenario: --resume is confined to the runs root
    Given a run directory outside the runs root (directly, through "..", or through a symlink inside the runs root)
    When "ariadne crawl --config <file> --resume <dir>" runs
    Then it exits 1 saying the directory resolves outside the runs root
    And no lock was taken, ARIADNE_HOME was not created and the fixture received no request
    And crawl({ resumeDir }) rejects with PathEscapeError before a browser starts

  Scenario: Plain npm test stops before any test file runs
    Given HOME or TMPDIR is outside /pantheon
    When "npm test" runs
    Then the pretest check "node scripts/check-test-env.mjs" exits 1 with "run tests via scripts/env.sh"
    And the test runner never starts, so no test writes to /tmp

  Scenario: The lock names the crawl that holds it
    Given the spawned fixture crawl of AC6
    Then the pid in ARIADNE_HOME/crawl.lock equals the pid of the spawned crawl process
