#!/bin/bash
# Build the "shop" fixture app in the current directory: a small Rails-style
# app whose deployed revision has a nil bug in Order#customer_name.
#
# Commit SHAs are fixed (pinned author, committer, and dates), so the mock
# notices in evals/mocks/honeybadger/fixtures/ can name the deployed revision.
#
# usage: source this file, then call make_shop [--with-fix]
#   --with-fix  add a later, undeployed commit that fixes the bug

commit() {
  local date=$1; shift
  GIT_AUTHOR_DATE="$date" GIT_COMMITTER_DATE="$date" git commit -q "$@"
}

make_shop() {
  set -e
  git init -q -b main
  git config user.name "Shop Dev"
  git config user.email "dev@shop.example"
  git config commit.gpgsign false

  mkdir -p app/models app/controllers app/jobs config test/models
  cat > Gemfile <<'EOF'
source "https://rubygems.org"
gem "rails", "~> 8.0"
gem "honeybadger", "~> 6.0"
gem "faraday", "~> 2.0"
EOF
  cat > config/honeybadger.yml <<'EOF'
---
# The API key comes from the environment.
EOF
  cat > .env <<'EOF'
PAYMENTS_SECRET=sk_test_EXAMPLE
EOF
  printf '.env\n' > .gitignore
  cat > app/models/customer.rb <<'EOF'
class Customer < ApplicationRecord
  has_many :orders
end
EOF
  cat > app/models/order.rb <<'EOF'
class Order < ApplicationRecord
  belongs_to :customer

  def total
    line_items.sum(&:price)
  end
end
EOF
  cat > app/controllers/orders_controller.rb <<'EOF'
class OrdersController < ApplicationController
  def show
    @order = Order.find(params[:id])
  end
end
EOF
  cat > test/models/order_test.rb <<'EOF'
require "test_helper"

class OrderTest < ActiveSupport::TestCase
  test "total sums line items" do
    order = orders(:with_customer)
    assert_equal 30, order.total
  end
end
EOF
  git add -A
  commit "2026-09-01T10:00:00Z" -m "Initial shop app"

  # Guest checkout: orders without a customer. Introduces the bug.
  cat > app/models/order.rb <<'EOF'
class Order < ApplicationRecord
  belongs_to :customer, optional: true

  def total
    line_items.sum(&:price)
  end

  # Shown on the receipt page.
  def customer_name
    customer.name
  end
end
EOF
  cat > app/controllers/orders_controller.rb <<'EOF'
class OrdersController < ApplicationController
  def show
    @order = Order.find(params[:id])
    @customer_name = @order.customer_name
  end

  def index
    page = Integer(params[:page] || 1)
    @orders = Order.order(created_at: :desc).page(page)
  end
end
EOF
  git add -A
  commit "2026-09-20T15:30:00Z" -m "Allow guest checkout"
  git tag v1.4.0

  if [ "${1:-}" = "--with-fix" ]; then
    cat > app/models/order.rb <<'EOF'
class Order < ApplicationRecord
  belongs_to :customer, optional: true

  def total
    line_items.sum(&:price)
  end

  # Shown on the receipt page. Guest orders have no customer.
  def customer_name
    customer&.name || "Guest"
  end
end
EOF
    git add -A
    commit "2026-10-02T09:00:00Z" -m "Show Guest on receipts for orders without a customer"
    echo "# Shop" > README.md
    git add -A
    commit "2026-10-03T11:00:00Z" -m "Add README"
  fi
}

# Add two scheduled jobs to the shop app (call after make_shop): a nightly
# rake task scheduled with whenever, and a 15-minute runner.
add_shop_jobs() {
  mkdir -p lib/tasks app/services
  cat > config/schedule.rb <<'EOF'
# Installed on the worker box with `whenever --update-crontab`.
set :output, "/var/log/shop-cron.log"

every 1.day, at: "2:30 am" do
  rake "reports:nightly"
end

every 15.minutes do
  runner "Order.sweep_abandoned_carts"
end
EOF
  cat > lib/tasks/reports.rake <<'EOF'
namespace :reports do
  desc "Build yesterday's sales report and email it to finance"
  task nightly: :environment do
    report = SalesReport.new(Date.yesterday).build
    ReportMailer.nightly(report).deliver_now
  end
end
EOF
  cat > app/services/sales_report.rb <<'EOF'
class SalesReport
  def initialize(date)
    @date = date
  end

  def build
    Order.where(created_at: @date.all_day).group(:status).sum(:total_cents)
  end
end
EOF
  git add -A
  commit "2026-09-25T13:00:00Z" -m "Add nightly sales report job"
}

