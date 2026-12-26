# Phone "Add item": Google Drive setup

Photos taken on the phone go to Google Drive as the shop Google account, through the edge
function `inventory-photos`. Folder layout:
`Bindals Inventory Photos / <category> / <BC code> / [<colour>] / <photo>`. The function sets
`products.producturl` to the BC code folder when it is empty, so mockup-generator picks the
photos up. Design: `docs/superpowers/specs/2026-12-03-mobile-add-item-design.md`.

A service account cannot upload into a personal My Drive (no storage quota), so the function
uses an OAuth refresh token for the shop account. Setup is a one-time job for the owner.

## 1. Google Cloud OAuth client

1. In Google Cloud Console, pick (or create) a project for the shop.
2. APIs & Services > Library: enable **Google Drive API**.
3. Google Auth Platform > Branding / Audience (the OAuth consent screen):
   - User type **External**.
   - Publishing status **In production**. `drive.file` is a non-sensitive scope, so Google does
     not ask for verification. Leaving it in **Testing** makes the refresh token expire after
     7 days, and uploads would stop working.
4. Data Access: add the scope `https://www.googleapis.com/auth/drive.file`.
5. Clients: create an OAuth client of type **Desktop app**. Keep its client ID and secret in
   your password manager. Never paste them into chat or commit them.

## 2. Run the setup script (your own terminal)

The service account to share with is the mockup-generator Drive reader
(`mockup-drive-reader@...`): its email is `client_email` in the `GOOGLE_DRIVE_SA_JSON` key
described in the mockup-generator README.

```bash
# From the repo root, with the Supabase CLI logged in and linked to the project.
node scripts/drive-photos-setup.mjs --sa <mockup-drive-reader email>
# Optional: --root-name "Bindals Inventory Photos" (default), --dry-run (skips secrets set)
```

The script asks for the client ID and secret (or reads `GOOGLE_OAUTH_CLIENT_ID` /
`GOOGLE_OAUTH_CLIENT_SECRET` from the environment), opens Google sign-in (sign in as the shop
account and allow access), creates the root folder in My Drive, shares it with the service
account, and sets four Supabase secrets: `GOOGLE_OAUTH_CLIENT_ID`,
`GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_DRIVE_REFRESH_TOKEN`, `DRIVE_PHOTOS_ROOT_ID`. It never
prints the secret or the refresh token, and it ends with the root folder link.

Running it again reuses the same root folder and replaces the token.

## 3. Deploy the function

```bash
supabase functions deploy inventory-photos --import-map supabase/functions/deno.json
```

The gateway JWT check stays on (same as `admin-order-action`); the function also requires an
admin or superadmin profile. Until the secrets exist it answers 503 `drive_not_configured`.

## 4. Show folders made by hand in Drive

The shop account's permission (`drive.file`) covers only files the app made. To also show the
photos staff add in Drive by hand, the function reads the folder `products.producturl` links to as
the mockup-generator service account. Nothing is copied, so photos appear as soon as they are in
Drive and the product links to the folder; where the folder sits does not matter, as long as the
service account can see it (everything under `Images` and `Bindals Inventory Photos` is shared).

Set the key once, base64 of the service account's JSON key file (without it the phone shows only
photos the app uploaded):

```bash
f=$(mktemp) && printf 'GOOGLE_DRIVE_SA_JSON_B64=%s\n' "$(base64 < key.json | tr -d '\n')" > "$f"
supabase secrets set --env-file "$f"; rm "$f"
```

- A product with one colour shows every hand-added photo under it. With several colours, staff
  pick each photo's colour on the phone, which moves it into a colour subfolder.
- Videos are not listed and stay in Drive.
- A photo added by hand can only be deleted in Drive (Google lets only its owner trash it).
- A link to a folder named after another BC code is ignored; correct the product's link.

## 5. Verify

1. On the phone, open the Add item page, add one photo to a test item and save.
2. Open the root folder link: the photo is under `<category> / <BC code>`.
3. In the admin inventory, that product's Drive link (`producturl`) now points to the BC code
   folder.

If an upload fails with `drive_error`, the message is Google's own. `invalid_grant` means the
refresh token was revoked or expired (check the publishing status is In production), so run
the setup script again.
