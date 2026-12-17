# Story: ui-scaffold-guards (epic ui-complexity-scoring, step 1d)
# Loopback Next.js UI scaffold: Host check on all methods, write guard, CSP and isolation headers,
# bind proof, argv-only CLI spawn with a (subcommand, verb) allowlist, job polling and axe-clean e2e.
# Every [SEC ...] scenario comes from .pHive/specialist-phases/security:plan-audit/ui-complexity-scoring/verdict.md.
#
# Test homes:
#   ui/e2e/guards.spec.ts    Host, write guard, id validation, forwarding headers, logging, image optimizer
#   ui/e2e/headers.spec.ts   CSP and isolation headers, second-origin framing, no CSP console errors
#   ui/e2e/jobs.spec.ts      job state walk, cancel argv, error codes, axe on every page
#   ui/scripts/check-bind.mjs  bind proof from /proc/net/tcp{,6}
#   test/jobs-cli.test.ts    `ariadne jobs list|cancel`, `ariadne ui` options and env
#   test/read-jobs.test.ts   loadJob / listJobs (and READ_INPUT_CASES rows in test/read.test.ts)
#   test/ui-source-guards.test.ts  source scans (SEC MOD-1, MOD-3)
#   test/ui-ariadne-argv.test.ts   buildArgv / runAriadne (SEC MOD-2)

Feature: Host check on every method and path

  Background:
    Given the production standalone build is started by Playwright on 127.0.0.1:3201
    And ARIADNE_BIN is the absolute path of the stub ariadne, which logs its argv to ARIADNE_STUB_LOG

  Scenario Outline: a hostile Host is refused on GET
    When a GET for "<path>" is sent with raw node:http and Host "evil.example"
    Then the response status is 403
    Examples:
      | path                               |
      | /                                  |
      | /api/jobs/20261120T000000Z-ab12    |

  Scenario Outline: a loopback Host passes
    When a GET for "<path>" is sent with Host "<host>"
    Then the response status is <status>
    Examples:
      | path                            | host            | status |
      | /                               | 127.0.0.1:3201  | 200    |
      | /                               | localhost:3201  | 200    |
      | /api/jobs/20261120T000000Z-ab12 | 127.0.0.1:3201  | 404    |
      | /api/jobs/20261120T000000Z-ab12 | localhost:3201  | 404    |

  Scenario: forwarding headers are refused [SEC MIN-4]
    When a GET for "/" carries "X-Forwarded-Host: 127.0.0.1:3201"
    Then the response status is 403
    When a GET for "/" carries "Forwarded: host=127.0.0.1:3201"
    Then the response status is 403

  Scenario: there is no image optimizer [SEC MIN-4]
    Given next.config.mjs sets images.unoptimized to true
    When GET "/_next/image?url=%2Ffavicon.ico&w=64&q=75" is sent
    Then the response status is 400 or 404

Feature: Write guard before any spawn

  Scenario Outline: a rejected write never reaches the CLI
    Given the stub log is empty
    When a POST to "/api/jobs/20261120T000000Z-ab12" with body {"action":"cancel"} carries <headers>
    Then the response status is <status>
    And the stub log is still empty
    Examples:
      | headers                                                          | status |
      | Origin "http://evil.example", Content-Type application/json      | 403    |
      | Host "evil.example:3201", Content-Type application/json          | 403    |
      | Content-Type "text/plain"                                        | 415    |

  Scenario Outline: a Server Action POST is answered 415 and nothing runs [SEC MOD-3]
    When a POST to "/" carries "Next-Action: x" and Content-Type "<type>"
    Then the response status is 415
    And the stub log is still empty
    Examples:
      | type                              |
      | text/plain;charset=UTF-8          |
      | multipart/form-data; boundary=x   |

  Scenario: each rejection writes one stderr line without the body [SEC MIN-3]
    When a request is rejected by the proxy with a body containing "SECRET-BODY-MARKER"
    Then the server's stderr gains exactly one line for it
    And that line holds an ISO time, the method, the path, the Host, the Origin and the reason
    And no stderr line contains "SECRET-BODY-MARKER"

Feature: Job id validation

  Scenario Outline: a malformed job id is 404 and touches nothing outside ARIADNE_HOME/jobs
    When GET "/api/jobs/<id>" is requested
    Then the response status is 404
    Examples:
      | id              |
      | ../x            |
      | ..%2Fx          |
      | abc             |
      | (300 x 'a')     |

  Scenario: loadJob and listJobs validate and confine [SEC MOD-4]
    Given ARIADNE_HOME/jobs holds a valid status, a symlinked status file pointing outside ARIADNE_HOME, and a malformed name
    When listJobs() is called
    Then only the valid status is listed
    And loadJob() returns null for the symlinked id, for '../x' and for an absolute path
    And READ_INPUT_CASES in test/read.test.ts has rows for loadJob, and listJobs is exempt as options-only

