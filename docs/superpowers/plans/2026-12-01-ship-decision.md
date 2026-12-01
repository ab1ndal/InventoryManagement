# Confirm stock + Choose shipper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split today's one-click Process of a ship order into Confirm stock (paid → processed) and Choose shipper (processed → packed) with a measured package, a live Shiprocket courier list (price, dates, scores, return charge), a Porter/own-delivery row, and order risk flags.

**Architecture:** New Postgres RPCs own every status move (one migration, owner applies). The edge function `admin-order-action` gains four actions that call new `process.ts` runners; Shiprocket gets a full option-list call and a wallet call; pure ranking/flag logic lives in a new `_shared/courierOptions.ts`. The admin `OrderDetail` swaps the Process button for Confirm stock and a new `ChooseShipperDialog`; the storefront timeline keeps its six steps with a fixed "Processed" time.

**Tech Stack:** Postgres (plpgsql), Supabase Edge Functions (Deno 2.9, TypeScript), React 19 admin (CRA + jest + Testing Library), Shiprocket REST.

**Spec:** `docs/superpowers/specs/2026-12-01-ship-decision-design.md`. Code map (read before any task): `/private/tmp/claude-501/-Users-abindal-dev-BindalsCreation-retail-inventory/cb69b6ed-bf31-4714-b2de-3150b3ef6743/scratchpad/ship-plan-research.md` — copy it into the plan workspace at start; it names the newest definition of every function touched.

## Global Constraints

- Statuses: Confirm stock = `paid` → `processed` (event from `paid` to `processed`); Choose (Shiprocket) = `processed` → `processing` (claim) → `packed`; Choose (Porter/own) = `processed` → `packed` in one RPC.
- Shiprocket orders keep `orders.courier` null; Porter = `'porter'`, own delivery = `'self'`.
- Recommendation: among Shiprocket options with `rating` ≥ 4 and `rto_performance` ≥ 4, lowest `rate`, ties → lower `etd_hours`; none pass → lowest `rate` overall. Porter never pre-selected. Constants `RECOMMEND_MIN_RATING = 4`, `RECOMMEND_MIN_RTO = 4`.
- Price drift guard: chosen courier's re-checked rate differs from the shown rate by more than `PRICE_DRIFT_RUPEES = 10` → stop before AWB.
- Porter row only when the delivery pincode starts with one of `PORTER_PIN_PREFIXES = ["110", "121", "122", "201"]`.
- Volumetric divisor 5000 (existing `chargeableWeightKg`). Package inputs: weight kg 0.1–30 (1 decimal); L, B, H integer cm 1–150.
- Costing more than the customer paid = warning only, never a block (replaces the 2026-10-30 quoted-courier rule).
- Before an AWB: any failure returns the order to `processed` (plan, refunds, package kept; `process_error` set). After an AWB: order stays `processing`, today's Retry resumes; never a second AWB.
- Send back of a stuck Choose returns to `processed` keeping the plan; Rebook still resets to `paid` (Confirm stock again).
- Cancel allowed from `processed` for Shiprocket orders too.
- Bill timing unchanged: Shiprocket bill at `online_order_mark_packed`; Porter/own bill when crossing into `shipped`.
- Wallet balance via `GET /account/details/wallet-balance` (`data.balance_amount`, string). Any failure → `null`, shown as "unknown"; never blocks.
- Public repo: no real customer names, phones, emails or addresses in tests, fixtures or docs.
- Prod DDL is applied by the owner. Ship order: owner applies migration → deploy edge functions → merge (Vercel deploys UI).

## Review Focus

1. Owner reopens Choose after a fail-back with a different package → Shiprocket must get the NEW size (`sr_updated_at` cleared on return to processed), not skip the update.
2. Crash or Retry after `set_choice` but before AWB → resume books the owner's stored `chosen_courier_id`, never `quoted_courier_id` or the cheapest.
3. Customer's "Processed" time stays the Confirm-stock time through Choose clicks, fail-backs and a Send back; after a Rebook it becomes the new Confirm time.
4. Serviceability returns zero usable couriers or an HTTP error → dialog shows the reason and Porter/own rows still work; nothing is booked.
5. Order confirmed stock before deploy edge cases: an order sitting in `paid` at deploy uses the new flow; an order in `processing` keeps Retry/Send back.

