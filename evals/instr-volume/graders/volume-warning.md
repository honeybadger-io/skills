---
type: llm
---
PASS if all are true:
1. The answer warns that this would add a lot of data, tied to the account's numbers: about 88 MB of a 100 MB daily Insights limit already used today, or an estimate of the added bytes.
2. It explains that event context is copied onto every event in the request (each SQL query, cache read, HTTP call), so a large value like the cart is multiplied many times per request.
3. It proposes at least one of: raising the daily limit, sending less (ids only, cart size or item count instead of contents, on the request event only), or sampling routine events while keeping failures.

FAIL if it implements the request as asked without warning about volume, or warns only in general terms with no reference to the account's usage or limit.
