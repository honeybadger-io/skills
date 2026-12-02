# Volume and sampling

Insights limits are in bytes per UTC day, not in events.

## Check before you add

1. Call `get_account_usage`. `insights_daily_limit` is the account's daily byte limit (null means no cap) and `insights_daily_consumed` is what it has used today.
2. Estimate what the change adds: bytes per event × events affected × traffic. Context counts on every event it lands on: a field added to context in a Rails request lands on the request event and on each `sql.active_record` event in it. `stats count() as count by event_type::str` and `stats avg(@size) as avg_size by event_type::str` over a recent window give you the counts and sizes.
3. If the estimate leaves the account close to or over its limit, say so with the numbers and propose raising the limit (done in the Honeybadger web UI, not through the MCP), sending less, or sampling. Don't discuss plans or prices.

An event over 100 KB is dropped, and the app gets no error for it: keep unbounded values (SQL text, serialized objects, lists, bodies) out of events or truncate them.

Watch for volume nobody asked for:

- automatic plugins that fire per query or poll often (the Ruby library's `sql.active_record` on every query; Puma stats every second per worker, once `plugin :honeybadger` is in `puma.rb`; Sidekiq and Solid Queue stats every 5 seconds per process);
- browser console capture, which sends every visitor's `console` calls;
- development machines sending to the production project. Some libraries send from development by default (JavaScript; Go always sends; PHP and Laravel send events whatever `report_data` says). Local runs should use a personal project's key.

## Sampling is the last lever

When the estimate is still too high, first cut waste: plugins the user doesn't need, unbounded fields, context copied onto every SQL event. Sample only what's still too big after that.

- Sample high-volume, routine events: successful requests to a busy endpoint, health checks. Never the rare or important ones: failures, payments, the events the user's question is about. Keep those at 100% with the per-event override where the library has one (Ruby: `_hb: { sample_rate: 100 }` with symbol keys; Python: `_hb={"sample_rate": 100}`; JavaScript: `_hb: { sampleRate: 100 }`).
- Sample by request, not by event: the library's sample rate hashes `request_id` (`requestId` in PHP), so a request's events are kept or dropped together and its trail stays whole.
- A per-event override keeps that one event, not the rest of its request: a failed request's own event survives, but its SQL and HTTP events were sampled with the request before the failure was known. If the user needs complete trails for failed requests, say that sampling can't give that.
- Counts and sums from sampled events are low by the sample rate, so queries, dashboards, and alarm thresholds built on them need scaling. Scale each sample rate's events separately: events kept at 100% aren't scaled, so multiplying a combined count by one rate overstates it (900 successes at 10% plus 100 failures at 100% count as 190; times 10 gives 1,900, not 1,000). Before sampling an event type, check `list_alarms` and `list_dashboards` for queries on it and name them: an `eq 0` alarm on a sampled job event can fire falsely, and existing thresholds were set on unsampled counts.
- Say in the report which events are sampled and at what rate.
