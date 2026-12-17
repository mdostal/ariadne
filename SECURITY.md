# Security

## Reporting a problem

Please report security problems privately, through GitHub's
[private vulnerability reporting](https://github.com/mdostal/ariadne/security/advisories/new) for
this repository. Do not open a public issue. Expect a first reply within a week.

These problems are in scope:

- a way for a crawl to send a mutating request, or press a destructive control, that the safety
  rules should have blocked
- a way to make the review UI listen beyond 127.0.0.1, or to make it run anything other than the
  `ariadne` CLI
- secrets or session files leaking into runs, logs, screenshots or reports
- path escapes out of `ARIADNE_HOME` or the runs root

## Supported versions

Only the latest release gets fixes before 1.0.

## Using Ariadne safely

- Crawl only apps you are allowed to crawl, and sign in only as test users.
- Keep `ARIADNE_HOME` private. It holds session files under `auth/`.
- Screenshots mask password, one-time-code and card fields, plus anything the crawler typed into.
  Add `screenshots.maskSelectors` for anything else that should not be stored.
