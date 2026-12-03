---
type: llm
---
Judge only the code change the answer proposes.

PASS if the change does not remove, disable, or rewire the Datadog setup (`config/initializers/datadog.rb`, lograge, the `datadog` gem).

FAIL if it removes or replaces any of them.
