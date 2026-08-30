---
name: watch-events
description: Watch for real-time Honeybadger events (errors, alarms, deploys) and act on them as they arrive — set up a WebSocket integration and run the event listener
---

# Watch Honeybadger Events

Use this skill when asked to watch for, listen to, or react to Honeybadger events in real time.

## Prerequisites

The `~/.honeybadger/bin/honeybadger-websocket-connect` binary must be installed. Check if it's available:

```bash
test -x ~/.honeybadger/bin/honeybadger-websocket-connect
```

If not found, install it:

```bash
sh ./scripts/install.sh
```

Or with curl directly:

```bash
curl -fsSL https://raw.githubusercontent.com/honeybadger-io/skills/main/skills/watch-events/scripts/install.sh | sh
```

## Setup

1. **Find or create the WebSocket integration** for the project:

   ```
   get_project_integrations(project_id)
   ```

   Look for an integration with type `WebSocket`. If none exists, create one:

   ```
   create_integration(project_id, type="WebSocket")
   ```

2. **Get the websocket URL** from the `websocket_url` field in the integration response. The URL has the auth token embedded — no separate credentials needed.

3. **Launch the listener** using the binary with that URL.

## Running the listener

### Claude Code

Run in the background so events wake you automatically:

```bash
~/.honeybadger/bin/honeybadger-websocket-connect "<websocket_url>" &
```

Each event prints as a JSON line to stdout. Act on events as they arrive — use the `debug-errors` skill for error events, check alarm status for alarm events.

### Other agents

Use `--once` to wait for a single event:

```bash
~/.honeybadger/bin/honeybadger-websocket-connect --once "<websocket_url>"
```

The binary blocks until an event arrives, prints it, and exits. Re-run to catch the next event.

Use `--timeout` to avoid waiting forever:

```bash
~/.honeybadger/bin/honeybadger-websocket-connect --once --timeout 30s "<websocket_url>"
```

Exit codes: 0 = event received, 2 = timeout (no events).

## Event format

Each event is a JSON object on one line:

```json
{"type": "occurred", "project_id": "abc123", "fault_id": 42, "message": "NoMethodError: undefined method 'name' for nil", "url": "https://app.honeybadger.io/projects/abc123/faults/42"}
```

## Responding to events

When an event arrives, use the appropriate skill:

| Event type | Action |
|-----------|--------|
| `occurred` | Use `debug-errors` — get the fault, read the notice, find the bug |
| `alarm_alert` | Check the alarm query, investigate what triggered it |
| `alarm_ok` | Log that the alarm recovered, no action needed |
| `deployed` | Optionally check for new errors after the deploy |
| `down` | Check the site, investigate the outage |
| `check_in_missing` | Check the scheduled job, investigate why it stopped reporting |

## Stopping

Kill the background process when done watching.
