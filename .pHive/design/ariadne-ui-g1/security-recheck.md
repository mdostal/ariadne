# Security re-check: ui-design-pass (UI scope)

All four major-finding ACs are present in `.pHive/epics/ui-complexity-scoring/stories/ui-scaffold-guards.yaml`.

- Reviewer: security-reviewer
- Date: 2026-11-21 (UTC)
- Verdict: `.pHive/specialist-phases/security:plan-audit/ui-complexity-scoring/verdict.md`
- Checked file: `.pHive/epics/ui-complexity-scoring/stories/ui-scaffold-guards.yaml`

| # | Finding | Required AC (verdict) | Matching AC in ui-scaffold-guards.yaml | Result |
|---|---------|-----------------------|----------------------------------------|--------|
| 1 | MAJ-1 | Headers on every response | "[SEC MAJ-1] Given the production standalone build, when GET '/', GET /api/jobs/<id>, a proxy 403, a proxy 415 and a 404 are fetched with raw node:http, then every response carries `Content-Security-Policy` with `default-src 'self'`, `script-src 'self' 'nonce-<per-request value>'` and neither `'unsafe-inline'` nor `'unsafe-eval'` in script-src, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'` and `frame-ancestors 'none'`; plus `X-Frame-Options: DENY`, `Cross-Origin-Resource-Policy: same-origin`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; and no response carries any `Access-Control-Allow-*` header." (line 52) | present |
| 2 | MAJ-1 | Cross-origin framing | "[SEC MAJ-1] Given a page served by the e2e from a second local origin that embeds the UI's '/' and '/jobs/<id>' in an iframe, when it loads in Chromium, then the frame does not render the UI, and the stub CLI log stays empty." (line 53) | present |
| 3 | MAJ-2 | check-bind cases for `ariadne ui` | "[SEC MAJ-2] Given `ui/scripts/check-bind.mjs`, when it runs, then its cases include `ariadne ui --port $PORT` once with ambient `HOSTNAME=0.0.0.0` and `HOST=0.0.0.0` and once with `HOSTNAME` unset, and in both the kernel's listening sockets for that port (read from /proc/net/tcp and /proc/net/tcp6) are exactly 127.0.0.1: not 0.0.0.0, not ::, not an interface address." (line 54) | present |
| 4 | MAJ-2 | No host option or environment override | "[SEC MAJ-2] Given `ariadne ui --host 0.0.0.0` or `ariadne ui --hostname x`, when it runs, then it exits 2 as an unknown option; and no environment variable (HOST, HOSTNAME, ARIADNE_UI_HOST) changes the bind address." (line 55) | present |

This file is a presence re-check only. It records no new findings and no verdict; the security sign-off of record is the verdict named above.
