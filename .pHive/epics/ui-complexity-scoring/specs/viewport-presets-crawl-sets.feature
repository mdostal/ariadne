Feature: Viewport presets and a crawl-set runner that holds one lock through a LockHandle
  Viewports are presets (desktop 1440x900, tablet 768x1024 touch, mobile 390x844 touch, `phone` an
  alias for mobile) or any `WxH[,touch]`. `ariadne crawl --viewports a,b,c` runs one snapshot per
  viewport, in order, as one crawl set: one lock acquisition, one set id, and a manifest at
  <runs root>/sets/<setId>/set.json (C10 CrawlSetManifest). Every `ariadne crawl` goes through
  runCrawlSet; a single `--viewport x` is a set of one. runCrawlSet acquires the lock through
  acquireLockHandle() exactly once when it is not handed a LockHandle (`lockHeld`), never when it is,
  and releases only a handle it acquired (R22: acquireLock is not re-entrant).

  Background:
    Given the fixture app is running locally (test/fixtures/server.ts) with the standard robots.txt
    And every test uses a temp ARIADNE_LOCK and a temp runs root, never the machine lock

  # ---------- AC1: presets ----------

  Scenario: The default viewports are the three presets
    Given a config with no viewports
    When the config loads
    Then DEFAULT_VIEWPORTS is exactly
      | name    | width | height | isMobile | hasTouch |
      | desktop | 1440  | 900    |          |          |
      | tablet  | 768   | 1024   | true     | true     |
      | mobile  | 390   | 844    | true     | true     |
    And the loaded config's viewports equal DEFAULT_VIEWPORTS

  Scenario: `phone` is an alias for the mobile preset
    When the spec 'phone' is resolved
    Then it is the mobile preset (390x844, isMobile, hasTouch) with class 'mobile' and source 'preset'

  Scenario: A config entry overrides a preset without losing its class
    Given a config whose viewports.desktop is 1280x800
    When the spec 'desktop' is resolved
    Then it is 1280x800 with class 'desktop' and source 'preset'
    And a config-only name such as 'wide' resolves with class 'custom' and source 'custom'

  # ---------- AC2: WxH parsing ----------

  Scenario: A comma-separated --viewports list folds a bare `touch` into the WxH before it
    When the list 'desktop,1000x700,1200x800,touch' is split
    Then the specs are ['desktop', '1000x700', '1200x800,touch']
    And resolving them yields three ResolvedViewports:
      | name           | width | height | class   | source | isMobile | hasTouch |
      | desktop        | 1440  | 900    | desktop | preset |          |          |
      | 1000x700       | 1000  | 700    | custom  | custom |          |          |
      | 1200x800-touch | 1200  | 800    | custom  | custom | true     | true     |

  Scenario Outline: An invalid spec is a ConfigError before any browser launches
    When the list '<list>' is split and resolved
    Then a ConfigError is thrown
    And runCrawlSet with that list rejects with ConfigError without acquiring the lock or requesting anything

    Examples:
      | list             |
      | 0x700            |
      | huge             |
      | touch,desktop    |
      | desktop,touch    |
      | 1000x0           |
      | desktop,desktop  |
      | auto             |

  # ---------- AC3: a set of three under one lock ----------

  Scenario: runCrawlSet runs desktop, tablet and mobile under one lock acquisition
    Given runCrawlSet with viewports desktop,tablet,mobile, no lockHeld, and a counting deps seam
    When it runs
    Then acquireLockHandle was called exactly once, and the lock file named this pid during every member
    And three member snapshots were written, in the order desktop, tablet, mobile
    And each member's snapshot.crawlSet equals the set id and its viewport.class is desktop, tablet, mobile
    And each member's viewport has the preset size and no `source` field
    And <runs root>/sets/<setId>/set.json validates against CrawlSetManifest:
      setVersion 1, id `${target}-${role}-set-${stamp}`, mode 'bounded', breakpoints null,
      status 'complete', three member entries with snapshotId, runDir and a finished status
    And the lock is released afterwards

  # ---------- AC4: lockHeld ----------

  Scenario: A LockHandle passed as lockHeld is used, not acquired, and not released
    Given a LockHandle from acquireLockHandle(tempLock)
    When runCrawlSet runs with lockHeld set to it
    Then the deps seam's acquireLockHandle was never called
    And the lock file still exists after the run, held by this pid
    And handle.release() then removes it

  # ---------- AC5: lock held elsewhere ----------

  Scenario: The CLI refuses to start while another live process holds the crawl lock
    Given the test process holds ARIADNE_LOCK
    When `ariadne crawl --config <cfg> --viewports desktop,mobile` starts
    Then it exits non-zero with the LockError message ("Another crawl is running")
    And no set.json and no run directory was written, and the fixture saw no request

  # ---------- AC6: unfinished set and --resume-set ----------

  Scenario: A member stopped by --session-limit leaves the set unfinished, and --resume-set finishes it
    Given a set desktop,tablet,mobile where the tablet member hits its session limit
    When the runner exits
    Then desktop is a finished status, tablet is 'interrupted' with a snapshotId, mobile stays 'pending'
    And the set status is 'unfinished'
    When `ariadne crawl --config <cfg> --resume-set <setId>` runs
    Then the tablet member resumes from its checkpoint (same snapshotId, its states kept)
    And then the mobile member runs
    And set.json is 'complete' with three finished members

  # ---------- AC7: crawl safety at every viewport ----------

  Scenario: Risky controls are never requested at any viewport
    Given set crawls at desktop, tablet and mobile from the v1 home and from the wizard's step 3
    When the set crawls finish
    Then per member, the fixture request log never shows /deleted, /signup-done, /checkout or /v2/api/publish
    And every request that reached the server was GET
    And the wizard's Publish is a mapped blocked edge (activated false, to null) at every viewport

  # ---------- AC8: suite and host rule ----------

  Scenario: The suite passes through scripts/env.sh and HOME stays empty
    When `npm test` and `npm run typecheck` run through scripts/env.sh
    Then both pass, every crawl-set test uses a temp ARIADNE_LOCK, and the sandbox HOME is empty afterwards