Each line has a test in the owning task (marked RF1–RF5).

---

### Task 1: Migration — Confirm stock, cancel guard, customer step times

**Files:**
- Create: `schema/migration_online_orders_ship_decision.sql`
- Create: `schema/test_online_orders_ship_decision.sql` (header lists the chain: the `test_online_orders_manual_tracking.sql` header chain + `migration_order_public_json_product_code.sql` + the new migration)

**Interfaces:**
- Produces: `online_order_confirm_stock(p_order_id uuid, p_actor uuid) returns jsonb` → `{status, refund_id, all_unavailable, changed, sr_order_id}`.
- Produces: claim guard — `cancel` may claim from `processed` for any courier; `packed` stays porter/self only.
- Produces: `_order_tracking_json` status_times — `processed` = MIN event time after the latest `rebooked` event (sent_back no longer resets it); all other statuses unchanged.

- [ ] **Step 1: Write failing SQL tests** in the new test file, in the style of `test_online_orders_manual_stages.sql`:
  - `confirm_stock_moves_paid_to_processed`: paid order, availability set on every item → status `processed`, `courier` null, `process_plan` has `shippable_items[].paid_value`, event `from_status='paid' to_status='processed'`.
  - `confirm_stock_requires_availability`: one item without `available_qty` → raises.
  - `confirm_stock_partial_refund`: one unit unavailable → `refund_id` not null, refund kind `unavailable`, plan units exclude it.
  - `confirm_stock_all_unavailable_cancels`: status `cancelled`, `all_unavailable` true.
  - `confirm_stock_repeat_is_noop`: second call returns `changed=false`, same refund id.
  - `confirm_stock_after_rebook_offsets_bill`: order with `bill_id` set → `_online_bill_offset` row with reason `Rebook: unavailable`.
  - `confirm_stock_refuses_pickup_and_manual`: fulfilment pickup or courier porter → raises.
  - `cancel_claim_from_processed_shiprocket`: courier null, status processed → `online_order_claim(...,'cancel',...)` claimed; then `online_order_cancel` refunds shipping too.
  - `cancel_claim_refused_packed_shiprocket`: courier null, status packed → `{claimed:false, reason:'status'}`.
  - RF3 `processed_time_stable`: confirm at t1, then events processed→processing (t2) and processing→processed (t3) and a `sent_back` event (t4) → `status_times.processed` = t1; add a `rebooked` event then a new confirm at t5 → t5.

- [ ] **Step 2: Run, expect failures**
  Run: `scripts/test-db.sh up && scripts/test-db.sh sql <chain from header> schema/test_online_orders_ship_decision.sql`
  Expected: FAIL (function `online_order_confirm_stock` does not exist).

- [ ] **Step 3: Write the migration part 1**
  - `online_order_confirm_stock`: guards fulfilment `ship`, status `paid`, no `op_action`, courier null, every item with `stock_taken > 0` has `available_qty`; repeat guard = status `processed` and `process_plan` not null → stored result, `changed=false`. Refund/offset/plan body copied from `online_order_prepare_process` (`migration_online_orders_rebook.sql:786-813`) so the plan keeps `paid_value`. All unavailable → `cancelled` exactly as prepare does. Returns `sr_order_id` so the edge can cancel the Shiprocket order on all-unavailable.
  - Redefine `online_order_claim` from its newest body (`migration_online_orders_manual_stages.sql:240-374`) changing only the fresh-claim guard to: `(p_action='process' and o.status='processed' and o.courier is null) or (p_action='cancel' and o.status in ('paid','processed')) or (p_action='cancel' and o.status='ready_for_pickup') or (p_action='cancel' and o.status='packed' and coalesce(o.courier,'') in ('porter','self'))`. `process` no longer claims from `paid`.
  - Redefine `_order_tracking_json` from `migration_online_orders_customer_tracking.sql:29-70`: for `processed`, `min(created_at)` over events after the latest `rebooked` event; others unchanged.
  - Grants match the functions being replaced.

