# Phone "Add item" app — design (2026-12-03)

## Intent

The shop owner needs the fastest possible way to start a new inventory item from her phone in
the shop: photograph the garment, pick its category, get a BC code to write on the tag, and
have the photos land in the shop's Google Drive where the mockup pipeline reads them. Price,
fabric, sizes, stock and the rest are filled in later on the desktop admin.

It is the first piece of a phone version of the admin portal; more phone features follow later.

## Goals

- Phone flow: category → photos (camera or gallery, grouped by colour) → Save → big BC code.
- BC code assigned the same way the desktop does (`BC{YY}{###}`, `get_max_product_suffix`).
- Photos uploaded to Google Drive, one folder per product, colour subfolders, and
  `products.producturl` set to that folder so mockup-generator can find them.
- Add more photos to an existing BC code later (also the recovery path when an upload fails).
- Installable as a home-screen icon that opens straight to the phone app.

## Non-goals

- No price, fabric, size, stock or variant entry (desktop does it later).
- No change to any desktop admin screen or behaviour (owner instruction 2026-12-03).
- No offline queue: photos that fail stay on screen with a Retry button; closing the page drops
  them, and "Add photos to an item" re-uploads.
- No Supabase Storage copy, no storefront images. Storefront images still come from the
  mockup pipeline.

## Anti-goals

- The new item must not appear on the website until it has a price (retailprice 0 is hidden by
  the storefront RLS from `migration_storefront_hide_zero_price.sql`).
- The owner must never see a Google sign-in on her phone.

## Decisions (owner, 2026-12-03)

- Sign-in: the existing admin login (owner's account) signed in on her phone.
- Colours: one BC code per item; photos grouped into colour subfolders.
- Opening: home-screen icon (web app manifest), no app store.
- Website: hidden until a price is added.

## Constraint found in research

mockup-generator reads Drive with a service account (`mockup-drive-reader`), but a service
account has no storage quota and cannot upload files into the personal My Drive of
`bindalscreations@gmail.com` (403 `storageQuotaExceeded`, mockup-generator `tasks/lessons.md`).
So uploads must be made as that Google account.

## Approaches considered

1. **Server-side OAuth as the shop Google account (chosen).** A one-time setup by the owner
   (Google Cloud OAuth client + consent) stores a refresh token as a Supabase secret. A new edge
   function `inventory-photos` uploads each photo to Drive as the shop account. Scope
   `drive.file` (non-sensitive: no Google verification, refresh token does not expire in
   Production publishing status); the app creates its own root folder and shares it with the
   mockup service account. Phone never sees Google.
2. **Google sign-in on the phone (Google Identity Services token client).** No server secret, but
   a Google popup every hour-long session, flaky in iOS home-screen apps. Rejected: breaks the
   "never see Google sign-in" anti-goal.
3. **Upload to Supabase Storage instead of Drive.** No Google setup, but mockup-generator only
   reads Drive (`producturl`). Rejected: owner asked for Drive and the pipeline needs it.

## Design

### Drive layout

`<root "Bindals Inventory Photos"> / <category name> / <BC code> / [<colour>] / <photo>.jpg`

The root is created by the setup script (with `drive.file` the app can only write folders it
created). The setup script shares the root with the mockup service account (writer), so every
product folder under it is readable by the pipeline. `products.producturl` =
`https://drive.google.com/drive/folders/<BC folder id>`. mockup-generator reads loose images
and one level of subfolders (`list_folder_image_groups`), so colour subfolders fit; folder names
are not matched to DB colours.

### Edge function `inventory-photos` (POST, admin JWT)

Body JSON: `{ productId, color, fileName, contentType, dataBase64 }`.

- `requireAdmin` like `admin-order-action`.
- `productId` must match `^BC\d{5,}$` and exist; category name comes from the product's
  `categoryid` (never from the client). `color` is null or a `colors.code`.
- Content types: image/jpeg, image/png, image/webp, image/heic, image/heif; decoded size ≤ 10 MB.
- Gets a Google access token from the refresh token (cached in memory until expiry), finds or
  creates category → BC → colour folders under `DRIVE_PHOTOS_ROOT_ID`, multipart-uploads the
  file, and sets `producturl` when it is null. If `producturl` already points elsewhere it is
  left alone and the response says so (`producturlKept: true`).
- 200 `{ fileId, folderUrl, producturlKept }`; 400 bad input; 404 unknown product;
  503 `drive_not_configured` when any secret is missing; 502 `drive_error` with Google's message.
- Secrets: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_DRIVE_REFRESH_TOKEN`,
  `DRIVE_PHOTOS_ROOT_ID`.
- The phone uploads photos one at a time, so folder find-or-create does not race with itself.

### Setup script `scripts/drive-photos-setup.mjs` (owner runs once, own terminal)

Loopback OAuth (`drive.file`) in the browser as bindalscreations@gmail.com → refresh token →
creates the root folder → shares it with the service account email → `supabase secrets set`
the four values without printing them.

### Phone screens (new, under `/admin/m`, outside the desktop `AdminLayout`)

- `/admin/m` — "Add new item" and "Add photos to an item" buttons; the 10 newest BC codes with
  category and whether they have a Drive folder.
- `/admin/m/add` — step 1 category tiles; step 2 photos: "Take photo" (camera) and "From
  gallery" (multi-select), grouped by colour (optional colour picker per group, "Add another
  colour"); step 3 Save → creates the product, shows the BC code very large, uploads with a
  per-photo tick / Retry.
- `/admin/m/item/:productId` — add more photos (same photo step) to an existing BC code.
- Photos are resized in the browser to max 2048 px JPEG (quality 0.85) before upload.
- `RequireAdminAuth` already guards `/admin/*`; a signed-out phone goes to `/admin/login`, which
  already returns to `location.state.from` (the phone page) after sign-in.
- A separate `manifest-mobile.json` (start_url `/admin/m`, name "BC Add Item") is swapped in
  while the phone pages are open, plus `apple-mobile-web-app-capable`, so "Add to Home Screen"
  opens the phone app.

### Product creation

New `createDraftProduct(client, { categoryid })` in `src/admin/lib/products.js`: next id via
`get_max_product_suffix` (same arithmetic as `InventoryPage.getNextProductId`), insert
`{ productid, categoryid, purchaseprice: 0, retailprice: 0 }` (triggers set `name`,
`display_title`, and the `mockups` row), retry with the next id on unique violation (desktop
adding at the same moment), up to 5 tries. Logs an activity row like the desktop add.

## Left to the builder

Exact visuals (large touch targets, Tailwind, shadcn components already in the repo), copy in
plain English, test layout.

## Ship order

1. Owner creates the Google OAuth client and runs the setup script (secrets).
2. Deploy `inventory-photos` (`--import-map supabase/functions/deno.json`).
3. Merge (Vercel deploys the phone pages).
