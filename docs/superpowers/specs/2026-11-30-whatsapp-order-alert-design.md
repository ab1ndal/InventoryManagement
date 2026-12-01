# WhatsApp shop alert for paid web orders — design

Date: 2026-11-30. Status: draft for owner approval.

## Intent

When a web order is paid, the shop must check that every ordered piece is physically on the shelf before
packing. Stock is curated one-offs and the app's count can be wrong (a piece sold in the shop but not yet
billed). Today the only alert is the `email_shop` email, which staff do not watch. The first real customer
order (WEB-000013, 2026-11-30) was relayed to the shop by hand over WhatsApp: one labelled photo of both
items plus a short text. Staff confirmed from that. This feature sends that same message automatically,
with no human in the loop.

## Goals

- Every paid web order (ship and pickup) sends one WhatsApp message to the shop's alert phone within about
  a minute of payment confirmation, day or night.
- The message carries: order ref, that payment is confirmed by Cashfree, the amount, when the money will be
  remitted, and for each item its product ID, colour, size and quantity.
- One image per order: a labelled grid of the item photos, like the hand-made WEB-000013 photo
  (photo, then "1) BC26191  Cream  XL (42)  x1", then a short subtitle).
- Sending code is reusable later for customer bills (template with a PDF document header).

## Non-goals

- Bills to customers over WhatsApp (later; only the sending client is shaped for it).
- Reading staff replies in code, delivery/read receipts, inbound webhooks (replies are read in the Business
  app on the sender number, via coexistence).
- More than one recipient, WhatsApp groups.
- Messages to customers of any kind.
- The guided Mac script (dropped in favour of this).

## Anti-goals (failure even if it "works")

- Payment confirmation, checkout or any other job slowed, blocked or failed by WhatsApp trouble.
- Customer name, phone, email or address in the WhatsApp message (shop needs stock facts only; the order
  is in Admin).
- Phone numbers, tokens or the owner's details committed to this public repo.
- An endpoint anyone on the internet can use to make the server fetch arbitrary URLs or burn CPU.

## Constraints and facts found

- Meta WhatsApp Cloud API, direct (no reseller). Business-initiated messages must use an approved
  template; utility template ≈ ₹0.145 per message in India (2026-10 rate). One template per order.
- Template image headers accept JPEG or PNG only, ≤ 5 MB. All product photos are `.webp` in the public
  `mockups` bucket with pre-generated `{stem}_600.webp` variants (`src/storefront/lib/imageVariant.js`).
  So a server must decode WebP and encode JPEG.
- Template body variables may not contain newlines, tabs or more than 4 consecutive spaces, so the item
  list in the text is one line; the image carries the per-item layout.
- Supabase Edge Functions allow ~2 s CPU per request: too little to decode and composite several photos
  reliably. Vercel functions (repo `api/`, Node) allow up to 300 s.
- Jobs: `order_jobs` rows are enqueued inside `online_order_confirm_payment` (latest definition in
  `schema/migration_online_orders_holds.sql`, line ~733: `shiprocket_create`, `email_confirmed`,
  `email_shop`) and drained by `run-jobs`, dispatched by kind in
  `supabase/functions/_shared/jobs/index.ts`. A handler throws to retry with backoff; repeated failure sets
  the order's `problem` flag. Handlers must be idempotent; at-least-once is accepted (same as emails).
- Sender: a dedicated Indian business number the owner has (no personal chats; it also admins the shop's
  WhatsApp Community, with other admins). Connected by Meta **coexistence**: the number stays on the
  WhatsApp Business app (groups and calls keep working there, per Meta), and the Cloud API sends through it.
  Plain Cloud API registration was rejected because it deletes the number's WhatsApp account. Recipient:
  the shop's phone. Both numbers live only in Supabase secrets.
- Replies (staff now, customers on bills later) arrive in that Business app as normal chats, so no inbound
  webhook is built. Coexistence needs app version 2.24.17 or later, opened at least every ~13 days; it
  has a 20 messages/second cap (irrelevant here) and no classic Business Verification.
- A product may have no photo in the ordered colour (BC26191 Cream has only Off White and Lavender).
- Product pages return 410 once stock is 0, so no product links in the message.

## Approaches considered

1. **Order photo built by a Vercel function; Supabase job sends (chosen by owner).** New `api/order-photo`
   (Node, `sharp`) turns item photo URLs + labels into one JPEG. The `whatsapp_shop` job calls it, uploads
   the JPEG to Meta, sends the template. One message per order, no CPU limit worry. Costs one new
   dependency (`sharp`) and a split across two platforms. Riskiest point: label text needs a bundled font.
