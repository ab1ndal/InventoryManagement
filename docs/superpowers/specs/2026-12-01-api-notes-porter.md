# Porter (porter.in) business API research, 2026-12-01

Tags: VERIFIED-official = from Porter's own page/doc (only via search-engine snippets, see caveat); integrator = ClickPost / third-party code; community = open-source SDK; UNVERIFIED = inference or not confirmed.

## Access caveat (read first)
- https://porter.in/api-integrations and https://porter.in/enterprise return HTTP 403 (Akamai "Access Denied") to automated fetch. Their content below is only what search-engine snippets quoted. No direct reading.
- Official contract "Porter API Contract, Latest version 1.0" is a Notion page: https://porter-logistics.notion.site/Porter-API-Contract-f9633061e7da40188b549a5e5db76c3d . It is NOT readable now: Notion reports public access disabled by the workspace (requires login). I did not try to bypass this. Search snippet only. The contract is probably the PDF/Notion Porter sends after approval, so the owner must request it.
- The Elixir SDK README links "https://porter.in/api-docs" as Porter API docs. Not fetched; unknown whether it exists.
- Everything about exact field names comes from two integrator sources (GitHub PR #69 summarizing the 1.0 contract; ExPorterSDK source). Treat as likely-correct but confirm on UAT.

## 1. Access
- Credentials come from a request form on porter.in/api-integrations. [VERIFIED-official via snippet; also integrator ClickPost https://www.clickpost.ai/carrier-integration/porter]
- ClickPost says the API key is obtained from the "Porter relationship manager" [integrator https://docs.clickpost.ai/docs/porter-hld]. Implies account-manager onboarding, not self-serve.
- ClickPost claims most brands go live within 24 hours via ClickPost's own connection [integrator]. Not Porter's direct approval time.
- KYC, minimum volume, fees, contract: NOT FOUND.
- Sandbox: yes. UAT host `pfe-apigw-uat.porter.in`; production `pfe-apigw.porter.in` [VERIFIED-official snippet of Notion contract; integrator PR https://github.com/occplsoftech/courier-service/pull/69]. Scheme presumably https. SDK default base URL `https://api.porter.in` [community, https://github.com/yatender-oktalk/ex_porter_sdk README] conflicts; prefer the contract hosts. UNVERIFIED which is current.
- Contract page lists a contact email for queries (address not visible to me).

## 2. Auth
- Header `x-api-key: <key>` plus `content-type: application/json` [community, ex_porter_sdk lib/http/impl.ex]. PR #69 says header name not stated in its summary, so single-source. A Porterbuddy (Norwegian, unrelated) search hit also uses x-api-key; ignore.
- Quote also needs a customer mobile (the account's 10-digit mobile) in body [integrator PR #69; SDK README shows `customer: {name, mobile:{number,country_code}}`].

## 3. Endpoints (all JSON)
Sources: integrator PR #69 (from contract 1.0) + community SDK. Official contract lists these operations by name: Get Quote, Create Order, Track Order, Webhook Order Update, Cancel Order [VERIFIED-official snippet].

### Get quote: POST /v1/get_quote [integrator PR #69; SDK uses GET with json body, probably SDK quirk, UNVERIFIED]
- Request: `pickup_details {lat,lng}`, `drop_details {lat,lng}`, `customer {name, mobile {country_code:"+91", number}}` [community SDK README + struct]. Lat/lng required, no address text.
- Response (SDK stub, may be fabricated sample): `vehicles[]` each with `type` ("2 Wheeler", "3 Wheeler", "Tata 407", "Ace ..."), `capacity {unit,value}`, `size {length,breadth,height {unit:ft,value}}`, `fare {currency:"INR", minor_amount}` (paise), `eta` (null in sample). [community stub, UNVERIFIED as real]
- Also tells if pickup or drop is unserviceable [VERIFIED-official snippet]. Dynamic pricing [VERIFIED-official snippet]. Fare is a snapshot, not guaranteed at create time (UNVERIFIED).
- Integrator quoted fare via 2-wheeler only; PR #69 adds markup + GST on top of `minor_amount`.

### Create order: POST /v1/orders/create [integrator PR #69, community SDK]
- Fields: `request_id` (unique; PR #69 uses 32-char UUID without dashes) , `pickup_details`, `drop_details`, optional `additional_comments`. SDK README shows `pickup_details.address {apartment_address, street_address1, street_address2?, city, state, pincode, country, lat, lng, contact_details {name, phone_number "+91..."}}`. Casing in SDK struct is camelCase (`requestId`, `pickupDetails`) vs README snake_case: UNVERIFIED which is real. Probably snake_case since README example and PR agree.
- Coordinates 6 decimals, phones `+91XXXXXXXXXX` [integrator PR #69].
- Response (SDK stub): `order_id` (a "CRN...", e.g. CRN1732081876717), `status`, `estimated_price {currency, minor_amount}`, `pickup_eta` (epoch). A tracking link is also returned in the create response [VERIFIED-official snippet].
- Idempotency: `request_id`; a repeat gives error code `duplicate_request` [integrator PR #69]. Treat 5xx/timeout/duplicate_request as "order may exist"; do not retry blindly with a new id.
- Scheduled pickup: NOT FOUND. Looks like on-demand only. Orders are one pickup + one drop only [VERIFIED-official snippet].
- Rejection reasons seen: no rider nearby, location not served, pickup/drop in different cities, insufficient Porter wallet balance [integrator PR #69].

### Track: GET /v1.1/orders/{crn} (contract) ; SDK/curl sample uses /v1/orders/{id} [integrator PR #69 flags the discrepancy; verify on UAT]
- Response (SDK stub): `order_id`, `status`, `fare_details {estimated_fare_details, actual_fare_details}`, `order_timings {order_accepted_time, order_started_time, order_ended_time, pickup_time}` (epoch), `partner_info {name, phone_number, vehicle_number}` [community stub, UNVERIFIED as real].
- Status words seen: open, accepted, reopened (waiting pickup); live (trip started, rider details shown); ended (delivered, but ClickPost says also after return to origin); cancelled [integrator PR #69, ClickPost https://clickpost.ai/tracking-api/porter].
- Rate limit: 1 call per minute per order [integrator PR #69 + ClickPost].
- Live rider GPS location via API: NOT FOUND. Porter texts a tracking link (with driver live location) to sender and receiver [integrator ClickPost]; the link is in the create response.

### Cancel: POST /v1/orders/{id}/cancel [community SDK only]
- Response sample `{"code":200,"message":"order got cancelled successfully!!"}`. Cancellation rules, window, fee: NOT FOUND. Official snippet notes that if cancel fails because the driver is at fault, Porter may reassign another driver, changing status [VERIFIED-official snippet].
- PR #69 did not implement cancel, saying only that the endpoint exists.

## 4. Webhooks
- Events: `order_accepted`, `order_start_trip`, `order_end_job`, `order_reopen`, `order_cancel`; match by `order_id` = CRN [integrator PR #69]. ClickPost stage names: Accepted, Live, Ended, Reopened, Cancelled.
- Payload shape, signing/auth, retry policy, how to register the URL: NOT FOUND. SDK's webhook verify is a stub returning :ok (so no known signature scheme). Plan: shared secret in URL path/query + confirm by calling Track (1/min/order).
- ClickPost relies on webhooks with polling as backup.

## 5. Vehicles, limits, cities
- API books two-wheeler only today; one pickup, one drop [VERIFIED-official snippet].
- ClickPost lists 2-wheeler and mini trucks on its Porter page, but that covers Porter's wider business, not the API [integrator].
- 2-wheeler limits: 20 kg (Porter Delhi page https://porter.in/two-wheelers/delhi [VERIFIED-official snippet]; SDK stub capacity 20 kg). 40 cm box limit used by PR #69 [integrator]. Intercity courier product has a different 15 kg limit (not relevant).
- Quote only for same-city pickup/drop within ~60 km (PR #69's own choice or contract rule: UNVERIFIED which). Cross-city requests are rejected [integrator PR #69]. Our Ghaziabad (201001) -> Delhi, Noida, Gurugram could be rejected as "different cities"; UNVERIFIED. Must test on UAT with real coordinates.
- Delhi NCR coverage: Porter Delhi 2-wheeler page lists Delhi localities; Ghaziabad/Noida/Gurugram not confirmed on pages I saw. The owner already books Porter in app from Ghaziabad (per task), so Ghaziabad pickups work in-app; API parity UNVERIFIED. Starting fare shown on Delhi page: Rs 60 for 2 km (price page, not API).

## 6. Payment
- Prepaid only; no COD [VERIFIED-official snippet; integrator ClickPost].
- Orders draw on a Porter wallet; insufficient wallet balance is a rejection reason [integrator PR #69]. Postpaid credit/invoice: NOT FOUND. Cancellation fee: NOT FOUND.

## 7. Rate limits, SLA, gotchas
- Track 1/min/order. Other rate limits, SLA: NOT FOUND.
- Track path discrepancy (/v1.1 vs /v1). Quote HTTP method discrepancy (POST per contract summary vs GET in SDK).
- SDK treats only HTTP 200 as success.
- Porter ends order ("ended") after return to origin too, so "ended" is not always delivered.
- Reopen = rider dropped, reassigning.
- Riders need no label.
- Tookan help page for Porter returned 404; nventory.io not checked; no Shopify app for Porter found (Shopify forum thread suggests building custom CarrierService calling Porter Quote API).

## 8. Geocoding
- YES, lat/lng required on quote and create [integrator + SDK]. Address text fields accompany create (street, city, state, pincode) in SDK README; unclear if mandatory.
- We store address text + pincode only. Options: (a) pincode centroid via geocoder (what PR #69 did with Nominatim, cached 7 days): fine for quote, inaccurate for rider drop; (b) geocode full address at checkout (Google Places/Geocoding, Mappls, or Nominatim) and store lat/lng on the order; (c) let owner drop a pin in admin before booking (PR #69 added optional pickupPin/deliveryPin for this). Recommend: pincode centroid for the quote, full-address geocode + owner-confirmed pin for booking. Pickup coordinates for the shop are fixed (store once).

## Sources
- https://porter.in/api-integrations (snippets only; 403 direct)
- https://porter-logistics.notion.site/Porter-API-Contract-f9633061e7da40188b549a5e5db76c3d (not public now)
- https://github.com/occplsoftech/courier-service/pull/69 (integrator, summarizes contract 1.0)
- https://github.com/yatender-oktalk/ex_porter_sdk (community; source read raw) and https://ex-porter-sdk.hexdocs.pm/0.1.0/api-reference.html
- https://www.clickpost.ai/carrier-integration/porter, https://clickpost.ai/tracking-api/porter, https://docs.clickpost.ai/docs/porter-hld
- https://porter.in/two-wheelers/delhi (search snippet)
- https://community.shopify.dev/t/looking-for-a-shopify-app-to-fetch-live-porter-api-shipping-rates-at-checkout-hyperlocal-delivery-india/35877

## Next step for owner (not done by me)
Submit Porter's API request form (business details) and ask the account manager for: the contract PDF, UAT key, webhook payload/signing, cancel fee, same-city/60 km rule for Ghaziabad->Delhi/Noida/Gurugram, wallet vs credit billing, scheduled pickup.
