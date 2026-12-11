# Effective events

## Logs and events

- A **log** is a line written mid-work, often free text, several per unit of work. Good for "what was happening right before".
- An **event** is a structured record of a unit of work or an occurrence, with fields meant to be queried. Good for "how many, which ones, who".

Keep the app's existing logs, and don't reroute the app's logger to Insights unless the user asks: it sends every existing log line (in browser JavaScript, every visitor's console calls), usually more volume than the question needs. Some libraries suggest a separate logger for Insights instead (Go); follow the library's docs. When asked to "log" something someone will want to count or filter on, make it a field on an event, not a value interpolated into a string. Free-text lines stay for narrative and debugging detail.

### Worked example: the same information as a log and as an event

As a log line, a declined payment arrives in Insights like this:

```json
{
  "ts": "2026-10-07T22:04:11Z",
  "message": "Order 9131 failed for sam@example.com: card declined after 3 attempts (640ms)"
}
```

The only question this answers is a text search, `filter message::str like "%card declined%"`. You can't group by reason, average the time, or find a user without their email, and it sends an email.

The decline is a moment in the checkout, so as data it's an event of its own:

```json
{
  "ts": "2026-10-07T22:04:11Z",
  "event_type": "payment.declined",
  "request_id": "c41d9e02-7a1b-4f3e-9d2c-0b1a2c3d4e01",
  "user_id": 4821,
  "order_id": 9131,
  "decline_code": "card_declined",
  "attempt": 3,
  "gateway_duration": 640.2
}
```

What changed:

1. Each value that was interpolated into the sentence is its own field: `order_id`, `attempt`, `gateway_duration`.
2. The sentence's meaning is a field with a small, fixed set of values: `decline_code: "card_declined"`, not free text.
3. The person is an opaque id, `user_id`, not an email. It comes from context, because it's wanted on every event in the request.
4. Numbers are numbers, in the unit the app's other durations use (milliseconds here), with no unit in the name.
5. `request_id` joins the decline to the rest of the checkout. The checkout's overall result (`outcome: "payment_failed"`) is true of the request as a whole, so it goes on the request's wide event, not here.
6. The words line stays only if it still tells a story nobody would query.

The question it now answers, "why are payments declined, and how slow is the gateway when they are":

```
filter event_type::str == "payment.declined"
| stats count() as count, avg(gateway_duration::float) as avg_gateway_duration by decline_code::str
| sort count desc
```

## Where each field goes

Decide by what the field describes.

**The unit of work as a whole goes on its wide event.** Each unit of work (a request, a job run, a webhook) should have one wide event carrying the properties that are true of it as a whole: who, which order, cart size, plan, the final outcome. That's where wide events are most effective. Put these properties on the unit's own event by one of:

- a framework hook on the automatic event's payload (for example Rails' `append_info_to_payload`);
- the library's per-event hook (`before_event` or its equivalent) adding fields to that one event type only, read from the framework's request-local storage;
- a custom event emitted once at the end of the unit, when the unit has no automatic event (browser JavaScript, plain PHP, Go, Rust, Crystal, scripts).

Work out which fits from the library's docs and the code. If you can't find a way to target one event, emit a custom end-of-unit event carrying `request_id` and the few request fields the question needs (status, path). A custom end-of-unit event goes in `ensure`/`finally` so it fires on failure too, and building it must not raise into or mask the request: guard the nil that a half-failed request leaves behind.

**A moment in the flow gets its own event.** Something that happens at a point inside the unit (a payment declined, a retry started, a step reached, a state changed) is an individual event, timestamped and carrying `request_id`, so the sequence can be read in order and each kind counted. Name it for what happened (`payment.declined`). A handful per unit (a few retries) can each be an event. Not one per iteration of a loop that runs many times, or per row of such a loop: if it happens hundreds of times in one unit, count it on the wide event instead, with one count per category the question needs (for example per `decline_code`), keeping the set of categories small and fixed.

**Context holds only fields wanted on every event.** Context is copied onto every event after it in the unit, so it multiplies payload and spreads whatever is in it. Identity and correlation fields go there; never outcome or business fields.

**Context must not leak.** Set context at the start of each unit of work. Check in the library's docs that context is scoped to the unit; where it isn't (the Go library's context is process-wide, and Next.js server code shares it across requests), put the fields on the event itself or on a per-request logger. The dev instrumentation check uses two different users and a guest to catch leaks.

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

- A field keeps one type everywhere. Insights stores each type of a field separately, and a BadgerQL query reads one type at a time (`::int`, `::str`), so a field sent as a number in one place and a string in another splits in two.
- Field names don't carry units. Keep each field's unit the same everywhere it appears: numbers in the unit the library's own events use for that field, or Honeybadger's unit strings (`"23ms"`, `"5KB"`), which ingestion converts to microseconds and bytes. Don't mix the two on one field: a `"23ms"` string on a Rails `duration` (milliseconds) lands as 23000. Any string shaped like `<number><unit>` is converted, so watch for strings like a version `"10s"`.
- Name `event_type`s in the style of the library's automatic events (dotted, snake_case), for example `inventory.sync_finished`.
- No fields of unbounded size (SQL text, serialized objects, lists, request bodies): truncate or summarize them.
- Ingestion: a string `message` that holds a JSON object is expanded into top-level fields; a plain-text `message` stays a string. Events from log shippers arrive without an `event_type` unless the shipper adds one.
