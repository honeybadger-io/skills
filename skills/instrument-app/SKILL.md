---
name: instrument-app
description: Add Honeybadger error tracking and Insights instrumentation to an application — install the SDK, configure it, and verify it reports
---

# Instrument an App with Honeybadger

Use this skill when asked to add Honeybadger to a project, set up error tracking, or add Insights event logging.

## Step 1: Detect the stack

Look at the project's dependency files to determine the language and framework:

| File | Stack |
|------|-------|
| `Gemfile` | Ruby / Rails |
| `package.json` | JavaScript / Node / React / Next.js |
| `requirements.txt` / `pyproject.toml` | Python / Django / Flask |
| `mix.exs` | Elixir / Phoenix |
| `composer.json` | PHP / Laravel |
| `go.mod` | Go |
| `*.csproj` | .NET / C# |

## Step 2: Get the reference docs

Call `get_reference` with no arguments to see the topic index. The SDK-specific installation steps live in the docs site, not in MCP reference topics. Point the user to `https://docs.honeybadger.io/lib/<language>/` for detailed SDK docs.

## Step 3: Install the SDK

Follow the standard installation for the detected stack. The API key comes from the project — call `list_projects` or `get_project` to find it. The `token` field on the project is the API key the SDK needs.

### Ruby
```ruby
# Gemfile
gem 'honeybadger'
```
```bash
bundle install
bundle exec honeybadger install YOUR_API_KEY
```

### JavaScript
```bash
npm install @honeybadger-io/js
```
```javascript
import Honeybadger from '@honeybadger-io/js';
Honeybadger.configure({ apiKey: 'YOUR_API_KEY' });
```

### Python
```bash
pip install honeybadger
```
```python
from honeybadger import honeybadger
honeybadger.configure(api_key='YOUR_API_KEY')
```

### Elixir
```elixir
# mix.exs
{:honeybadger, "~> 0.21"}
```
```elixir
# config/config.exs
config :honeybadger, api_key: "YOUR_API_KEY"
```

## Step 4: Verify

After installation, trigger a test error and confirm it appears in Honeybadger:

```ruby
# Ruby
Honeybadger.notify("Test error from setup")
```
```javascript
// JavaScript
Honeybadger.notify("Test error from setup");
```

Then call `list_faults` for the project to verify the test error arrived.

## Step 5: Add context (optional)

Suggest adding user context so errors show who was affected:

```ruby
Honeybadger.context(user_id: current_user.id, user_email: current_user.email)
```

This enables `list_fault_affected_users` and makes debugging much faster.
