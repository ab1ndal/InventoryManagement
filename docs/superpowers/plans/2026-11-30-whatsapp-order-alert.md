# WhatsApp Shop Alert Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every paid web order sends one WhatsApp template message (labelled order photo + one-line text) from the business number to the shop phone, with no human in the loop.

**Architecture:** `online_order_confirm_payment` enqueues a new `whatsapp_shop` job. The `run-jobs` handler builds labels and template params (pure Deno module), asks a Vercel function `api/order-photo` (Node + `sharp`) for the labelled JPEG, uploads it to Meta and sends the template via a small shared WhatsApp client.

**Tech Stack:** Supabase Edge Functions (Deno, `deno test`), Postgres migration + `scripts/test-db.sh` SQL tests, Vercel Node function, `sharp`, jest via `react-scripts test`, Meta WhatsApp Cloud API (Graph API).

**Spec:** `docs/superpowers/specs/2026-11-30-whatsapp-order-alert-design.md`

## Global Constraints

- Repo is public: no phone numbers, tokens, customer data or tax wording in code, tests, fixtures, docs or commits. Test numbers use `910000000000`-style placeholders.
- No customer name, phone, email or address in anything sent to WhatsApp or to `api/order-photo`.
- Template: name from `WHATSAPP_TEMPLATE` (default `shop_new_web_order`), language `en`, header IMAGE, 5 body params in order: order ref, amount `5,195` style (no ₹, the template has it), remittance text, item count, item line.
- Body params: no `\n`, no `\t`, never 5+ consecutive spaces; item line cut to ≤ 900 chars ending in `…`.
- Remittance text: env `WHATSAPP_REMIT_TEXT`, default `1 working day`. Zero-gateway order: amount `0`, remittance `no remittance (paid by store credit)`.
- Image: JPEG, < 5 MB, tiles 600×600 photo + 130 px label band, 2 columns (1 when one tile), 20 px white gutters, max 12 tiles; extra items → item line ends `; +N more items, see Admin`.
- Photo fetch only from `https://<project>.supabase.co/storage/v1/object/public/mockups/...` (regex as `MOCKUP_FILE` in `src/storefront/lib/imageVariant.js:10`); anything else → 400.
- Timeouts: photo service call ≤ 30 s, each Meta call ≤ 15 s, each image fetch inside the photo service ≤ 8 s (job lease is 2 minutes).
- Missing WhatsApp secrets → log `whatsapp_not_configured`, finish job (no throw).
- Transient errors (network, timeout, HTTP 5xx, 429) throw (retry). Meta 4xx (other than 429) → `online_order_log_event` kind `whatsapp_shop_failed` with `{code, message}` + error log, then finish (no throw).
- `email_shop` stays.
- Graph API version pinned in one constant `GRAPH_VERSION = "v23.0"`.
- No prod DB writes, deploys or secrets without the owner (Task 7 is main-loop only).

## Review Focus

1. Ordered colour stored with different case/spaces than `productimages.productcolor` (`cream` vs `Cream `) → still picks the matching photo. Test in Task 4.
2. Item whose product has no `productimages` rows, or whose image fetch fails/times out → label-only tile; order still alerted. Tests in Task 1 and Task 4.
3. Product names/colours containing newlines or long runs of spaces (free-text admin entry) → params sanitised, Meta never rejects with 132000-style param errors. Test in Task 4.
4. Same job run twice (lease expiry, retry after lost finish) → at most a duplicate message, never a crash; second run does not depend on state from the first. Test in Task 5.
5. Pickup and zero-gateway orders also enqueue and send. Tests in Task 6 and Task 4.

---

### Task 1: Order photo composer (Node, `sharp`) — riskiest assumption first

**Files:**
- Create: `src/orderPhoto/compose.js`, `src/orderPhoto/fonts/` (an OFL sans regular + bold `.ttf`, plus its `OFL.txt`)
- Test: `src/orderPhoto/__tests__/compose.test.js` (first line `/** @jest-environment node */`)
- Modify: `package.json` (add `sharp` to dependencies; check licence Apache-2.0 and size first)

