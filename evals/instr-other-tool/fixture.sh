#!/bin/bash
source "$(dirname "$0")/../_shared/make-shop.sh"
make_shop
add_shop_checkout
add_shop_datadog