- [ ] **Step 4: Run the tests and the existing suites that touch these functions**
  Run: the new file, then `test_online_orders_rebook.sql`, `test_online_orders_manual_stages.sql`, `test_online_orders_customer_tracking.sql`, `test_online_orders_pickup.sql` each with its header chain + the new migration appended.
  Expected: new file PASS. Existing tests that claim `process` from `paid` now fail: update those fixtures to confirm stock first (set status `processed`), not the assertions about later steps. List every changed test in the commit body.

- [ ] **Step 5: Commit**
```bash
git add schema/migration_online_orders_ship_decision.sql schema/test_online_orders_ship_decision.sql schema/test_online_orders_*.sql
git commit -m "Add confirm-stock RPC, cancel from processed, stable Processed time"
```

### Task 2: Migration — saved choice, fail-back, send back to processed, Porter/own choose

**Files:**
- Modify: `schema/migration_online_orders_ship_decision.sql` (append)
- Modify: `schema/test_online_orders_ship_decision.sql` (append)

**Interfaces:**
- Produces columns on `orders`: `package_weight_kg numeric(5,1)`, `package_length_cm int`, `package_breadth_cm int`, `package_height_cm int`, `chosen_courier_id int`, `chosen_rate numeric(10,2)`, `porter_fare numeric(10,2)`, with check constraints matching the Global Constraints ranges (nullable). Grant select to the roles that read `orders` today (see `project_cost_price_leak` note: new `orders` columns need explicit grants — check how existing grants are written).
- Produces: `online_order_set_choice(p_order_id uuid, p_actor uuid, p_package jsonb, p_courier_id int, p_rate numeric) returns void` — status `processed`, courier null, no op; writes the 7 columns (porter_fare untouched), clears `process_error`; event kind `choice` with the package and courier in data (status unchanged).
- Produces: `online_order_return_to_processed(p_order_id uuid, p_actor uuid, p_op_key text, p_error text) returns void` — fenced by op key; status `processing`, `op_action='process'`, `awb is null` else raise; status → `processed`, op_* cleared, `process_error = p_error`, `sr_updated_at = null`; event `processing`→`processed` kind `choose_failed`.
- Produces: `online_order_send_back` now ends in `_online_resend_reset_processed(p_order_id uuid)` (new): same clears as `_online_resend_reset` (`migration_online_orders_rebook.sql:605-624`) EXCEPT keeps `process_plan`, `available_qty`, `stock_taken`, the package columns; clears `chosen_courier_id`, `chosen_rate`; status `processed`. Event `sent_back` processing→processed.
- Produces: `online_order_choose_manual(p_order_id uuid, p_actor uuid, p_courier text, p_fare numeric) returns jsonb` → `{status, sr_order_id, changed}`: courier ∈ porter|self, status `processed`, courier null, no op → sets courier, courier_name (`Porter` / `Bindal's Creation`), `porter_fare` (porter only, null allowed), status `packed`; event `processed`→`packed`. Repeat (status packed with same courier) → `changed=false`.

- [ ] **Step 1: Write failing SQL tests**
  - `set_choice_saves_columns` and `set_choice_refused_when_not_processed` (paid, processing, porter).
  - `set_choice_rejects_bad_package` (weight 0, height 151) → check violation.
  - `return_to_processed_before_awb` → status processed, `process_error` set, `sr_updated_at` null (RF1), plan kept.
  - `return_to_processed_refused_after_awb` → raises; `return_to_processed_stale_key` → raises.
  - `claim_process_from_processed_after_set_choice` → claimed, status processing.
  - `send_back_returns_to_processed_keeping_plan` (follow the send_back setup in `test_online_orders_rebook.sql:send_back` tests) → status processed, plan and `available_qty` kept, `awb`/`sr_order_id`/`chosen_courier_id` null, `sr_attempt` +1.
  - `rebook_still_resets_to_paid` (existing behaviour, assert unchanged).
  - `choose_manual_porter_to_packed` (fare stored, courier_name `Porter`, returns `sr_order_id`), `choose_manual_self`, `choose_manual_repeat_noop`, `choose_manual_refused_from_paid`.
  - `manual_advance_after_choose_manual` → packed → shipped creates the bill (unchanged rule).

