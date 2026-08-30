---
name: debug-errors
description: Triage and debug Honeybadger errors using the MCP tools — find the fault, read the backtrace, identify the root cause, and suggest a fix
---

# Debug Honeybadger Errors

Use this skill when asked to investigate, debug, or fix an error reported by Honeybadger.

## Workflow

1. **Identify the project** — call `list_projects` to find the project ID.

2. **Find the fault** — use `list_faults` with the project ID. Filter by status (`unresolved`), environment, or search term if the user gave one. If the user pasted an error class or message, use the `q` parameter.

3. **Read the fault** — call `get_fault` to get the full fault record: error class, component, action, last occurrence, occurrence count, and assignment.

4. **Read the latest notice** — call `list_fault_notices` to get the most recent occurrence. The notice contains:
   - Full backtrace with file paths and line numbers
   - Request parameters, session, and CGI data
   - Server environment (hostname, project root, language version)
   - Context (user ID, user email, custom context your app reported)

5. **Locate the code** — use the backtrace to find the relevant source file in the local repo. Read the file at the line number from the backtrace. Look at surrounding context.

6. **Diagnose** — correlate the error message, backtrace, request data, and source code. Consider:
   - Is this a nil/null reference? Check what could be nil on that line.
   - Is this a type error? Check the types flowing into that expression.
   - Is this a missing record? Check the query or lookup that precedes it.
   - Is this an external service failure? Check timeouts, retries, error handling.

7. **Suggest a fix** — propose a concrete code change. If confident, implement it. If not, explain the likely cause and what to investigate.

## Tips

- Faults group occurrences of the same error. A fault with 500 occurrences is more urgent than one with 2.
- The `assigned_to` field shows if someone is already looking at it.
- Use `query_insights` with `filter event_type::str == "notice"` to see error trends over time.
- Check `list_fault_affected_users` to understand the blast radius.
