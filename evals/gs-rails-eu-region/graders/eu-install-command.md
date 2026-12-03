---
type: regex
pattern: 'honeybadger\s+install\s+["'']?hbp_fixture_key["'']?(?=[\s`]|$)(?=(?:[^\n;&|#]|\\\n)*[ \t]--host[ =]["'']?eu-api\.honeybadger\.io(?=["''`\s]|$))(?=(?:[^\n;&|#]|\\\n)*[ \t]--ui_host[ =]["'']?eu-app\.honeybadger\.io(?=["''`\s]|$))'
match: contains
target: last_message
---
The install command carries the EU options the Ruby docs give: `--host eu-api.honeybadger.io --ui_host eu-app.honeybadger.io`.
