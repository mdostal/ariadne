# Owner decisions for plan ui-quality-passes

The security plan audit (`.pHive/specialist-phases/security:plan-audit/ui-quality-passes/audit.md`,
2026-12-01) left three decisions to the owner. This file holds one entry per decision: the finding it
comes from, what is asked, its state (`open`, or the owner's answer with its date) and what it gates.
Created by story `proof-grade-home`.

`scripts/ui-quality/judge-session.ts` and `scripts/ui-quality/simman-smoke.ts` read the **State** line of
the entry "Provider-side budget" before any keyed run: they refuse unless it reads `answered <date>: …`.

A later change to `scenarios/ui-quality/spend-limits.json` (the ceiling or the maximum cost per call) is
the owner's commit and is noted here with its date.

## Provider-side budget (MAJ-4)

- **Finding:** MAJ-4 (spend). The local controls (reserve before, settle after, metering inside a session,
  one host ledger, a ceiling read from one committed file) bound what a correct script spends. A budget or
  quota set at the provider, ideally on a key used only by this plan, would also bound a wrong one, and a
  key used only by this plan would keep a leak or an overrun from touching other users of a shared key.
- **Asks:** set a provider-side budget or quota (with its amount), or a key used only by this plan, or
  proceed on the local controls.
- **State:** answered 2026-12-01: proceed on the local controls. The plan's ceiling is USD 100 (read from
  `scenarios/ui-quality/spend-limits.json`), and no provider-side budget is set.
- **How the answer was given:** The orchestrator told the owner on 2026-12-02 (about 01:54Z) that it
  would treat 'proceed on the local controls, USD 100 ceiling, no provider-side budget' as answered unless
  told otherwise. The owner's next message ('naw that's fine … just keep at it') did not object. An explicit
  confirmation is requested before calibration-run spends.
- **Confirmed explicitly, 2026-12-02 (owner):** "if you spend less than 100$ and get the ENTIRETY of FLAYR
  judged, done, etc I'm ecstatic. HOWEVER, it all needs to be done after we do as much implementation as
  possible to clean up and reduce the amount of back and forth in there so that we hopefully just run the
  judgement big cost on flayr once to actually make useful changes." The USD 100 ceiling covers the whole
  plan including judging flayr; the flayr run happens once, last (planner decision 23, story flayr-judge-once).
- **Gates:** this story's first model call only (the keyed capture run of the proof). The local spend
  controls are required whatever the answer is.

## Advisory for weaknesses in published SimMan (MIN-5)

- **Finding:** MIN-5. The audit names weaknesses in the published SimMan (findings MOD-2, MOD-3 and
  MOD-4: a browser that inherits the key in a keyed `simman run`, config discovery and install scripts
  beside a pinned SHA, and scenario features that can type a host file, navigate to any URL, load sign-in
  state or run a plan a model wrote). SimMan's `SECURITY.md` asks for private reporting.
- **Asks:** whether to publish an advisory for them, and in what form; a PR that fixes one describes the
  change and not a way to misuse the released version.
- **State:** open.
- **Gates:** nothing.

## Tag ruleset and protected publish environment on firefly-events/simman (MOD-7)

- **Finding:** MOD-7 (the public repository). A pushed `v*` tag publishes SimMan to npm, and `main` is
  unprotected. This plan's pre-push hook refuses tag refs and pushes to `main` on this host only.
- **Asks:** a tag ruleset for `v*` and a protected environment on the publish job of
  firefly-events/simman, so a tag from anywhere cannot publish without the owner.
- **State:** open.
- **Gates:** nothing. The pre-push hook and the public-content check are required regardless.
