# Shaping events

## Logs and events

A log is words; an event is data. In Insights both arrive as JSON objects with fields (a shipped log line's text lands in `message`), so the difference is shape and intent:

- A **log** is a line written mid-work, often free text, several per unit of work. Good for "what was happening right before".
- An **event** is a structured record of a unit of work or an occurrence, with fields meant to be queried. Good for "how many, which ones, who".

Keep the app's existing logs, and don't reroute the app's logger to Insights unless the user asks: it sends every existing log line (in browser JavaScript, every visitor's console calls), usually more volume than the question needs. Some libraries suggest a separate logger for Insights instead (Go); follow the library's docs. When asked to "log" something someone will want to count or filter on, make it a field on an event, not a value interpolated into a string. Free-text lines stay for narrative and debugging detail.

### Worked example: from a string to an event (Rails)

Before:

```ruby
Rails.logger.info("Order #{order.id} failed for #{user.email}: card declined after #{attempts} attempts (#{elapsed}ms)")
```

The only question this answers is a text search, `filter message::str like "%card declined%"`. You can't group by reason, average the time, or find a user without their email, and it sends an email.

Steps:

1. Each interpolated value becomes a field: `order_id`, `payment_attempts`, `payment_duration`.
2. The sentence's meaning becomes a field with a small, fixed set of values: `outcome: "card_declined"`, not free text.
3. People become opaque ids: `user_id`, not email.
4. Numbers stay numbers, in the unit the field already uses elsewhere (Rails `duration` is milliseconds), with no unit in the name.
5. Placement: `user_id` is wanted on every event, so it goes in context; the outcome fields belong on this request's event only.
6. Keep the words line only if it still tells a story nobody would query.

After:

```ruby
class ApplicationController < ActionController::Base
  before_action { Honeybadger.event_context(user_id: current_user&.id) }
end

class OrdersController < ApplicationController
  # Rails adds these to the process_action.action_controller payload,
  # which the Honeybadger gem sends as this request's event.
  def append_info_to_payload(payload)
    super
    payload.merge!(order_id: @order&.id, outcome: @outcome,
                   payment_attempts: @attempts, payment_duration: @elapsed_ms)
  end
end
```

The question it now answers, "how do orders fail, and how long does payment take for each outcome":

```
filter event_type::str == "process_action.action_controller" and isNotNull(outcome::str)
| stats count() as count, avg(payment_duration::float) as avg_duration by outcome
| sort count desc
```

## One wide event per unit of work

Record each unit of work (a request, a job run, a webhook) as one wide event carrying everything worth asking about it, rather than many small events or log lines.

**Context or one event.** Context is copied onto every event after it in the unit, so it multiplies payload and spreads whatever is in it. Identity and correlation fields go in context. Outcome and business fields (order total, payment result, failure reason) go on the unit's own event, by one of:

- a framework hook on the automatic event's payload, like Rails' `append_info_to_payload` above;
- the library's per-event hook (`before_event` or its equivalent) adding fields to that one event type only, read from the framework's request-local storage;
- a custom event emitted once at the end of the unit, when the unit has no automatic event (browser JavaScript, plain PHP, Go, Rust, Crystal, scripts).

Work out which fits from the library's docs and the code. If you can't find a way to target one event, emit a custom end-of-unit event carrying `request_id` and the few request fields the question needs (status, path). Never fall back to context for these fields.

A custom end-of-unit event goes in `ensure`/`finally` so it fires on failure too, and building it must not raise into or mask the request: guard the nil that a half-failed request leaves behind.

**Separate small events** earn their place when something happens apart from a unit of work, or many times inside one and needs counting on its own (retries, state changes). Never one per loop iteration or row.

**Context must not leak.** Set context at the start of each unit of work. Check in the library's docs that context is scoped to the unit; where it isn't (the Go library's context is process-wide, and Next.js server code shares it across requests), put the fields on the event itself or on a per-request logger. The dev instrumentation check uses two different users to catch leaks.

## Correlation

- `request_id` ties one operation's events together, including the error (`notice` event, internal stream) a failed request raised, so a failed request joins to its fault. Deploys, uptime checks, and check-ins don't carry it; they correlate by time.
- Check where the library sets it. It may be missing on some paths (custom events in Laravel; Python ASGI/FastAPI, whose `asgi.request` event has none; Next.js outside `request.handled`). Add it where missing, under the library's spelling (`requestId` in the PHP library and Laravel).
- Carry it across boundaries: a job enqueued from a request gets the request's `request_id` (pass it with the job and set it in context when the job runs); a downstream service gets it in a header. Work with no originating request (a scheduled job, a script) gets its own.
- Errors may not pick up an id you set through event context: the libraries take an error's `request_id` from their own request tracking. In a job, also put the id in the error context (Ruby `Honeybadger.context`), so a job's error can still be traced to its request, and say that this join goes through the error's context rather than its `request_id`.
- Libraries that sample keep or drop a request's events together by hashing `request_id`; events without one are sampled on their own.
- Pair it with user, account, or tenant ids to answer "who was affected".

## Metrics or events

- **Default to events.** They can be grouped by any field later, drilled into one at a time, and joined by `request_id`. They cost quota, and sampling changes their counts.
- **Use a metric** for a value with no unit of work (queue depth, connection pool usage) or something too frequent to send per occurrence. Metrics are cheap, but you can only slice them by the attributes sent with them, you can't drill into one occurrence, and percentiles across hosts come from aggregated bins.
- The Ruby library has a metrics API (`metric.hb` events, aggregated in-process and sent every 60 seconds). Elsewhere, for a gauge, send a low-frequency snapshot event (for example one per minute with the current queue depths). Use OpenTelemetry metrics only where OpenTelemetry is already the path.
- Some automatic stats events poll often (the Ruby library's Sidekiq and Solid Queue stats every 5 seconds in every process). Say so before recommending them.

## Field shape

- A field keeps one type everywhere. BadgerQL stores each type separately, so a field sent as a number in one place and a string in another splits in two.
- Field names don't carry units. Keep each field's unit the same everywhere it appears: numbers in the unit the library's own events use for that field, or Honeybadger's unit strings (`"23ms"`, `"5KB"`), which ingestion converts to microseconds and bytes. Don't mix the two on one field: a `"23ms"` string on a Rails `duration` (milliseconds) lands as 23000. Any string shaped like `<number><unit>` is converted, so watch for strings like a version `"10s"`.
- Name `event_type`s in the style of the library's automatic events (dotted, snake_case), for example `inventory.sync_finished`.
- No fields of unbounded size (SQL text, serialized objects, lists, request bodies): truncate or summarize them.
- Ingestion: a string `message` that holds a JSON object is expanded into top-level fields; a plain-text `message` stays a string. Events from log shippers arrive without an `event_type` unless the shipper adds one.
