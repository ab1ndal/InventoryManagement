// Deploy: supabase functions deploy inventory-photos --import-map supabase/functions/deno.json
// (gateway JWT check stays on, like admin-order-action; the handler also requires an admin).
import { appDeps, logEvent } from "../_shared/context.ts";
import { profileAdminCheck } from "../_shared/http.ts";
import { driveFromEnv } from "../_shared/googleDrive.ts";
import { type Deps, handler, supabasePhotosDb } from "./handler.ts";

const app = appDeps();
const deps: Deps = {
  db: supabasePhotosDb(app.db),
  drive: driveFromEnv(),
  verifyJwt: app.verifyJwt,
  isAdmin: profileAdminCheck(app.db),
  publicKeys: [Deno.env.get("SUPABASE_ANON_KEY"), Deno.env.get("SUPABASE_PUBLISHABLE_KEY")]
    .filter((k): k is string => !!k),
  allowedOrigins: app.env.allowedOrigins,
};
if (!deps.drive) logEvent("warn", "drive_not_configured", { effect: "inventory-photos answers 503" });

Deno.serve((req) => handler(req, deps));
