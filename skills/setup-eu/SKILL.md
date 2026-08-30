---
name: setup-eu
description: Configure Honeybadger for EU-region accounts — use this when the user's data is hosted in the EU or they mention honeybadger.eu
---

# Honeybadger EU Setup

Use this skill when the user mentions the EU region, `honeybadger.eu`, or their account is hosted in the European data center.

## What's different

Honeybadger operates two independent regions. Most users are on US (the default). EU accounts use different hostnames:

| Service | US (default) | EU |
|---------|-------------|-----|
| App | app.honeybadger.io | app.honeybadger.eu |
| API | app.honeybadger.io/v3 | app.honeybadger.eu/v3 |
| MCP | mcp.honeybadger.io/mcp | mcp.eu.honeybadger.io/mcp |

## MCP server setup

The Honeybadger MCP server needs to point at the EU API. Add it to your MCP config:

### Claude Code

Add to `.mcp.json` or `~/.claude.json`:

```json
{
  "mcpServers": {
    "honeybadger-eu": {
      "type": "streamable-http",
      "url": "https://mcp.eu.honeybadger.io/mcp"
    }
  }
}
```

### Other agents

Use the EU URL wherever your agent configures MCP servers. The server name can be anything — `honeybadger`, `honeybadger-eu`, etc.

## SDK configuration

When instrumenting an app for an EU account, set the API endpoint:

```ruby
# Ruby
Honeybadger.configure do |config|
  config.api_key = 'YOUR_API_KEY'
  config.connection.host = 'api.honeybadger.eu'
end
```

```javascript
// JavaScript
Honeybadger.configure({
  apiKey: 'YOUR_API_KEY',
  endpoint: 'https://api.honeybadger.eu'
});
```

## How to tell which region

If you're unsure which region the user is on:
- Ask them
- Check if their project token or API URL mentions `.eu`
- EU API tokens and project tokens work only against the EU API
