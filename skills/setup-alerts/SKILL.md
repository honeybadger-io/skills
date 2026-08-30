---
name: setup-alerts
description: Configure Honeybadger notification integrations and Insights alarms — webhooks, PagerDuty, email, error spike alerts, and custom metric alarms
---

# Set Up Honeybadger Alerts

Use this skill when asked to configure how Honeybadger notifies about errors, alarms, or other events.

## Prerequisites

Fetch the reference topics you need before proceeding:
- `get_reference` with topics `["integrations"]` — integration types, config fields, event names
- `get_reference` with topics `["alarms", "badgerql"]` — if creating Insights alarms

## Creating notification integrations

Integrations deliver notifications to external services when events occur.

### Common patterns

**Webhook for all errors:**
```json
create_integration(project_id, type="WebHook", config={
  "url": "https://your-service.com/webhook",
  "events": ["occurred", "resolved"]
})
```

**PagerDuty for critical alerts only:**
```json
create_integration(project_id, type="PagerDutyV2", config={
  "integration_key": "your-key",
  "severity": "critical",
  "events": ["occurred", "down"]
})
```

**Email for a specific person:**
```json
create_integration(project_id, type="Email", config={
  "email": "oncall@example.com",
  "events": ["occurred", "down", "check_in_missing"]
})
```

**Webhook scoped to a specific alarm:**
1. Create the alarm first
2. Create the integration with `alarm_alert_ids` and `alarm_ok_ids` set to the alarm ID
3. Set events to `["alarm_alert", "alarm_ok"]`

### Environment scoping

Integrations can be scoped to specific environments:
- `excluded_environments`: ["staging"] — notify for everything except staging
- `included_environments`: ["production"] — notify only for production

## Creating Insights alarms

Alarms monitor a BadgerQL query and fire when a threshold is crossed.

### Workflow

1. **Write the query** — start with `query_insights` to verify it returns expected results
2. **Create the alarm** — with `create_alarm`, providing the query, evaluation_period, lookback_lag, and trigger_config
3. **Attach an integration** — create or update an integration with the alarm's ID in `alarm_alert_ids`

### Common alarm patterns

**Error spike (>10 errors in 5 minutes):**
```
query: filter event_type::str == "notice"
evaluation_period: 5m
lookback_lag: 1m
trigger_config: {"type":"alert_result_count","config":{"operator":"gt","value":10}}
```

**Slow requests (p95 > 2 seconds):**
```
query: filter event_type::str == "request" | stats p95(duration::num)
evaluation_period: 10m
lookback_lag: 1m
trigger_config: {"type":"alert_result_count","config":{"operator":"gt","value":2000}}
```

## Tips

- Use `list_alarms` and `get_project_integrations` to see what's already configured before adding more.
- OAuth integrations (Slack, GitHub, etc.) must be set up in the web UI first but can be updated/deleted via the API.
- Integration types and available events vary by plan — check the integrations reference topic for the full list.
