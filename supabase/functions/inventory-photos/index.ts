// Deploy: supabase functions deploy inventory-photos --import-map supabase/functions/deno.json
// (gateway JWT check stays on, like admin-order-action; the handler also requires an admin).
import { appDeps, errorMessage, logEvent } from "../_shared/context.ts";
import { profileAdminCheck } from "../_shared/http.ts";
import { type DriveClient, driveFromEnv, linkedDriveFromEnv } from "../_shared/googleDrive.ts";
import { type Deps, handler, supabasePhotosDb } from "./handler.ts";

/** A bad key must not stop uploads: the phone then shows only photos the app uploaded. */
function linkedDrive(): DriveClient | null {
  try {
    return linkedDriveFromEnv();
  } catch (err) {
    logEvent("error", "linked_drive_key_invalid", { error: errorMessage(err) });
    return null;
  }
}

const app = appDeps();
const deps: Deps = {
  db: supabasePhotosDb(app.db),
  drive: driveFromEnv(),
  linked: linkedDrive(),
  verifyJwt: app.verifyJwt,
  isAdmin: profileAdminCheck(app.db),
  publicKeys: [Deno.env.get("SUPABASE_ANON_KEY"), Deno.env.get("SUPABASE_PUBLISHABLE_KEY")]
    .filter((k): k is string => !!k),
  allowedOrigins: app.env.allowedOrigins,
};
if (!deps.drive) logEvent("warn", "drive_not_configured", { effect: "inventory-photos answers 503" });

Deno.serve((req) => handler(req, deps));