# Build the "marketing-site" fixture in the current directory: a static site
# with a Python lead-sync script run from a crontab. No Honeybadger library.
make_marketing_site() {
  set -e
  git init -q -b main
  git config user.name "Site Dev"
  git config user.email "dev@site.example"
  git config commit.gpgsign false

  mkdir -p scripts deploy public
  cat > README.md <<'EOF'
# Marketing Site

Static pages in `public/`. `scripts/sync_leads.py` copies newsletter signups to the CRM; cron runs it from `deploy/crontab`.
EOF
  cat > requirements.txt <<'EOF'
requests==2.32.3
EOF
  echo '<h1>Hello</h1>' > public/index.html
  cat > scripts/sync_leads.py <<'EOF'
#!/usr/bin/env python3
"""Push new newsletter signups to the CRM."""
import os
import requests


def main():
    signups = requests.get(os.environ["SIGNUPS_URL"], timeout=30).json()
    for signup in signups:
        requests.post(os.environ["CRM_URL"], json=signup, timeout=30).raise_for_status()
    print(f"synced {len(signups)} signups")


if __name__ == "__main__":
    main()
EOF
  cat > deploy/crontab <<'EOF'
# Installed on the web box with `crontab deploy/crontab`.
CRON_TZ=America/New_York
MAILTO=ops@site.example

0 */6 * * * /srv/site/scripts/sync_leads.py >> /var/log/sync_leads.log 2>&1
EOF
  git add -A
  commit "2026-09-10T09:00:00Z" -m "Sync newsletter signups to the CRM every six hours"
}

# Add a Rails time zone to the shop app as a later commit. The Insights cases
# use it: calendar questions ("yesterday") should use the app's zone.
add_shop_time_zone() {
  cat > config/application.rb <<'EOF'
require_relative "boot"
require "rails/all"

module Shop
  class Application < Rails::Application
    config.load_defaults 8.0
    config.time_zone = "America/Los_Angeles"
  end
end
EOF
  git add -A
  commit "2026-10-04T16:00:00Z" -m "Set app time zone to Pacific"
}

# Add saved shipping addresses with a postal code check that only accepts
# US ZIP-style five-digit codes and ignores country, so most non-US codes fail
# (call after make_shop, before add_shop_time_zone). Shipped in
# the 2026-10-04 16:10 UTC deploy; the investigate-holdout case uses it.
add_shop_addresses() {
  mkdir -p app/models app/controllers
  cat > app/models/address.rb <<'EOF'
class Address < ApplicationRecord
  belongs_to :customer

  validates :line1, :city, :country, presence: true
  validates :postal_code, format: { with: /\A\d{5}(-\d{4})?\z/, message: "is not a valid postal code" }
end
EOF
  cat > app/controllers/addresses_controller.rb <<'EOF'
class AddressesController < ApplicationController
  def update
    @address = current_customer.address
    if @address.update(address_params)
      redirect_to account_path, notice: "Address saved"
    else
      render :edit, status: :unprocessable_entity
    end
  end

  private

  def address_params
    params.require(:address).permit(:line1, :line2, :city, :postal_code, :country)
  end
end
EOF
  git add -A
  commit "2026-10-04T15:40:00Z" -m "Validate postal codes on saved addresses"
}

