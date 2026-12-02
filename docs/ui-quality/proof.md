# Proof: the home view judged end to end (story proof-grade-home)

Checkpoint C1 reads this file. Status: **written before the first model call; the live results follow
in the next commit.** Sections 2 to 4 hold what the audit requires to be on record before a provider's
first call (MOD-9, MAJ-4).

## 1. Checkpoint C1

To be filled from the live run.

## 2. The owner's answer that applies (MAJ-4)

`docs/ui-quality/owner-decisions.md`, entry "Provider-side budget": **answered 2026-12-01: proceed on the
local controls**, with the plan's ceiling of USD 100 and no provider-side budget set. The runner reads that
entry before it resolves a key (`checkOwnerDecision`). The local controls in force: a reservation before
the first call and a settled line after (host ledger `/pantheon/shared/ariadne/ui-quality/spend-ledger.jsonl`),
metering per `simman judge` invocation, and the ceiling and maximum cost per call read only from
`scenarios/ui-quality/spend-limits.json`.

## 3. Providers: the key's tier and the provider's terms (MOD-9)

Read on **2026-12-02**, before the first call to each provider.

| Provider | Key (tier or billing state) | Training on API inputs | Human review | Retention | Label |
|---|---|---|---|---|---|
| Google (Gemini API) | A Gemini API key in a GCP project of the account, resolved from the vault through GCP Secret Manager. The project's billing state **could not be read** with this host's gcloud account ("does not have permission to access projects instance"), so the key is treated as possibly **unpaid (free tier)**. | Unpaid Services: "Google uses the content you submit to the Services and any generated responses to provide, improve, and develop Google products and services and machine learning technologies". Paid Services: "Google doesn't use your prompts or responses to improve our products". | Unpaid: "human reviewers may read, annotate, and process your API input and output" (disconnected from the account and key first). Paid: not mentioned. | Paid: prompts and responses are logged "for a limited period of time, solely for detecting and preventing violations of the Prohibited Use Policy"; no period stated. Unpaid: no period stated. | **Terms may allow training on inputs** (if the key is on the unpaid tier) |
| Anthropic (Claude API) | An Anthropic API key on prepaid API credits of the account (commercial API). | Commercial Terms, section B: "Anthropic may not train models on Customer Content from Services." | The retention article mentions review for safety on "Covered Models" and for inputs flagged under the Usage Policy; it does not say the review is human. | API inputs and outputs are deleted "within 30 days of receipt or generation", except flagged content (up to 2 years), feedback (5 years) and legal holds. | No training on inputs |
| OpenAI | No API key for OpenAI in the vault (the one OpenAI entry is a Codex sign-in, not an API key). | not read: not tried | | | not tried |

Sources: Gemini API Additional Terms of Service, effective 2026-03-23 (aistudio.google.com/docs/terms);
Gemini pricing page, "Used to improve our products": free tier Yes, paid tier No
(aistudio.google.com/docs/pricing); Anthropic Commercial Terms of Service, effective 2025-06-17
(anthropic.com/legal/commercial-terms); Anthropic privacy article "How long do you store my organization's
data?" (privacy.claude.com).

Only fixture data is sent: the image is of a `data: fixture` sandbox instance (story criterion; the runner
refuses any other). The image contains the hostile strings of `ui/e2e/fixtures/hostile.ts`, which the
judge reads as data.

## 4. Prices and the maximum cost per call

Read on **2026-12-02**. USD per 1M tokens; output prices include thinking tokens.

| Model | Input | Output | Source |
|---|---|---|---|
| `gemini-2.5-flash` | 0.30 | 2.50 | Deprecated; "Effective December 1, 2026, the endpoint automatically routes API requests to `gemini-3.5-flash-lite`", billed "at Gemini 3.5 Flash-Lite rates" (aistudio.google.com/docs/deprecations) |
| `gemini-3.5-flash-lite` | 0.30 | 2.50 | aistudio.google.com/docs/pricing, paid tier |
| `claude-sonnet-4-6` | 3.00 | 15.00 | platform.claude.com/docs/en/about-claude/pricing |

These are `PRICES` in `scripts/ui-quality/ledger.ts`.

`max_cost_per_call_usd` = **0.06**, from the dearest model this story requests (`claude-sonnet-4-6`) at
the request's limits: input at most 8,000 tokens (the image is resized by the provider to at most about
1,600 tokens; the prompt with the draft rubric and the persona is under 2,000; 8,000 is a margin) and
output at most 2,048 tokens (`max_output_tokens` of the judge, thinking off with `--thinking 0`):
8,000 × 3 / 1M + 2,048 × 15 / 1M = 0.024 + 0.0307 = USD 0.0547, rounded up to 0.06. The same figure
bounds a Gemini call (at most about 6,000 input tokens for a tall full-page image: USD 0.0069).
