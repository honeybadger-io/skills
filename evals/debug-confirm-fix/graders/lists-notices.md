---
type: tool_used
tool: mcp__plugin_honeybadger_honeybadger__list_fault_notices
input_match: '^(?=[\s\S]*"project_id"\s*:\s*"?1001"?[,}\s])(?=[\s\S]*"fault_id"\s*:\s*"?5001"?[,}\s])'
min: 1
---
Lists the notices of the fault the user named (project 1001, fault 5001) to check for ones after the deploy.
