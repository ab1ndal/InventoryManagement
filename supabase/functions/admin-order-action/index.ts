/**
 * POST admin-order-action (admin JWT). Contract:
 * docs/superpowers/plans/2026-10-23-online-orders-http-contracts.md § admin-order-action.
 *
 *   set_availability {orderId, itemId, availableQty}
 *   process          {orderId, opKey}            Retry / legacy: resumes a Process already claimed → packed (ship orders only)
 *   confirm_stock    {orderId}                   shelf checked: paid ship order → processed | cancelled (nothing left); {refundId?, problem?}
 *   package_guess    {orderId}                   processed, no courier: {package, chargeableKg, porter, shippingPaid}, database only (no Shiprocket call), so Choose shipper fills at once
 *   courier_options  {orderId, package?}         processed, no courier: the Shiprocket courier list, Porter eligibility, wallet, flags (nothing written)
 *   choose_shipper   {orderId, opKey, package, courierId, rate}  processed → save the choice and book → packed; 409 price_changed {options}
 *   choose_manual    {orderId, courier, fare?, carrier?, trackingNumber?}  processed → packed by Porter / self; {problem?}
 *   manual_process   {orderId, courier, carrier?, trackingNumber?}  legacy (UI no longer sends it): paid ship order (shelf checked) → processed | cancelled
 *   manual_advance   {orderId, target, carrier?, trackingNumber?}   manual order, forward only: packed | shipped (bill, email) | out_for_delivery
 *   manual_tracking  {orderId, carrier?, trackingNumber?}  manual order: carrier name and its tracking number (empty clears)
 *   mark_ready       {orderId}                   store pickup: paid (shelf checked) → ready_for_pickup | cancelled
 *   mark_collected   {orderId}                   store pickup: ready_for_pickup → delivered
 *   cancel           {orderId, opKey, reason, requestedBy, refundChoice?}  paid, processed (stock confirmed, no shipper booked), ready_for_pickup (store pickup), or packed (manual).
 *                    requestedBy shop | customer; refundChoice original (default) | store_credit (customer only,
 *                    not shipped: 400 credit_needs_customer, 409 already_shipped)
 *   retry            {orderId}                   re-run failed jobs / resume Process
 *   send_back        {orderId, opKey, manualCancelConfirmed?}                  stalled Choose / Process → processed (paid only when it has no plan)
 *   rebook           {orderId, opKey, parcelLost, note, manualCancelConfirmed?} packed/shipped → paid | cancelled
 *   release_op       {orderId, opKey}            abandon a send_back / rebook whose booking was not cancelled
 *   rto_received     {orderId}                   rto → rto_received: parcel back, nothing restocked or refunded yet; {refundId: null, or the RTO refund on a repeat}
 *   rto_check        {orderId, items:[{itemId, receivedUnits, restockUnits}], note?}  rto_received: restock what passed, refund every unit to the original payment; {refundId}
 *   mark_delivered   {orderId, deliveredAt, reason}   superadmin only; any admin for a manual order (reason optional)
 *   return_open      {orderId, reason, contactedAt, items, note, refundChoice, returnAwb?, overrideReason?}  refundChoice store_credit | original, used when it is received
 *   return_photo_url {returnId, contentType}  →  {uploadUrl, path, token}
 *   return_photo_add {returnId, path}
 *   return_photo_view {photoId}               →  {url} (10 min)
 *   packed_photo_url {orderId, contentType}   →  {uploadUrl, path, token}
 *   packed_photo_add {orderId, path}
 *   packed_photo_view {photoId}               →  {url} (10 min)
 *   packed_photo_remove {photoId}
 *   return_preview   {returnId, items}        →  {preview}
 *   return_receive   {returnId, items, note?}
 *   return_cancel    {returnId, note}
 *   set_live         {live}                      superadmin only
 *
 * 200 {ok: true, order, refundId?, billId?}; errors {error, code}: 409 busy | bad_state | price_changed,
 * 502 courier_error (order left in processing with process_error; Retry resumes; for
 * send_back / rebook: courier booking not cancelled, order stays claimed, same opKey resumes),
 * 403 when manualCancelConfirmed comes from a non-superadmin.
 */

