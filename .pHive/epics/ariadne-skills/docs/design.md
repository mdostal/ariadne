# Ariadne skills: design notes

Program view: `.pHive/roadmap/ariadne-god.md`. Stories: `../epic.yaml`.

## The pattern we copy

- **mnemosyne `skills/mnemosyne-standalone/SKILL.md`:** frontmatter is only `name` and
  `description`. Sections are Process, Actions table, "What this skill is NOT", See also. It
  health-checks before acting, never starts a second instance, and maps every action 1:1 onto an
  existing interface (HTTP for Mnemosyne), so the skill holds no logic.
- **`<god> agent init|status`** (mnemosyne `bin/mnemosyne-agent.mjs`, portunus
  `src/portunus/agent_setup.py`, minerva, consus `scripts/agent-init.mjs`): detect `claude` and
  `codex` on PATH, check before writing (`mcp get`), add at user scope, copy skills, idempotent;
  `status` never writes.
- **Plugin manifest** (Fama, private): `.claude-plugin/plugin.json` with `skills: "./skills/"` and
  `mcpServers` pointing at `<god> mcp`. Pantheon-v2 also uses a `.claude-plugin` for its T3 Code
  plugin. Mnemosyne and Portunus have none yet; Ariadne ships both forms.

## Skills

| Skill | Job | Surfaces used |
|---|---|---|
| `ariadne-standalone` | Map and measure a UI from a bare session; status of jobs; where results are | MCP when connected, else `ariadne <cmd> --json` |
| `ariadne-judge-flow` | One task in words → flow + result goal → reached/steps/time/heaviest step | `ariadne_flow_goal_set`, `ariadne_crawl_start --mode flows`, `ariadne_flows` |
| `ariadne-case-study` | Passes → compare → case build/check → draft for a person to publish | `ariadne compare`, `ariadne case *` |
| `ariadne-ui-overhaul` | The 3-pass program with panel and Pages, moved from dostal-tools | `ariadne pass`, `ariadne pack`, `ariadne panel` |

## Codex

Codex gets the MCP server through `codex mcp add`. Skill support depends on the installed Codex; when
it has none, `agent init` prints an AGENTS.md snippet that points at the skills folder of the
installed package. The overhaul showed Codex sessions on a subscription share cannot start
sub-agents, so no Ariadne skill may depend on sub-agents; the panel uses a judge command instead.

## Distribution

Skills live in `skills/` at the repo root, ship in the npm package (`files`), are copied by
`ariadne agent init`, and are exported to Multica through plugin-hive's
`.pHive/multica/skills-export.yaml` (a proposed plugin-hive change, `ariadne-pantheon` `pan-multica`).