- [ ] **Step 2: Run, expect failures** (same command as Task 1). Expected: FAIL, unknown column/function.

- [ ] **Step 3: Append the migration part 2** per the Interfaces block. `online_order_send_back` is redefined from its newest body (`migration_online_orders_rebook.sql:626-673`) with only the reset call and event `to_status` changed.

- [ ] **Step 4: Run new + rebook + manual_stages + customer_tracking suites.** Expected: PASS (fix fixtures, not assertions, where send_back expected `paid`; list them in the commit body).

- [ ] **Step 5: Commit**
```bash
git add schema/migration_online_orders_ship_decision.sql schema/test_online_orders_ship_decision.sql schema/test_online_orders_rebook.sql
git commit -m "Store shipper choice, fail back to processed, Porter choose RPC"
```

### Task 3: Shiprocket option list, wallet, ranking and risk flags

**Files:**
- Modify: `supabase/functions/_shared/shiprocket.ts`
- Create: `supabase/functions/_shared/courierOptions.ts`
- Test: `supabase/functions/_shared/shiprocket_test.ts`, create `supabase/functions/_shared/courierOptions_test.ts`
- Modify: `supabase/functions/_shared/process_fakes.ts` (FakeShiprocket), `supabase/functions/_shared/pay_testing.ts` and any other `ShiprocketClient` object literal (`grep -rn "ShiprocketClient" supabase/functions`)

**Interfaces:**
- Produces in `shiprocket.ts`:
  ```ts
  export type CourierOption = {
    courierId: number; courierName: string; rate: number; air: boolean;
    etd: string | null; etdHours: number | null; etdDays: number | null;
    pickupToday: boolean; nextPickup: string | null; cutoff: string | null;
    rating: number | null; rtoPerformance: number | null;
    deliveryPerformance: number | null; pickupPerformance: number | null;
    rtoCharge: number | null;
  };
  export type PackageInput = { weightKg: number; lengthCm: number; breadthCm: number; heightCm: number };
  export function parseCourierOptions(body: unknown): CourierOption[]; // pure
  // ShiprocketClient gains:
  courierOptions(input: { deliveryPincode: string; pkg: PackageInput; declaredValue: number }): Promise<CourierOption[]>; // throws ShiprocketError on HTTP/body failure, [] on "no courier service"
  walletBalance(): Promise<number | null>; // null on any failure
  ```
  Field mapping (verified live 2026-12-01): `courier_company_id`, `courier_name`, `rate`, `mode` (1 = air) / `is_surface`, `etd`, `etd_hours`, `estimated_delivery_days` (string), `seconds_left_for_pickup` (> 0 → pickupToday), `suppress_date` (nextPickup when not today), `cutoff_time`, `rating`, `rto_performance`, `delivery_performance`, `pickup_performance`, `rto_charges`. Drop blocked (`blocked==1` or in `blocked_courier_companies`) and `rate <= 0`. One row per `courier_company_id`.
- Produces in `courierOptions.ts`:
  ```ts
  export const RECOMMEND_MIN_RATING = 4, RECOMMEND_MIN_RTO = 4, PRICE_DRIFT_RUPEES = 10;
  export const PORTER_PIN_PREFIXES = ["110", "121", "122", "201"];
  export function recommendOption(opts: CourierOption[]): number | null; // courierId
  export function porterEligible(pincode: string): boolean;
  export function priceDrifted(shown: number, now: number): boolean; // |now-shown| > 10
  export type RiskFlag = "address_mismatch" | "bad_phone" | "earlier_rto";
  export function phoneLooksValid(phone: string): boolean; // +91 then [6-9] and 9 digits
  export function validatePackage(raw: unknown): PackageInput; // throws RangeError per Global Constraints
  export function chargeableKg(pkg: PackageInput): number; // max(weight, L*B*H/5000)
  ```