2. Photo built inside the Supabase job with a WASM image library. Single platform, but the ~2 s CPU cap makes
   larger orders fail intermittently. Rejected.
3. One message per item, no combined image. Least image work, but N messages per order (cost and scrolling
   for staff), and WebP acceptance in template headers is unconfirmed. Rejected.

## Design

### Flow

1. Payment confirmed → `online_order_confirm_payment` also enqueues `whatsapp_shop` (new migration that
   redefines the function with one added `_enqueue_job` line; zero-gateway and pickup orders included).
2. `run-jobs` dispatches `whatsapp_shop` to a new handler `_shared/jobs/whatsapp_shop.ts`.
3. Handler loads the order and items, picks one photo per item, builds labels and template params.
4. Handler `POST`s to `ORDER_PHOTO_URL` (`https://www.bindalscreations.com/api/order-photo`) with a shared
   secret header; gets JPEG bytes back.
5. Handler uploads the JPEG to Meta (`POST /{phone-number-id}/media`) → media id; then sends the template
   (`POST /{phone-number-id}/messages`) with the media id as the header image.
6. Success → job done; log `whatsapp_shop_sent` with order ref and Meta message id. Failure → throw → retry.

### Photo choice per item

From `productimages` for the item's `productid`: the row whose `productcolor` equals the ordered colour
(case-insensitive, trimmed), lowest `displayorder`; else the lowest-`displayorder` row of any colour, and
the subtitle says "Photo is <that colour>". No rows at all → a plain tile with only the label.
Use the `_600.webp` variant when the URL is a `mockups` WebP (same naming rule as `imageVariant.js`).
Rows whose URL the endpoint would refuse (not https on `*.supabase.co` under the public `mockups` path) are
ignored, so one stray URL cannot 400 the whole request and stop the alert.

### Labels

- Line 1 (bold): `n) <productid>  <colour>  <size>  x<qty>`. Size is shown like the hand-made one: stored
  `XL|42` → `XL (42)`; a size without `|` is shown as is. Over 44 characters (backstop): the colour is cut
  first, then the bust part of the size, keeping `XXL`.
- Line 2 (regular, grey): notes first, then the short product name (title up to " with ", ~45 chars),
  joined with " · ", at most 64 characters: `OUT OF STOCK` (or `1 of 2 OUT OF STOCK`) for units the paid
  order could not take from stock, then `Photo is <colour>` when the photo is another colour.
- The composer measures each rendered line and shrinks it to fit the 584 px label width (line 1 from 46 px
  down to 26 px, line 2 from 30 px down to 20 px); only text still too wide at the floor is clipped.

### `api/order-photo` (Vercel)

- `POST` JSON `{ tiles: [{ imageUrl: string|null, line1: string, line2: string }] }`, 1–12 tiles.
- Auth: header `x-order-photo-secret` must equal env `ORDER_PHOTO_SECRET` (constant-time compare); else 401.
- Input validation at the boundary: `imageUrl` must be on the project's Supabase storage `mockups` public
  path (regex like `MOCKUP_FILE`); other hosts rejected with 400 (no SSRF). Text lengths capped.
- Layout: tiles 600×600 photo (contain, white background) + 130 px label band; 2 columns (1 column when one
  tile); 20 px white gutters. Output JPEG quality ~85, must stay < 5 MB.
- Text rendering via `sharp`'s text input with a bundled open-licence TTF (`fontfile`), regular + bold.
  This is the riskiest assumption and is verified first (spike on a Vercel preview deploy).
- Photo fetch timeout per image; a failed fetch renders the label-only tile instead of failing the order.
- More than 12 items: first 12 tiles; the text says "+N more items, see Admin".
- No DB access, no storage writes: pure function of its input.

### Template (category Utility, language English)

Name `shop_new_web_order`, header IMAGE, body:

> New website order {{1}} is paid. Payment of ₹{{2}} is confirmed by Cashfree and will be remitted to the
> bank in {{3}}. Items ({{4}}): {{5}}. Please check these pieces are in the shop and reply.

- {{1}} order ref; {{2}} gateway amount formatted `5,195`; {{3}} remittance text; {{4}} item count;
  {{5}} one line, e.g. `BC26191 Cream XL (42) x1; BC25379 Black L (40) x1` (cut with "…" if over ~900 chars).
- Zero-gateway order (fully covered by credit/voucher): a second template is not worth it; {{2}} shows `0`
  and {{3}} `no remittance (paid by store credit)` (set in `templateParams`, whatever `WHATSAPP_REMIT_TEXT` says).