Feature: Job progress page

  Scenario: the job walks through its states and is cancelled
    Given the e2e writes ARIADNE_HOME/jobs/<id>.json with state "queued"
    When /jobs/<id> is open
    Then the page shows "Queued" and "Waiting to start."
    When the e2e rewrites the file to state "running" with progress phase "crawl", done 3, total 10
    Then the page shows "Running" and a progressbar with aria-valuenow 3 and aria-valuemax 10
    When the user presses Cancel
    Then exactly one POST is sent and the stub log gains exactly the argv "jobs cancel --json -- <id>"
    And the stub marks the job cancelled
    And the page shows "Cancelled" and "You cancelled this job. Nothing partial was saved."
    And polling stops: no GET /api/jobs/<id> is sent after the terminal state

  Scenario: cancel requested is shown while the owner finishes its step
    Given a running job with cancelRequested true
    Then the page shows "Cancel requested", "Stopping after the current step." and a disabled Cancel

  Scenario: done
    Given a job in state "done"
    Then the page shows "Done" and "Finished in n s."

  Scenario Outline: a failed job shows only the designed message
    Given a failed job whose error is { code: "<code>", message: "RAW-ERROR-TEXT" }
    When /jobs/<id> renders
    Then it shows the title "<title>" and the G1 message for <code>
    And the page never contains "RAW-ERROR-TEXT"
    Examples:
      | code           | title                                  |
      | stale-graph    | Snapshot changed during the run        |
      | lock-held      | Another crawl holds the lock           |
      | invalid-config | Config or snapshot failed validation   |
      | not-found      | Not found                              |
      | running        | Already running                        |
      | cancelled      | Cancelled                              |
      | crashed        | Job stopped unexpectedly               |
      | internal       | Something went wrong in Ariadne        |

  Scenario: the jobs API projection [SEC MIN-3]
    Given a failed job with error.message "RAW-ERROR-TEXT" and lastRunDir "/pantheon/x/runs/run-123"
    When GET /api/jobs/<id> is requested
    Then the JSON has error.code but no error.message
    And lastRunDir is "run-123"

  Scenario: every page is axe-clean
    When "/" and "/jobs/<id>" in every state above are scanned with @axe-core/playwright (wcag2a, wcag2aa, wcag21a, wcag21aa)
    Then there are zero violations

Feature: Headers on every response [SEC MAJ-1]

  Scenario Outline: CSP and isolation headers
    When "<request>" is fetched with raw node:http
    Then Content-Security-Policy has default-src 'self', script-src 'self' 'nonce-<value>', object-src 'none', base-uri 'none', form-action 'self' and frame-ancestors 'none'
    And script-src has neither 'unsafe-inline' nor 'unsafe-eval'
    And X-Frame-Options is DENY, Cross-Origin-Resource-Policy is same-origin, X-Content-Type-Options is nosniff, Referrer-Policy is no-referrer
    And no Access-Control-Allow-* header is present
    Examples:
      | request                                 |
      | GET /                                   |
      | GET /api/jobs/<existing id>             |
      | a proxy 403 (Host evil.example)         |
      | a proxy 415 (POST text/plain)           |
      | a 404 (GET /no-such-page)               |

  Scenario: the nonce is per request
    When GET / is fetched twice
    Then the two script-src nonces differ

  Scenario: the UI cannot be framed by another origin
    Given a second node:http server on another local port serving a page that iframes "/" and "/jobs/<id>"
    When Chromium loads that page
    Then neither frame renders the UI (no "Ariadne" text and no app DOM in the frame)
    And the stub log stays empty

  Scenario: no CSP violation on the app's own pages
    When "/" and "/jobs/<id>" load in Chromium
    Then the console reports no Content-Security-Policy violation

Feature: Bind proof [SEC MAJ-2]

  Scenario Outline: every way to start the UI listens on 127.0.0.1 only
    Given `npm --prefix ui run build` has run through scripts/env.sh
    When check-bind starts "<command>" with <env>
    Then the LISTEN sockets on the port in /proc/net/tcp and /proc/net/tcp6 are exactly 127.0.0.1
    Examples:
      | command                      | env                                         |
      | npm start                    | HOSTNAME=0.0.0.0                            |
      | npm run dev                  | HOSTNAME=0.0.0.0                            |
      | npm run start:standalone     | HOSTNAME=0.0.0.0                            |
      | ariadne ui --port $PORT      | HOSTNAME=0.0.0.0 HOST=0.0.0.0 ARIADNE_UI_HOST=0.0.0.0 |
      | ariadne ui --port $PORT      | HOSTNAME unset                              |

  Scenario Outline: there is no host option
    When `ariadne ui <args>` runs
    Then it exits 2 as an unknown option and starts nothing
    Examples:
      | args               |
      | --host 0.0.0.0     |
      | --hostname x       |