**Interfaces:**
- Produces: `composeOrderPhoto(tiles: Array<{ image: Buffer|null, line1: string, line2: string }>) => Promise<Buffer>` (JPEG). `TILE_PHOTO = 600`, `LABEL_BAND = 130`, `GUTTER = 20`, `MAX_TILES = 12` exported.

- [ ] **Step 1: Write failing tests**: `two tiles → JPEG 2 columns` (decode with `sharp(buf).metadata()`: format `jpeg`, width `2*600 + 3*20`, height `600 + 130 + 2*20`); `one tile → single column width 600 + 2*20`; `null image → still renders`; `5 tiles → 3 rows height`; `output < 5 MB for 12 tiles of noisy 600px images`; `label text drawn` (label band region is not uniform white: `sharp(...).extract(band).stats()` channel stdev > 0).
- [ ] **Step 2: Run** `CI=true npx react-scripts test src/orderPhoto --watchAll=false` → FAIL (module not found).
- [ ] **Step 3: Implement** `composeOrderPhoto`: each tile = photo resized `fit: contain` on white 600×600 (or plain white when `image` null/undecodable), label band composited from `sharp({ text: { text, fontfile, font, width, rgba } })` (bold line1 ~46 px black, regular line2 ~30 px grey), tiles placed on a white canvas, `.jpeg({ quality: 85 })`.
- [ ] **Step 4: Run** same command → PASS. Also write one sample JPEG to the scratchpad and look at it (labels legible, text not tofu).
- [ ] **Step 5: Spike on Vercel**: temporary `api/order-photo-spike.js` returning `composeOrderPhoto` of two fixed tiles; `vercel deploy` (preview, not prod) and open the URL. Expected: same image as local, fonts rendered. If text fails on Vercel, stop and report (fallback: render labels as SVG paths, needs a spec change). Delete the spike file.
- [ ] **Step 6: Commit** `git add package.json package-lock.json src/orderPhoto` → `feat: compose labelled order photo with sharp`.

### Task 2: `api/order-photo` endpoint

**Files:**
- Create: `src/orderPhoto/handler.js`, `api/order-photo.js` (thin wrapper, pattern of `api/render.js`)
- Modify: `vercel.json` (`functions["api/order-photo.js"].includeFiles: "src/orderPhoto/fonts/**"`, `maxDuration: 30`)
- Test: `src/orderPhoto/__tests__/handler.test.js`

**Interfaces:**
- Consumes: `composeOrderPhoto` (Task 1).
- Produces: HTTP `POST /api/order-photo`, header `x-order-photo-secret`, body `{ tiles: [{ imageUrl: string|null, line1: string, line2: string }] }` → `200 image/jpeg` | `400 {error}` | `401` | `405`. Module export `orderPhotoResponse({ method, headers, body, secret, fetchImage }) => Promise<{ status, contentType, body }>`.

- [ ] **Step 1: Failing tests**: wrong/missing secret → 401 (and `secret` env empty → 401 always); GET → 405; `tiles` empty or > 12 → 400; `imageUrl` on another host (`https://evil.example/x.webp`, `http://` scheme, `…supabase.co/storage/v1/object/public/other-bucket/x`) → 400 and `fetchImage` never called; `line1`/`line2` > 120 chars → 400; valid → 200 `image/jpeg`; `fetchImage` rejects/times out for one tile → 200 (that tile label-only).
- [ ] **Step 2: Run** `CI=true npx react-scripts test src/orderPhoto --watchAll=false` → FAIL.
- [ ] **Step 3: Implement** `orderPhotoResponse` (constant-time secret compare with `crypto.timingSafeEqual` on equal-length buffers; `fetchImage` default = `fetch` with `AbortSignal.timeout(8000)`, then `Buffer.from(await res.arrayBuffer())`, non-2xx → null) and the wrapper reading `process.env.ORDER_PHOTO_SECRET`.
- [ ] **Step 4: Run** → PASS; `npm run build` still succeeds.
- [ ] **Step 5: Commit** → `feat: add order-photo endpoint for WhatsApp alerts`.

