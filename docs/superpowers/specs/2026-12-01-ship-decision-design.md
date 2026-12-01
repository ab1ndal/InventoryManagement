# Confirm stock + Choose shipper (better ship decisions)

Date: 2026-12-01. Owner-approved direction (chat, 2026-12-01).

## Why

Process today is one click: shelf check, Shiprocket courier booked on an assumed
parcel size, pickup, label, and the order jumps straight to "Packed". The owner
never sees prices, delivery dates or return (RTO) risk, cannot enter the real
parcel size, and cannot compare with Porter. The goal is the fastest delivery at
the lowest cost (owner, WEB-000013), decided by the owner with the facts in front
of them.

Live probe 2026-12-01 (test order 1773796012, cancelled, no AWB): the same 0.5 kg
parcel to 122017 cost ₹82 as a 10×10×2 cm bag but ₹226–454 at today's assumed
heavy box (45×35×12 cm, billed 3.78 kg). Measuring the real parcel is the biggest
cost lever.

## What changes for the customer (owner-approved stage mapping)

| Stage | Trigger |
|---|---|
| 1 Order placed | Payment confirmed (unchanged) |
| 2 Processed | Admin presses **Confirm stock** after the shop confirms the pieces. Unavailable units are refunded here (today's Process refund logic moves here) |
| 3 Packed | Admin enters package size and **Choose shipper**. Shiprocket: courier + pickup + label booked. Porter/own delivery: marked packed with that carrier |
| 4 Picked up, 5 Out for delivery, 6 Delivered | Unchanged: Shiprocket tracking webhook; manual buttons for Porter/own |

Store pickup orders are unchanged (Ready for pickup flow).

## Approaches considered

1. **Two buttons; size + courier list inside the Choose shipper dialog** (chosen,
   owner 2026-12-01). One place to decide; prices are live for the entered size.
2. Separate "Measure and compare" step before Process: same data, extra screen,
   Process stays blind. Rejected: more clicks, no gain.
3. System auto-picks by rule and only reports it. Rejected: owner wants to decide.

Decision mode (owner, option A): system **pre-selects** a recommended option; the
owner can switch with one tap.

## Design

### Confirm stock (paid → processed)

- Replaces today's shelf-check part of Process for **all** ship orders
  (Shiprocket, Porter, own delivery). Same per-item availability checklist and
  refund preview as today.
- Server: the existing prepare/plan + refund logic runs, the order moves to
  `processed`, `processed` timestamp shown to the customer. All-unavailable still
  cancels and refunds everything.
- No courier calls happen here.

### Choose shipper (processed → packed)

Dialog contents:

1. **Package**: weight (kg, 1 decimal) and L × B × H (cm, integers), prefilled
   with today's category guess (`parcelWeightKg` / `parcelPackage`). Shows billed
   weight = max(dead, L×B×H/5000).
2. **Get prices** → server calls Shiprocket serviceability with the entered
   weight and dimensions (pickup 201001, prepaid, declared value = shippable
   value). Every option is listed, one row per `courier_company_id` (a courier can
   appear more than once, e.g. "Delhivery Surface 5kg" vs "Delhivery Surface").
3. **Each row shows**: name, air/surface, total price (`rate`), delivery date
   (`etd`) and days, pickup (today if `seconds_left_for_pickup` > 0, else
   `suppress_date`; cut-off `cutoff_time`), scores out of 5 (`rating`,
   `rto_performance`, `delivery_performance`, `pickup_performance`), charge if
   returned (`rto_charges`). Blocked couriers hidden.
4. **Porter row** for local pincodes (delivery pincode starting 110, 121, 122,
   201 — my call; NCR from the Ghaziabad shop). The owner types the Porter app
   fare (optional) and, on choose, the existing manual Porter flow runs.
   "Own delivery" stays available as today.
5. **Recommended (pre-selected)**: among Shiprocket rows with `rating` ≥ 4 and
   `rto_performance` ≥ 4, the lowest `rate`; ties → earlier `etd_hours`. If none
   pass, the lowest `rate` overall. (My call; thresholds are named constants.)
   Porter is never auto-selected.
6. **Context line**: shipping the customer paid, wallet balance, and a warning
   when the chosen price exceeds what the customer paid. Warning only — the
   owner may proceed (replaces the 2026-10-30 "quoted courier only" rule, owner
   2026-12-01).
7. **Order risk flags** (above the list): delivery pincode state differs from
   the typed address state (city is not compared: pincode data often holds an
   old name or the district, e.g. Gurgaon for Gurugram on WEB-000013); phone not a valid 10-digit Indian mobile; this
   customer (by phone or email) has an earlier order that went RTO.

On **Choose** (Shiprocket):
1. Save the package (weight + dims) on the order.
2. `orders/update/adhoc` with the package (verified 2026-12-01: dims and weight
   update; serviceability then bills the new size). Also covers the
   shippable-units update that Process does today.
3. Re-check the chosen courier's rate for that package; if it moved by more than
   ₹10 since the list was shown, stop and show the new list.
4. Assign AWB with the chosen `courier_company_id`, then pickup, manifest, label —
   today's resumable checkpoints and op-key fencing, unchanged.
5. Order → `packed` (today's `online_order_mark_packed`). Bill created as today.

Failure (my call, builder check 2026-12-01):
- **Before an AWB is assigned** (update, rate re-check or courier refusal): the
  order goes back to `processed`, plan and refunds kept, error shown, list
  re-openable. No silent fallback to another courier.
- **After an AWB is assigned** (pickup, manifest or label fails): the order stays
  in `processing` and today's Retry resumes from the checkpoint, so a second paid
  AWB is never booked.
- **AWB asked for, none came back** (refused, e.g. low wallet, or no answer): stays
  in `processing`. Retry re-checks the chosen rate first; on a change it stops with
  the error (still `processing`, never back to `processed`) and the owner uses
  Send back, then chooses again. Retry is not offered once the order is back at
  `processed`: Choose shipper is the next step there.
- **Send back** of a stuck Choose returns the order to `processed` (keeps the
  Confirm stock plan and refunds), not `paid`.

Porter / own delivery (my call): Choose sets the carrier and moves
`processed` → `packed` in one step (owner: "when we select a shipper, it is
packed"), cancelling the open Shiprocket order as `manual_process` does today.
Optional carrier/tracking fields sit in the Choose dialog. Packed photos stay
where they are today (optional, any time after packed). Needs a new RPC; the
existing `manual_process` (from `paid`) is replaced by Confirm stock + this.

### Cancel and Rebook (owner, 2026-12-01)

- **Cancel at `processed`** is allowed for Shiprocket orders too (e.g. every
  courier too expensive): cancels the open Shiprocket order and refunds the rest,
  like cancel from `paid`. Claim guard widened accordingly.
- **Rebook** (lost/returned parcel sent again) returns the order to `paid`, so it
  goes through **Confirm stock again** (a replacement piece leaves the shelf).
  Today's rebook reset to `paid` stays; Confirm stock must handle a second plan
  and the bill offset for any new refunds.

### Data

- New order columns: `package_weight_kg`, `package_length_cm`,
  `package_breadth_cm`, `package_height_cm`, `chosen_rate` (₹ shown when
  chosen), `porter_fare` (typed, optional). Migration file, owner applies.
- Price list is not stored; it is fetched live each time.

### Out of scope

- Porter API integration (needs Porter business onboarding) — fare typed by hand.
- Changing the checkout quote assumptions (separate follow-up once real parcel
  sizes are collected; the saved package columns make that data available).
- WhatsApp shop reply pressing Confirm stock automatically (needs reply
  forwarder).
- Customer-level RTO prediction (aimed at COD; shop is prepaid-only).
- Choosing a future pickup date (not verified on the pickup API).

## Constraints

- Admin-only (existing `admin-order-action` auth). No staff accounts.
- Shiprocket wallet is charged only at AWB assignment; nothing before Choose
  costs money.
- Edge function CPU ~2 s; serviceability lookup timeout as today (5 s).
- Existing orders mid-flow at deploy (status `paid` with no Process yet): they
  follow the new two-button flow. Orders already `processing` with an op lease
  keep today's Retry path.

## Left to the builder

- Exact UI layout, mobile half-screen fit, number input steps.
- Whether Confirm stock and Choose shipper reuse today's `process` action name or
  new actions (prefer new: `confirm_stock`, `choose_shipper`, `courier_options`).
- Test fixtures from the 2026-12-01 probe response (field names above).
