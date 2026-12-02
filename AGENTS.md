# Agent Instructions

## Project overview

Honeybadger skills for AI coding agents (Claude Code, Codex, and Cursor). The repo root is one plugin named `honeybadger`. It ships every skill in `skills/` plus the Honeybadger MCP server.

## Repository structure

```
skills/<name>/SKILL.md          # One skill per directory; name must match the directory
skills/<name>/references/       # Optional detail the agent loads only when needed
.claude-plugin/                 # Claude Code plugin + marketplace manifests, and the Claude directory README
.codex-plugin/plugin.json       # Codex plugin manifest
.cursor-plugin/                 # Cursor plugin + marketplace manifests
plugin.json, mcp.json           # Agent Plugins standard (agent-plugins.org) manifests
.mcp.json                       # MCP server config used by Codex and the Claude directory build (Claude Code's is in .claude-plugin/plugin.json, with a US/EU mcp_url option)
scripts/validate.py             # Lint for skills and manifests (runs in CI)
scripts/bump.py                 # Sets the version in all four versioned manifests
scripts/build_claude_directory.py  # Builds the claude-directory branch for Anthropic's plugin directory
evals/                          # claude plugin eval suite: mock Honeybadger server + fixture app
wizard/                         # npx @honeybadger-io/wizard: installs the skills + MCP server, offers to start the agent (released by release-please)
```

## Writing skills

- Every skill name starts with `honeybadger-` (for example `honeybadger-debug-errors`). Codex, Cursor, and plain skill folders have no plugin namespace, so the prefix keeps our skills apart from other vendors'.
- Each skill is one task a user would ask for ("debug this error", "add Honeybadger to my app"). Do not make one skill per SDK or language; put per-SDK detail in `references/`.
- Frontmatter is `name` and `description` only. The description says what the skill does and when to use it, because agents pick skills from the description alone.
- Skills hold only Markdown, text, JSON, YAML and images. No scripts or other executables: Anthropic's plugin directory refuses them from organizations it hasn't verified.
- Keep `SKILL.md` short. Move long detail into `references/` and link to it from `SKILL.md`.
- Do not copy the docs. Link to https://docs.honeybadger.io, and use the MCP server's `get_reference` tool for BadgerQL, dashboards, alarms, and check-ins.
- Use the MCP tools for live data. Name the exact tool (for example `list_faults`, `get_fault`).
- Remember EU accounts. Anything that uses a hostname must also work for the EU region (`eu-app.honeybadger.io`, `eu-mcp.honeybadger.io`).

## Versioning

The version lives in four manifests: `plugin.json`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, and `.cursor-plugin/plugin.json`. Bump them together with `python3 scripts/bump.py X.Y.Z`; `scripts/validate.py` fails if they differ.

## Releasing

Anthropic's plugin directory tracks the `claude-directory` branch, which holds only the files the directory accepts. Don't edit it; `.github/workflows/claude-directory.yml` rebuilds it with `scripts/build_claude_directory.py`.

To release:

1. Merge a PR that bumps the version in all four manifests.
2. Tag that commit and push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`. `v*` tags are for plugin releases only.
3. The workflow fails unless the tag matches the manifests, then commits the new build to `claude-directory`. The directory scans it, and a reviewer publishes it.

To see what the directory gets, run `python3 scripts/build_claude_directory.py <empty-dir>`.

### Releasing the wizard

release-please releases `@honeybadger-io/wizard`, from `release-please-config.json` and `.release-please-manifest.json`. Don't bump `wizard/package.json` or edit `wizard/CHANGELOG.md` by hand.

1. PR titles must be Conventional Commits (`check-pr-title.yml` checks them). A `feat` or `fix` commit that touches `wizard/` makes release-please open or update a release PR. Other commit types don't.
2. Merge the release PR. After `Validate` passes on `main`, `.github/workflows/wizard-release.yml` tags `wizard/vX.Y.Z`, creates the GitHub release, and publishes to npm through trusted publishing. There is no npm token.
3. If the publish job fails, re-run that job. Otherwise run it from the tag: `gh workflow run wizard-release.yml --ref wizard/vX.Y.Z`.

Release candidates and betas (`X.Y.Z-rc.N`, `X.Y.Z-beta.N`) publish to the `next` dist-tag instead of `latest`. While the wizard is below 1.0, `prerelease: true` marks every wizard GitHub release as a pre-release, so none takes "Latest" from the plugin.

To cut a release candidate, set `release-as` for the `wizard` package in `release-please-config.json` (for example `0.1.0-rc.2`). release-please opens the release PR only when a `feat` or `fix` commit under `wizard/` has landed since the last release. Without `release-as`, a bump keeps the suffix (`0.1.0-rc.1` plus a `fix` gives `0.1.1-rc.1`). So cut the final release with `release-as` too (for example `0.1.0`), with the same commit requirement. After the final release ships, remove `release-as`.

Wizard versions are separate from the plugin's. `scripts/bump.py` and `v*` tags are for the plugin only.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`,
`docs:`, `chore:`, `refactor:`, `test:`. Scope is optional and is usually the skill name
(`fix(get-started): ...`). Imperative subject, no trailing period.

## Wizard

`wizard/` is the npm package `@honeybadger-io/wizard`. Claude Code, Codex, Copilot and Pi get their plugins. The other agents get the skills from GitHub through the skills CLI, and so do Codex, Copilot and Pi when the run uses `~/.agents/skills`. With `--scope project`, it writes the skills and MCP config into the repo instead, with no plugins. Run `npm test` in `wizard/` after changing it.

## Checks

Run before committing:

```bash
python3 scripts/validate.py
claude plugin validate .
```

When you change a skill, run its evals (see `evals/README.md`) and add a case for any new behavior.
