// The `ariadne judge` usage text, apart from src/judge/cli.ts so the CLI's usage loads none of the judge code.
export const JUDGE_USAGE =
  `  ariadne judge <run-dir|set-dir|set-id> [--compliance-url <url>] [--profile sells,kids,ugc,email,ai,accounts]
                [--no-compliance] [--no-motion] [--no-cta] [--no-browser]
                (tools-judge.json per member run, docs/judge.md: dostal-tools' prelaunch-compliance-check
                 (legal items and axe accessibility, on the site's start URL origin; headless Chromium, read only,
                 not legal advice), the @dostal/motion-transitions motion audit over the stored graph
                 (missing high-craft transitions per screen, ranked by impact: options, not failures) and the
                 CTA check over the stored graph (generic main-action labels, with a hint each: suggestions).
                 From the pinned dostal-tools checkout (configs/dostal-tools.json, scripts/dostal-tools.sh);
                 a missing checkout skips the part. \`ariadne summarize\` adds all three beside dead clicks)`;
