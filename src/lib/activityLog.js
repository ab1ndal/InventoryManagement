import { supabase } from "./supabaseClient";
import { logActivityWith } from "../admin/lib/activity";

/**
 * Write one audit-log entry. Fire-and-forget: never throws, never blocks the
 * caller's action. On failure it logs to console only.
 *
 * @param {Object} p
 * @param {"create"|"update"|"delete"} p.action
 * @param {string} p.entityType  e.g. "product" | "variant" | "bill" | ...
 * @param {string|number|null} p.entityId  PK of affected row (coerced to text)
 * @param {string} p.summary  human-readable description (NEVER contains UUIDs)
 */
export function logActivity(entry) {
  return logActivityWith(supabase, entry);
}