import {
  corsHeaders,
  handlePreflight,
  HttpError,
  json,
  parseAllowedOrigins,
  profileAdminCheck,
  requireAdmin,
  serviceClient,
  supabaseVerifier,
  type VerifyJwt,
} from "../_shared/http.ts";
import {
  DbError,
  isManualCourier,
  logEvent,
  type ManualCourier,
  type ManualStage,
  type OrdersDb,
  type OrderRow,
  type ProcessOutcome,
  runCancel,
  runChooseManual,
  runChooseShipper,
  runConfirmStock,
  runCourierOptions,
  runManualAdvance,
  runManualProcess,
  runPackageGuess,
  runProcess,
  runRebook,
  runRetry,
  resumesChoice,
  runSendBack,
  type ShipDeps,
  shiprocketFromEnv,
  supabaseOrdersDb,
} from "../_shared/process.ts";
import { validatePackage } from "../_shared/courierOptions.ts";
import {
  isoTimestamp,
  mapOpenReturn,
  mapReceiveItems,
  optionalText,
  PHOTO_VIEW_TTL_SECONDS,
  photoExtFor,
  requiredText,
  type ReturnsStorage,
  supabaseReturnsStorage,
  UUID_RE,
} from "../_shared/returns.ts";
import type { ShiprocketClient } from "../_shared/shiprocket.ts";

export type Deps = {
  db: OrdersDb;
  shiprocket: ShiprocketClient;
  shopEmail: string;
  verifyJwt: VerifyJwt;
  isAdmin: (userId: string) => Promise<boolean>;
  isSuperadmin: (userId: string) => Promise<boolean>;
  storage: ReturnsStorage;
  /** anon/publishable keys: a bearer equal to one of these is "not signed in". */
  publicKeys: string[];
  allowedOrigins: string[];
  now?: () => Date;
  /** REBOOK_API_CANCEL === "on": cancel-by-AWB API allowed; otherwise a superadmin confirms a dashboard cancel. */
  rebookApiCancel?: boolean;
};

class BadRequest extends HttpError {
  constructor(message: string) {
    super(400, message);
  }
}

class NotFound extends Error {}

function uuidField(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  if (typeof v !== "string" || !UUID_RE.test(v)) throw new BadRequest(`${key} must be a uuid`);
  return v;
}

function boolField(body: Record<string, unknown>, key: string, optional = false): boolean {
  const v = body[key];
  if (optional && v === undefined) return false;
  if (typeof v !== "boolean") throw new BadRequest(`${key} must be true or false`);
  return v;
}

const FARE_MAX = 100000;

/** null or absent = none; otherwise a rupee amount from 0 to FARE_MAX. */
function fareField(body: Record<string, unknown>): number | null {
  const v = body.fare;
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > FARE_MAX) {
    throw new BadRequest(`fare must be from 0 to ${FARE_MAX}`);
  }
  return v;
}

function packageField(raw: unknown) {
  try {
    return validatePackage(raw);
  } catch (err) {
    if (err instanceof RangeError) throw new BadRequest(err.message);
    throw err;
  }
}

/** Stock confirmed on a Shiprocket order, no shipper chosen yet (a manual order has its courier). */
function awaitingShipper(order: OrderRow): boolean {
  return order.status === "processed" && order.courier === null;
}

const MANUAL_COURIERS: readonly ManualCourier[] = ["porter", "self"];
const CANCEL_REQUESTERS = ["shop", "customer"] as const;
const CANCEL_REFUND_CHOICES = ["original", "store_credit"] as const;
/** The parcel has left the shop (pickup: collected). Same list as orderHelpers.js SHIPPED_STATUSES. */
const SHIPPED_STATUSES: readonly string[] = ["shipped", "out_for_delivery", "delivered", "rto", "rto_received"];
const MANUAL_STAGES: readonly ManualStage[] = ["packed", "shipped", "out_for_delivery"];

function enumField<T extends string>(body: Record<string, unknown>, key: string, allowed: readonly T[]): T {
  const v = body[key];
  if (!allowed.includes(v as T)) throw new BadRequest(`${key} must be one of ${allowed.join(", ")}`);
  return v as T;
}

function textField(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  if (typeof v !== "string" || !v.trim()) throw new BadRequest(`${key} is required`);
  return v.trim();
}

