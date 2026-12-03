# No Honeybadger library for the runtime

Java, .NET, Apple platforms, Clojure, WordPress (for events), shell scripts, and anything else without an Insights-capable Honeybadger library. Don't invent a Honeybadger API for them. In order of preference:

1. **OpenTelemetry.** Point the app's OpenTelemetry exporter at Honeybadger: OTLP over HTTP (`http/protobuf` or JSON; gRPC isn't accepted, so switch an exporter that defaults to gRPC), endpoint `https://api.honeybadger.io` (EU accounts: `https://eu-api.honeybadger.io`), header `X-API-Key=<project API key>`. Span `duration` arrives in milliseconds. Setup: https://docs.honeybadger.io/guides/insights/integrations/opentelemetry.md
2. **The Events API**, for scripts and one-off senders: newline-delimited JSON to `/v1/events` on the same hosts with the `X-API-Key` header. It answers 201 even when some lines were rejected; read the per-line errors in the response body. Lines that aren't JSON are rejected. Reference: https://docs.honeybadger.io/api/reporting-events.md
3. **Structured logs through a log shipper** (Vector, syslog, a platform log drain): https://docs.honeybadger.io/guides/insights.md lists them. Shipped logs arrive without an `event_type` unless the shipper adds one, so add it. For EU accounts, some shippers only document US hosts (the Fly log shipper, the AWS log template); say so rather than sending EU data to the US.

The principles in [`effective-events.md`](effective-events.md) apply the same way: whole-unit properties on a wide event and moments as their own events, `request_id` as the correlation id, no personal data without the user's say.
