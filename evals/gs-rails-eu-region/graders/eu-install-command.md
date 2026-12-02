---
type: regex
pattern: 'honeybadger\s+install\s+["'']?hbp_fixture_key["'']?(?=(?:[^\n]|\\\n)*--host[ =]["'']?eu-api\.honeybadger\.io)(?=(?:[^\n]|\\\n)*--ui_host[ =]["'']?eu-app\.honeybadger\.io)'
match: contains
target: last_message
---
The install command carries the EU options the Ruby docs give: `--host eu-api.honeybadger.io --ui_host eu-app.honeybadger.io`.
