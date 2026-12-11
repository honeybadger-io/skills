# Client library docs

Install and configuration steps live in the Honeybadger docs, not in this skill. Every docs
page is also served as Markdown: drop the trailing slash and append `.md`
(`/lib/ruby/` → `/lib/ruby.md`). The full catalog, including a complete reference per
library, is https://docs.honeybadger.io/llms.txt.

## Pick the page

When several rows match, use the most specific framework (Rails over Ruby, Next.js over
React or Node.js, Laravel over PHP, Django over Python, Go net/http over Go). If nothing matches, start from the
library's root page (`/lib/<language>.md`) or https://docs.honeybadger.io/lib/other.md.

| Platform | Detect from | Install guide |
| --- | --- | --- |
| Rails | `rails` in `Gemfile` | https://docs.honeybadger.io/lib/ruby/integration-guides/rails-exception-tracking.md |
| Sinatra | `sinatra` in `Gemfile` | https://docs.honeybadger.io/lib/ruby/integration-guides/sinatra-exception-tracking.md |
| Hanami | `hanami` in `Gemfile` | https://docs.honeybadger.io/lib/ruby/integration-guides/hanami-exception-tracking.md |
| Rack | `config.ru` without a more specific framework | https://docs.honeybadger.io/lib/ruby/integration-guides/rack-exception-tracking.md |
| AWS Lambda (Ruby) | Ruby runtime in `serverless.yml` or `template.yaml` | https://docs.honeybadger.io/lib/ruby/integration-guides/aws-lambda-exception-tracking.md |
| Ruby | `Gemfile`, `*.gemspec` | https://docs.honeybadger.io/lib/ruby/integration-guides/ruby-exception-tracking.md |
| Next.js | `next` in `package.json` | https://docs.honeybadger.io/lib/javascript/integration/nextjs.md |
| React Native | `react-native` or `expo` in `package.json` | https://docs.honeybadger.io/lib/javascript/integration/react-native.md |
| React | `react` in `package.json`, without a more specific framework | https://docs.honeybadger.io/lib/javascript/integration/react.md |
| Vue 3 | `vue` 3.x in `package.json` | https://docs.honeybadger.io/lib/javascript/integration/vue3.md |
| Vue 2 | `vue` 2.x in `package.json` | https://docs.honeybadger.io/lib/javascript/integration/vue2.md |
| Angular | `@angular/core` in `package.json` | https://docs.honeybadger.io/lib/javascript/integration/angular.md |
| Ember | `ember-source` in `package.json` | https://docs.honeybadger.io/lib/javascript/integration/ember.md |
| Stimulus | `@hotwired/stimulus` in `package.json` | https://docs.honeybadger.io/lib/javascript/integration/stimulus.md |
| Node.js | `package.json` for a server, without a more specific framework | https://docs.honeybadger.io/lib/javascript/integration/node.md |
| Chrome extension | `manifest.json` with `manifest_version` | https://docs.honeybadger.io/lib/javascript/integration/chrome-extension.md |
| Browser JavaScript | Plain JavaScript, static sites, a CDN script | https://docs.honeybadger.io/lib/javascript/integration/browser.md |
| Lumen | `laravel/lumen-framework` in `composer.json` | https://docs.honeybadger.io/lib/php/integration/lumen.md |
| Laravel | `laravel/framework` in `composer.json` | https://docs.honeybadger.io/lib/php/integration/laravel.md |
| WordPress | `wp-config.php`, `wp-content/` | https://docs.honeybadger.io/lib/php/integration/wordpress.md |
| PHP | `composer.json` | https://docs.honeybadger.io/lib/php/integration/other.md |
| Django | `django` in the Python dependencies | https://docs.honeybadger.io/lib/python/integrations/django.md |
| Flask | `flask` in the Python dependencies | https://docs.honeybadger.io/lib/python/integrations/flask.md |
| Python | `requirements.txt`, `pyproject.toml`, `Pipfile`, `uv.lock` (including FastAPI, Starlette, Celery and AWS Lambda) | https://docs.honeybadger.io/lib/python/integrations/other.md |
| Phoenix | `phoenix` or `plug` in `mix.exs` | https://docs.honeybadger.io/lib/elixir/integrations/phoenix.md |
| Elixir | `mix.exs` | https://docs.honeybadger.io/lib/elixir/integrations/other.md |
| Go net/http | `go.mod`, and the app serves `net/http` handlers (directly or through a router such as chi or gorilla/mux) | https://docs.honeybadger.io/lib/go/integrations/http.md |
| Go | `go.mod` (CLIs, workers, anything else) | https://docs.honeybadger.io/lib/go/integrations/other.md |
| Rust | `Cargo.toml` | https://docs.honeybadger.io/lib/rust.md |
| Java | `pom.xml`, `build.gradle` (not Android) | https://docs.honeybadger.io/lib/java.md |
| .NET | `*.csproj`, `*.sln` | https://docs.honeybadger.io/lib/dotnet.md |
| Cocoa | `Package.swift`, `Podfile`, `*.xcodeproj` (iOS, macOS, visionOS) | https://docs.honeybadger.io/lib/cocoa.md |
| Crystal | `shard.yml` | https://docs.honeybadger.io/lib/crystal.md |
| Clojure | `project.clj`, `deps.edn` | https://docs.honeybadger.io/lib/clojure.md |

## Beyond install

Follow links from the platform page rather than guessing URLs. Under each library's path:

- `errors/` — context, breadcrumbs, environments, filtering sensitive data, reducing noise,
  deployment tracking
- `insights/` — automatic instrumentation, logs, custom events
- The configuration reference — every option, including region-specific endpoints and the
  switch for reporting from development environments

## Readable backtraces

- JavaScript source maps: https://docs.honeybadger.io/lib/javascript/errors/using-source-maps.md
- Apple dSYMs: https://docs.honeybadger.io/lib/cocoa/errors/using-dsyms.md