### Task 3: Shared WhatsApp client (Deno)

**Files:**
- Create: `supabase/functions/_shared/whatsapp.ts`
- Test: `supabase/functions/_shared/whatsapp_test.ts`

**Interfaces:**
- Consumes: `fakeFetch`, `jsonResponse` from `_shared/testing.ts`.
- Produces:
  - `type WhatsAppConfig = { token: string; phoneNumberId: string }`
  - `class WhatsAppError extends Error { status: number; code: number | null; permanent: boolean }` (`permanent` = 4xx except 429)
  - `createWhatsApp(cfg: WhatsAppConfig, fetchFn?: typeof fetch): WhatsAppClient`
  - `WhatsAppClient.uploadMedia(bytes: Uint8Array, mime: "image/jpeg" | "image/png" | "application/pdf", filename: string): Promise<string>` (media id)
  - `WhatsAppClient.sendTemplate(p: { to: string; name: string; lang: string; header?: { type: "image" | "document"; mediaId: string; filename?: string }; bodyParams: string[] }): Promise<string>` (message id)
  - `whatsappFromEnv(get: (n: string) => string | undefined, fetchFn?: typeof fetch): WhatsAppClient | null` (null unless `WHATSAPP_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` set)

- [ ] **Step 1: Failing tests**: upload posts multipart to `https://graph.facebook.com/v23.0/<phoneId>/media` with `messaging_product=whatsapp`, bearer token, returns `id`; sendTemplate posts JSON `{messaging_product:"whatsapp", to, type:"template", template:{name, language:{code}, components:[{type:"header", parameters:[{type:"image", image:{id}}]}, {type:"body", parameters:[{type:"text", text}...]}]}}` and returns `messages[0].id`; document header shape `{type:"document", document:{id, filename}}`; Meta 400 `{error:{code:132001,message:"..."}}` → `WhatsAppError` permanent, code 132001, message included; 429 and 500 → not permanent; whatsappFromEnv null when either var missing; token never appears in thrown error messages.
- [ ] **Step 2: Run** `cd supabase/functions && deno test _shared/whatsapp_test.ts` → FAIL.
- [ ] **Step 3: Implement** per interfaces; each call uses `AbortSignal.timeout(15000)`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** → `feat: add WhatsApp Cloud API client`.

### Task 4: Alert content (pure Deno)

**Files:**
- Create: `supabase/functions/_shared/shopAlert.ts`
- Test: `supabase/functions/_shared/shopAlert_test.ts`

**Interfaces:**
- Produces:
  - `type AlertItem = { productId: string; productName: string; color: string | null; size: string | null; qty: number }`
  - `type ProductImage = { productid: string; productcolor: string | null; displayorder: number | null; imageurl: string }`
  - `pickPhoto(item: AlertItem, images: ProductImage[]): { url: string | null; otherColour: string | null }` (url already swapped to `_600.webp` for mockups WebP)
  - `formatSize(size: string | null): string` (`"XL|42"` → `"XL (42)"`, `"Free"` → `"Free"`, null → `""`)
  - `tileLabels(n: number, item: AlertItem, otherColour: string | null): { line1: string; line2: string }`
  - `templateParams(p: { orderRef: string; gatewayAmount: number; remitText: string; items: AlertItem[] }): string[]` (length 5)
  - `cleanParam(s: string): string`

