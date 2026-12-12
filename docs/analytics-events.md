# Storefront analytics events

Every storefront event goes through `trackEvent(name, params)` in
`src/storefront/lib/analytics.js`. It sends the event to GA4 (`gtag`) and, when
Microsoft Clarity is loaded, to Clarity as a custom event (name only, never the
params). Both are off in dev, tests and on private addresses (order pages with
a token, refund-choice pages); Clarity is also never loaded on `/admin`.

## Privacy rules

- Never send names, phone, email, address or any free text a shopper typed,
  except search terms (and `searchPayload` drops terms that look like a phone
  number or email).
- Pincodes: only `pincode_prefix`, the first 3 digits.
- Error codes: only our short snake_case codes (`errorCode` in
  `src/storefront/lib/behaviourEvents.js`); anything else becomes `unknown`.
- Clarity gets event names and the tags below, nothing else.

## Clarity session tags

Set by `trackEvent`, so replays can be filtered by how far a shopper got.

| Tag | Value | Set by |
|---|---|---|
| `reached_pdp` | `true` | `view_item` |
| `tapped_add_to_cart` | `true` | `add_to_cart`, `add_to_cart_no_size`, `add_to_cart_failed` |
| `reached_cart` | `true` | `view_cart` |
| `reached_checkout` | `true` | `begin_checkout` |
| `payment_started` | `true` | `add_payment_info` |
| `purchased` | `true` | `purchase` |
| `blocked_reason` | `<event>:<reason or error_code or field>`, latest wins | every event in "Blocked actions" |

## Funnel (GA4 recommended ecommerce events)

| Event | When | Params |
|---|---|---|
| `view_item_list` | A product list renders (and each later page of it) | `item_list_id`, `item_list_name`, `items` |
| `select_item` | A product card or search suggestion is tapped | `item_list_id`, `item_list_name`, `items`; `search_term` when tapped from search |
| `view_item` | Product page shown, once per product | `currency`, `value`, `items` |
| `add_to_cart` | Units actually added to the cart | `currency`, `value`, `items` |
| `view_cart` | Cart drawer opened / cart page shown | `currency`, `value`, `items` |
| `begin_checkout` | Live checkout form shown, once | `currency`, `value`, `items` |
| `add_shipping_info` | First working delivery or pickup quote | `shipping_tier` (`delivery`/`pickup`), `value`, `items` |
| `add_payment_info` | Valid Pay tap | `currency`, `value`, `items` |
| `purchase` | Order page shows the order paid, once per order | `transaction_id` (order ref), `currency`, `value`, `shipping`, `items` |
| `payment_failed` | Order page shows the payment failed, once per order | `transaction_id` (order ref), `currency` |
| `whatsapp_order_click` | Order on WhatsApp tapped on the cart page | `value`, `items` (line count), `quantity` |

## Search

| Event | When | Params |
|---|---|---|
| `search` | Results page: once per search, when its results arrive. Overlay: when a suggestion is picked | `search_term`, `results_count` (total matches, not just those on screen) |
| `search_no_results` | Results page search found nothing, or the overlay is closed on a search that found nothing | `search_term` |

## Product page

All carry `item_id` (product code).

| Event | When | Params |
|---|---|---|
| `size_select` | A size is tapped | `size`, `in_stock` (false when the size is out in the picked colour, so the tap swaps the colour out) |
| `sold_out_size_tap` | A struck-out (sold out) size is tapped | `size` |
| `add_to_cart_no_size` | Add to Cart tapped before a size or colour is chosen | `missing` (`size`/`colour`) |
| `size_guide_open` | Size guide dialog opened | none |
| `photo_view` | A photo other than the first is shown, once per photo per page view (swipe, arrows, thumbnail, lightbox or colour pick) | `index` (0-based) |

Taps on disabled buttons (sold-out sizes, a disabled Add to Cart) are read from
`pointerup`, since browsers send no click to a disabled button.

## Blocked actions

| Event | When | Params |
|---|---|---|
| `add_to_cart_failed` | Tap on disabled Add to Cart (`sold_out`, `held_by_other`); cart already holds all the stock (`stock_limit`); stock hold refused after an add, line kept in cart (`held_by_other`, or `stock_limit` when only part is free) | `item_id`, `reason` |
| `delivery_check` | Checkout quote answered for a newly typed pincode, once per pincode | `pincode_prefix`, `deliverable`, `quote_shown` |
| `pincode_unserviceable` | That pincode cannot be delivered to | `pincode_prefix` |
| `shipping_quote_failed` | The checkout quote call failed | `error_code`, `fulfilment`, `pincode_prefix` if typed |
| `checkout_field_error` | Pay tapped with invalid fields, one event per field | `field` (name only), `error_type` |
| `checkout_blocked` | Pay tapped with a valid form but payment cannot start | `reason` (`no_quote`, `items_unavailable`, `no_delivery`) |
| `create_order_error` | The create-order call refused or failed | `error_code` (e.g. `payment_in_progress`, `out_of_stock`, `price_changed`) |
| `payment_sdk_error` | The Cashfree payment page could not load or open | `error_code` (`sdk_load_failed`, else `unknown`) |