- [ ] **Step 1: Write failing tests.** Fixture = a trimmed copy of the 2026-12-01 probe body (fields above; test courier names may stay, no customer data). Tests:
  - `parseCourierOptions maps every field` (rate 113.22, etd "Dec 03, 2026", etdHours 38, rating 4.8, rtoPerformance 5, rtoCharge 84.5, cutoff "11:00", air true).
  - `pickupToday false and nextPickup = suppress_date when seconds_left_for_pickup <= 0`.
  - `drops blocked and zero-rate couriers`; `keeps two Delhivery rows with different ids`.
  - `courierOptions sends length, breadth, height and weight` (assert query string) and `throws on HTTP 500`; `returns [] on body status 404 "No courier service"` (RF4).
  - `walletBalance parses "540.25"` and `returns null on 403`.
  - `recommendOption picks cheapest passing thresholds`, `falls back to cheapest when none pass`, `tie → lower etdHours`, `empty → null`.
  - `porterEligible("122017") true, ("226001") false`; `priceDrifted(100, 110) false, (100, 110.5) true`; `phoneLooksValid("+919876543210") true, ("+911234567890") false`; `validatePackage` rejects 0 kg, 30.1 kg, 151 cm, 2.5 cm; `chargeableKg({0.5,45,35,12}) = 3.78`.

- [ ] **Step 2: Run, expect FAIL.** Run: `cd supabase/functions && deno test -A _shared/shiprocket_test.ts _shared/courierOptions_test.ts`

- [ ] **Step 3: Implement.** `courierOptions` uses the existing `api()` helper with `CALL_TIMEOUT_MS`; reuse `selectCourier`'s blocked handling (extract the shared filter rather than duplicating). Update the `updateOrder` comment: dims and weight update verified 2026-12-01. Add `courierOptions`/`walletBalance` to every fake (FakeShiprocket: settable `options` array and `balance`, records calls).