- An item the confirm step could not take from stock stays in {{5}}, marked `(out of stock)` or
  `(N out of stock)`. An order the confirm step cancelled (no item had stock) sends no alert.
- Remittance text comes from secret `WHATSAPP_REMIT_TEXT`, default `1 working day` (Cashfree dashboard for WEB-000013, paid 30 Nov 21:02 IST,
  showed settlement ETA 01 Dec 20:00, i.e. T+1).

### Shared WhatsApp client (`_shared/whatsapp.ts`)

Small typed client: `uploadMedia(bytes, mime)`, `sendTemplate({ to, name, lang, header: {image|document,
mediaId}, bodyParams })`. Graph API version pinned in one constant. Errors carry Meta's error code and
message. Built so customer bills can later send a `document` header with no client change.

### Config (Supabase secrets; Vercel env for the secret only)

`WHATSAPP_TOKEN` (Meta system-user permanent token), `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_SHOP_TO`,
`WHATSAPP_TEMPLATE` (default `shop_new_web_order`), `WHATSAPP_REMIT_TEXT`, `ORDER_PHOTO_URL`,
`ORDER_PHOTO_SECRET` (also in Vercel). Owner sets token/numbers via `! supabase secrets set …` in the
terminal, never in chat.

Missing WhatsApp secrets → handler logs `whatsapp_not_configured` and finishes the job (same policy as the
mailer), so the code can ship before Meta setup is done.

### Failure handling

- Transient: photo service down, Meta 5xx or 429, network error or timeout → throw → `run-jobs` retries with
  backoff. Timeouts stay well under the 2-minute job lease (photo call ≤ 30 s, each Meta call ≤ 15 s) so a
  slow call cannot let the job be claimed twice.
- Permanent: Meta 4xx such as template not approved, bad token or invalid recipient, or a photo-service 4xx
  other than 408/429 (e.g. `ORDER_PHOTO_SECRET` mismatch) → do not retry. Write an order event
  (`online_order_log_event`, kind `whatsapp_shop_failed`, with Meta's code and message, or
  `{ code: <status>, message: "order-photo <status>" }`), log an error, and finish the job. (Builder's call: `online_job_finish` overwrites `orders.problem` after
  10 failed attempts, see `schema/migration_online_orders.sql` ~2005. A long misconfiguration would
  otherwise stamp every paid order and hide real problems such as a Shiprocket failure.)
- A retry after a send whose job finish was lost can send twice; accepted.
- `email_shop` stays as the backup channel (builder's call): it costs nothing, and it still alerts if WhatsApp is
  misconfigured.

## Testing

- Unit (Deno): photo choice (exact colour, case/space differences, fallback colour, no photo); label and
  size formatting; template params (no newline/tab/5+ spaces, length cut, zero-gateway); handler with fake
  fetch for photo service + Meta (success, not configured, 5xx throws, 4xx logs an order event and finishes).
- Unit (jest, under `src/`) for the order-photo logic. `api/order-photo.js` is a thin wrapper, like `api/render.js` over `src/seoRender/handler.js`, because `react-scripts test` only finds tests under `src/`. Cover: auth 401, foreign host 400, tile count limits, output is a JPEG
  under 5 MB with the expected dimensions; a failed image fetch yields a tile, not an error.
- DB test: confirm payment enqueues `whatsapp_shop` alongside the existing jobs (extend
  `schema/test_online_orders*.sql` expectations, e.g. `test_online_orders.sql:281`).
- End to end before go-live: Meta's free test sender number → owner's verified phone, using a real past
  order (WEB-000013) re-run through the handler.

## Owner setup (one time, guided step by step later)

1. Move the sender number from normal WhatsApp to the WhatsApp Business app on the same phone (chats,
   groups and the Community move with it). Use it normally for a few days.
2. Meta Business account (reuse the shop's if it exists) → WhatsApp app → onboard the number as an
   **existing WhatsApp Business app number** (coexistence: Meta shows a code, the app confirms it) →
   display name "Bindal's Creation". Never use plain number registration: it deletes the WhatsApp account.
3. Create a system user and permanent token with `whatsapp_business_messaging` permission only.
4. Submit the template above; wait for approval.
5. Set secrets in the terminal.
6. Before go-live, check the Community still works from the Business app; if not, another admin runs it.

## Left to the builder

Font choice (any OFL sans with bold), exact tile/label pixel values, retry/timeouts within existing
`run-jobs` limits, Graph API version, test file layout, migration file name.
