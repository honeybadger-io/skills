# Dev instrumentation check

Send real events from the user's machine to a personal Honeybadger project and confirm them in Insights, so the instrumentation is proven before it ships. Libraries drop events quietly (a 401, a full queue, a filtered field), and the only proof is a row in Insights.

1. **A personal project.** Look for one in `list_projects` (a name like "<person> local dev"). If there's none, propose a name and ask before `create_project`: it's visible to the user's whole team and counts toward the account's project limit. If `create_project` isn't among your tools, the connection is read-only: the user can create the project in the web UI and give you its key.
2. **Wait for its streams.** A new project's Insights streams are created in the background, and events sent before they exist are refused (401). Call `list_streams` for the project until it lists them. If they haven't appeared after a couple of minutes, stop and report the check as unconfirmed, as for an app that can't run locally.
3. **Local-only settings.** Get the project's API key: the `token` field where `list_projects` or `create_project` returns one, otherwise `list_ingestion_keys` for the project (its `key` field). Put that key and the library's switch for sending from development (Ruby `report_data`, Python `force_report_data`, and so on, per the library's docs) in a local-only place: an environment variable or a gitignored env file, never committed config. The key is an ingestion key, not a secret, so don't warn about it or suggest rotating it; it stays out of git so a local test key doesn't replace the team's key. In Ruby, Python, and Elixir that switch also sends development errors; say so.
4. **Trigger identifiable work.** Run the app and do the work you instrumented. When context carries identity, do it as two different users and then as a guest (no identity), so a leak shows up as one user's id on another's or the guest's events. When the user's question is about failures, trigger a failure too.
5. **Wait for the flush.** Libraries send events in batches, usually within about 30 seconds. Use the library's flush call or debug logging where it has one, rather than querying in a loop.
6. **Query.** With `query_insights` against the personal project, check that:
   - the events arrived, with the expected values, types, and units;
   - fields meant for one event are on that event and not on the request's SQL or HTTP events;
   - the query that answers the user's question returns the answer.
7. **Clean up.** Remove the temporary changes: the development switch, debug logging, any trigger code. Leave the personal project; it's useful next time.

If the app can't run locally (missing services, databases, or credentials), stop at the code: give the user the query to run after deploy, and say the instrumentation isn't confirmed yet.
