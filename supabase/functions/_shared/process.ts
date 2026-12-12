/**
 * Shiprocket side of an online order: create on payment, Confirm stock (paid → processed),
 * courier options, Choose shipper (processed → packed: the booking run below, called Process),
 * Cancel, Retry, Send back (stalled Choose → processed) and Rebook (packed/shipped → paid or cancelled).
 * Plan: Tasks 7–8, R3 (claim + checkpoints), R14, R15, R17, R19; ship decision
 * (docs/superpowers/specs/2026-12-01-ship-decision-design.md).
 *
 * Postgres owns every state change; this module only sequences external calls and
 * records each success with online_order_checkpoint right after it happens, so a
 * failed Process resumes from the first step whose checkpoint is missing and never
 * repeats a Shiprocket call that already succeeded.
 *
 * Process order (Shiprocket notes §6): [create] → [update with the measured package] →
 * re-check the chosen courier's price → assign AWB → pickup → manifest → label →
 * online_order_mark_packed. A failure before the AWB returns the order to 'processed' so the
 * owner chooses again; after the AWB it stays 'processing' for Retry (never a second AWB).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { dbTokenStore } from "./context.ts";
import {
  type AwbResult,
  type CourierOption,
  createShiprocket,
  type PackageInput,
  type ShiprocketClient,
  type SrOrderInput,
} from "./shiprocket.ts";
import { chargeableWeightKg, parcelPackage, parcelWeightKg } from "./shipping.ts";
import {
  chargeableKg,
  markLate,
  phoneLooksValid,
  porterEligible,
  priceDrifted,
  recommendOption,
  type RiskFlag,
  type ShipperOption,
  validatePackage,
} from "./courierOptions.ts";

const DEFAULT_STATE = "Uttar Pradesh";
/** Error text stored on the order (sr_last_error, process_error) is capped. */
const ERROR_TEXT_MAX = 500;

// ---------- logging ----------