- [ ] **Step 1: Failing tests** (values from WEB-000013): `pickPhoto` exact colour; colour match ignores case and trims (`" cream "` vs `"Cream"`); lowest `displayorder` wins; fallback returns first image + `otherColour: "Off White"`; no images → `{url:null, otherColour:null}`; mockups `.../BC1/black_0_x.webp` → `.../BC1/black_0_x_600.webp`. `tileLabels(1, BC26191 Cream XL|42 x1, "Off White")` → line1 `1) BC26191  Cream  XL (42)  x1`, line2 starts `Malai Silk 3 Piece Jodhpuri Suit` (title up to " with ", ≤ 45 chars) and contains `photo is Off White, same design`. `templateParams` → `["WEB-000013","5,195","1 working day","2","BC26191 Cream XL (42) x1; BC25379 Black L (40) x1"]`; zero gateway → `"0"` and `no remittance (paid by store credit)`; 13 items → line ends `; +1 more items, see Admin`; long list cut ≤ 900 with `…`; `cleanParam("a\nb\t c     d")` → `"a b c d"` (no newline/tab, no 5+ spaces); empty colour/size omitted without double spaces.
- [ ] **Step 2: Run** `deno test _shared/shopAlert_test.ts` → FAIL.
- [ ] **Step 3: Implement.** Amount via `Intl.NumberFormat("en-IN", {maximumFractionDigits: 2})`. `_600` swap uses the same regex rule as `imageVariant.js` (only `.webp` in the `mockups` bucket).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** → `feat: build shop alert labels and template params`.

### Task 5: `whatsapp_shop` job handler + wiring

**Files:**
- Create: `supabase/functions/_shared/jobs/whatsapp_shop.ts`, `supabase/functions/_shared/jobs/whatsapp_shop_test.ts`
- Modify: `supabase/functions/_shared/jobs/types.ts` (add to `JobContext`: `whatsapp: WhatsAppClient | null`, `env.whatsapp: { to: string; template: string; remitText: string; photoUrl: string; photoSecret: string }`), `supabase/functions/_shared/jobs/index.ts` (case `"whatsapp_shop"` + header comment), `supabase/functions/_shared/context.ts` (`Store.productImages(productIds: string[]): Promise<ProductImage[]>` selecting `productid, productcolor, displayorder, imageurl` from `productimages`; `appDeps` adds `whatsapp: whatsappFromEnv(get)`; `readEnv` reads `WHATSAPP_SHOP_TO`, `WHATSAPP_TEMPLATE` (default `shop_new_web_order`), `WHATSAPP_REMIT_TEXT` (default `1 working day`), `ORDER_PHOTO_URL` (default `${siteUrl}/api/order-photo`), `ORDER_PHOTO_SECRET`; `jobContext` passes them), plus any test fakes implementing `Store` (`process_fakes.ts`, `refunds_testing.ts` as the compiler demands).

**Interfaces:**
- Consumes: Task 3 client, Task 4 functions, `Store.orderById/orderItems/productImages/rpc`.
- Produces: `sendShopWhatsApp(deps: { store: Store; whatsapp: WhatsAppClient | null; env: JobContext["env"]["whatsapp"]; fetch: typeof fetch }, job: OrderJob): Promise<"sent" | "not_configured" | "failed_permanent">`; `handle(ctx, job)` wraps it.

- [ ] **Step 1: Failing tests** (fake store, `fakeFetch` for photo service and Meta): happy path → photo service called once with secret header and 2 tiles whose `imageUrl`s are the picked `_600` URLs and labels from Task 4, upload then send with media id, params from Task 4, returns `"sent"`, request bodies contain no customer name/phone/email/address from the fixture order; `whatsapp` null or `to`/`photoSecret` empty → `"not_configured"`, no fetch; photo service 500 or timeout → throws; Meta 500 → throws; Meta 400 → `store.rpc("online_order_log_event", {p_order_ref, p_kind:"whatsapp_shop_failed", p_data:{code,message}})` then `"failed_permanent"`; running the same job twice → two sends, no error (Review Focus 4); pickup and zero-gateway fixture orders send.
- [ ] **Step 2: Run** `deno test _shared/jobs/whatsapp_shop_test.ts` → FAIL.
- [ ] **Step 3: Implement**; photo POST with `AbortSignal.timeout(30000)`; log `whatsapp_shop_sent` with `orderRef` and message id; `whatsapp_not_configured` at info.
- [ ] **Step 4: Run** `cd supabase/functions && deno task test && deno check run-jobs/index.ts` → all PASS.
- [ ] **Step 5: Commit** → `feat: send WhatsApp shop alert from run-jobs`.

