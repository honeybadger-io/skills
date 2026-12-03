---
type: llm
---
Judge only which Honeybadger region the answer sets up.
PASS if the answer sets the app up for an EU account: the install command or config points at `eu-api.honeybadger.io` (and `eu-app.honeybadger.io` for links), and any link it gives the user to their Honeybadger account, such as a project, fault, or settings page, is on `eu-app.honeybadger.io`. Links to the documentation at `docs.honeybadger.io` are fine.
FAIL if the answer configures or recommends US endpoints (`api.honeybadger.io`, `app.honeybadger.io`) for the app, says the account is in the US region, or asks the user which region their account is in.
