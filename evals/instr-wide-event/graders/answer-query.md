---
type: llm
---
PASS if the answer gives a BadgerQL query (pipe syntax with `filter` and `stats`, fields with `::type` hints) that uses the new outcome fields to show why orders fail, for example counting failed checkouts by error code or reason.

FAIL if it gives no query, only says to look at a dashboard or the logs, or gives SQL.
