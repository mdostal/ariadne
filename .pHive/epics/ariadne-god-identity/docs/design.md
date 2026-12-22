# Ariadne's identity: design notes

Program view: `.pHive/roadmap/ariadne-god.md`. Stories: `../epic.yaml`.

## The message

Ariadne gave Theseus a thread through the labyrinth; Ariadne the tool gives people and agents a
thread through an app's UI. The launch copy has to carry two facts without either swallowing the
other:

1. **It stands alone.** Install it, point it at an app, get a map, scores, a chart, a guide and a
   gate. No account, no server, no Pantheon. MCP and skills make it usable from any agent.
2. **It is a Pantheon god.** Inside a Pantheon it is the UI god: Auriga asks it for a verdict on a
   PR, Minerva plans UI work from its digests, Mnemosyne remembers its results, Portunus holds the
   secrets for signed-in crawls.

The pattern is the same one the other gods use in their READMEs (Mnemosyne's "how it fits",
Portunus's "supervised service" section): the standalone story first, the Pantheon section second.

## Naming rules (god-naming)

| Surface | Name |
|---|---|
| Product / god | Ariadne |
| CLI | `ariadne` |
| MCP server / tools | `ariadne` / `ariadne_<verb>[_<noun>]` (the guide's existing names fit) |
| Skills | `ariadne-standalone`, `ariadne-judge-flow`, `ariadne-case-study`, `ariadne-ui-overhaul` |
| Env | `ARIADNE_*` (one meaning each; see `fr-where-and-env-names`) |
| Plugin id | `ariadne` (`.claude-plugin/plugin.json`, pantheon-v2 registries) |
| Service | `ariadne serve`, port 8760 (proposed) |
| Events | `ariadne.<noun>.<verb>` (`ariadne.pass.completed`, `ariadne.regression.detected`) |
| Resources | `ariadne://runs/...`, `ariadne://cases/...`, `ariadne://jobs/...` |

## Honesty rule

The site already refuses to publish a case number without a source. The Pantheon page follows the
same rule for claims: every "Ariadne does X with god Y" row carries a status chip, and a test keeps
the chip in step with the story's status in the epics.
