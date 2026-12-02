---
expect:
  project_id: number
  query: string
---

{"results": [{"@preview": "{\"event_type\": \"notice\", \"klass\": \"NoMethodError\", \"message\": \"NoMethodError: undefined method 'name' for nil\", \"fault_id\": 5001, \"environment\": \"production\", \"request_id\": \"8a1f3c55-2d7e-4c0b-b1e9-5f6a7b8c9d01\"}"}, {"@preview": "{\"event_type\": \"deploy\", \"environment\": \"production\", \"revision\": \"53d13ecf016751160746c7955b4601123ea815be\"}"}], "meta": {"query": "fields @preview | limit 1 by event_type::str", "fields": ["@preview"], "schema": [{"name": "@preview", "type": "json"}], "rows": 2, "total_rows": 2, "start_at": "2026-10-08 09:30:00", "end_at": "2026-10-08 12:30:00"}, "url": "https://app.honeybadger.io/projects/1001/insights/query?query=fields+%40preview+%7C+limit+1+by+event_type%3A%3Astr&timezone=UTC&ts=PT3H"}
