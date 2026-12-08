# Honeybadger Skills

Skills and an MCP server that teach AI coding agents how to use [Honeybadger](https://www.honeybadger.io): find production errors, read the backtrace, find the root cause, and fix it.

Works with Claude Code, Codex, GitHub Copilot CLI, Cursor, and any agent that supports the [Agent Plugins](https://agent-plugins.org/) standard or [Agent Skills](https://agentskills.io/).

## Install

### Ask your agent

Paste this into your coding agent:

```
Add Honeybadger's skills and MCP server to yourself by following https://docs.honeybadger.io/connect-agent.md. Read the whole page; if your fetch tool summarizes pages, fetch it with curl. Before installing anything, ask me which region my Honeybadger account is in, and whether to set this up for all my projects or just this one.
```

Your agent asks which Honeybadger region your account is in (US or EU), and whether to set this up for all your projects or just this one. Then it installs the skills and MCP server with its own commands. Start a new session afterwards to load them.

To install them yourself, use the commands for your agent below.

### Claude Code

```
/plugin marketplace add honeybadger-io/skills
/plugin install honeybadger@honeybadger
```

The plugin asks which MCP server to use: `https://mcp.honeybadger.io/mcp` for US accounts (the default) or `https://eu-mcp.honeybadger.io/mcp` for EU accounts. To change it later, run `/plugin`, open the **Installed** tab, select `honeybadger`, and choose **Configure options**. From your shell:

```
claude plugin install honeybadger@honeybadger --config mcp_url=https://eu-mcp.honeybadger.io/mcp
```

### Codex

```
codex plugin marketplace add honeybadger-io/skills
codex plugin add honeybadger@honeybadger
```

The plugin uses the US MCP server. For an EU account, replace it with the EU server:

```
codex mcp add honeybadger --url https://eu-mcp.honeybadger.io/mcp
```

### GitHub Copilot CLI

```
copilot plugin marketplace add honeybadger-io/skills
copilot plugin install honeybadger@honeybadger
```

The plugin uses the US MCP server. For an EU account, add the EU server under its own name and turn off the plugin's server, which Copilot otherwise keeps running beside it:

```
copilot mcp add --transport http honeybadger-eu https://eu-mcp.honeybadger.io/mcp
copilot mcp disable honeybadger
```

### Pi

```
pi install https://github.com/honeybadger-io/skills
pi mcp add honeybadger --url https://mcp.honeybadger.io/mcp
pi mcp login honeybadger
```

EU accounts use `https://eu-mcp.honeybadger.io/mcp` in `pi mcp add`.

### Cursor, OpenCode, and other agents

Copy the skills to `~/.agents/skills`, which Cursor, OpenCode, and most other agents read:

```
git clone --depth 1 https://github.com/honeybadger-io/skills.git honeybadger-skills
mkdir -p ~/.agents/skills
cp -R honeybadger-skills/skills/honeybadger-* ~/.agents/skills/
```

To update, run `git -C honeybadger-skills pull` and the `cp` command again from the same directory. Then add the MCP server. EU accounts use `https://eu-mcp.honeybadger.io/mcp` in place of the US URL below.

**Cursor:** add the server to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "honeybadger": {
      "url": "https://mcp.honeybadger.io/mcp"
    }
  }
}
```

**OpenCode:**

```
opencode mcp add honeybadger --url https://mcp.honeybadger.io/mcp --global
```

**Other agents:** if your agent doesn't read `~/.agents/skills`, copy the skills to wherever it loads them from. Most agents take an MCP config in this shape; check your agent's docs for where it goes:

```json
{
  "mcpServers": {
    "honeybadger": {
      "type": "http",
      "url": "https://mcp.honeybadger.io/mcp"
    }
  }
}
```

### Troubleshooting

If you also connected the Honeybadger connector on claude.ai with the same region as the plugin, Claude Code uses the plugin's MCP server and lists the connector as hidden in `/mcp`, because both point at the same URL. If the Honeybadger tools are missing, run `/mcp` and log in to the plugin's `honeybadger` server. If the connector and the plugin use different regions, both load; log in to the one for your account's region.

## Skills

| Skill | What it does | Try asking |
|-------|--------------|------------|
| [honeybadger-get-started](skills/honeybadger-get-started/SKILL.md) | Add Honeybadger to an app and confirm a real error arrives, or find the next step for an existing setup | "Add Honeybadger to this app" |
| [honeybadger-debug-errors](skills/honeybadger-debug-errors/SKILL.md) | Find a fault, read the backtrace, find the root cause, and fix it | "Fix the most recent Honeybadger error" |
| [honeybadger-monitor-jobs](skills/honeybadger-monitor-jobs/SKILL.md) | Create a check-in for a cron job or scheduled task and wire the report into the job | "Add a Honeybadger check-in to the nightly backup job" |
| [honeybadger-alarms](skills/honeybadger-alarms/SKILL.md) | Create, tune, or explain an Insights alarm, with the threshold measured from real data | "Alert us when 500s spike in production" |
| [honeybadger-instrumentation](skills/honeybadger-instrumentation/SKILL.md) | Decide what to send to Insights and shape it: wide events, context, request ids, metrics, volume | "Add logging to checkout so we can see why orders fail" |
| [honeybadger-investigate](skills/honeybadger-investigate/SKILL.md) | Investigate a support ticket, slowdown, or incident with Insights events, faults, and deploys | "A customer says checkout failed yesterday, what happened?" |
| [honeybadger-dashboards](skills/honeybadger-dashboards/SKILL.md) | Build an Insights dashboard from a goal, or add, fix, or remove a widget without losing the others | "Make a dashboard for checkout health" |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