export function logEvent(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown>): void {
  const line = JSON.stringify({ level, event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.slice(0, ERROR_TEXT_MAX);
}

// ---------- DB port ----------

export type ProcessPlanItem = {
  item_id: string;
  units: number;
  paid_value: number;
  name?: string;
  size?: string | null;
  color?: string | null;
};

export type ProcessPlan = {
  shippable_items: ProcessPlanItem[];
  all_unavailable: boolean;
  refund_id: string | null;
};

export type ManualCourier = "porter" | "self";

/** The stages staff set by hand on a manual order, after Process and before Delivered. */
export type ManualStage = "packed" | "shipped" | "out_for_delivery";

/** Delivered by Porter or the shop: no Shiprocket shipment, no courier webhook. */
export function isManualCourier(courier: string | null | undefined): courier is ManualCourier {
  return courier === "porter" || courier === "self";
}

/** The orders columns this module reads (the row has more). */
export type OrderRow = {
  id: string;
  order_ref: string;
  status: string;
  fulfilment: "ship" | "pickup";
  /** null = the default Shiprocket flow; "porter" or "self" once processed by hand. */
  courier: "shiprocket" | ManualCourier | null;
  manual_tracking_url: string | null;
  /** Typed by staff on a manual delivery (India Post, DTDC...); never a Shiprocket AWB. */
  manual_tracking_number: string | null;
  contact_name: string;
  contact_phone: string;
  contact_email: string | null;
  address: Record<string, unknown> | null;
  created_at: string;
  paid_at: string | null;
  /** Shipping the shopper paid; refunded only when the whole order is. */
  shipping: number | string;
  quoted_courier_id: number | null;
  /** India date (YYYY-MM-DD) promised at checkout as the latest delivery; null = no promise. */
  promised_by: string | null;
  /** Chosen at checkout; express orders are booked on the fastest good-rated air courier. */
  shipping_speed: "standard" | "express";
  /** Measured package saved by Choose shipper (null until then). */
  package_weight_kg: number | string | null;
  package_length_cm: number | null;
  package_breadth_cm: number | null;
  package_height_cm: number | null;
  /** Shiprocket courier_company_id and the price the owner chose; cleared by Send back and Rebook. */
  chosen_courier_id: number | null;
  chosen_rate: number | string | null;
  porter_fare: number | string | null;
  /** Set just before the AWB request; from then on a failure never returns the order to 'processed'. */
  awb_attempted_at: string | null;
  sr_order_id: string | null;
  sr_shipment_id: string | null;
  sr_updated_at: string | null;
  awb: string | null;
  courier_id: number | null;
  courier_name: string | null;
  pickup_requested_at: string | null;
  manifest_url: string | null;
  label_url: string | null;
  bill_id: number | null;
  op_key: string | null;
  op_action: string | null;
  op_lease_until: string | null;
  process_error: string | null;
  sr_attempt: number;
  /** Only present on getOrderWithReturns. */
  returns?: Record<string, unknown>[];
  [column: string]: unknown;
};

export type OrderItemRow = {
  id: string;
  line_no: number;
  productid: string;
  product_name: string;
  size: string | null;
  color: string | null;
  category_id: string | null;
  category_name: string | null;
  qty: number;
  unit_price: number | string;
  paid_value: number | string;
  stock_taken: number;
  refunded_qty: number;
};

export class DbError extends Error {
  constructor(readonly fn: string, readonly code: string | null, message: string) {
    super(`${fn}: ${message}`);
    this.name = "DbError";
  }
  /** A `raise exception` inside our plpgsql functions (business rule refused). */
  get isRaised(): boolean {
    return this.code === "P0001";
  }
  get isUniqueViolation(): boolean {
    return this.code === "23505";
  }
}

const byKey = (key: string) => (a: Record<string, unknown>, b: Record<string, unknown>) =>
  String(a[key] ?? "").localeCompare(String(b[key] ?? ""));

/** Deterministic order for the embedded returns (PostgREST orders embeds by alias, so sort here). */
export function sortReturns(order: OrderRow): OrderRow {
  if (!order.returns) return order;
  const list = (v: unknown) => (Array.isArray(v) ? v as Record<string, unknown>[] : []);
  return {
    ...order,
    returns: [...order.returns].sort(byKey("opened_at")).map((r) => ({
      ...r,
      items: [...list(r.items)].sort(byKey("item_id")),
      photos: [...list(r.photos)].sort(byKey("uploaded_at")),
    })),
  };
}

export type OrdersDb = {
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T>;
  getOrder(id: string): Promise<OrderRow | null>;
  /** getOrder plus the order's returns (items, photo ids): only for staff responses, never internal reads. */
  getOrderWithReturns(id: string): Promise<OrderRow | null>;
  getPackedPhotoPath(photoId: string): Promise<string | null>;
  /** Stored storage path of a return photo; staff view it through a signed URL only. */
  getReturnPhotoPath(photoId: string): Promise<string | null>;
  getReturnOrderId(returnId: string): Promise<string | null>;
  getItems(orderId: string): Promise<OrderItemRow[]>;
  /** Another order by the same phone or email (case-insensitive) is at rto / rto_received. */
  hasEarlierRto(orderId: string): Promise<boolean>;
};

const RTO_STATUSES = ["rto", "rto_received"];

/** ilike pattern matching `s` literally (email local parts may hold `_`). */
function likeLiteral(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function supabaseOrdersDb(client: SupabaseClient): OrdersDb {
  return {
    async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
      const { data, error } = await client.rpc(fn, args);
      if (error) throw new DbError(fn, error.code ?? null, error.message);
      return data as T;
    },
    async getOrder(id) {
      const { data, error } = await client.from("orders").select("*").eq("id", id).maybeSingle();
      if (error) throw new DbError("orders", error.code ?? null, error.message);
      return (data ?? null) as OrderRow | null;
    },
    async getOrderWithReturns(id) {
      const { data, error } = await client.from("orders")
        .select("*, returns:order_returns(*, items:order_return_items(*), photos:order_return_photos(id, uploaded_at))")
        .eq("id", id).maybeSingle();
      if (error) throw new DbError("orders", error.code ?? null, error.message);
      return data ? sortReturns(data as OrderRow) : null;
    },
    async getReturnPhotoPath(photoId) {
      const { data, error } = await client.from("order_return_photos").select("path").eq("id", photoId).maybeSingle();
      if (error) throw new DbError("order_return_photos", error.code ?? null, error.message);
      return (data?.path as string | undefined) ?? null;
    },
    async getPackedPhotoPath(photoId) {
      const { data, error } = await client.from("order_packed_photos").select("path").eq("id", photoId).maybeSingle();
      if (error) throw new DbError("order_packed_photos", error.code ?? null, error.message);
      return (data?.path as string | undefined) ?? null;
    },
    async getReturnOrderId(returnId) {
      const { data, error } = await client.from("order_returns").select("order_id").eq("id", returnId).maybeSingle();
      if (error) throw new DbError("order_returns", error.code ?? null, error.message);
      return (data?.order_id as string | undefined) ?? null;
    },
    async getItems(orderId) {
      const { data, error } = await client.from("order_items").select("*").eq("order_id", orderId).order("line_no");
      if (error) throw new DbError("order_items", error.code ?? null, error.message);
      return (data ?? []) as OrderItemRow[];
    },
    async hasEarlierRto(orderId) {
      const { data: o, error } = await client.from("orders").select(
        "contact_phone, contact_email",
      )
        .eq("id", orderId).maybeSingle();
      if (error) throw new DbError("orders", error.code ?? null, error.message);
      if (!o) throw new Error(`order ${orderId} not found`);
      // Two plain filters rather than one or() string, so customer text never enters filter syntax.
      const earlier = () =>
        client.from("orders").select("id").in("status", RTO_STATUSES).neq(
          "id",
          orderId,
        );
      const found = async (q: ReturnType<typeof earlier>) => {
        const { data, error } = await q.limit(1);
        if (error) {
          throw new DbError("orders", error.code ?? null, error.message);
        }
        return (data ?? []).length > 0;
      };
      if (await found(earlier().eq("contact_phone", o.contact_phone))) {
        return true;
      }
      const email = String(o.contact_email ?? "").trim();
      return email !== "" &&
        await found(earlier().ilike("contact_email", likeLiteral(email)));
    },
  };
}

/** Real client from SHIPROCKET_API_EMAIL / SHIPROCKET_API_PASSWORD; missing secrets fail at first call. */
export function shiprocketFromEnv(client: SupabaseClient): ShiprocketClient {
  return createShiprocket({
    email: Deno.env.get("SHIPROCKET_API_EMAIL") ?? "",
    password: Deno.env.get("SHIPROCKET_API_PASSWORD") ?? "",
    fetch: (input, init) => fetch(input, init),
    tokenStore: dbTokenStore(client),
  });
}

// ---------- Shiprocket order payload ----------

/** A Shiprocket call failed; `step` is the checkpoint it would have written. */
export class CourierError extends Error {
  constructor(readonly step: string, message: string) {
    super(`${step}: ${message}`);
    this.name = "CourierError";
  }
}

async function ext<T>(step: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    throw new CourierError(step, errorText(err));
  }
}

/**
 * Never let Shiprocket pick its default courier. The owner's choice (Choose shipper,
 * owner 2026-12-01: any price, a warning only) and no other; a refusal stops so the
 * owner chooses again.
 * Legacy in-flight orders (claimed before Choose shipper existed, no choice saved) keep
 * the owner rule of 2026-10-30: the quoted courier only; no quote (weight-slab fallback
 * or free shipping): Shiprocket's rate now (selectCourier: the median good-rated courier since
 * 2026-12-05, air swap since 2026-12-06), and only within the shipping the shopper paid. Free shipping has no cap: the
 * ₹5,000 threshold is meant to cover it.
 */
async function assignAwb(
  sr: ShiprocketClient,
  shipmentId: number,
  o: OrderRow,
  lines: SrLine[],
): Promise<AwbResult> {
  if (o.chosen_courier_id !== null) {
    try {
      return await sr.assignAwb(shipmentId, o.chosen_courier_id);
    } catch (err) {
      throw new Error(
        `chosen courier ${o.chosen_courier_id} not booked (${errorText(err)}); no other courier is tried`,
      );
    }
  }
  if (o.quoted_courier_id !== null) {
    try {
      return await sr.assignAwb(shipmentId, o.quoted_courier_id);
    } catch (err) {
      throw new Error(`quoted courier ${o.quoted_courier_id} not booked (${errorText(err)}); no other courier is tried`);
    }
  }
  const pincode = deliveryPincode(o);
  const quote = await sr.rate({
    deliveryPincode: pincode,
    weightKg: chargeableWeightKg(lineCategories(lines)),
    declaredValue: declaredValue(lines),
  });
  if (!quote) {
    throw new Error(
      `no courier rate for pincode ${pincode}; not booking a courier`,
    );
  }
  const paid = Number(o.shipping);
  if (paid > 0 && quote.rate > paid) {
    throw new Error(
      `rated courier ${quote.courierName} (${quote.courierId}) costs ₹${quote.rate}, more than the ₹${paid} shipping paid; not booked`,
    );
  }
  logEvent("info", "awb_rate_courier", {
    order_ref: o.order_ref,
    courier_id: quote.courierId,
    rate: quote.rate,
    shipping_paid: paid,
  });
  return await sr.assignAwb(shipmentId, quote.courierId);
}

type SrLine = { item: OrderItemRow; units: number; value: number };

function round2(x: number): number {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

/** Units that took stock and weren't refunded (stock-race units never shipped). */
export function createLines(items: OrderItemRow[]): SrLine[] {
  return items
    .map((item) => {
      const units = Math.max(0, Math.min(item.stock_taken, item.qty - item.refunded_qty));
      return { item, units, value: (Number(item.paid_value) * units) / item.qty };
    })
    .filter((l) => l.units > 0);
}

/** The plan's shippable units, valued at what they paid net of refunds. */
export function shippableLines(items: OrderItemRow[], plan: ProcessPlan): SrLine[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  return plan.shippable_items
    .filter((s) => s.units > 0)
    .map((s) => {
      const item = byId.get(s.item_id);
      if (!item) throw new Error(`process plan item ${s.item_id} is not in the order`);
      return { item, units: s.units, value: Number(s.paid_value) };
    });
}

/** True when the plan ships a different unit set than the Shiprocket order was created with. */
export function shippableDiffers(items: OrderItemRow[], plan: ProcessPlan): boolean {
  const created = new Map(createLines(items).map((l) => [l.item.id, l.units]));
  const ship = new Map(plan.shippable_items.filter((s) => s.units > 0).map((s) => [s.item_id, s.units]));
  if (created.size !== ship.size) return true;
  for (const [id, units] of ship) if (created.get(id) !== units) return true;
  return false;
}

/** Shiprocket order id: Shiprocket never reuses cancelled ids, so attempt n >= 2 gets `-n`. */
export function srOrderRef(o: OrderRow): string {
  const attempt = o.sr_attempt ?? 1;
  return attempt > 1 ? `${o.order_ref}-${attempt}` : o.order_ref;
}

/** One category per shipped unit, the input the parcel size and weight rules take. */
function lineCategories(lines: SrLine[]): (string | null)[] {
  return lines.flatMap(({ item, units }) => Array.from({ length: units }, () => item.category_name ?? item.category_id));
}

/** Today's category guess (parcelWeightKg / parcelPackage): the Choose dialog's prefill. */
export function defaultPackage(lines: SrLine[]): PackageInput {
  const categories = lineCategories(lines);
  return { weightKg: parcelWeightKg(categories), ...parcelPackage(categories) };
}

/** The package saved by Choose shipper, or null before one is saved. */
function storedPackage(o: OrderRow): PackageInput | null {
  if (
    o.package_weight_kg == null || o.package_length_cm == null ||
    o.package_breadth_cm == null ||
    o.package_height_cm == null
  ) return null;
  return {
    weightKg: Number(o.package_weight_kg),
    lengthCm: Number(o.package_length_cm),
    breadthCm: Number(o.package_breadth_cm),
    heightCm: Number(o.package_height_cm),
  };
}

function declaredValue(lines: SrLine[]): number {
  return round2(lines.reduce((s, l) => s + l.value, 0));
}

function deliveryPincode(o: OrderRow): string {
  return String((o.address ?? {}).pincode ?? "").trim();
}

export function buildSrInput(o: OrderRow, lines: SrLine[]): SrOrderInput {
  const a = (o.address ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
  // List price per unit with the promo as total_discount: a fully discounted item would
  // otherwise go as selling_price 0 / sub_total 0, which create/adhoc refuses (WEB-000006).
  const items = lines.map(({ item, units }) => ({
    name: [item.product_name, item.size, item.color].filter(Boolean).join(" / "),
    sku: [item.productid, item.size, item.color].filter(Boolean).join("-"),
    units,
    sellingPrice: Number(item.unit_price),
  }));
  const subTotal = round2(items.reduce((s, i) => s + i.sellingPrice * i.units, 0));
  const totalDiscount = round2(subTotal - lines.reduce((s, l) => s + l.value, 0));
  const shipping = Number(o.shipping);
  const pkg = storedPackage(o) ?? defaultPackage(lines);
  // Shiprocket adhoc has no landmark field; it rides on address_2 so the courier sees it.
  const landmark = str(a.landmark);
  const address2 = [str(a.line2), landmark ? `Landmark: ${landmark}` : ""].filter(Boolean).join(", ");
  return {
    orderRef: srOrderRef(o),
    orderDate: new Date(o.paid_at ?? o.created_at),
    billing: {
      name: o.contact_name,
      address: str(a.line1),
      ...(address2 ? { address2 } : {}),
      city: str(a.city),
      pincode: str(a.pincode),
      state: str(a.state) || DEFAULT_STATE,
      // Shiprocket wants the 10-digit Indian number; we store +91XXXXXXXXXX.
      phone: o.contact_phone.replace(/\D/g, "").slice(-10),
      email: o.contact_email,
    },
    items,
    subTotal,
    ...(totalDiscount > 0 ? { totalDiscount } : {}),
    ...(shipping > 0 ? { shippingCharges: shipping } : {}),
    lengthCm: pkg.lengthCm,
    breadthCm: pkg.breadthCm,
    heightCm: pkg.heightCm,
    weightKg: pkg.weightKg,
  };
}

// ---------- create (job + inline) ----------

export type ShipDeps = {
  db: OrdersDb;
  shiprocket: ShiprocketClient;
  /** R17 billing_email fallback (GMAIL_USER). */
  shopEmail: string;
};

export type EnsureResult = "exists" | "created" | "skipped";

async function mustGetOrder(db: OrdersDb, orderId: string): Promise<OrderRow> {
  const o = await db.getOrder(orderId);
  if (!o) throw new Error(`order ${orderId} not found`);
  return o;
}

/**
 * Creates the Shiprocket order once, when Process books a Shiprocket courier (orders paid
 * since migration_online_orders_sr_at_booking.sql have none until then). Skips when
 * sr_order_id is stored, when the order is a store pickup or a manual delivery, or when it is
 * no longer shippable. A Shiprocket failure is recorded as sr_create_failed and rethrown as
 * CourierError. `opKey` (Process) fences the checkpoints.
 */
export async function ensureSrOrder(deps: ShipDeps, orderId: string, opKey?: string): Promise<EnsureResult> {
  const fence = opKey ? { p_op_key: opKey } : {};
  const o = await mustGetOrder(deps.db, orderId);
  if (o.sr_order_id) return "exists";
  if (o.fulfilment === "pickup") {
    logEvent("info", "sr_create_skipped", { order_ref: o.order_ref, reason: "store pickup" });
    return "skipped";
  }
  if (isManualCourier(o.courier)) {
    logEvent("info", "sr_create_skipped", { order_ref: o.order_ref, reason: o.courier });
    return "skipped";
  }
  if (o.status !== "paid" && o.status !== "processing") {
    logEvent("info", "sr_create_skipped", { order_ref: o.order_ref, status: o.status });
    return "skipped";
  }
  const lines = createLines(await deps.db.getItems(orderId));
  if (lines.length === 0) {
    logEvent("info", "sr_create_skipped", { order_ref: o.order_ref, reason: "no units took stock" });
    return "skipped";
  }
  let ids;
  try {
    ids = await deps.shiprocket.createOrder(buildSrInput(o, lines), deps.shopEmail);
  } catch (err) {
    const error = errorText(err);
    await deps.db.rpc("online_order_checkpoint", {
      p_order_id: orderId,
      p_step: "sr_create_failed",
      p_data: { error },
      ...fence,
    });
    logEvent("warn", "sr_create_failed", { order_ref: o.order_ref, error });
    throw new CourierError("sr_create", error);
  }
  await deps.db.rpc("online_order_checkpoint", {
    p_order_id: orderId,
    p_step: "sr_create",
    p_data: { sr_order_id: String(ids.srOrderId), sr_shipment_id: String(ids.shipmentId) },
    ...fence,
  });
  logEvent("info", "sr_created", { order_ref: o.order_ref, sr_order_id: ids.srOrderId });
  return "created";
}

// ---------- claim ----------

type ClaimResult = {
  claimed: boolean;
  resumed: boolean;
  reason?: "busy" | "other_action" | "status";
  status: string;
  /** _order_ops_json: checkpoint columns, incl. sr_cancelled_op_key. */
  order?: { order_ref: string; awb: string | null; sr_order_id: string | null; sr_cancelled_op_key: string | null };
};

export type Refused = { kind: "busy" } | { kind: "bad_state"; status: string };

function refused(c: ClaimResult): Refused {
  return c.reason === "status" ? { kind: "bad_state", status: c.status } : { kind: "busy" };
}

/** Another operation (Send back) now owns the order; this worker must stop without writing. */
class OpSuperseded extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OpSuperseded";
  }
}

/** The DB fence refused a write because the order's op key changed. */
function isStaleOp(err: unknown): boolean {
  return err instanceof OpSuperseded ||
    (err instanceof DbError && err.isRaised && err.message.includes("stale operation"));
}

/**
 * Best effort: the original failure is what the caller reports. With the op key the
 * write is fenced; returns true when the fence refused it (another op owns the order).
 */
async function recordError(db: OrdersDb, orderId: string, err: unknown, opKey: string): Promise<boolean> {
  try {
    await db.rpc("online_order_checkpoint", {
      p_order_id: orderId,
      p_step: "error",
      p_data: { error: errorText(err) },
      p_op_key: opKey,
    });
    return false;
  } catch (cpErr) {
    if (isStaleOp(cpErr)) return true;
    logEvent("error", "checkpoint_error_failed", { order_id: orderId, error: errorText(cpErr), cause: errorText(err) });
    return false;
  }
}

function srIds(o: OrderRow): { srOrderId: number; shipmentId: number } {
  const srOrderId = Number(o.sr_order_id);
  const shipmentId = Number(o.sr_shipment_id);
  if (!Number.isFinite(srOrderId) || !Number.isFinite(shipmentId)) {
    throw new Error(`order ${o.order_ref} has no valid Shiprocket ids`);
  }
  return { srOrderId, shipmentId };
}

async function setProblem(db: OrdersDb, orderRef: string, problem: string): Promise<void> {
  await db.rpc("online_order_set_problem", { p_order_ref: orderRef, p_problem: problem });
  logEvent("warn", "order_problem", { order_ref: orderRef, problem });
}

// ---------- process ----------

export type ProcessOutcome =
  | { kind: "packed"; billId: number; refundId: string | null }
  | { kind: "cancelled"; refundId: string | null; problem: string | null }
  | { kind: "courier_error"; step: string; message: string }
  | Refused;

/** The chosen courier's price moved (or it dropped out) before the AWB: the owner chooses again. */
export type PriceChanged = { kind: "price_changed"; options: CourierOption[] };

/**
 * Best effort, as recordError: a Choose that failed before its AWB goes back to 'processed'
 * (plan, refunds and package kept). Returns true when the fence refused it (another op owns it).
 */
async function returnToProcessed(
  db: OrdersDb,
  orderId: string,
  actor: string,
  opKey: string,
  error: string,
): Promise<boolean> {
  try {
    await db.rpc("online_order_return_to_processed", {
      p_order_id: orderId,
      p_actor: actor,
      p_op_key: opKey,
      p_error: error,
    });
    return false;
  } catch (err) {
    if (isStaleOp(err)) return true;
    logEvent("error", "return_to_processed_failed", {
      order_id: orderId,
      error: errorText(err),
      cause: error,
    });
    return false;
  }
}

/**
 * Claims 'process' and books the courier, resuming from the first missing checkpoint.
 * The order's saved package and chosen courier drive the booking; a legacy in-flight order
 * without them keeps the category guess and the quoted / rated courier.
 */
async function processOrder(
  deps: ShipDeps,
  orderId: string,
  actor: string,
  opKey: string,
): Promise<ProcessOutcome | PriceChanged> {
  const { db, shiprocket: sr } = deps;
  const claim = await db.rpc<ClaimResult>("online_order_claim", {
    p_order_id: orderId,
    p_action: "process",
    p_actor: actor,
    p_op_key: opKey,
  });
  if (!claim.claimed) return refused(claim);

  const checkpoint = (step: string, data: Record<string, unknown>) =>
    db.rpc("online_order_checkpoint", { p_order_id: orderId, p_step: step, p_data: data, p_op_key: opKey });
  // An expired lease doesn't stop this worker, so renew it (same key) right before each
  // Shiprocket call; if Send back took the order over, stop before touching the courier.
  const renew = async (step: string): Promise<void> => {
    const renewal = await db.rpc<ClaimResult>("online_order_claim", {
      p_order_id: orderId,
      p_action: "process",
      p_actor: actor,
      p_op_key: opKey,
    });
    if (!renewal.claimed) throw new OpSuperseded(`lease renewal refused before ${step} (${renewal.reason})`);
  };
  const courier = async <T>(step: string, call: () => Promise<T>): Promise<T> => {
    await renew(step);
    return ext(step, call);
  };

  // What the failure path needs to know: was a courier chosen, and has an AWB been asked for
  // (awb_attempted_at, written before the call: an AWB may exist even when it got no answer).
  let chosen = false;
  let awbAttempted = false;
  try {
    const plan = await db.rpc<ProcessPlan>("online_order_prepare_process", { p_order_id: orderId, p_actor: actor });
    let o = await mustGetOrder(db, orderId);
    chosen = o.chosen_courier_id !== null;
    awbAttempted = o.awb !== null || o.awb_attempted_at !== null;

    if (plan.all_unavailable) {
      // The DB already cancelled the order and refunded everything incl. shipping.
      let problem: string | null = null;
      if (o.sr_order_id) {
        try {
          await sr.cancel([srIds(o).srOrderId]);
        } catch (err) {
          problem = `Shiprocket cancel failed (${errorText(err)}) — cancel the order in Shiprocket dashboard`;
          await setProblem(db, o.order_ref, problem);
        }
      }
      return { kind: "cancelled", refundId: plan.refund_id, problem };
    }

    if (!o.sr_order_id) {
      // Orders get their Shiprocket order here, at booking (older ones got it at payment).
      await renew("sr_create");
      await ensureSrOrder(deps, orderId, opKey);
      o = await mustGetOrder(db, orderId);
    }
    const { srOrderId, shipmentId } = srIds(o);
    const items = await db.getItems(orderId);
    const lines = shippableLines(items, plan);
    const pkg = storedPackage(o);

    // A saved package always goes to Shiprocket (it replaces the category guess sent at
    // payment); without one, only a shrunk shippable set needs the update.
    if (!o.sr_updated_at && (pkg !== null || shippableDiffers(items, plan))) {
      const ids = await courier(
        "sr_update",
        () => sr.updateOrder(buildSrInput(o, lines), deps.shopEmail),
      );
      if (ids.shipmentId !== shipmentId) {
        // UNVERIFIED: update/adhoc is documented to keep the shipment; flag if it doesn't.
        logEvent("warn", "sr_update_shipment_changed", {
          order_ref: o.order_ref,
          before: shipmentId,
          after: ids.shipmentId,
        });
      }
      await checkpoint("sr_update", {});
    }

    let {
      awb,
      courier_id: courierId,
      courier_name: courierName,
      manifest_url: manifestUrl,
      label_url: labelUrl,
    } = o;
    if (!awb && o.chosen_courier_id !== null) {
      // The price the owner saw must still hold for the package Shiprocket now has, also on a
      // Retry after an AWB request got no AWB (e.g. low wallet, topped up a day later).
      const options = await courier("rate_check", () =>
        sr.courierOptions({
          deliveryPincode: deliveryPincode(o),
          pkg: pkg ?? defaultPackage(lines),
          declaredValue: declaredValue(lines),
        }));
      const shown = Number(o.chosen_rate);
      const now = options.find((c) => c.courierId === o.chosen_courier_id);
      if (!now || priceDrifted(shown, now.rate)) {
        const error = now
          ? `courier ${o.chosen_courier_id} price changed from ₹${shown} to ₹${now.rate}; choose again`
          : `courier ${o.chosen_courier_id} (₹${shown}) is no longer offered for this package; choose again`;
        logEvent("warn", "choose_price_drift", {
          order_ref: o.order_ref,
          courier_id: o.chosen_courier_id,
          rate_shown: shown,
          rate_now: now?.rate ?? null,
        });
        // Once an AWB was asked for, going back to 'processed' could book a second one: stay
        // 'processing' with the error so the owner uses Send back.
        if (awbAttempted) throw new CourierError("rate_check", error);
        await db.rpc("online_order_return_to_processed", {
          p_order_id: orderId,
          p_actor: actor,
          p_op_key: opKey,
          p_error: error,
        });
        return { kind: "price_changed", options };
      }
    }
    if (!awb) {
      await renew("awb");
      await checkpoint("awb_attempt", {});
      awbAttempted = true;
      const r = await ext("awb", () => assignAwb(sr, shipmentId, o, lines));
      courierId = Number.isFinite(r.courierId) ? r.courierId : null;
      courierName = r.courierName || null;
      awb = r.awb;
      await checkpoint("awb", {
        awb,
        courier_id: courierId,
        courier_name: courierName,
      });
      if (o.chosen_courier_id !== null) {
        logEvent("info", "choose_booked", {
          order_ref: o.order_ref,
          courier_id: o.chosen_courier_id,
          rate: Number(o.chosen_rate),
          shipping_paid: Number(o.shipping),
          awb,
        });
      }
    }
    if (!o.pickup_requested_at) {
      const p = await courier("pickup", () => sr.pickup(shipmentId));
      await checkpoint("pickup", { scheduled_date: p.scheduledDate, token_number: p.tokenNumber });
    }
    if (!manifestUrl) {
      manifestUrl = await courier("manifest", () => sr.manifest(shipmentId, srOrderId));
      await checkpoint("manifest", { manifest_url: manifestUrl });
    }
    if (!labelUrl) {
      labelUrl = await courier("label", () => sr.label(shipmentId));
      await checkpoint("label", { label_url: labelUrl });
    }

    const billId = await db.rpc<number>("online_order_mark_packed", {
      p_order_id: orderId,
      p_shipment: {
        awb,
        courier_id: courierId,
        courier_name: courierName,
        manifest_url: manifestUrl,
        label_url: labelUrl,
      },
      p_actor: actor,
      p_op_key: opKey,
    });
    logEvent("info", "order_packed", { order_ref: o.order_ref, awb, bill_id: billId });
    return { kind: "packed", billId, refundId: plan.refund_id };
  } catch (err) {
    // Before an AWB is asked for nothing is booked: a Choose goes back to 'processed' for a new
    // choice. From the AWB request on it stays 'processing' for Retry / Send back.
    const failBack = chosen && !awbAttempted && !isStaleOp(err);
    // The order belongs to another op now: the fenced write is refused too, so the new
    // op's lease and process_error stay untouched.
    if (
      isStaleOp(err) ||
      await (failBack
        ? returnToProcessed(db, orderId, actor, opKey, errorText(err))
        : recordError(db, orderId, err, opKey))
    ) {
      logEvent("warn", "process_superseded", {
        order_id: orderId,
        op_key: opKey,
        error: errorText(err),
      });
      return { kind: "busy" };
    }
    logEvent("warn", "process_failed", {
      order_id: orderId,
      error: errorText(err),
      returned_to_processed: failBack,
    });
    if (err instanceof CourierError) {
      return { kind: "courier_error", step: err.step, message: err.message };
    }
    throw err;
  }
}

/**
 * Process / Retry: a price change can't show a new list here, so it reads as a courier
 * error; the order is already back at 'processed' for a new Choose.
 */
export async function runProcess(
  deps: ShipDeps,
  orderId: string,
  actor: string,
  opKey: string,
): Promise<ProcessOutcome> {
  const r = await processOrder(deps, orderId, actor, opKey);
  if (r.kind !== "price_changed") return r;
  return {
    kind: "courier_error",
    step: "rate_check",
    message: "rate_check: courier price changed; choose the shipper again",
  };
}

// ---------- confirm stock / choose shipper ----------

type ConfirmStockResult = {
  status: string;
  refund_id: string | null;
  all_unavailable: boolean;
  changed: boolean;
  sr_order_id: string | null;
};

/**
 * Best effort cancel of a Shiprocket order made at payment (orders paid before
 * migration_online_orders_sr_at_booking.sql), when nothing will be booked on it
 * (Porter / own delivery, or nothing left to ship). A failure is left on orders.problem for a
 * dashboard cancel; it never blocks the DB change already made.
 */
async function cancelPaymentSrOrder(
  db: OrdersDb,
  sr: ShiprocketClient,
  orderId: string,
  srOrderIdText: string,
) {
  try {
    const srOrderId = Number(srOrderIdText);
    if (!Number.isFinite(srOrderId)) {
      throw new Error(`invalid Shiprocket order id ${srOrderIdText}`);
    }
    await sr.cancel([srOrderId]);
    logEvent("info", "sr_cancelled_unbooked", {
      order_id: orderId,
      sr_order_id: srOrderIdText,
    });
    return null;
  } catch (err) {
    const problem = `Shiprocket order ${srOrderIdText} not cancelled (${errorText(err)}) — ` +
      "cancel it in Shiprocket dashboard";
    await setProblem(db, (await mustGetOrder(db, orderId)).order_ref, problem);
    return problem;
  }
}

/** Shelf check done: paid → processed (refunds for missing units), or cancelled when nothing is left. */
export async function runConfirmStock(
  deps: ShipDeps,
  orderId: string,
  actor: string,
): Promise<
  {
    kind: "processed" | "cancelled";
    refundId: string | null;
    problem: string | null;
  }
> {
  const r = await deps.db.rpc<ConfirmStockResult>(
    "online_order_confirm_stock",
    { p_order_id: orderId, p_actor: actor },
  );
  const cancelled = r.status === "cancelled";
  const problem = cancelled && r.sr_order_id
    ? await cancelPaymentSrOrder(
      deps.db,
      deps.shiprocket,
      orderId,
      r.sr_order_id,
    )
    : null;
  logEvent("info", "order_stock_confirmed", {
    order_id: orderId,
    status: r.status,
    changed: r.changed,
  });
  return {
    kind: cancelled ? "cancelled" : "processed",
    refundId: r.refund_id,
    problem,
  };
}

/** What Choose shipper shows before any Shiprocket call: the parcel, Porter, shipping paid. */
export type PackageGuess = {
  package: PackageInput;
  chargeableKg: number;
  porter: boolean;
  shippingPaid: number;
};

export type CourierOptionsResult = PackageGuess & {
  options: ShipperOption[];
  recommendedId: number | null;
  /** orders.promised_by: the latest delivery date shown at checkout; null = no promise. */
  promisedBy: string | null;
  /** The courier list failed; Porter / own delivery stay usable (RF4). */
  optionsError: string | null;
  walletBalance: number | null;
  flags: RiskFlag[];
};

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();

/**
 * Pincode's state vs the typed address; unknown → no flag. City is not compared: pincode data
 * often holds the old name or the district (122017 → "Gurgaon" for a "Gurugram" address,
 * WEB-000013), so a city check warned on correct addresses.
 */
async function addressMismatch(
  sr: ShiprocketClient,
  o: OrderRow,
): Promise<boolean> {
  let details;
  try {
    details = await sr.postcodeDetails(deliveryPincode(o));
  } catch (err) {
    logEvent("warn", "postcode_details_failed", {
      order_ref: o.order_ref,
      error: errorText(err),
    });
    return false;
  }
  if (!details) return false;
  const a = (o.address ?? {}) as Record<string, unknown>;
  return norm(details.state) !== norm(a.state);
}

/**
 * The order, its shipped lines and the package Choose shipper starts from: the one the dialog
 * sends, else the saved one, else the category guess. Database reads only.
 */
async function shipperBasics(
  db: OrdersDb,
  orderId: string,
  pkg: PackageInput | null,
): Promise<{ o: OrderRow; lines: SrLine[]; guess: PackageGuess }> {
  const o = await mustGetOrder(db, orderId);
  const items = await db.getItems(orderId);
  const plan = o.process_plan as ProcessPlan | null;
  const lines = plan ? shippableLines(items, plan) : createLines(items);
  const pack = pkg ?? storedPackage(o) ?? defaultPackage(lines);
  return {
    o,
    lines,
    guess: {
      package: pack,
      chargeableKg: chargeableKg(pack),
      porter: porterEligible(deliveryPincode(o)),
      shippingPaid: Number(o.shipping),
    },
  };
}

/** The Choose shipper prefill without Shiprocket: fills the dialog while prices load. */
export async function runPackageGuess(deps: ShipDeps, orderId: string): Promise<PackageGuess> {
  return (await shipperBasics(deps.db, orderId, null)).guess;
}

/**
 * The Choose shipper list: every usable courier for the package (the saved one, else the
 * category guess, unless the dialog sends one), each marked late when it would miss the date
 * promised at checkout, the recommended row, Porter eligibility, wallet balance and order risk
 * flags. Nothing is written.
 */
export async function runCourierOptions(
  deps: ShipDeps,
  orderId: string,
  pkg: PackageInput | null,
  now: () => Date,
): Promise<CourierOptionsResult> {
  const { db, shiprocket: sr } = deps;
  const { o, lines, guess } = await shipperBasics(db, orderId, pkg);

  const listing = sr.courierOptions({
    deliveryPincode: deliveryPincode(o),
    pkg: guess.package,
    declaredValue: declaredValue(lines),
  })
    .then((options) => ({ options, error: null }))
    .catch((err) => ({
      options: [] as CourierOption[],
      error: errorText(err),
    }));
  const [list, walletBalance, mismatch, earlierRto] = await Promise.all([
    listing,
    sr.walletBalance(),
    addressMismatch(sr, o),
    db.hasEarlierRto(orderId),
  ]);
  if (list.error) {
    logEvent("warn", "courier_options_failed", {
      order_ref: o.order_ref,
      error: list.error,
    });
  }

  const flags: RiskFlag[] = [];
  if (mismatch) flags.push("address_mismatch");
  if (!phoneLooksValid(o.contact_phone)) flags.push("bad_phone");
  if (earlierRto) flags.push("earlier_rto");
  const promisedBy = o.promised_by ?? null;
  const options = markLate(list.options, promisedBy, now());
  return {
    ...guess,
    options,
    recommendedId: recommendOption(options, o.shipping_speed === "express"),
    promisedBy,
    optionsError: list.error,
    walletBalance,
    flags,
  };
}

/**
 * Shiprocket Choose: save the package and courier, then book (processOrder). The same op key
 * after a lost response resumes the booking without saving the choice again.
 */
/** The same op key already holds the order's booking: a Choose resumed after a lost response. */
export function resumesChoice(o: OrderRow, opKey: string): boolean {
  return o.status === "processing" && o.op_action === "process" && o.op_key === opKey;
}

export async function runChooseShipper(
  deps: ShipDeps,
  orderId: string,
  actor: string,
  opKey: string,
  choice: { pkg: PackageInput; courierId: number; rate: number },
): Promise<ProcessOutcome | PriceChanged> {
  const pkg = validatePackage(choice.pkg);
  const o = await mustGetOrder(deps.db, orderId);
  if (!resumesChoice(o, opKey)) {
    await deps.db.rpc("online_order_set_choice", {
      p_order_id: orderId,
      p_actor: actor,
      p_package: pkg,
      p_courier_id: choice.courierId,
      p_rate: choice.rate,
    });
    logEvent("info", "choose_shipper", {
      order_ref: o.order_ref,
      courier_id: choice.courierId,
      rate: choice.rate,
      shipping_paid: Number(o.shipping),
      package: pkg,
    });
  }
  return await processOrder(deps, orderId, actor, opKey);
}

/** Porter or own delivery chosen at 'processed': packed in one step, payment-time Shiprocket order cancelled. */
export async function runChooseManual(
  deps: ShipDeps,
  orderId: string,
  actor: string,
  courier: ManualCourier,
  fare: number | null,
): Promise<{ changed: boolean; problem: string | null }> {
  const r = await deps.db.rpc<
    { status: string; sr_order_id: string | null; changed: boolean }
  >(
    "online_order_choose_manual",
    { p_order_id: orderId, p_actor: actor, p_courier: courier, p_fare: fare },
  );
  const problem = r.changed && r.sr_order_id
    ? await cancelPaymentSrOrder(
      deps.db,
      deps.shiprocket,
      orderId,
      r.sr_order_id,
    )
    : null;
  logEvent("info", "order_chose_manual", {
    order_id: orderId,
    courier,
    fare,
    changed: r.changed,
  });
  return { changed: r.changed, problem };
}

// ---------- cancel ----------

export type CancelOutcome = { kind: "cancelled"; refundId: string | null; problem: string | null } | Refused;

/** Who asked to cancel, and where the money goes (store credit: customer asked, not shipped). */
export type CancelRequest = { requestedBy: "shop" | "customer"; refundChoice: "original" | "store_credit" };

export async function runCancel(
  deps: ShipDeps,
  orderId: string,
  actor: string,
  opKey: string,
  reason: string,
  request: CancelRequest,
): Promise<CancelOutcome> {
  const { db } = deps;
  const claim = await db.rpc<ClaimResult>("online_order_claim", {
    p_order_id: orderId,
    p_action: "cancel",
    p_actor: actor,
    p_op_key: opKey,
  });
  if (!claim.claimed) return refused(claim);

  const before = await mustGetOrder(db, orderId);
  let refundId: string | null;
  try {
    refundId = await db.rpc<string | null>("online_order_cancel", {
      p_order_id: orderId,
      p_actor: actor,
      p_reason: reason,
      p_requested_by: request.requestedBy,
      p_refund_choice: request.refundChoice,
    });
  } catch (err) {
    await recordError(db, orderId, err, opKey);
    throw err;
  }

  // Money first (done above); the Shiprocket side can't undo it. A manual order keeps sr_order_id
  // after its Process already cancelled it (or left a problem), so it is not cancelled twice.
  let problem: string | null = null;
  if (before.awb) {
    problem = `Cancel the AWB in Shiprocket dashboard (AWB ${before.awb})`;
  } else if (before.sr_order_id && !isManualCourier(before.courier)) {
    try {
      await deps.shiprocket.cancel([srIds(before).srOrderId]);
    } catch (err) {
      problem = `Shiprocket cancel failed (${errorText(err)}) — cancel the order in Shiprocket dashboard`;
    }
  }
  if (problem) await setProblem(db, before.order_ref, problem);
  return { kind: "cancelled", refundId, problem };
}

// ---------- manual delivery (Porter, self) ----------

type ManualProcessResult = {
  status: string;
  refund_id: string | null;
  all_unavailable: boolean;
  changed: boolean;
  /** The Shiprocket order made at payment; only on the call that processed (or cancelled). */
  sr_order_id: string | null;
};

export type ManualProcessOutcome = {
  status: string;
  refundId: string | null;
  problem: string | null;
};

/**
 * Porter or the shop's own delivery: one DB transaction (shelf-check refunds, courier chosen,
 * processed), then a best-effort cancel of the Shiprocket order created at payment so nobody
 * books it by mistake. Shiprocket being down never blocks this: a failed cancel is left on
 * orders.problem for a dashboard cancel. A repeat (lost response) does not cancel again; if the
 * first response was lost before the cancel ran, the unbooked Shiprocket order (no AWB, no cost)
 * stays until someone cancels it in the dashboard.
 */
export async function runManualProcess(
  deps: ShipDeps,
  orderId: string,
  actor: string,
  courier: ManualCourier,
): Promise<ManualProcessOutcome> {
  const { db } = deps;
  const r = await db.rpc<ManualProcessResult>("online_order_manual_process", {
    p_order_id: orderId,
    p_actor: actor,
    p_courier: courier,
  });
  const problem = r.changed && r.sr_order_id
    ? await cancelPaymentSrOrder(db, deps.shiprocket, orderId, r.sr_order_id)
    : null;
  logEvent("info", "order_processed_manual", {
    order_id: orderId,
    courier,
    status: r.status,
    changed: r.changed,
  });
  return { status: r.status, refundId: r.refund_id, problem };
}

type ManualAdvanceResult = { status: string; bill_id: number | null; changed: boolean };

export type ManualAdvanceOutcome = { status: string; billId: number | null; changed: boolean };

/** Forward only; a repeat or a step behind the current stage changes nothing. */
export async function runManualAdvance(
  deps: ShipDeps,
  orderId: string,
  actor: string,
  target: ManualStage,
): Promise<ManualAdvanceOutcome> {
  const r = await deps.db.rpc<ManualAdvanceResult>("online_order_manual_advance", {
    p_order_id: orderId,
    p_actor: actor,
    p_target: target,
  });
  logEvent("info", "order_advanced_manual", { order_id: orderId, target, status: r.status, changed: r.changed });
  return { status: r.status, billId: r.bill_id, changed: r.changed };
}

// ---------- send back / rebook ----------

export type AdminOpOutcome =
  | { kind: "done"; status: string; refundId: string | null }
  | { kind: "cancel_failed"; problem: string }
  | Refused;

type FinalizeResult = { status: string; refund_id?: string | null };

/**
 * Send back and Rebook share one shape: claim → make sure the courier booking is
 * cancelled (once per op: the sr_cancelled checkpoint, or a superadmin's manual
 * confirmation) → finalize in Postgres. A failed or disallowed cancel stops with the
 * order still claimed, so the same op key resumes after the dashboard cancel.
 */
async function runResend(
  deps: ShipDeps,
  action: "send_back" | "rebook",
  orderId: string,
  actor: string,
  opKey: string,
  manualCancelConfirmed: boolean,
  apiCancel: boolean,
  finalize: () => Promise<FinalizeResult>,
): Promise<AdminOpOutcome> {
  const { db } = deps;
  const claim = await db.rpc<ClaimResult>("online_order_claim", {
    p_order_id: orderId,
    p_action: action,
    p_actor: actor,
    p_op_key: opKey,
  });
  if (!claim.claimed) {
    if (claim.reason !== "status") return refused(claim);
    // Lost response after finalizing: the finalize function returns its stored result
    // for the key that finalized, and refuses (stale operation) any other key.
    try {
      const r = await finalize();
      return { kind: "done", status: r.status, refundId: r.refund_id ?? null };
    } catch (err) {
      if (isStaleOp(err)) return refused(claim);
      throw err;
    }
  }

  const o = claim.order;
  if (!o) throw new Error(`online_order_claim(${action}) returned no order`);
  const { order_ref: orderRef } = o;
  if ((o.awb || o.sr_order_id) && o.sr_cancelled_op_key !== opKey) {
    if (manualCancelConfirmed) {
      await db.rpc("online_order_confirm_manual_cancel", { p_order_id: orderId, p_actor: actor, p_op_key: opKey });
      logEvent("info", "manual_cancel_confirmed", { order_ref: orderRef, action, op_key: opKey, awb: o.awb });
    } else if (o.awb && !apiCancel) {
      // Cancel-by-AWB is unverified against the live API (REBOOK_API_CANCEL off).
      const problem = `Courier booking AWB ${o.awb} must be cancelled in the Shiprocket dashboard; ` +
        "a superadmin then confirms it here.";
      await setProblem(db, orderRef, problem);
      return { kind: "cancel_failed", problem };
    } else {
      try {
        if (o.awb) await deps.shiprocket.cancelAwbs([o.awb]);
        else {
          const srOrderId = Number(o.sr_order_id);
          if (!Number.isFinite(srOrderId)) throw new Error(`invalid Shiprocket order id ${o.sr_order_id}`);
          await deps.shiprocket.cancel([srOrderId]);
        }
      } catch (err) {
        const problem = [o.awb && `Cancel AWB ${o.awb}`, o.sr_order_id && `Shiprocket order ${o.sr_order_id}`]
          .filter(Boolean).join(" / ") + " in Shiprocket dashboard";
        logEvent("warn", "sr_cancel_failed", {
          order_ref: orderRef,
          action,
          awb: o.awb,
          sr_order_id: o.sr_order_id,
          error: errorText(err),
        });
        await setProblem(db, orderRef, problem);
        return { kind: "cancel_failed", problem };
      }
      await db.rpc("online_order_checkpoint", {
        p_order_id: orderId,
        p_step: "sr_cancelled",
        p_data: { awb: o.awb, sr_order_id: o.sr_order_id },
        p_op_key: opKey,
      });
    }
  }

  const r = await finalize();
  logEvent("info", action === "send_back" ? "order_sent_back" : "order_rebooked", {
    order_ref: orderRef,
    op_key: opKey,
    status: r.status,
    old_awb: o.awb,
    old_sr_order_id: o.sr_order_id,
  });
  return { kind: "done", status: r.status, refundId: r.refund_id ?? null };
}

/** Stalled Process (expired lease) → order back to paid for a fresh Process. */
export function runSendBack(
  deps: ShipDeps,
  orderId: string,
  actor: string,
  opKey: string,
  manualCancelConfirmed: boolean,
  apiCancel: boolean,
): Promise<AdminOpOutcome> {
  return runResend(
    deps,
    "send_back",
    orderId,
    actor,
    opKey,
    manualCancelConfirmed,
    apiCancel,
    () =>
      deps.db.rpc<FinalizeResult>("online_order_send_back", {
        p_order_id: orderId,
        p_actor: actor,
        p_op_key: opKey,
      }),
  );
}

/** Packed / shipped / out for delivery → paid (re-send) or cancelled (nothing left, refunded). */
export function runRebook(
  deps: ShipDeps,
  orderId: string,
  actor: string,
  opKey: string,
  parcelLost: boolean,
  note: string,
  manualCancelConfirmed: boolean,
  apiCancel: boolean,
): Promise<AdminOpOutcome> {
  return runResend(
    deps,
    "rebook",
    orderId,
    actor,
    opKey,
    manualCancelConfirmed,
    apiCancel,
    () =>
      deps.db.rpc<FinalizeResult>("online_order_rebook", {
        p_order_id: orderId,
        p_actor: actor,
        p_op_key: opKey,
        p_parcel_lost: parcelLost,
        p_note: note,
      }),
  );
}

// ---------- retry ----------

export type RetryOutcome =
  | { kind: "not_found" }
  | (
    & { jobsReset: number }
    & (
      | { kind: "ok" }
      | ProcessOutcome
    )
  );

/**
 * Admin Retry: makes failed jobs due now, then resumes an interrupted Process with
 * its stored op key. A paid order has no Shiprocket order yet by design (it is made at booking).
 */
export async function runRetry(deps: ShipDeps, orderId: string, actor: string, now: () => Date): Promise<RetryOutcome> {
  const o = await deps.db.getOrder(orderId);
  if (!o) return { kind: "not_found" };
  const jobsReset = await deps.db.rpc<number>("online_job_retry", { p_order_id: orderId });

  if (o.status === "processing" && o.op_action === "process" && o.op_key) {
    // The same op key resumes even under a live lease, so only resume a stalled one.
    if (o.op_lease_until && Date.parse(o.op_lease_until) > now().getTime()) return { kind: "busy", jobsReset };
    return { jobsReset, ...(await runProcess(deps, orderId, actor, o.op_key)) };
  }
  return { kind: "ok", jobsReset };
}
