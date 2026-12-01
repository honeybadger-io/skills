# Honeybadger wizard

Set up Honeybadger with your coding agent. It needs Node 22.20 or later. Run it in your app's directory:

```
npx @honeybadger-io/wizard
```

The wizard:

1. Asks which Honeybadger region your account is in: US (app.honeybadger.io, the default) or EU (eu-app.honeybadger.io).
2. Asks whether to set up Honeybadger for all your projects (the default) or just this one. See [Project setup](#project-setup).
3. Checks that you're in an app directory and that you have no uncommitted changes, and asks before going on if not, so you can review the agent's changes on their own.
4. Asks which agents to set up: Claude Code, Codex, Cursor, OpenCode, Gemini CLI, GitHub Copilot CLI, Amp, Pi, or another agent. Agents with their CLI on your PATH start checked.
5. Shows what it will install and asks before going on.
6. Installs the [Honeybadger skills](https://github.com/honeybadger-io/skills) and the region's MCP server for each agent.
7. Offers to start an agent with the `honeybadger-get-started` skill, which adds Honeybadger to your app and confirms a test error arrives. The agent asks you to log in to Honeybadger in your browser. If you'd rather start it yourself, the wizard prints the prompt to use.

## Options

```
--agent <id>       Agent to set up; repeat for more than one (default: ask)
                   claude, codex, cursor, opencode, gemini, copilot, amp, pi, other
--region <us|eu>   Your Honeybadger account's region (default: ask; us with --yes)
--scope <global|project>
                   Set up for all your projects, or just this one
                   (default: ask; global with --yes)
--no-launch        Install only; don't start an agent
--dry-run          Print what would run, change nothing
-y, --yes          Don't ask anything: skip the checks for uncommitted changes
                   and an app directory and the install confirmation, set up
                   the --agent agents (default: every agent on your PATH), and
                   start the first one
```

With `--yes` in CI (when `CI` is set) or with no terminal, the wizard installs but doesn't start an agent. Pass `--region eu` for an EU account.

## What it installs

This section is the global setup, for all your projects. For one project, see [Project setup](#project-setup).

| Agent | Skills | MCP server |
|-------|--------|------------|
| Claude Code | The `honeybadger` plugin, via `claude plugin install` | Bundled with the plugin; the wizard sets its `mcp_url` option to the region's server |
| Codex | The `honeybadger` plugin, via `codex plugin add` | Bundled with the plugin, which is US. For EU, or to replace a `honeybadger` server you already have, [add-mcp](https://github.com/neondatabase/add-mcp) writes Codex's config, which overrides the plugin's server |
| GitHub Copilot CLI | The `honeybadger` plugin, via `copilot plugin install` | Bundled with the plugin. For EU, add-mcp adds `honeybadger-eu` and the wizard turns off the plugin's server |
| Pi | The Honeybadger package, via `pi install` | add-mcp writes Pi's config |
| Everything else | Installed from GitHub by the [skills CLI](https://github.com/vercel-labs/skills) into `~/.agents/skills`, which they all read | add-mcp writes each agent's config; Amp uses `amp mcp add` |

Codex, Copilot and Pi also read `~/.agents/skills`, so a plugin and that folder would load the skills twice. These agents use the folder instead of their plugins when either is true:

- You set up another agent that needs the folder, or one of them without its CLI on your PATH.
- Honeybadger skills are already in `~/.agents/skills`, from an earlier run or a manual copy.

Then the wizard removes the Codex, Copilot and Pi plugins it finds, even for agents you didn't pick. Those agents keep their MCP server's region. To go back to the plugins, delete the `honeybadger-*` folders in `~/.agents/skills` and run the wizard again.

The wizard doesn't update plugins that are already installed. To update:

- **Claude Code:** run `/plugin`, open the **Marketplaces** tab, select `honeybadger`, and choose **Enable auto-update**.
- **Codex:** `codex plugin marketplace upgrade honeybadger`
- **GitHub Copilot CLI:** `copilot plugin update honeybadger@honeybadger`
- **Pi:** `pi update https://github.com/honeybadger-io/skills`
- **Skills in `~/.agents/skills`:** run the wizard again. It replaces the Honeybadger skills there, including any local edits to them. `npx skills update --global` also works, but it updates every skill you've installed globally with the skills CLI, not just Honeybadger's.

The wizard runs the skills CLI with its telemetry turned off (`DISABLE_TELEMETRY=1`).

When add-mcp adds the server to Codex, it rewrites `~/.codex/config.toml` without its comments. If the file has any, the wizard says so before you confirm.

To switch regions, run the wizard again and pick the other one. If Claude Code is open, restart it afterward.

The wizard doesn't start Amp; it prints the prompt to give it instead. For Pi, it prints the command to log in to Honeybadger.

You can pick an agent whose CLI isn't on your PATH. It gets the skills in `~/.agents/skills` and, where add-mcp can write it, the MCP config, and the wizard prints the prompt instead of starting it. Claude Code and Amp need their CLI to install, so the wizard prints the commands to run.

"Other agent" is for an agent the wizard doesn't list. It installs the skills to `~/.agents/skills`, which many agents read, and prints the MCP server's URL with an example config, since the wizard can't know where that agent keeps its MCP config or which format it uses. Check your agent's docs for both.

## Project setup

With `--scope project`, or **This project only** at the scope question, the wizard puts the skills and MCP config in the repo instead of your user config. It writes them at the root of the git repo, even when you run it from a subdirectory, and says so. Outside a git repo, it writes them in the current directory.

| Agent | Skills | MCP server |
|-------|--------|------------|
| Claude Code | `.claude/skills` (links into `.agents/skills` when you set up other agents too) | `.mcp.json` |
| Codex | `.agents/skills` | `.codex/config.toml` |
| GitHub Copilot CLI | `.agents/skills` | `.mcp.json`, or `.github/mcp.json` if the repo already has it |
| Pi | `.agents/skills` | `.pi/mcp.json` |
| Cursor | `.agents/skills` | `.cursor/mcp.json` |
| OpenCode | `.agents/skills` | `opencode.jsonc`, or the repo's existing OpenCode config |
| Gemini CLI | `.agents/skills` | `.gemini/settings.json` |
| Amp | `.agents/skills` | `amp mcp add --workspace` (`.amp/settings.json`) |
| Other agent | `.agents/skills` | Printed, as in the global setup |

Cursor is now Grok Build. We haven't checked that Grok Build reads `.cursor/mcp.json`, or that its terminal tool reads the project's `.agents/skills`.

The skills CLI installs the skills from GitHub and writes `skills-lock.json`. add-mcp writes the MCP config. No plugins are installed or removed.

A project setup never changes your user config. After installing, the wizard lists the files it wrote. It doesn't commit them, stage them, or edit `.gitignore`. Commit them if you want to share the setup with your team.

Codex, Copilot and Pi load the project's MCP config only once you trust the folder. Pi and Gemini CLI load the project's skills only then, too. Each asks the first time it starts in the repo. Claude Code asks you to approve the server in `.mcp.json`.

Some global setups load the skills twice in the project, or instead of the project's copy. The wizard warns you and prints the command that removes the global setup:

- **Codex** with the Honeybadger plugin, or with Honeybadger skills in `~/.agents/skills`, sees each skill twice.
- **Claude Code** with the Honeybadger plugin sees each skill twice. If the plugin and the project use the same region, Claude Code connects to the MCP server once, through the project's `.mcp.json` after you approve it. With different regions, it connects to both.
- **Amp** uses the skills in `~/.agents/skills` over the project's.
- **GitHub Copilot CLI** with the Honeybadger plugin uses the plugin's MCP server, also named `honeybadger`, instead of the project's. After an EU plugin setup, Copilot has also turned off servers named `honeybadger`. The wizard prints `copilot plugin uninstall` and `copilot mcp enable` as needed.

Copilot, Pi, Gemini CLI and OpenCode use the project's skills over the global ones, so the wizard doesn't warn about them. Pi, Gemini CLI and OpenCode may warn that they skipped the global copy.

If the repo has `.github/mcp.json` and no `.mcp.json`, the wizard doesn't add the server for Claude Code. Claude Code reads only `.mcp.json`, and once that file exists, Copilot stops reading `.github/mcp.json`. The wizard prints the config to add, so you can move Copilot's servers into `.mcp.json` first.

To switch regions, run the wizard again with the same scope and pick the other region. It replaces the server in each file.

## Development

```bash
npm install
npm test
node bin/wizard.js --dry-run
```

To test unreleased skills or plugin changes, set `HONEYBADGER_WIZARD_MARKETPLACE` to a local checkout of this repo: the plugin marketplaces, `pi install` and the skills CLI all install from it. The wizard keeps an existing `honeybadger` marketplace in Claude Code, Codex and Copilot, so if you've added it from GitHub, remove it first (`claude plugin marketplace remove honeybadger`) or use a separate `CLAUDE_CONFIG_DIR`. That only isolates Claude Code: the other agents' plugins and `~/.agents/skills` are your real ones, so test with a temporary `HOME` (and `CODEX_HOME`). To go back to the GitHub versions, remove the checkout's `honeybadger` marketplace (or Pi package) from each agent, then run the wizard again without `HONEYBADGER_WIZARD_MARKETPLACE`.