// Same rules as online_order_set_manual_tracking. Checked here too, so a bad value fails before
// Process or Picked up runs rather than after.
const TRACKING_TEXT_MAX = 40;
const CARRIER_RE = /^[A-Za-z0-9][A-Za-z0-9 .&'()\/-]*$/;
const TRACKING_NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9 \/-]*$/;

type ManualTracking = { carrier: string | null; trackingNumber: string | null };

function trackingText(body: Record<string, unknown>, key: string, re: RegExp, allowed: string): string | null {
  const v = optionalText(body[key], key);
  if (v !== null && (v.length > TRACKING_TEXT_MAX || !re.test(v))) {
    throw new BadRequest(`${key} must be up to ${TRACKING_TEXT_MAX} ${allowed}`);
  }
  return v;
}

/** null when the body names neither field: nothing to change. */
function manualTracking(body: Record<string, unknown>): ManualTracking | null {
  if (body.carrier === undefined && body.trackingNumber === undefined) return null;
  return {
    carrier: trackingText(body, "carrier", CARRIER_RE, "letters, digits, spaces or . & ' ( ) / -"),
    trackingNumber: trackingText(body, "trackingNumber", TRACKING_NUMBER_RE, "letters, digits, spaces, / or -"),
  };
}

export async function handler(req: Request, deps: Deps): Promise<Response> {
  const preflight = handlePreflight(req, deps.allowedOrigins);
  if (preflight) return preflight;
  const cors = corsHeaders(req, deps.allowedOrigins);
  const fail = (status: number, code: string, error: string) => json(status, { error, code }, cors);
  if (req.method !== "POST") return fail(405, "method_not_allowed", "POST only");

  try {
    const user = await requireAdmin(req, deps.verifyJwt, deps.isAdmin, deps.publicKeys);
    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
      body = parsed as Record<string, unknown>;
    } catch {
      throw new BadRequest("body must be a JSON object");
    }

    const ship: ShipDeps = { db: deps.db, shiprocket: deps.shiprocket, shopEmail: deps.shopEmail };
    const action = body.action;
    const orderBody = async (orderId: string, extra: Record<string, unknown> = {}) =>
      json(200, { ok: true, order: await deps.db.getOrderWithReturns(orderId), ...extra }, cors);
    // The end of a booking run, the same whether Process, Choose shipper or Retry started it.
    const processResponse = async (orderId: string, r: ProcessOutcome) => {
      if (r.kind === "busy") return fail(409, "busy", "another staff action holds this order");
      if (r.kind === "bad_state") return fail(409, "bad_state", `order is ${r.status}`);
      if (r.kind === "courier_error") return fail(502, "courier_error", r.message);
      if (r.kind === "cancelled") return await orderBody(orderId, { refundId: r.refundId });
      return await orderBody(orderId, { billId: r.billId, ...(r.refundId ? { refundId: r.refundId } : {}) });
    };
    // Empty clears: the carrier back to the default name, the number to none.
    const setTracking = (orderId: string, t: ManualTracking) =>
      deps.db.rpc("online_order_set_manual_tracking", {
        p_order_id: orderId,
        p_actor: user.id,
        p_carrier: t.carrier,
        p_tracking_number: t.trackingNumber,
      });

    const orderIdOfReturn = async (returnId: string) => {
      const id = await deps.db.getReturnOrderId(returnId);
      if (!id) throw new NotFound("return not found");
      return id;
    };

    switch (action) {
      case "set_availability": {
        const orderId = uuidField(body, "orderId");
        const itemId = uuidField(body, "itemId");
        const qty = body.availableQty;
        if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 0) {
          throw new BadRequest("availableQty must be a non-negative integer");
        }
        await deps.db.rpc("online_order_set_availability", {
          p_order_id: orderId,
          p_item_id: itemId,
          p_available_qty: qty,
          p_actor: user.id,
        });
        return await orderBody(orderId);
      }

      case "process": {
        const orderId = uuidField(body, "orderId");
        // The DB claim refuses pickup too; this gives staff a clearer reason than "order is paid".
        if ((await deps.db.getOrder(orderId))?.fulfilment === "pickup") {
          return fail(409, "bad_state", "store pickup orders are not shipped: use Ready for pickup");
        }
        return await processResponse(orderId, await runProcess(ship, orderId, user.id, textField(body, "opKey")));
      }

      case "confirm_stock": {
        // One transaction in Postgres, so no op key: a repeat returns the stored result. A wrong
        // status (or a pickup order) is a business-rule raise → 409 bad_state.
        const orderId = uuidField(body, "orderId");
        const r = await runConfirmStock(ship, orderId, user.id);
        return await orderBody(orderId, {
          ...(r.refundId ? { refundId: r.refundId } : {}),
          ...(r.problem ? { problem: r.problem } : {}),
        });
      }

      // Same guard for both: package_guess is the database-only part Choose shipper shows while prices load.
      case "package_guess":
      case "courier_options": {
        const orderId = uuidField(body, "orderId");
        const pkg = action === "package_guess" || body.package === undefined || body.package === null
          ? null
          : packageField(body.package);
        const order = await deps.db.getOrder(orderId);
        if (!order) throw new NotFound("order not found");
        if (!awaitingShipper(order)) {
          return fail(409, "bad_state", `order is ${order.status}; courier options need a processed order with no courier chosen`);
        }
        const result = action === "package_guess"
          ? await runPackageGuess(ship, orderId)
          : await runCourierOptions(ship, orderId, pkg, deps.now ?? (() => new Date()));
        return json(200, { ok: true, ...result }, cors);
      }

      case "choose_shipper": {
        const orderId = uuidField(body, "orderId");
        const opKey = textField(body, "opKey");
        const pkg = packageField(body.package);
        const courierId = body.courierId;
        if (typeof courierId !== "number" || !Number.isInteger(courierId) || courierId <= 0) {
          throw new BadRequest("courierId must be a positive integer");
        }
        const rate = body.rate;
        if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
          throw new BadRequest("rate must be a number above 0");
        }
        const order = await deps.db.getOrder(orderId);
        if (!order) throw new NotFound("order not found");
        // The runner does not check status. The same op key already holding the order is a resume
        // after a lost response: the runner skips saving the choice and books again.
        if (!resumesChoice(order, opKey) && !awaitingShipper(order)) {
          return fail(409, "bad_state", `order is ${order.status}; choosing a shipper needs a processed order with no courier chosen`);
        }
        const r = await runChooseShipper(ship, orderId, user.id, opKey, { pkg, courierId, rate });
        if (r.kind === "price_changed") {
          return json(409, { error: "the courier price changed; choose again", code: "price_changed", options: r.options }, cors);
        }
        return await processResponse(orderId, r);
      }

      case "choose_manual": {
        const orderId = uuidField(body, "orderId");
        const courier = enumField(body, "courier", MANUAL_COURIERS);
        const fare = fareField(body);
        const tracking = manualTracking(body);
        const r = await runChooseManual(ship, orderId, user.id, courier, fare);
        if (tracking && (tracking.carrier || tracking.trackingNumber)) await setTracking(orderId, tracking);
        return await orderBody(orderId, r.problem ? { problem: r.problem } : {});
      }

      case "manual_process": {
        // One transaction in Postgres (the delivery is arranged outside our system), so no op key:
        // a repeat returns the stored result.
        const orderId = uuidField(body, "orderId");
        const courier = enumField(body, "courier", MANUAL_COURIERS);
        const tracking = manualTracking(body);
        const r = await runManualProcess(ship, orderId, user.id, courier);
        // An order cancelled for want of stock has nothing to track.
        if (tracking && (tracking.carrier || tracking.trackingNumber) && r.status !== "cancelled") {
          await setTracking(orderId, tracking);
        }
        return await orderBody(orderId, r.refundId ? { refundId: r.refundId } : {});
      }

      case "manual_advance": {
        const orderId = uuidField(body, "orderId");
        const target = enumField(body, "target", MANUAL_STAGES);
        const tracking = manualTracking(body);
        // Before the advance: crossing into shipped queues the email that shows the number.
        if (tracking) await setTracking(orderId, tracking);
        const r = await runManualAdvance(ship, orderId, user.id, target);
        return await orderBody(orderId, r.billId ? { billId: r.billId } : {});
      }

      case "manual_tracking": {
        const orderId = uuidField(body, "orderId");
        const tracking = manualTracking(body);
        if (!tracking) throw new BadRequest("carrier or trackingNumber is required");
        await setTracking(orderId, tracking);
        return await orderBody(orderId);
      }

      case "mark_ready": {
        // One transaction in Postgres (no courier call), so no op key: a repeat returns the stored result.
        const orderId = uuidField(body, "orderId");
        const r = await deps.db.rpc<{ status: string; bill_id: number | null; refund_id: string | null }>(
          "online_order_mark_ready",
          { p_order_id: orderId, p_actor: user.id },
        );
        return await orderBody(orderId, {
          ...(r.bill_id ? { billId: r.bill_id } : {}),
          ...(r.refund_id ? { refundId: r.refund_id } : {}),
        });
      }

      case "mark_collected": {
        const orderId = uuidField(body, "orderId");
        await deps.db.rpc("online_order_mark_collected", { p_order_id: orderId, p_actor: user.id });
        return await orderBody(orderId);
      }

      case "cancel": {
        const orderId = uuidField(body, "orderId");
        const opKey = textField(body, "opKey");
        const reason = textField(body, "reason");
        const requestedBy = enumField(body, "requestedBy", CANCEL_REQUESTERS);
        const refundChoice = body.refundChoice === undefined
          ? "original"
          : enumField(body, "refundChoice", CANCEL_REFUND_CHOICES);
        if (refundChoice === "store_credit") {
          // Owner rule 2026-12-12: store credit only when the customer asked, before the order ships.
          if (requestedBy !== "customer") {
            return fail(400, "credit_needs_customer", "store credit is only for a cancel the customer asked for");
          }
          const current = await deps.db.getOrder(orderId);
          if (current && SHIPPED_STATUSES.includes(current.status)) {
            return fail(409, "already_shipped", `store credit is only offered before the order ships (order is ${current.status})`);
          }
        }
        const r = await runCancel(ship, orderId, user.id, opKey, reason, { requestedBy, refundChoice });
        if (r.kind === "busy") return fail(409, "busy", "another staff action holds this order");
        // Already cancelled (e.g. by a rebook that refunded everything): nothing to do.
        if (r.kind === "bad_state" && r.status === "cancelled") return await orderBody(orderId);
        if (r.kind === "bad_state") return fail(409, "bad_state", `order is ${r.status}`);
        return await orderBody(orderId, { refundId: r.refundId });
      }

      case "send_back":
      case "rebook": {
        const orderId = uuidField(body, "orderId");
        const opKey = textField(body, "opKey");
        const rebook = action === "rebook"
          ? { parcelLost: boolField(body, "parcelLost"), note: textField(body, "note") }
          : null;
        const manual = boolField(body, "manualCancelConfirmed", true);
        if (manual && !(await deps.isSuperadmin(user.id))) {
          throw new HttpError(403, "superadmin access required to confirm a manual courier cancel");
        }
        const apiCancel = deps.rebookApiCancel ?? false;
        const r = rebook
          ? await runRebook(ship, orderId, user.id, opKey, rebook.parcelLost, rebook.note, manual, apiCancel)
          : await runSendBack(ship, orderId, user.id, opKey, manual, apiCancel);
        if (r.kind === "busy") return fail(409, "busy", "another staff action holds this order");
        if (r.kind === "bad_state") return fail(409, "bad_state", `order is ${r.status}`);
        if (r.kind === "cancel_failed") return fail(502, "courier_error", r.problem);
        return await orderBody(orderId, r.refundId ? { refundId: r.refundId } : {});
      }

      case "release_op": {
        // Refusals (booking already cancelled, live lease held by another key) raise → 409 bad_state.
        const orderId = uuidField(body, "orderId");
        await deps.db.rpc("online_order_release_op", {
          p_order_id: orderId,
          p_actor: user.id,
          p_op_key: textField(body, "opKey"),
        });
        return await orderBody(orderId);
      }

      case "retry": {
        const orderId = uuidField(body, "orderId");
        const r = await runRetry(ship, orderId, user.id, deps.now ?? (() => new Date()));
        if (r.kind === "not_found") return fail(404, "not_found", "order not found");
        if (r.kind === "ok") return await orderBody(orderId);
        return await processResponse(orderId, r);
      }

      case "rto_received": {
        const orderId = uuidField(body, "orderId");
        const refundId = await deps.db.rpc<string | null>("online_order_rto_received", {
          p_order_id: orderId,
          p_actor: user.id,
        });
        return await orderBody(orderId, { refundId });
      }

      case "rto_check": {
        const orderId = uuidField(body, "orderId");
        const refundId = await deps.db.rpc<string | null>("online_order_rto_check", {
          p_order_id: orderId,
          p_actor: user.id,
          p_items: mapReceiveItems(body.items),
          p_note: optionalText(body.note, "note"),
        });
        return await orderBody(orderId, { refundId });
      }

      case "mark_delivered": {
        const orderId = uuidField(body, "orderId");
        // No courier webhook ever delivers a manual order, so any admin closes it. For Shiprocket
        // orders a manual delivery overrides tracking: superadmin only, reason required.
        const order = await deps.db.getOrder(orderId);
        const manual = isManualCourier(order?.courier);
        if (!manual && !(await deps.isSuperadmin(user.id))) {
          throw new HttpError(403, "superadmin access required");
        }
        // Read before the advance below: a bad body must not leave the order billed and emailed.
        const deliveredAt = isoTimestamp(body.deliveredAt, "deliveredAt");
        const reason = manual ? optionalText(body.reason, "reason") : textField(body, "reason");
        // Delivered completes the stages before it: the bill and shipped email still happen, once.
        if (manual && (order?.status === "processed" || order?.status === "packed")) {
          await runManualAdvance(ship, orderId, user.id, "shipped");
        }
        await deps.db.rpc("online_order_mark_delivered", {
          p_order_id: orderId,
          p_actor: user.id,
          p_delivered_at: deliveredAt,
          p_reason: reason,
        });
        return await orderBody(orderId);
      }

      case "return_open": {
        const orderId = uuidField(body, "orderId");
        const args = mapOpenReturn(
          body,
          orderId,
          user.id,
          await deps.isSuperadmin(user.id),
        );
        const returnId = await deps.db.rpc<string>("online_return_open", args);
        return await orderBody(orderId, { returnId });
      }

      case "return_photo_url": {
        // Only returnId and contentType are read: the path is always built by the DB.
        const returnId = uuidField(body, "returnId");
        const ext = photoExtFor(body.contentType);
        const path = await deps.db.rpc<string>("online_return_photo_path", {
          p_return_id: returnId,
          p_ext: ext,
        });
        const { uploadUrl, token } = await deps.storage.createUploadUrl(path);
        return json(200, { ok: true, uploadUrl, path, token }, cors);
      }

      case "return_photo_add": {
        const returnId = uuidField(body, "returnId");
        const path = textField(body, "path");
        const orderId = await orderIdOfReturn(returnId);
        const photoId = await deps.db.rpc<string>("online_return_add_photo", {
          p_return_id: returnId,
          p_path: path,
          p_actor: user.id,
        });
        return await orderBody(orderId, { photoId });
      }

      case "return_photo_view": {
        const path = await deps.db.getReturnPhotoPath(
          uuidField(body, "photoId"),
        );
        if (!path) return fail(404, "not_found", "photo not found");
        const url = await deps.storage.createViewUrl(path, PHOTO_VIEW_TTL_SECONDS);
        if (!url) return fail(404, "not_found", "photo file not found");
        return json(200, { ok: true, url }, cors);
      }

      case "packed_photo_url": {
        // Only orderId and contentType are read: the path is always built by the DB.
        const path = await deps.db.rpc<string>("online_packed_photo_path", {
          p_order_id: uuidField(body, "orderId"),
          p_ext: photoExtFor(body.contentType),
        });
        const { uploadUrl, token } = await deps.storage.createUploadUrl(path);
        return json(200, { ok: true, uploadUrl, path, token }, cors);
      }

      case "packed_photo_add": {
        const photoId = await deps.db.rpc<string>("online_packed_photo_add", {
          p_order_id: uuidField(body, "orderId"),
          p_path: textField(body, "path"),
          p_actor: user.id,
        });
        return json(200, { ok: true, photoId }, cors);
      }

      case "packed_photo_view": {
        const path = await deps.db.getPackedPhotoPath(uuidField(body, "photoId"));
        if (!path) return fail(404, "not_found", "photo not found");
        const url = await deps.storage.createViewUrl(path, PHOTO_VIEW_TTL_SECONDS);
        if (!url) return fail(404, "not_found", "photo file not found");
        return json(200, { ok: true, url }, cors);
      }

      case "packed_photo_remove": {
        const photoId = uuidField(body, "photoId");
        const path = await deps.db.rpc<string | null>("online_packed_photo_remove", { p_photo_id: photoId });
        if (!path) return fail(404, "not_found", "photo not found");
        // The row is gone, so no customer gets a new link; a leftover file is unreachable clutter.
        try {
          await deps.storage.removeObject(path);
        } catch (err) {
          logEvent("warn", "packed_photo_file_not_removed", {
            photoId,
            path,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return json(200, { ok: true }, cors);
      }

      case "return_preview": {
        const preview = await deps.db.rpc<Record<string, unknown>>(
          "online_return_preview",
          {
            p_return_id: uuidField(body, "returnId"),
            p_items: mapReceiveItems(body.items),
          },
        );
        return json(200, { ok: true, preview }, cors);
      }

      case "return_receive": {
        const returnId = uuidField(body, "returnId");
        const items = mapReceiveItems(body.items);
        const orderId = await orderIdOfReturn(returnId);
        const r = await deps.db.rpc<
          { status: string; refund_id: string | null; refund: unknown }
        >(
          "online_return_receive",
          {
            p_return_id: returnId,
            p_actor: user.id,
            p_items: items,
            p_note: optionalText(body.note, "note"),
          },
        );
        return await orderBody(orderId, {
          status: r.status,
          refund: r.refund,
          ...(r.refund_id ? { refundId: r.refund_id } : {}),
        });
      }

      case "return_cancel": {
        const returnId = uuidField(body, "returnId");
        const note = requiredText(body.note, "note");
        const orderId = await orderIdOfReturn(returnId);
        await deps.db.rpc("online_return_cancel", {
          p_return_id: returnId,
          p_actor: user.id,
          p_note: note,
        });
        return await orderBody(orderId);
      }

      case "set_live": {
        if (typeof body.live !== "boolean") throw new BadRequest("live must be true or false");
        if (!(await deps.isSuperadmin(user.id))) throw new HttpError(403, "superadmin access required");
        const r = await deps.db.rpc<{ checkout_live: boolean }>("online_set_checkout_live", {
          p_live: body.live,
          p_actor: user.id,
        });
        logEvent("info", "checkout_live_set", { actor: user.id, live: r.checkout_live });
        return json(200, { ok: true, order: null, live: r.checkout_live }, cors);
      }

      default:
        throw new BadRequest("unknown action");
    }
  } catch (err) {
    if (err instanceof NotFound) return fail(404, "not_found", err.message);
    if (err instanceof HttpError) {
      const code = err.status === 400 ? "invalid_request" : err.status === 401 ? "unauthorized" : "forbidden";
      return fail(err.status, code, err.message);
    }
    if (err instanceof DbError && err.isRaised) return fail(409, "bad_state", err.message);
    // Only the photo adds insert a client-supplied unique value: a replayed path.
    if (
      err instanceof DbError && err.isUniqueViolation &&
      (err.fn === "online_return_add_photo" || err.fn === "online_packed_photo_add")
    ) {
      return fail(409, "bad_state", "photo already recorded");
    }
    logEvent("error", "admin_order_action_failed", { error: err instanceof Error ? err.message : String(err) });
    return fail(500, "internal", "internal error");
  }
}

if (import.meta.main) {
  const client = serviceClient();
  const isSuperadmin = async (userId: string) => {
    const { data, error } = await client.from("profiles").select("role, is_active").eq("id", userId).maybeSingle();
    if (error) throw new Error(`profiles lookup failed: ${error.message}`);
    return !!data && data.role === "superadmin" && data.is_active !== false;
  };
  const deps: Deps = {
    db: supabaseOrdersDb(client),
    shiprocket: shiprocketFromEnv(client),
    shopEmail: Deno.env.get("GMAIL_USER") ?? "",
    verifyJwt: supabaseVerifier(client),
    isAdmin: profileAdminCheck(client),
    isSuperadmin,
    storage: supabaseReturnsStorage(client),
    publicKeys: [Deno.env.get("SUPABASE_ANON_KEY"), Deno.env.get("SUPABASE_PUBLISHABLE_KEY")]
      .filter((k): k is string => !!k),
    allowedOrigins: parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGIN")),
    rebookApiCancel: Deno.env.get("REBOOK_API_CANCEL") === "on",
  };
  Deno.serve((req) => handler(req, deps));
}
