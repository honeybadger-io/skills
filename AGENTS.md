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
- The docs app setup guide copies the get-started verification rules. Steps 5 and 6 of https://docs.honeybadger.io/app-setup.md (source: `honeybadger-io/docs`, `src/data/app-setup.md`) are a short version of `honeybadger-get-started/references/first-error-setup.md`. When you change how the skill sends or confirms the test error, update the guide too.
- The install guide table in `honeybadger-get-started/references/sdk-docs.md` is a copy of the table in step 4 of that guide. The docs repo's copy is the one to edit: a test there checks it against the docs pages. When it changes, copy it here.
- The docs connect-agent guide, https://docs.honeybadger.io/connect-agent.md (source: `honeybadger-io/docs`, `src/data/connect-agent.md`), tells agents how to install the skills and MCP server with their own commands. It names the plugin, the marketplace, the skills folder and the MCP server addresses. When any of those change, update the guide too.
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

1. PR titles must be Conventional Commits (`check-pr-title.yml` checks them). A `feat`, `fix` or `perf` commit that touches `wizard/` makes release-please open or update a release PR. Other commit types don't.
2. Merge the release PR. After `Validate` passes on `main`, `.github/workflows/wizard-release.yml` tags `wizard/vX.Y.Z`, creates the GitHub release, and stages the version on npm with `npm stage publish`, through trusted publishing. There is no npm token.
3. Approve the staged version, with 2FA. Until then nobody can install it. Use the Staged Packages tab in your npmjs.com account settings, or run `npm stage approve <stage-id>`. The `npm stage` commands need npm 11.15.0 or later, on Node 22.14 or later; the web page needs neither. The publish job's summary gives the stage ID, and `npm stage list @honeybadger-io/wizard` lists it too. Approval publishes the version to the dist-tag it was staged with. Staged versions don't expire, so reject any you don't want with `npm stage reject <stage-id>`. Approve or reject each staged version before you merge the next release PR: approving an older version after a newer one would move its dist-tag back to the older version.
4. If the publish job fails, check where the version got to before you re-run anything, because npm refuses to stage a version that is already staged or published:
   - Published (`npm view @honeybadger-io/wizard@X.Y.Z version` prints it): the release is done.
   - Staged (`npm stage list @honeybadger-io/wizard` shows it): approve it as in step 3.
   - Neither: re-run the publish job, or run it from the tag: `gh workflow run wizard-release.yml --ref wizard/vX.Y.Z`.

The trusted publisher on npmjs.com allows only `npm stage publish`. Keep "Allow npm publish" and "Allow npm dist-tag" unchecked, so every release needs a maintainer's approval.

Release candidates and betas (`X.Y.Z-rc.N`, `X.Y.Z-beta.N`) publish to the `next` dist-tag instead of `latest`. While the wizard is below 1.0, `prerelease: true` marks every wizard GitHub release as a pre-release, so none takes "Latest" from the plugin.

`release-as` in `release-please-config.json` sets the version of the next wizard release PR. release-please opens that PR only when a `feat`, `fix` or `perf` commit under `wizard/` has landed since the last release. While `release-as` names a version that has shipped, the next such commit opens a release PR for that same version.

1. To cut a release candidate, set `release-as` for the `wizard` package (for example `0.1.0-rc.2`).
2. Right after each release candidate ships, set `release-as` to the next version you intend to release: the next RC, or the final version (for example `0.1.0`). Do it before any more `feat`, `fix` or `perf` commits land under `wizard/`.
3. Keep `release-as` for the final release. Without it, a bump keeps the suffix (`0.1.0-rc.1` plus a `fix` gives `0.1.1-rc.1`).
4. After the final release ships, remove `release-as`.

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