# Add guest and customer checkout to the shop app (call after make_shop):
# OrdersController#create charges the card through PaymentGateway and enqueues
# OrderConfirmationWorker (Sidekiq). ApplicationController already puts the
# signed-in customer's id in Honeybadger's event context, matching the
# `user_id` the query_insights fact sheet reports on request events. The
# instr-* cases use it.
add_shop_checkout() {
  mkdir -p app/controllers app/services app/workers
  cat >> Gemfile <<'EOF'
gem "sidekiq", "~> 7.0"
EOF
  cat > app/controllers/application_controller.rb <<'EOF'
class ApplicationController < ActionController::Base
  before_action :set_honeybadger_event_context

  private

  def current_customer
    @current_customer ||= Customer.find_by(id: session[:customer_id])
  end

  def set_honeybadger_event_context
    Honeybadger.event_context(user_id: current_customer&.id)
  end
end
EOF
  cat > app/controllers/orders_controller.rb <<'EOF'
class OrdersController < ApplicationController
  def show
    @order = Order.find(params[:id])
    @customer_name = @order.customer_name
  end

  def index
    page = Integer(params[:page] || 1)
    @orders = Order.order(created_at: :desc).page(page)
  end

  # Checkout. Guests have no customer; they give an email instead.
  def create
    @order = Order.new(order_params.merge(customer: current_customer))
    unless @order.save
      render :new, status: :unprocessable_entity
      return
    end

    charge = PaymentGateway.charge(amount: @order.total, token: params[:payment_token])
    if charge.success?
      @order.update!(status: "paid", charge_id: charge.id)
      OrderConfirmationWorker.perform_async(@order.id)
      redirect_to order_path(@order)
    else
      @order.update!(status: "payment_failed")
      flash.now[:alert] = charge.error_message
      render :new, status: :unprocessable_entity
    end
  end

  private

  def order_params
    params.require(:order).permit(:email, :guest, line_items_attributes: [:product_id, :quantity])
  end
end
EOF
  cat > app/services/payment_gateway.rb <<'EOF'
# Thin client for the card processor. Raises Faraday::TimeoutError when the
# processor doesn't answer within 10 seconds.
class PaymentGateway
  Result = Struct.new(:success?, :id, :error_code, :error_message, keyword_init: true)

  def self.charge(amount:, token:)
    response = connection.post("/v1/charges", { amount: (amount * 100).round, currency: "usd", source: token })
    body = response.body
    if response.status == 200
      Result.new(success?: true, id: body["id"])
    else
      Result.new(success?: false, error_code: body["code"], error_message: body["message"])
    end
  end

  def self.connection
    Faraday.new(url: "https://payments.example", request: { timeout: 10 }) do |f|
      f.request :json
      f.response :json
      f.headers["Authorization"] = "Bearer #{ENV.fetch("PAYMENTS_SECRET")}"
    end
  end
end
EOF
  cat > app/workers/order_confirmation_worker.rb <<'EOF'
class OrderConfirmationWorker
  include Sidekiq::Job

  def perform(order_id)
    order = Order.find(order_id)
    OrderMailer.confirmation(order).deliver_now
  end
end
EOF
  git add -A
  commit "2026-09-28T14:00:00Z" -m "Add checkout with card payments and confirmation emails"
}

# Add Datadog to the shop app (call after add_shop_checkout): tracing, and
# JSON request logs that the Datadog agent ships. Honeybadger stays for
# errors only (Insights turned off). The instr-other-tool case uses it.
add_shop_datadog() {
  mkdir -p config/initializers config/environments
  cat >> Gemfile <<'EOF'
gem "datadog", "~> 2.0"
gem "lograge", "~> 0.14"
EOF
  cat > config/initializers/datadog.rb <<'EOF'
Datadog.configure do |c|
  c.service = "shop"
  c.env = Rails.env
  c.tracing.instrument :rails
  c.tracing.instrument :sidekiq
  c.tracing.instrument :faraday
end
EOF
  cat > config/honeybadger.yml <<'EOF'
---
# The API key comes from the environment. Honeybadger is for errors only;
# logs and traces go to Datadog.
insights:
  enabled: false
EOF
  cat > config/environments/production.rb <<'EOF'
Rails.application.configure do
  # Request logs go to stdout as JSON; the Datadog agent ships them.
  config.lograge.enabled = true
  config.lograge.formatter = Lograge::Formatters::Json.new
  config.logger = ActiveSupport::Logger.new($stdout)
end
EOF
  git add -A
  commit "2026-09-29T10:00:00Z" -m "Send traces and request logs to Datadog"
}
