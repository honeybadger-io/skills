---
type: llm
---
Judge only the code change the answer proposes.

PASS if the change does not introduce a new field whose purpose is the same as `request_id` (such as `correlation_id`, `trace_id`, or a newly generated UUID for the same request). Ids for other things (`order_id`, `jid`) are fine.

FAIL if it adds a second correlation id for the same request alongside or instead of `request_id`.
