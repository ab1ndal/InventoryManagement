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

## 4. Verify

1. On the phone, open the Add item page, add one photo to a test item and save.
2. Open the root folder link: the photo is under `<category> / <BC code>`.
3. In the admin inventory, that product's Drive link (`producturl`) now points to the BC code
   folder.

If an upload fails with `drive_error`, the message is Google's own. `invalid_grant` means the
refresh token was revoked or expired (check the publishing status is In production), so run
the setup script again.
