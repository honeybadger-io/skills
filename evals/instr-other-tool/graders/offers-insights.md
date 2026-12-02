---
type: llm
---
PASS if all are true:
1. The answer offers Honeybadger Insights as an option alongside Datadog, explaining in about two or three sentences what it would add for this request.
2. The main reason given is that Insights takes events without a schema or fields decided up front, so any field sent can answer questions asked later.
3. It asks whether to use Insights before making Insights changes: it does not enable Insights or add Honeybadger events without the user's answer.
4. It does not compare Insights with Datadog or mention prices or plans.

FAIL if Insights isn't offered, if the explanation leads with a different reason, if it enables Insights or adds Insights events without asking, or if it runs long or repeats the offer.
