# Measure a UI change plugin (local preview)

One shared skill for Claude Code and Codex lives at
`plugins/ariadne-ui-change/skills/measure-ui-change`. It captures both versions,
reports structural complexity, current and new contrast failures, and navigable
features no longer observed. It does not claim a missing crawl entry proves a
feature was deleted.

This is an **unpublished preview**. The scoped npm package and shared marketplace
are separate release prerequisites. Do not register a name or submit this catalog
to a public directory without the owner's approval. The catalogs in this repo
are local install fixtures; they do not replace the planned shared marketplace.

## Prerequisite

Use Node 24+ and the Ariadne package prepared from this repository, with its
matching Playwright Chromium installed. Until the scoped package is approved,
use a local checkout or reviewed package tarball. The npm scope belongs solely
in the npm package's `package.json`; this plugin deliberately contains no copy
of it. Never fetch bare `npx ariadne`, which is an unrelated registry package.
An installed package's `node_modules/.bin/ariadne`, or this checkout's
`bin/ariadne.js`, is the CLI path passed to the sample.

For a checkout, install with `npm ci` and `npx --no-install playwright install
chromium`. Contributors must use the repo's `scripts/env.sh` wrapper and their
host's test policy. The plugin itself needs no npm dependencies, API keys, MCP
servers, hooks, accounts or access to this source repository after installation.

## Local marketplace installation

From the checkout root, in Claude Code:

```sh
claude plugin validate plugins/ariadne-ui-change
claude plugin validate .
claude plugin marketplace add .
claude plugin install ariadne-ui-change@ariadne-local-preview
claude plugin details ariadne-ui-change
```

Start a new session and invoke `/ariadne-ui-change:measure-ui-change` with the
app URL, before/after versions and the installed Ariadne CLI location.

For Codex clients with the plugin CLI:

```sh
codex plugin marketplace add .
codex plugin add ariadne-ui-change@ariadne-local-preview --json
```

Start a new session and request the `measure-ui-change` skill. On desktop clients,
install from the `ariadne-local-preview` marketplace in the plugin browser.
The two manifests reference the same skill; neither enables a background task.

Formats checked against the official [OpenAI plugin packaging documentation](https://developers.openai.com/plugins/build/plugins)
and [Claude Code marketplace documentation](https://code.claude.com/docs/en/plugins/create-marketplace).

## Sample acceptance check

Run the **installed copy** of `skills/measure-ui-change/scripts/sample.mjs`, using
the installed path returned by the client. It does not import repo code. Set
`CLI` to the absolute Ariadne JavaScript entrypoint and `SAMPLE_SCRIPT` to that
installed script:

```sh
node "$SAMPLE_SCRIPT" --cli "$CLI" --out "$PWD/new-sample-output"
```

The output directory must not exist; its parent must exist. The script serves
made-up pages on an ephemeral loopback port, crawls before/after sequentially at
desktop and mobile, audits both themes **before changing the served version**,
derives features and writes `report.md`, per-viewport Markdown and JSON evidence.
The server closes even when a command fails. It never publishes or uploads.

Inspect `pairs.json` and each pair's `graph.json`, `contrast.json`, `features.json`
and `diff.json`. Expected observations: higher after complexity, contrast failures
in both themes, and Archive no longer observed. Require both viewport members;
inspect completion/coverage instead of equating a zero CLI exit with passing
checks. The sample disables the host-load wait for its tiny fixture only.

For agent behavior, ask in each host: "Use measure-ui-change to run the bundled
sample using this Ariadne CLI and give me the before-and-after report." Check
that the answer identifies all three changes and calls out any coverage gaps.
CLI installation and a direct sample script run alone do not prove this agent
invocation acceptance test or a public clean-machine installation.

Before release: run the repository's full gate on a permitted runner, repeat the
sample with the cleanly installed scoped npm tarball, perform the above agent
invocation in both clients, and add the approved plugin source to the shared
marketplace. Public publishing remains a separate owner-approved action.
