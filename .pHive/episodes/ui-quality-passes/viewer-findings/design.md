# Viewer findings design

Desktop State detail keeps the screenshot on the left and the parallel text on the right. “Findings” uses the existing layer toggle and legend. Each check has its own border pattern and weight, in the existing ink and halo. One row per finding gives its check, “decided by code” or “sent to the judge”, severity and evidence. The reference focuses the first box. Every box shares that row’s reference. Unboxed findings have the location “No box”.

“Model judgement” is a separate layer. Full-width outlines labelled “Tile 0”, “Tile 1” and so on span exactly the imaged viewport. The matching tile record gives why the state was judged, the criteria asked, each median and range or “unscored”, and quoted region and finding text. The same section gives the stored reason when the state was skipped. A missing artifact and a refused artifact each have their own message.

The States controls add a “Findings” select beside the existing options. “All states”, “Any finding”, both class names and each available check are options. Apply submits with the current sort, scope, grouping and columns. Each checked row shows the two class counts. The table keeps its existing bounded scroll region.

The Quality tab uses the set navigation. The page starts with a set summary, then repeats the same summary for each viewport. The summary lists findings by check and screen, with the two classes labelled, then missing facts and the random sample’s misses over its random tiles. Judged states link to detail and say why. Criteria skipped and session spend follow below, with separate lines for the model, images, date and USD. Missing files get a status message.

At 390 px the overlay and sidebar stack. Legends and tabs wrap, and long evidence and paths break within their containers. The Findings select and reference controls have 44 px touch targets, with focus styling from the viewer. Tables scroll in their existing local regions. Labels are at least 0.75 rem. There are no transitions.

```text
Desktop State detail                    Phone State detail
[Controls] [Findings] [Model judgement]  [Controls] [Findings]
[check outlines]                        [Model judgement]
┌ Tile 0 ────────┐  Flagged by code     ┌ Tile 0 ────────┐
│ Screenshot     │  Findings            │ Screenshot     │
├ Tile 1 ────────┤  F1 overlap …         ├ Tile 1 ────────┤
└────────────────┘  Tile 0 criteria …   └────────────────┘
                    Tile 1 criteria …   Flagged by code
                                        Findings
                                        F1 overlap …
                                        Tile 0 criteria …
                                        Tile 1 criteria …
```

```text
Desktop Quality                         Phone Quality
[Members] [Features] [Flows] … [Quality] [Members] [Features] [Flows]
Set summary                             [Suggestions] [Quality] …
  Findings by check | Screens | Facts  Set summary
  Misses | Judged states | Criteria    Findings by check
  Session spend                         Screens by findings
Desktop                                 Undecided by missing fact
  Findings by check | Screens | Facts  Random sample misses
  Misses | Judged states | Criteria    Judged states
  Session spend                         Criteria not judged
Mobile                                  Session spend
  Check and judge status                Desktop
                                        …
                                        Mobile
                                        Check and judge status
```