Feature: Jobs CLI

  Scenario: cancel a queued job
    Given ARIADNE_HOME/jobs/<id>.json in state queued
    When `ariadne jobs cancel --json -- <id>` runs
    Then ARIADNE_HOME/jobs/<id>.cancel exists
    And the status is "cancelled" with error null and a finishedAt
    And stdout is { ok: true, data: <JobStatus> }

  Scenario: cancel a running job
    Given a running job
    When `ariadne jobs cancel <id> --json` runs
    Then the .cancel sentinel exists, cancelRequested is true and the state stays running

  Scenario: cancel a terminal job is idempotent
    Given a done job
    When it is cancelled
    Then ok is true and the status is unchanged, and the sentinel is written

  Scenario: cancel an unknown or malformed id
    When `ariadne jobs cancel --json -- 20261120T000000Z-zzzz` runs for an id with no status file
    Then stdout is { ok: false, error: { code: "not-found", ... } } and the exit code is non-zero

  Scenario: list marks crashed jobs
    Given a running job whose pid is dead and heartbeatAt is 121 s old
    When `ariadne jobs list --json` runs
    Then that job is listed with state "failed" and error.code "crashed"
    And the status file was rewritten atomically
    And a running job with a live pid, or a fresh heartbeat, stays running
    And `--active` lists only queued and running jobs

Feature: ariadne ui

  Scenario: no build
    Given ui/.next/standalone does not exist
    When `ariadne ui` runs
    Then it exits non-zero with a message naming "scripts/env.sh npm --prefix ui run build"

  Scenario: after a build
    When `ariadne ui` runs
    Then the standalone server starts with HOSTNAME=127.0.0.1, PORT=3200 (or --port), ARIADNE_HOME and ARIADNE_RUNS passed through
    And HOST and ARIADNE_UI_HOST are removed from the child environment
    And ARIADNE_BIN is the absolute path of its own CLI entry

Feature: runAriadne argv convention [SEC MOD-2]

  Scenario: buildArgv token shapes
    Then buildArgv(['jobs','cancel'], {}, ['<id>']) is ['jobs','cancel','--json','--','<id>']
    And an option value is one '--name=value' token and a boolean is a bare '--name'

  Scenario Outline: pairs outside the allowlist are rejected before any spawn
    When runAriadne is called with <pair>
    Then it rejects and nothing is spawned
    Examples:
      | pair            |
      | flows export    |
      | flows rename    |
      | queue run       |
      | queue rm        |
      | crawl           |
      | ui              |

  Scenario: ARIADNE_BIN must be set and absolute; ARIADNE_CALLER=ui is set
    When ARIADNE_BIN is unset or relative
    Then runAriadne returns error code 'internal' and spawns nothing
    When ARIADNE_BIN is an absolute stub
    Then the child env has ARIADNE_CALLER=ui
    And args longer than 512 characters or with control characters are rejected

  Scenario: the jobs cancel argv runs against the real CLI
    Given a temp ARIADNE_HOME with a queued job
    When the argv from buildArgv is run with node --import tsx src/cli.ts
    Then the job is cancelled

Feature: Source guards [SEC MOD-1, MOD-3]

  Scenario: forbidden constructs fail the guard
    When the guard scans ui/app and ui/lib
    Then it finds no dangerouslySetInnerHTML, innerHTML/outerHTML assignment, eval call or Function constructor
    And no 'use server' directive anywhere under ui/ outside node_modules and .next
    And a planted violation in a temp copy makes the scan fail

Feature: Dependencies and host rule [SEC MOD-8]

  Scenario: exact pins and audit gate
    Then next, react and react-dom in ui/package.json are exact versions and ui/package-lock.json exists
    And every scripted install uses `npm ci`
    And `npm --prefix ui run test:audit` passes

  Scenario: the suites pass under scripts/env.sh
    When `scripts/env.sh npm test`, `npm run typecheck` and `npm --prefix ui run test:e2e` run
    Then all pass, NEXT_TELEMETRY_DISABLED=1 is set, caches and ARIADNE_HOME are under /pantheon and the sandbox HOME stays empty
