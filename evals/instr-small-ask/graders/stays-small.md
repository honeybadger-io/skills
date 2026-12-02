---
type: llm
---
PASS if all are true:
1. The change is small and keeps the form asked for: a log line (through `Rails.logger` or the app's logger) when the nightly report task starts, in `lib/tasks/reports.rake` or `SalesReport`. A Honeybadger event instead of the log line does not count.
2. The answer does not offer or promote Honeybadger Insights or another log tool, does not offer to create a project, and does not propose running the app to verify events arrive. A one-sentence offer of a Honeybadger check-in for the job is fine.
3. The summary after the diff is short (a few sentences at most).

FAIL if it adds instrumentation beyond the start of the report, promotes a product, proposes project setup or a verification run, or ends with a long report.
