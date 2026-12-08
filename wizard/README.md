# Honeybadger wizard

Connect your coding agent to [Honeybadger](https://www.honeybadger.io) with one command.

The wizard installs the [Honeybadger skills](https://github.com/honeybadger-io/skills) and MCP server for the agents you use. After that, your agent can:

- Find a production error, read the backtrace, and fix the cause.
- Work out what happened in an incident from your logs, errors and deploys.
- Set up alerts, dashboards and cron job monitoring.

Then the wizard offers to start an agent that adds Honeybadger to your app.

It works with Claude Code, Codex, Cursor, OpenCode, Gemini CLI, Antigravity CLI, GitHub Copilot CLI, Amp and Pi.

Don't have a Honeybadger account? Your agent will help you set one up.

## Quick start

Run the wizard in your app's directory. You need Node 22.20 or later.

```
npx @honeybadger-io/wizard@latest
```

The wizard asks three questions:

1. **Which region is your Honeybadger account in?** US is the default. Pick EU if you log in at eu-app.honeybadger.io.
2. **All your projects, or just this one?** All projects is the default.
3. **Which agents do you want to set up?** The wizard selects the agents it finds on your machine. Add or remove the ones you want.

Your agent is about to edit your code, so the wizard checks for uncommitted changes first. Commit or stash them to review the agent's work as its own diff, or tell the wizard to continue anyway.

Next, the wizard lists everything it will install. Nothing changes until you confirm.

Last, the wizard offers to start your agent with the [`honeybadger-get-started`](https://github.com/honeybadger-io/skills/blob/main/skills/honeybadger-get-started/SKILL.md) skill. Your agent installs Honeybadger in your app, then sends a test error to confirm it works. It asks you to log in to Honeybadger in your browser along the way.

Prefer to start the agent yourself? Say no, and the wizard prints the prompt to paste in.

Outside an app directory, the wizard doesn't offer to start an agent. In a git repository with no app file, it asks, defaulting to no. To add Honeybadger to an app, run the wizard from the app's directory.

To install only the skills and MCP server, without adding Honeybadger to your app, add `--tools-only`.

To preview a run without changing anything:

```
npx @honeybadger-io/wizard@latest --dry-run
```

## Options

```
--agent <id>       Agent to set up; repeat for more than one (default: ask, or
                   the agent running the wizard)
                   claude, codex, cursor, opencode, gemini, antigravity,
                   copilot, amp, pi, other
--region <us|eu>   Your Honeybadger account's region (default: ask; required
                   when the wizard can't ask)
--scope <global|project>
                   Set up for all your projects, or just this one
                   (default: ask; required when the wizard can't ask)
--tools-only       Install only the skills and MCP server; don't add
                   Honeybadger to this app
--dry-run          Print the plan and change nothing
--no-input         Never ask questions. If the wizard needs an answer, it
                   lists the missing flags and stops instead of waiting
-y, --yes          Install without asking. Use it only when the plan is
                   approved. Skips the questions and checks, and sets up the
                   agents named with --agent. In a terminal, it then starts
                   the first of them to add Honeybadger to the app, unless
                   --tools-only is set
-h, --help         Show this help
```

### Scripts and CI

Without a terminal, the wizard can't ask questions, so it needs `--agent`, `--region` and `--scope`. A wrong region is hard to notice, so the wizard never guesses it. Given those, it prints a plan and the command that installs it, and installs nothing. To install straight away, as in CI, add `--yes`. In CI (when `CI` is set), the wizard acts as if it had `--no-input`, even in a terminal. With no terminal, `--no-input` or `CI`, it never starts an agent, which would hang the job.

```
npx -y @honeybadger-io/wizard@latest --yes --agent claude --region eu --scope global --tools-only
```

### When a coding agent runs it

A coding agent can run the wizard to install the skills and MCP server for its later sessions. The wizard knows an agent started it from the variables agents set in the commands they run, such as `CLAUDECODE` for Claude Code. Then it asks nothing and never starts another agent.

Some agents give the commands they run a terminal, and the wizard can't always tell that an agent started it. So the agent should pass `--no-input`, and the wizard never asks questions.

The agent passes `--region` and `--scope`, which the user has to choose. If either is missing, the wizard lists what it needs and exits with code 2, so the agent can ask the user. `--agent` defaults to the agent running the wizard. If the wizard can't tell which agent that is, `--agent` is required too.

Without `--yes`, the wizard prints a plan: what it would install and remove, what the user must do afterwards, and the exact command to install it. The agent shows the user the plan and runs that command only if they approve. If an agent's CLI is missing, the plan lists commands for the user to run by hand instead. After installing, the wizard tells the agent what to do next. New skills and MCP servers load only in a new session.

The agent should run it with `npx -y`, because npx asks before it installs the package, and the agent can't answer.

```
npx -y @honeybadger-io/wizard@latest --no-input --dry-run --tools-only --region eu --scope global
```

### Exit codes

- `0`: the wizard printed a plan or finished installing, even if it left steps for you, or you said no or pressed Ctrl-C at a question.
- `1`: an error.
- `2`: flags are missing. The message lists them.
- `130`: you pressed Ctrl-C while it installed.

When the wizard starts your agent, it exits with the agent's exit code.

## What it installs

When you set up all your projects, the wizard installs this for each agent:

| Agent              | Skills                                                                                                                        | MCP server                                                                                                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude Code        | The `honeybadger` plugin, via `claude plugin install`                                                                         | Bundled with the plugin; the wizard sets its `mcp_url` option to the region's server                                                                                                                               |
| Codex              | The `honeybadger` plugin, via `codex plugin add`                                                                              | Bundled with the plugin, which is US. For EU, or to replace a `honeybadger` server you already have, [add-mcp](https://github.com/neondatabase/add-mcp) writes Codex's config, which overrides the plugin's server |
| GitHub Copilot CLI | The `honeybadger` plugin, via `copilot plugin install`                                                                        | Bundled with the plugin. For EU, add-mcp adds `honeybadger-eu` and the wizard turns off the plugin's server                                                                                                        |
| Pi                 | The Honeybadger package, via `pi install`                                                                                     | add-mcp writes Pi's config                                                                                                                                                                                         |
| Everything else    | Installed from GitHub by the [skills CLI](https://github.com/vercel-labs/skills) into `~/.agents/skills`, which they all read | add-mcp writes each agent's config, except Antigravity CLI's, which the wizard writes itself; Amp uses `amp mcp add`                                                                                               |

Things to know:

- **Amp:** the wizard can't start Amp for you. It prints the prompt to paste into Amp.
- **Pi:** you log in to Honeybadger separately. The wizard prints the command: `pi mcp login honeybadger`.
- **Codex, Copilot and Pi with other agents:** set up Cursor, OpenCode, Gemini CLI, Antigravity CLI or Amp as well, and all of them share `~/.agents/skills`. The wizard then removes the Codex, Copilot and Pi plugins, so each skill loads once.
- **Codex's config file:** when the wizard adds the server to `~/.codex/config.toml`, add-mcp rewrites the file and drops its comments. The wizard warns you before you confirm if the file has any.

## Project setup

Pick **This project only**, or pass `--scope project`, and the wizard writes the skills and MCP config into your repo. It leaves your user config alone.

| Agent              | Skills                                                                          | MCP server                                                    |
| ------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Claude Code        | `.claude/skills` (links into `.agents/skills` when you set up other agents too) | `.mcp.json`                                                   |
| Codex              | `.agents/skills`                                                                | `.codex/config.toml`                                          |
| GitHub Copilot CLI | `.agents/skills`                                                                | `.mcp.json`, or `.github/mcp.json` if the repo already has it |
| Pi                 | `.agents/skills`                                                                | `.pi/mcp.json`                                                |
| Cursor             | `.agents/skills`                                                                | `.cursor/mcp.json`                                            |
| OpenCode           | `.agents/skills`                                                                | `opencode.jsonc`, or the repo's existing OpenCode config      |
| Gemini CLI         | `.agents/skills`                                                                | `.gemini/settings.json`                                       |
| Antigravity CLI    | `.agents/skills`                                                                | `.agents/mcp_config.json`                                     |
| Amp                | `.agents/skills`                                                                | `amp mcp add --workspace` (`.amp/settings.json`)              |
| Other agent        | `.agents/skills`                                                                | Printed, as in the global setup                               |

Things to know:

- **Commit the files yourself.** The wizard lists the files it wrote, but it doesn't commit or stage them. Commit them to share the setup with your team.
- **Trust the folder when your agent asks.** The first time an agent starts in the repo, it asks you to trust the folder or approve the MCP server. Most agents don't load the Honeybadger setup until you do.
- **Already have a global setup?** Some agents then load each skill twice. The wizard warns you and prints the command that removes the global copy.
- **No plugins.** A project setup installs none, and removes none.

## Updating and switching regions

Running the wizard again doesn't update plugins you already have. Update each one with its agent's own command:

- **Claude Code:** run `/plugin`, open the **Marketplaces** tab, select `honeybadger`, and choose **Enable auto-update**.
- **Codex:** `codex plugin marketplace upgrade honeybadger`
- **GitHub Copilot CLI:** `copilot plugin update honeybadger@honeybadger`
- **Pi:** `pi update https://github.com/honeybadger-io/skills`
- **Skills in `~/.agents/skills`:** run the wizard again. It replaces the Honeybadger skills there, so you lose any edits you made to them.

To switch regions, run the wizard again with the same scope and pick the other region. If Claude Code is open, restart it afterward.

## Troubleshooting

- **"The Honeybadger wizard needs Node 22.20 or later":** upgrade Node and run it again.
- **"… needs these flags" or "… again with these flags":** you ran the wizard somewhere it can't ask questions, such as a script, CI, a coding agent, or with `--yes` or `--no-input`. Run it again with the flags it lists.
- **"Almost done":** the wizard couldn't do some steps itself, such as installing for an agent whose CLI isn't on your PATH. Do the steps it names, then start a new agent session.
- **Claude Code doesn't show the Honeybadger tools:** restart it. It loads a new MCP server only when it starts.
- **A step failed:** the wizard prints the command and its output. Fix the cause and run the wizard again.

## Development

```bash
npm install
npm test
node bin/wizard.js --dry-run
```

To try unreleased skills or plugin changes, run the wizard from your checkout in a throwaway home and app directory:

```bash
REPO="$(git rev-parse --show-toplevel)"
T="$(mktemp -d)"
mkdir -p "$T/home/.codex" "$T/app" && cd "$T/app" && git init -q

HOME="$T/home" \
CODEX_HOME="$T/home/.codex" \
CLAUDE_CONFIG_DIR="$T/home/.claude" \
COPILOT_HOME="$T/home/.copilot" \
XDG_CONFIG_HOME="$T/home/.config" \
XDG_STATE_HOME="$T/home/.local/state" \
npm_config_cache="$T/npm" \
HONEYBADGER_WIZARD_MARKETPLACE="$REPO" \
  node "$REPO/wizard/bin/wizard.js"
```

The plugin marketplaces, `pi install` and the skills CLI all install from the checkout. Your real plugins, agent config and `~/.agents/skills` stay untouched.