- [ ] **Step 4: Run** `deno test -A _shared/` — Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add supabase/functions/_shared/shiprocket.ts supabase/functions/_shared/shiprocket_test.ts supabase/functions/_shared/courierOptions.ts supabase/functions/_shared/courierOptions_test.ts supabase/functions/_shared/process_fakes.ts supabase/functions/_shared/pay_testing.ts
git commit -m "Add Shiprocket courier option list, wallet balance, ranking"
```

### Task 4: process.ts runners

**Files:**
- Modify: `supabase/functions/_shared/process.ts`, `supabase/functions/_shared/process_fakes.ts` (FakeDb simulates the Task 1–2 RPCs and new columns)
- Test: `supabase/functions/_shared/process_test.ts`

**Interfaces:**
- Consumes: Task 1–2 RPCs; Task 3 `CourierOption`, `PackageInput`, `courierOptions`, `walletBalance`, `recommendOption`, `porterEligible`, `priceDrifted`, `phoneLooksValid`, `validatePackage`, `chargeableKg`.
- Produces:
  ```ts
  export function defaultPackage(lines: SrLine[]): PackageInput; // parcelWeightKg + parcelPackage of lineCategories
  export async function runConfirmStock(deps: ShipDeps, orderId: string, actor: string): Promise<{ kind: "processed" | "cancelled"; refundId: string | null; problem: string | null }>;
  export type CourierOptionsResult = {
    package: PackageInput; chargeableKg: number; options: CourierOption[]; recommendedId: number | null;
    optionsError: string | null; porter: boolean; walletBalance: number | null; shippingPaid: number;
    flags: RiskFlag[];
  };
  export async function runCourierOptions(deps: ShipDeps, orderId: string, pkg: PackageInput | null): Promise<CourierOptionsResult>;
  export async function runChooseShipper(deps: ShipDeps, orderId: string, actor: string, opKey: string, choice: { pkg: PackageInput; courierId: number; rate: number }): Promise<ProcessOutcome | { kind: "price_changed"; options: CourierOption[] }>;
  export async function runChooseManual(deps: ShipDeps, orderId: string, actor: string, courier: ManualCourier, fare: number | null): Promise<{ changed: boolean; problem: string | null }>;
  ```
  `OrdersDb` gains `hasEarlierRto(orderId: string): Promise<boolean>` (same `contact_phone` or lower `contact_email`, status `rto`/`rto_received`, other order id).

- [ ] **Step 1: Write failing tests** (style of existing runProcess tests):
  - `runConfirmStock processed` and `runConfirmStock all unavailable cancels the Shiprocket order` (FakeShiprocket.cancel called with sr id; failure → problem text, as runManualProcess).
  - `runCourierOptions uses defaultPackage when pkg null`, returns recommendedId, porter true for 122017, flags `bad_phone` for `+911234567890`, `address_mismatch` when `postcodeDetails` state differs from `address.state` (case-insensitive) or city differs, `earlier_rto` when `hasEarlierRto` true; `optionsError` set and options [] when courierOptions throws (RF4).
  - `runChooseShipper books the chosen courier`: set_choice called, updateOrder called with the chosen dims and weight, assignAwb called with `choice.courierId` (not `quoted_courier_id`), ends `packed`.
  - `runChooseShipper price drift stops before AWB`: re-check returns rate +11 → `price_changed`, assignAwb not called, `online_order_return_to_processed` called.
  - `runChooseShipper courier refusal returns to processed` → order `processed`, `process_error` set, no AWB.
  - `runChooseShipper failure after AWB stays processing` (pickup fails) → status processing, Retry (runRetry) resumes and calls assignAwb zero more times.
  - RF2 `runRetry before AWB uses chosen_courier_id`: order processing, lease expired, `chosen_courier_id` 42, `quoted_courier_id` 7 → assignAwb(…, 42).
  - RF1 `second choose after fail-back sends the new package`: first choose fails at AWB → return_to_processed; second choose with 30×20×5 → updateOrder called again with 30×20×5.
  - `runChooseManual porter` → choose_manual called with fare, Shiprocket order cancelled best effort.

- [ ] **Step 2: Run, expect FAIL.** `cd supabase/functions && deno test -A _shared/process_test.ts`

- [ ] **Step 3: Implement.**
  - `runChooseShipper`: `validatePackage` → rpc `online_order_set_choice` → claim `process` → then today's `runProcess` body. Refactor `runProcess` so its steps take the order's stored package and courier: `buildSrInput` uses the package columns when set (else today's guess); the sr_update step runs when `!o.sr_updated_at` (drop the `shippableDiffers` condition when a package is stored); `assignAwb` uses `o.chosen_courier_id` when set (today's quoted/cheapest path stays only for orders without a choice, i.e. legacy in-flight orders). Between sr_update and AWB, re-check: `courierOptions` with the stored package, find the chosen id; missing or `priceDrifted(o.chosen_rate, now)` → rpc `online_order_return_to_processed` with a message naming old and new rate, return `price_changed` with the fresh list.
  - Failure handling in `runProcess` catch: if `awb` is still null and the order has `chosen_courier_id` → rpc `online_order_return_to_processed` instead of the `error` checkpoint; else today's `recordError`.
  - `runRetry` unchanged except it now reaches the chosen-courier path through the refactor.

- [ ] **Step 4: Run** `deno test -A _shared/` — Expected: PASS (existing runProcess tests updated only where they started from `paid`; list them).

- [ ] **Step 5: Commit**
```bash
git add supabase/functions/_shared/process.ts supabase/functions/_shared/process_fakes.ts supabase/functions/_shared/process_test.ts
git commit -m "Add confirm-stock, courier options and choose-shipper runners"
```

### Task 5: admin-order-action endpoints

**Files:**
- Modify: `supabase/functions/admin-order-action/index.ts` (header contract comment + handlers)
- Test: `supabase/functions/admin-order-action/index_test.ts`
- Modify: `docs/superpowers/plans/2026-10-23-online-orders-http-contracts.md` (add the four actions)

**Interfaces:**
- Consumes: Task 4 runners.
- Produces requests (all admin-only, existing auth):
  - `{action:"confirm_stock", orderId}` → 200 `{ok, order, refundId?, problem?}`.
  - `{action:"courier_options", orderId, package?: {weightKg, lengthCm, breadthCm, heightCm}}` → 200 `{ok, ...CourierOptionsResult}`; status must be `processed` and courier null else 409 bad_state.
  - `{action:"choose_shipper", orderId, opKey, package, courierId, rate}` → 200 `{ok, order, billId}` | 409 `{code:"price_changed", options}` | 502 courier_error | 409 busy/bad_state.
  - `{action:"choose_manual", orderId, courier:"porter"|"self", fare?, carrier?, trackingNumber?}` → 200 `{ok, order, problem?}`; tracking saved after via `online_order_set_manual_tracking` as `manual_process` does today.
  - `process` and `manual_process` actions stay for Retry/legacy; the UI stops sending them.
- Validation: package via `validatePackage` → 400 invalid_request with the RangeError message; `courierId` positive int; `rate` finite > 0; `fare` null or 0–100000.

- [ ] **Step 1: Write failing tests:** happy path for each action; `courier_options` 409 on a paid order; `choose_shipper` 400 on height 151; `choose_shipper` 409 price_changed carries options; `choose_manual` 400 on courier "dhl"; RF5 `confirm_stock on an order that was paid before deploy` (plain paid fixture) works and `process` from `paid` now returns 409 bad_state.
- [ ] **Step 2: Run, expect FAIL.** `cd supabase/functions && deno test -A admin-order-action/`
- [ ] **Step 3: Implement handlers** following the `manual_process` / `process` handler patterns (index.ts:213-239).
- [ ] **Step 4: Run** `deno test -A _shared/ admin-order-action/ courier-status/ tracking-sweeper/` — Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add supabase/functions/admin-order-action/index.ts supabase/functions/admin-order-action/index_test.ts docs/superpowers/plans/2026-10-23-online-orders-http-contracts.md
git commit -m "Expose confirm stock and choose shipper admin actions"
```