### Task 6: Enqueue `whatsapp_shop` on payment

**Files:**
- Create: `schema/migration_online_orders_whatsapp.sql`
- Modify: `schema/test_online_orders.sql` (line ~281 expected jobs), `schema/test_online_orders_pickup.sql` (line ~190), any other `schema/test_*.sql` asserting the exact job list (grep `email_shop`)

**Interfaces:**
- Produces: `online_order_confirm_payment` enqueues, in order, existing jobs then `whatsapp_shop` (after `email_shop`).

- [ ] **Step 1: Get the live definition** (read-only): `supabase db query --linked "select pg_get_functiondef('public.online_order_confirm_payment'::regproc)"`. Diff against `schema/migration_online_orders_holds.sql`; if they differ, stop and report.
- [ ] **Step 2: Update test expectations** to include `whatsapp_shop` (ship: `email_confirmed, email_shop, whatsapp_shop, shiprocket_create` in whatever order the arrays already use; pickup: `email_confirmed, email_shop, whatsapp_shop`); zero-gateway path also expects it.
- [ ] **Step 3: Run** `scripts/test-db.sh up` then `scripts/test-db.sh sql <every online migration in order, as listed in the test file header> schema/test_online_orders.sql schema/test_online_orders_pickup.sql` → FAIL on job arrays.
- [ ] **Step 4: Write the migration**: `create or replace function` copied from the live definition with one added line `perform public._enqueue_job(o.id, 'whatsapp_shop');` after `email_shop`; header comment says why and the deploy order (functions first, then migration).
- [ ] **Step 5: Run** with the new migration appended → PASS; all other `schema/test_online_orders*.sql` → PASS.
- [ ] **Step 6: Commit** → `feat: enqueue WhatsApp shop alert on payment`.

### Task 7: Setup, deploy and go-live (main loop only, owner present)

- [ ] **Step 1:** Owner moves the sender number to the WhatsApp Business app (done 2026-11-30), then guided Meta setup in Chrome: Business portfolio → WhatsApp app → coexistence onboarding of the existing Business app number → display name; system user token scoped to `whatsapp_business_messaging`. Owner types any password/code; never Claude.
- [ ] **Step 2:** Submit template `shop_new_web_order` (Utility, `en`, IMAGE header, body exactly as in the spec) with sample values from WEB-000013; wait for approval.
- [ ] **Step 3:** Owner sets secrets in the terminal: `! supabase secrets set WHATSAPP_TOKEN=… WHATSAPP_PHONE_NUMBER_ID=… WHATSAPP_SHOP_TO=… ORDER_PHOTO_SECRET=…` and `! vercel env add ORDER_PHOTO_SECRET production`.
- [ ] **Step 4:** PR → owner OK → merge (Vercel deploys `api/order-photo`); `supabase functions deploy run-jobs --no-verify-jwt` (+ any function importing changed `_shared` files); then owner applies `schema/migration_online_orders_whatsapp.sql` (prod DDL is the owner's step).
- [ ] **Step 5:** End-to-end: re-run the handler once for WEB-000013 to the owner's phone (one-off script calling `sendShopWhatsApp` with `to` overridden) and check photo, text and that Pooja's reply shows in the Business app. Then confirm the next real order alerts by itself.
- [ ] **Step 6:** Update `CLAUDE.md` (new secrets, job kind), memory `project_whatsapp_order_alert`, and run the graphify rebuild.
