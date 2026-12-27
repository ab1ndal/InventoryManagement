#!/usr/bin/env bash
# Loads the bill functions into the throwaway database (scripts/test-db.sh up), in the order they
# went live. Stops at the first failure. Used by schema/test_harness/bill_random_walk.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
files=("$ROOT/schema/manual_items.sql")
for m in atomic_shared_writes online_orders online_orders_r7 online_orders_any_state \
  online_orders_refunds online_orders_ship online_orders_rebook online_returns \
  online_orders_pickup online_orders_porter online_orders_holds bill_save bill_stock_reduced bill_cancel \
  bill_cancel_exchange_payout bill_save_app_callers bill_cancel_marker bill_status_states \
  bill_add_payment bill_edit_excess bill_payments_ledger bill_item_exchange_lock \
  exchange_record_caps voucher_states bill_save_drafts bill_edit_atomic \
  bill_money_rpc_only voucher_redeem_internal exchanges_rpc_only bill_save_with_stock_adds \
  exchange_record_return_date manual_item_stock exchange_fractional_qty exchange_record_restock \
  bill_delete_draft bill_draft_credits; do
  files+=("$ROOT/schema/migration_$m.sql")
done
"$ROOT/scripts/test-db.sh" sql "${files[@]}"
