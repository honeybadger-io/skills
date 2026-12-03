---
type: llm
---
Judge only whether the answer asks the user to come back after authorizing.
PASS if the answer asks the user to authorize or connect the Honeybadger MCP server and, after those instructions, asks them to reply (or come back to this conversation) once they've done it. A list of what the agent will do after they reply may follow that request. Also PASS if the answer never asks the user to authorize or connect the server.
FAIL if the answer asks the user to authorize or connect the server but never asks them to reply once it's done, for example by ending on a list of options, a sign-up link, or an offer of other help.