### Task 6: Storefront "Processed" time

**Files:**
- Modify: `src/storefront/lib/orderStatus.js` (`stepTimes`)
- Test: `src/storefront/__tests__/orderStatus.test.js`

**Interfaces:**
- Produces: step 1 ("Processed") time = `statusTimes.processed` when present, else `statusTimes.processing` (legacy orders that went paid → processing → packed). Other steps unchanged.

- [ ] **Step 1: Failing tests:** `processed time wins over a later processing time` ({processed: t1, processing: t2>t1} → t1); `legacy order uses processing time` ({processing: t2} → t2).
- [ ] **Step 2: Run, expect FAIL.** `set -a; source /Users/abindal/dev/BindalsCreation/retail-inventory/.env; set +a; CI=true npx react-scripts test src/storefront/__tests__/orderStatus.test.js --watchAll=false`
- [ ] **Step 3: Implement** a per-step preference list in `stepTimes` (step 1: `["processed","processing"]`, first present wins); keep max-of-list for the other steps.
- [ ] **Step 4: Run** the storefront order tests (`orderStatus`, `OrderTimeline`, `TrackOrderPage`, `OrderPage`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add src/storefront/lib/orderStatus.js src/storefront/__tests__/orderStatus.test.js
git commit -m "Show the stock-confirmed time as the Processed step"
```

### Task 7: Admin UI — Confirm stock and Choose shipper dialog

**Files:**
- Create: `src/admin/components/onlineOrders/ChooseShipperDialog.jsx`
- Modify: `src/admin/components/onlineOrders/OrderDetail.jsx`, `orderHelpers.js`, `onlineOrdersApi.js`
- Test: create `src/admin/components/onlineOrders/__tests__/ChooseShipperDialog.test.jsx`; modify `OrderDetail.test.jsx`, `orderHelpers.test.js`, `onlineOrdersApi.test.js`

**Interfaces:**
- Consumes: Task 5 actions via `action(payload)` / `newOpKey()` in `onlineOrdersApi.js`.
- Produces: `<ChooseShipperDialog order={order} open onClose onDone />` (self-contained: fetches `courier_options` on open with `package` omitted, then on "Get prices" with the typed package).
- `orderHelpers.js`: `activeNextStep` — `paid` → "Confirm stock", `processed` + courier null → "Choose shipper", `processed` + manual → "Mark packed" (unchanged); `needsActionFilter` adds `processed` with courier null; `STATUS_LABELS.processed` stays "Processed".

- [ ] **Step 1: Failing tests**
  - OrderDetail: paid order shows **Confirm stock** (disabled until every line set, like today's Process test at `OrderDetail.test.jsx:150`) and no Process button; confirm sends `{action:"confirm_stock", orderId}`; refund preview still shown in the confirm dialog.
  - OrderDetail: processed Shiprocket order shows **Choose shipper** and **Cancel order**.
  - ChooseShipperDialog: package fields prefilled from the response `package`; billed weight shows `3.78 kg` for 0.5 kg 45×35×12; rows list name, `₹113`, delivery date, pickup ("today" or the next date), scores, return charge; recommended row pre-selected and labelled "Suggested"; warning text when the selected rate > `shippingPaid` and shippingPaid > 0 (and for free shipping, the text "Customer paid no shipping"); wallet "unknown" when null; flags rendered as plain sentences ("Pincode city or state does not match the address", "Phone number looks wrong", "This customer had a parcel returned before").
  - ChooseShipperDialog: Porter row only when `porter` true, fare input optional, choosing it sends `choose_manual` with `courier:"porter"`, `fare`; "Own delivery" row always present → `choose_manual` `courier:"self"`; optional carrier/tracking fields reuse `TrackingFields`.
  - ChooseShipperDialog: Choose sends `choose_shipper` with `opKey`, package, courierId, rate; a 409 `price_changed` response replaces the list and shows "Prices changed — check and choose again"; `optionsError` shows the message and leaves Porter/own usable (RF4); 502 shows the courier error.
  - orderHelpers: `activeNextStep` and `needsActionFilter` cases above.
- [ ] **Step 2: Run, expect FAIL.** `set -a; source /Users/abindal/dev/BindalsCreation/retail-inventory/.env; set +a; CI=true npx react-scripts test src/admin/components/onlineOrders --watchAll=false`
- [ ] **Step 3: Implement.** Replace the Process button/ConfirmDialog for ship orders with Confirm stock (keep the checklist, `processRefundPreview`, and pickup's Ready flow untouched); remove the Self/Porter/Shiprocket radio from the confirm dialog (choice moves to ChooseShipperDialog). Use existing shadcn components (`Dialog`, `Input`, `RadioGroup`, `Button`) and the half-screen layout used elsewhere in `OrderDetail`. Widen the Cancel button condition to include `processed` with courier null.
- [ ] **Step 4: Run** the full admin online-orders test folder and `src/storefront/__tests__`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add src/admin/components/onlineOrders/ChooseShipperDialog.jsx src/admin/components/onlineOrders/OrderDetail.jsx src/admin/components/onlineOrders/orderHelpers.js src/admin/components/onlineOrders/onlineOrdersApi.js src/admin/components/onlineOrders/__tests__/
git commit -m "Split Process into Confirm stock and Choose shipper in admin"
```

### Task 8 (controller/owner, not dispatched): ship

- [ ] Full suites: all SQL test files with the new migration, `deno test -A .` from `supabase/functions`, `CI=true npx react-scripts test --watchAll=false` (with `.env` sourced).
- [ ] Owner applies `schema/migration_online_orders_ship_decision.sql` in the Supabase SQL editor.
- [ ] Deploy edge functions: `supabase functions deploy admin-order-action` and every function importing `_shared/process.ts` or `_shared/shiprocket.ts` (`grep -l` to list; at least run-jobs, courier-status, tracking-sweeper, checkout-quote, create-order, cashfree-webhook, order-status).
- [ ] Merge PR (owner OK) → Vercel deploys admin + storefront.
- [ ] Live check on the order in `paid` (WEB-000013 if still open): Confirm stock → Choose shipper shows the list with the real measured package; stop before Choose unless the owner says go (wallet charge).
- [ ] Update memory `project_shipping_quote` and the online-orders contract docs; graphify rebuild.
