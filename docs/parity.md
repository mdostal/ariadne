# Feature parity

`ariadne parity` answers one question about a redesign: is every feature still there? It reads the
app's source, gives each feature a permanent id, and finds each one again on the new branch. A feature
must be where it was, be found somewhere else, or be signed off by a person. Anything else fails.

It reads files only. No browser, no build, no network, no model: the same checkout always gives the
same answer, and an app of 5,600 live files takes about 10 seconds (D20).

```sh
# Once, on the commit the branch starts from:
npx tsx src/cli.ts parity register --src <checkout> --app apps/dashboard --name myapp --out register.json
# On every change of the branch:
npx tsx src/cli.ts parity check --register register.json --src <checkout> --decisions decisions.json --md parity.md
# After the branch merged: the register follows the code, and every id stays.
npx tsx src/cli.ts parity register --src <checkout> --decisions decisions.json --out register.json
```

`--app` names the app inside a monorepo. Only Next.js App Router apps can be scanned; the typed server
calls are Convex's (`api.posts.create`), and HTTP calls are any `/api/…` path.

Exit codes of `check`:

| Code | Meaning |
|---|---|
| 0 | Every feature is accounted for. |
| 1 | At least one is gone and nobody signed it off. |
| 2 | Usage error, or an invalid decisions file. |

`register` on a file that exists runs the same check first. It leaves the file alone (exit 1) while
something is gone, so the baseline cannot drift past a loss.

## What counts as a feature

| Kind | One per | Gone means |
|---|---|---|
| page | Page file of the app that a redirect does not hide | The route is not served, and no redirect leads from it to a page that is. Redirects with `has` or `missing` are ignored. |
| door | Page (and page `?tab=`) that some link, menu entry, `router.push` or redirect leads to | The page may exist, but nothing leads there any more. |
| call | Server function or `METHOD /api/…` endpoint that live code calls | Nothing a page shows calls it any more, or the app stopped serving the endpoint. |
| control | Button, link, field, form or menu entry | No live code has it. |
| choices | List of tabs, options or modes | One of the choices is no longer on offer; the report names it. |

**Only live code counts.** The scan starts at the pages and the layouts around them and follows imports,
re-exports and `import()`, one declaration at a time. A component whose file is still there but that
nothing renders is gone. So is one behind `{false && …}` or a constant `false`, after an unconditional
`return`, in a local function nobody calls, inside a wrapper that does not render its children, or under
a layout that does not. This is the usual way a refactor loses a
feature, and a text search does not see it. `Code no page reaches any more` in the report lists the files.

**A control knows what it does.** Its handler is followed through local functions, custom hooks, props
handed down by a parent, context and imported helpers, to the server calls behind it. The report can then say
that a button is still there but no longer saves anything.

## How a feature is found again

One control answers for one feature: ten "Save" buttons need ten. Matches are tried from the most to the
least certain: same place and label; same place, new label; same label and server calls elsewhere; same
component with the same calls; same label on the same page; a telling label in the same folder; a long
label anywhere. A menu entry is also found by the page it leads to, whatever its new name.

| Status | Meaning | Passes |
|---|---|---|
| same | Same file, same label. | yes |
| renamed | Same place, new label. Listed, so a reader can judge the new words. | yes |
| moved | Another file or another page. Both places are listed. | yes |
| rewired | Found, but none of its server calls are behind it any more, or its handler is now empty. | no |
| missing | Not found. | no |

Three more lists are in the report and do not fail the check:

- **Still there, but not on every page it was on.** A component that was on two pages and is now on
  one. A redesign does this on purpose, to have one place for one thing; it can also be a slip.
  `--strict` fails it.
- **Leads to fewer server calls than before.** Some of a control's calls are gone, not all.
- **Imports that could not be followed.** What is behind them was not read, at all.

Two groups are counted as `not judged` and do not fail: controls that only leave something (Cancel,
Close, Back, a click on the backdrop), and controls the source gives no name to (an icon button without a label and without a
server call). `--strict` fails the second group too.

## Signing a feature off

```json
{
  "decisions": [
    { "id": "billing.plan-3f2a1", "status": "removed", "reason": "Nobody used it", "by": "owner" },
    { "file": "src/components/sidebar/old/**", "count": 12, "status": "merged",
      "into": { "route": "/settings" }, "reason": "Settings has all of these", "by": "owner" }
  ]
}
```

- `id` is a feature id or a glob over ids. `file` is a glob over source files, and `kind` narrows either.
- `status` is `removed`, `moved`, `merged`, or `accepted` (a rewired control that is right as it is).
- `moved` and `merged` need `into` (`route`, `call`, `label`, `file`), and the check looks it up. A
  replacement that is not there does not count.
- A glob, and any entry that covers more than one feature, must give the exact `count`. A glob whose
  count no longer fits covers nothing, so a later loss under it shows. Prefer ids all the same.
- An entry that covers nothing is reported, so old ones get deleted.

A name in a file proves nothing about who wrote it. `--approvers a,b` refuses other names, but the real
control is the review of changes to the register and the decisions file: put both under code owners.

## A redesign behind a switch

While the old screens are still in the code behind a switch, everything is still there and the check
passes, whatever the new screens lack. `--assume menuV2=true` reads the source as if the switch were on:
the old side of `menuV2 ? <New /> : <Old />`, `if (!menuV2) return <Old />` and
`if (menuV2) return <New />` is then not live, and the check is about the new screens alone.

```sh
npx tsx src/cli.ts parity check --register register.json --src <checkout> --assume menuV2=true --md parity.md
```

The name is the variable or constant that the code tests, in every file. Give the switch one name in the
whole app (`const menuV2 = useMenuV2()`), and test it plainly. Run the check both ways: without
`--assume` it shows that people who do not have the switch have lost nothing either.

## Names from a map

`--map groups.json` gives features a group and an area, and the report then counts per area:

```json
{ "groups": [{ "id": "posts.editor", "name": "Post editor", "area": "Create", "source": ["src/components/posts/Editor.tsx:40"] }] }
```

A feature belongs to the group that starts last at or above its line.

## Live evidence

`--run <runDir>` (repeatable) adds what a crawl of the branch saw, and `--baseline-run <runDir>` what a
crawl of the baseline saw. The report then gives the pages crawled, the named controls on screen, and
the controls that were on screen before and are not now. This part never fails the check: a crawl sees
only what the account's data, plan and the time limit allow.

## What it cannot see

- **Whether a feature works.** It proves that the code is reachable and wired, not that it runs.
- **Conditions decided at run time**: a flag switched off, a plan gate, `hidden` by a style, a constant
  `false` imported from another file. The code is live, so the feature counts as there. The live crawl is
  the check for that.
- **A slot other than `children`**: `<Page sidebar={<Filters />}>` counts as shown even when `Page` stops
  rendering `sidebar`.
- **MDX pages**: the page is registered, the controls in it are not.
- **Labels that come from data.** They are written as `*`, or left out.
- **A replacement that looks like the original.** If a control goes and an unrelated one with the same
  label and no server call appears in the same folder, it counts as moved. Read the Moved list.

On a real app of 16,318 features, 1,000 features taken out at random (100 at a time) gave 983 failures;
the rest were lists with a twin and calls to an endpoint that other code also calls. Two days of that
app's normal development left 7 of 15,463 unexplained: controls removed, or rewritten with a new
component and new words.
