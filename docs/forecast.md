# Forecast: `ariadne forecast` (D21)

What should the scores be once a planned change is built? `ariadne forecast` answers that before the work starts, and later puts the measured scores next to it.

It is not a guess at a score. A plan says how the counts on each screen change (controls, words, sections, fields), and the score of those counts is the digest's own formula ([measures.md](measures.md)). No browser, no model, no lock.

```bash
# Before: expected scores
ariadne forecast --baseline runs/<before>/measures.json --plan plan.json --out forecast.json --md forecast.md

# After the new run and its digest: expected next to measured
ariadne forecast --baseline runs/<before>/measures.json --plan plan.json --actual runs/<after>/measures.json --md result.md
```

One viewport at a time: the baseline's. Exit codes: 0 written, 1 a screen came out worse than its range, 2 usage.

## The plan

```json
{
  "name": "shorter menu",
  "scope": ["/home", "/settings/*"],
  "changes": [
    {
      "id": "menu",
      "why": "22 entries become 9 and a search button",
      "basis": "counted",
      "routes": ["*"],
      "viewports": ["desktop"],
      "add": { "controls": -12, "controlsAboveFold": -7 }
    },
    {
      "id": "account-rows",
      "why": "one row and one menu per account",
      "basis": "estimate",
      "routes": ["/settings/account"],
      "add": { "controls": [-32, -20] },
      "set": { "words": [400, 550] }
    }
  ],
  "unmeasured": [{ "screen": "Referrals tab", "why": "the crawl did not open it" }]
}
```

- `scope`: the screens that count. `*` stands for any characters. Leave out screens the change does not touch, such as a public site, or the average says nothing.
- `add` changes a measure, `set` gives its new value. A pair is the lowest and the highest you expect, so for a cut the larger cut comes first: `[-32, -20]`.
- `basis`: `counted` (read off the design or the code), `sample` (measured on a prototype) or `estimate`. A screen shows the weakest basis among its changes.
- `unmeasured`: screens the plan changes but the baseline cannot speak for. They are listed in the report, so a gap is never mistaken for a zero.

Several changes to one screen add up, in the order they are listed.

## Reading the result

- **Expected** runs from the best case to the worst case. Heavy is `maybe` when only the worst case crosses a threshold.
- **Still heavy if all goes to plan** is the most useful list before the work starts: it names the screens the plan does not fix.
- With `--actual`, a screen is `better`, `as expected` or `worse`. `looks empty` means it has under 75% of the fewest controls expected: the page probably did not load. It is left out of the average.
- Two runs scored with different weights or thresholds are refused. Run `ariadne digest` on both with one config.

## What it cannot tell you

- A lower score is not the same as a better screen. Controls in a closed menu are not scored, so hiding things always helps the score. Use it together with `ariadne parity` (nothing was lost) and a look at how many clicks the daily tasks take.
- It forecasts the complexity score only, not contrast faults, judged ratings or task success.
- A baseline screen that had not finished loading has a low score that means nothing. Leave it out of the scope and name it under `unmeasured`.
- The real page has real data. Prototype counts are usually too low, so set the high end for a full account.
