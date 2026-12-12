/**
 * Test doubles for process.ts callers: an in-memory OrdersDb that mimics the
 * online_order_* state rules the edge code relies on (claim lease, op-key fence on
 * Process checkpoints and mark_packed, checkpoint skips, status guards, send back / rebook claims,
 * sr_cancelled, manual cancel confirmation and the two finalize functions; Confirm stock,
 * the saved choice, fail-back to processed and Porter/own Choose), and a recording
 * Shiprocket client with failure injection.
 * The real SQL behaviour is covered by schema/test_online_orders*.sql.
 */

import { DbError, isManualCourier, type OrderItemRow, type OrderRow, type OrdersDb, type ProcessPlan } from "./process.ts";
import {
  type AwbResult,
  type PickupResult,
  type PostcodeDetails,
  type RateQuote,
  type ShippingRates,
  type CourierOption,
  type PackageInput,
  type ShiprocketClient,
  ShiprocketError,
  type SrOrderIds,
  type SrOrderInput,
  type TrackResult,
} from "./shiprocket.ts";

export const ORDER_ID = "00000000-0000-4000-8000-000000000001";
export const ITEM_A = "00000000-0000-4000-8000-0000000000a1";
export const ITEM_B = "00000000-0000-4000-8000-0000000000b1";

export function fakeOrder(over: Partial<OrderRow> = {}): OrderRow {
  return {
    id: ORDER_ID,
    order_ref: "WEB-000123",
    status: "paid",
    fulfilment: "ship",
    courier: null,
    manual_tracking_url: null,
    manual_tracking_number: null,
    contact_name: "Asha Verma",
    contact_phone: "+919876543210",
    contact_email: "asha@example.com",
    address: {
      line1: "12 MG Road",
      line2: "Near Clock Tower",
      city: "Ghaziabad",
      state: "Uttar Pradesh",
      pincode: "201001",
    },
    created_at: "2026-10-23T05:00:00Z",
    paid_at: "2026-10-23T05:01:00Z",
    shipping: 0,
    quoted_courier_id: 10,
    promised_by: null,
    shipping_speed: "standard",
    package_weight_kg: null,
    package_length_cm: null,
    package_breadth_cm: null,
    package_height_cm: null,
    chosen_courier_id: null,
    chosen_rate: null,
    porter_fare: null,
    awb_attempted_at: null,
    sr_order_id: "111",
    sr_shipment_id: "222",
    sr_updated_at: null,
    awb: null,
    courier_id: null,
    courier_name: null,
    pickup_requested_at: null,
    manifest_url: null,
    label_url: null,
    bill_id: null,
    op_key: null,
    op_action: null,
    op_lease_until: null,
    process_error: null,
    process_plan: null,
    problem: null,
    sr_sync_status: null,
    sr_last_error: null,
    sr_attempt: 1,
    sr_cancelled_op_key: null,
    manual_cancel_confirmed_by: null,
    ...over,
  };
}

/** A courier row as courierOptions() returns it; the RTO charge equals the rate. */
export function fakeCourierOption(courierId: number, rate: number, over: Partial<CourierOption> = {}): CourierOption {
  return {
    courierId,
    courierName: `Courier ${courierId}`,
    rate,
    air: false,
    etd: "Dec 05, 2026",
    etdHours: 72,
    etdDays: 3,
    pickupToday: true,
    nextPickup: null,
    cutoff: "14:00",
    rating: 4.5,
    rtoPerformance: 4.5,
    deliveryPerformance: 4.5,
    pickupPerformance: 4.5,
    rtoCharge: rate,
    ...over,
  };
}

/** A: Lehenga ×1 (₹3,000 paid); B: Kurti ×2 (₹1,000 paid). */
export function fakeItems(): OrderItemRow[] {
  return [
    {
      id: ITEM_A,
      line_no: 1,
      productid: "BC25001",
      product_name: "Lehenga",
      size: "M",
      color: "Red",
      category_id: "LE",
      category_name: "Lehenga",
      qty: 1,
      unit_price: 3000,
      paid_value: 3000,
      stock_taken: 1,
      refunded_qty: 0,
    },
    {
      id: ITEM_B,
      line_no: 2,
      productid: "BC25002",
      product_name: "Kurti",
      size: "L",
      color: "Blue",
      category_id: "KUR",
      category_name: "Kurti",
      qty: 2,
      unit_price: 500,
      paid_value: 1000,
      stock_taken: 2,
      refunded_qty: 0,
    },
  ];
}

export const FULL_PLAN: ProcessPlan = {
  shippable_items: [
    { item_id: ITEM_A, units: 1, paid_value: 3000 },
    { item_id: ITEM_B, units: 2, paid_value: 1000 },
  ],
  all_unavailable: false,
  refund_id: null,
};

const raised = (fn: string, msg: string) => new DbError(fn, "P0001", msg);

export class FakeDb implements OrdersDb {
  order: OrderRow;
  items: OrderItemRow[];
  plan: ProcessPlan;
  calls: { fn: string; args: Record<string, unknown> }[] = [];
  jobsReset = 0;
  billId = 9001;
  /** Finalize events (sent_back / rebooked) with the op key and result, for idempotent repeats. */
  events: { kind: string; opKey: string; result: Record<string, unknown> }[] = [];
  /** Returns shown on the order; photo paths by photo id. */
  returns: Record<string, unknown>[] = [];
  /** Which order reader was used, in order. */
  orderReads: string[] = [];
  photoPaths = new Map<string, string>();
  returnOrders = new Map<string, string>();
  /** rpc name → message: the next call to it raises (a business-rule refusal). */
  rpcRaises = new Map<string, string>();
  /** rpc name → Postgres SQLSTATE: the next call to it fails with that code. */
  rpcErrorCodes = new Map<string, string>();
  /** Other orders hasEarlierRto looks through. */
  otherOrders: Partial<OrderRow>[] = [];

  constructor(order: Partial<OrderRow> = {}, plan: ProcessPlan = FULL_PLAN, items = fakeItems()) {
    this.order = fakeOrder(order);
    this.plan = plan;
    this.items = items;
  }

  fns(): string[] {
    return this.calls.map((c) => c.fn === "online_order_checkpoint" ? `checkpoint:${c.args.p_step}` : c.fn);
  }

  getOrder(id: string): Promise<OrderRow | null> {
    this.orderReads.push("getOrder");
    return Promise.resolve(id === this.order.id ? structuredClone(this.order) : null);
  }

  packedPhotoPaths = new Map<string, string>();
  getPackedPhotoPath(photoId: string): Promise<string | null> {
    return Promise.resolve(this.packedPhotoPaths.get(photoId) ?? null);
  }
  getOrderWithReturns(id: string): Promise<OrderRow | null> {
    this.orderReads.push("getOrderWithReturns");
    return Promise.resolve(id === this.order.id ? structuredClone({ ...this.order, returns: this.returns }) : null);
  }

  getReturnPhotoPath(photoId: string): Promise<string | null> {
    return Promise.resolve(this.photoPaths.get(photoId) ?? null);
  }

  getReturnOrderId(returnId: string): Promise<string | null> {
    return Promise.resolve(this.returnOrders.get(returnId) ?? null);
  }

  getItems(orderId: string): Promise<OrderItemRow[]> {
    return Promise.resolve(orderId === this.order.id ? structuredClone(this.items) : []);
  }

  hasEarlierRto(orderId: string): Promise<boolean> {
    const email = String(this.order.contact_email ?? "").trim().toLowerCase();
    return Promise.resolve(
      this.otherOrders.some((x) =>
        x.id !== orderId &&
        ["rto", "rto_received"].includes(String(x.status)) &&
        (x.contact_phone === this.order.contact_phone ||
          (email !== "" &&
            String(x.contact_email ?? "").trim().toLowerCase() === email))
      ),
    );
  }

  private leaseLive(): boolean {
    return !!this.order.op_lease_until && Date.parse(this.order.op_lease_until) > Date.now();
  }

  private clearOp() {
    Object.assign(this.order, { op_key: null, op_action: null, op_lease_until: null });
  }

  // deno-lint-ignore require-await
  async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    this.calls.push({ fn, args });
    const o = this.order;
    const raiseMsg = this.rpcRaises.get(fn);
    if (raiseMsg) throw raised(fn, raiseMsg);
    const errCode = this.rpcErrorCodes.get(fn);
    if (errCode) throw new DbError(fn, errCode, "simulated database error");
    const lease = () => new Date(Date.now() + 5 * 60_000).toISOString();
    switch (fn) {
      case "online_order_claim": {
        const action = args.p_action as string;
        const key = args.p_op_key as string;
        const target = action === "process" ? "processing" : "cancelling";
        const res = (claimed: boolean, resumed: boolean, reason?: string) =>
          ({ claimed, resumed, ...(reason ? { reason } : {}), status: o.status, order: structuredClone(o) }) as T;
        if ((o.fulfilment === "pickup" || isManualCourier(o.courier)) && action !== "cancel") {
          return res(false, false, "status");
        }
        if ((action === "send_back" || action === "rebook") && o.op_action === action) {
          if (o.op_key === key) {
            o.op_lease_until = lease();
            return res(true, true);
          }
          if (this.leaseLive()) return res(false, false, "busy");
          Object.assign(o, { op_key: key, op_lease_until: lease() });
          return res(true, true);
        }
        if (action === "send_back") {
          if (o.status !== "processing") return res(false, false, "status");
          if (o.op_action !== "process" || this.leaseLive()) {
            return res(false, false, o.op_action !== "process" ? "other_action" : "busy");
          }
          if (o.op_key === key) throw raised(fn, "online_order_claim: send_back needs a new op key");
          Object.assign(o, { op_key: key, op_action: action, op_lease_until: lease() });
          return res(true, false);
        }
        if (action === "rebook") {
          if (!["packed", "shipped", "out_for_delivery"].includes(o.status)) return res(false, false, "status");
          if (o.op_action !== null) return res(false, false, "other_action");
          Object.assign(o, { op_key: key, op_action: action, op_lease_until: lease() });
          return res(true, false);
        }
        if (o.status === "processing" || o.status === "cancelling") {
          if (o.op_key === key && o.op_action === action) {
            o.op_lease_until = lease();
            return { claimed: true, resumed: true, status: o.status } as T;
          }
          if (this.leaseLive() || o.op_action !== action) {
            return {
              claimed: false,
              resumed: false,
              reason: o.op_action !== action ? "other_action" : "busy",
              status: o.status,
            } as T;
          }
          Object.assign(o, { op_key: key, op_lease_until: lease() });
          return { claimed: true, resumed: true, status: o.status } as T;
        }
        // Process (Choose) only from 'processed' with a saved choice; cancel before any courier booking.
        const fresh = action === "process"
          ? o.status === "processed" && o.courier === null &&
            o.chosen_courier_id !== null
          : ["paid", "processed", "ready_for_pickup"].includes(o.status) ||
            (o.status === "packed" && isManualCourier(o.courier));
        if (!fresh) {
          return {
            claimed: false,
            resumed: false,
            reason: "status",
            status: o.status,
          } as T;
        }
        Object.assign(o, {
          status: target,
          op_key: key,
          op_action: action,
          op_lease_until: lease(),
          process_error: null,
        });
        return { claimed: true, resumed: false, status: o.status } as T;
      }
      case "online_order_prepare_process": {
        if (o.process_plan) return structuredClone(o.process_plan) as T;
        if (o.status !== "processing" || o.op_action !== "process") throw raised(fn, `order is ${o.status}`);
        o.process_plan = structuredClone(this.plan);
        if (this.plan.all_unavailable) {
          o.status = "cancelled";
          this.clearOp();
        }
        return structuredClone(this.plan) as T;
      }
      case "online_order_checkpoint": {
        const step = args.p_step as string;
        const d = (args.p_data ?? {}) as Record<string, unknown>;
        let skipped = false;
        const key = (args.p_op_key ?? null) as string | null;
        const shared = step === "sr_create" || step === "sr_create_failed" || step === "error";
        if (shared ? key !== null && key !== o.op_key : key === null || key !== o.op_key) {
          throw raised(fn, `checkpoint ${step}: stale operation`);
        }
        if (step === "sr_cancelled") {
          if (o.op_action !== "send_back" && o.op_action !== "rebook") {
            throw raised(fn, `checkpoint sr_cancelled: no send back / rebook in progress (op ${o.op_action})`);
          }
          skipped = o.sr_cancelled_op_key === key;
          o.sr_cancelled_op_key = key;
        } else if (step === "sr_create" || step === "sr_create_failed") {
          if (!["paid", "processing", "cancelling"].includes(o.status)) throw raised(fn, `order is ${o.status}`);
          skipped = o.sr_order_id !== null || o.op_action === "send_back" || o.op_action === "rebook";
          if (!skipped && step === "sr_create") {
            Object.assign(o, { sr_order_id: d.sr_order_id, sr_shipment_id: d.sr_shipment_id, sr_sync_status: "ok" });
          } else if (!skipped) {
            Object.assign(o, { sr_sync_status: "failed", sr_last_error: d.error });
          }
        } else if (step === "error") {
          if (!["paid", "processing", "cancelling"].includes(o.status)) throw raised(fn, `order is ${o.status}`);
          Object.assign(o, { process_error: d.error, op_lease_until: new Date().toISOString() });
        } else {
          if (o.status !== "processing") throw raised(fn, `checkpoint ${step}: order is ${o.status}`);
          const col = {
            sr_update: "sr_updated_at",
            awb_attempt: "awb_attempted_at",
            awb: "awb",
            pickup: "pickup_requested_at",
            manifest: "manifest_url",
            label: "label_url",
          }[step];
          if (!col) throw raised(fn, `unknown step ${step}`);
          skipped = o[col] !== null;
          if (!skipped) {
            if (step === "awb") {
              Object.assign(o, { awb: d.awb, courier_id: d.courier_id, courier_name: d.courier_name });
            } else if (step === "manifest") o.manifest_url = d.manifest_url as string;
            else if (step === "label") o.label_url = d.label_url as string;
            else o[col] = new Date().toISOString();
          }
        }
        return { step, skipped } as T;
      }
      case "online_order_mark_packed": {
        if (!args.p_op_key || args.p_op_key !== o.op_key) throw raised(fn, "mark_packed: stale operation");
        if (o.status !== "processing" || o.op_action !== "process") throw raised(fn, `order is ${o.status}`);
        if (!o.awb || !o.label_url) throw raised(fn, "awb and label_url are required");
        Object.assign(o, { status: "packed", bill_id: this.billId, process_error: null });
        this.clearOp();
        return this.billId as T;
      }
      case "online_order_confirm_manual_cancel": {
        if (!args.p_op_key || args.p_op_key !== o.op_key) throw raised(fn, "confirm_manual_cancel: stale operation");
        if (o.op_action !== "send_back" && o.op_action !== "rebook") {
          throw raised(fn, `confirm_manual_cancel: no send_back / rebook in progress (op ${o.op_action})`);
        }
        o.manual_cancel_confirmed_by = args.p_actor as string;
        return null as T;
      }
      case "online_order_send_back":
      case "online_order_rebook": {
        const action = fn === "online_order_send_back" ? "send_back" : "rebook";
        const kind = action === "send_back" ? "sent_back" : "rebooked";
        const key = args.p_op_key as string;
        const done = this.events.find((e) => e.kind === kind && e.opKey === key);
        if (done && o.op_action === null) return structuredClone(done.result) as T;
        if (!key || key !== o.op_key) throw raised(fn, `${action}: stale operation`);
        const from = action === "send_back" ? ["processing"] : ["packed", "shipped", "out_for_delivery"];
        if (!from.includes(o.status) || o.op_action !== action) {
          throw raised(fn, `${action}: order has no ${action} in progress (status ${o.status}, op ${o.op_action})`);
        }
        if (action === "rebook" && !String(args.p_note ?? "").trim()) throw raised(fn, "rebook: note required");
        if (
          !((o.sr_order_id === null && o.awb === null) || o.sr_cancelled_op_key === key ||
            o.manual_cancel_confirmed_by !== null)
        ) throw raised(fn, `${action}: courier booking not cancelled yet`);
        // Fake rule: a lost parcel with nothing left on the shelf cancels and refunds.
        const lostAll = action === "rebook" && args.p_parcel_lost === true;
        // Send back of a Choose keeps the Confirm stock plan; one claimed from 'paid' has none.
        const keepPlan = action === "send_back" && o.process_plan !== null;
        const status = lostAll ? "cancelled" : keepPlan ? "processed" : "paid";
        const result: Record<string, unknown> = {
          status,
          old_sr_order_id: o.sr_order_id,
          old_awb: o.awb,
          ...(action === "rebook" ? { refund_id: lostAll ? "refund-rebook" : null } : {}),
        };
        Object.assign(o, {
          sr_order_id: null,
          sr_shipment_id: null,
          sr_updated_at: null,
          awb: null,
          courier_id: null,
          courier_name: null,
          pickup_requested_at: null,
          manifest_url: null,
          label_url: null,
          process_plan: keepPlan ? o.process_plan : null,
          chosen_courier_id: null,
          chosen_rate: null,
          awb_attempted_at: null,
          process_error: null,
          problem: null,
          sr_attempt: o.sr_attempt + 1,
          sr_cancelled_op_key: null,
          manual_cancel_confirmed_by: null,
          status,
        });
        this.clearOp();
        this.events.push({ kind, opKey: key, result });
        return structuredClone(result) as T;
      }
      case "online_order_release_op": {
        if (o.op_action !== "send_back" && o.op_action !== "rebook") {
          throw raised(fn, `release: no send back / rebook in progress (status ${o.status}, op ${o.op_action})`);
        }
        if (!args.p_op_key || (args.p_op_key !== o.op_key && this.leaseLive())) {
          throw raised(fn, "release: stale operation");
        }
        if (o.sr_cancelled_op_key !== null || o.manual_cancel_confirmed_by !== null) {
          throw raised(fn, "release: courier booking already cancelled — finish the action");
        }
        if (o.op_action === "send_back") {
          Object.assign(o, { op_action: "process", op_lease_until: new Date(Date.now() - 1000).toISOString() });
        } else this.clearOp();
        return structuredClone(o) as T;
      }
      case "online_order_cancel": {
        if (!(o.status === "paid" || (o.status === "cancelling" && o.op_action === "cancel"))) {
          throw raised(fn, `cancel is only allowed for paid orders (now ${o.status})`);
        }
        o.status = "cancelled";
        this.clearOp();
        return "refund-cancel" as T;
      }
      case "online_order_set_problem":
        o.problem = args.p_problem as string;
        return null as T;
      case "online_order_set_availability":
        if (o.status !== "paid") throw raised(fn, `order is ${o.status}`);
        return null as T;
      case "online_order_rto_received":
        if (o.status !== "rto") throw raised(fn, `order is ${o.status}`);
        o.status = "rto_received";
        return null as T;
      case "online_order_rto_check":
        if (o.status !== "rto_received") {
          throw raised(fn, `mark the parcel received before checking it (now ${o.status})`);
        }
        return "refund-rto" as T;
      case "online_job_retry":
        return this.jobsReset as T;
      case "online_set_checkout_live":
        return { checkout_live: args.p_live, changed: true } as T;
      case "online_order_mark_delivered":
        if (isManualCourier(o.courier)) {
          if (!["shipped", "out_for_delivery"].includes(o.status)) {
            throw raised(fn, `order ${o.id} must be shipped or out for delivery and not yet delivered (status ${o.status})`);
          }
          o.status = "delivered";
        }
        return { delivered: true } as T;
      case "online_order_mark_ready":
        if (o.fulfilment !== "pickup") throw raised(fn, `mark_ready: order ${o.order_ref} is not a store pickup`);
        if (o.status !== "paid") throw raised(fn, `mark_ready: order must be paid (status ${o.status})`);
        Object.assign(o, { status: "ready_for_pickup", bill_id: 77 });
        return { status: o.status, bill_id: 77, refund_id: null, all_unavailable: false } as T;
      case "online_order_manual_process": {
        // Repeat after success: stored result, nothing left for the caller to cancel.
        if (isManualCourier(o.courier)) {
          return {
            status: o.status,
            refund_id: null,
            all_unavailable: false,
            changed: false,
            sr_order_id: null,
          } as T;
        }
        if (o.fulfilment !== "ship") throw raised(fn, `manual_process: order ${o.order_ref} is not a ship order`);
        if (o.status !== "paid" || o.op_action !== null || o.awb !== null) {
          throw raised(fn, `manual_process: order must be paid with no action or courier booking in progress`);
        }
        const all = this.plan.all_unavailable;
        Object.assign(o, all ? { status: "cancelled" } : {
          status: "processed",
          courier: args.p_courier,
          courier_name: args.p_courier === "porter" ? "Porter" : "Bindal's Creation",
        });
        return {
          status: o.status,
          refund_id: this.plan.refund_id,
          all_unavailable: all,
          changed: true,
          sr_order_id: o.sr_order_id,
        } as T;
      }
      case "online_order_confirm_stock": {
        // Repeat after a lost response: stored result.
        const plan = o.process_plan as ProcessPlan | null;
        if (o.status === "processed" && plan && o.courier === null) {
          return {
            status: o.status,
            refund_id: plan.refund_id,
            all_unavailable: false,
            changed: false,
            sr_order_id: null,
          } as T;
        }
        if (
          o.status === "cancelled" && plan?.all_unavailable &&
          o.courier === null
        ) {
          return {
            status: o.status,
            refund_id: plan.refund_id,
            all_unavailable: true,
            changed: false,
            sr_order_id: o.sr_order_id,
          } as T;
        }
        if (o.fulfilment !== "ship") {
          throw raised(
            fn,
            `confirm_stock: order ${o.order_ref} is not a ship order`,
          );
        }
        if (o.status !== "paid" || o.op_action !== null || o.courier !== null) {
          throw raised(
            fn,
            `confirm_stock: order must be paid with no action in progress and no courier chosen`,
          );
        }
        const all = this.plan.all_unavailable;
        Object.assign(o, {
          status: all ? "cancelled" : "processed",
          process_plan: structuredClone(this.plan),
          ...(all ? {} : { process_error: null }),
        });
        return {
          status: o.status,
          refund_id: this.plan.refund_id,
          all_unavailable: all,
          changed: true,
          sr_order_id: o.sr_order_id,
        } as T;
      }
      case "online_order_set_choice": {
        const p = args.p_package as Record<string, number>;
        if (
          o.status !== "processed" || o.courier !== null || o.op_action !== null
        ) {
          throw raised(
            fn,
            `set_choice: order must be processed for Shiprocket with no action in progress (status ${o.status})`,
          );
        }
        Object.assign(o, {
          package_weight_kg: p.weightKg,
          package_length_cm: p.lengthCm,
          package_breadth_cm: p.breadthCm,
          package_height_cm: p.heightCm,
          chosen_courier_id: args.p_courier_id,
          chosen_rate: args.p_rate,
          process_error: null,
        });
        return null as T;
      }
      case "online_order_return_to_processed": {
        if (!args.p_op_key || args.p_op_key !== o.op_key) {
          throw raised(fn, "return_to_processed: stale operation");
        }
        if (o.status !== "processing" || o.op_action !== "process") {
          throw raised(
            fn,
            `return_to_processed: order has no Choose in progress (status ${o.status})`,
          );
        }
        if (o.awb !== null) {
          throw raised(
            fn,
            `return_to_processed: AWB ${o.awb} already assigned — Retry instead`,
          );
        }
        if (o.awb_attempted_at !== null) {
          throw raised(fn, "return_to_processed: AWB already requested (it may exist) — Retry or Send back instead");
        }
        Object.assign(o, {
          status: "processed",
          process_error: args.p_error,
          sr_updated_at: null,
        });
        this.clearOp();
        return null as T;
      }
      case "online_order_choose_manual": {
        const courier = args.p_courier as string;
        if (o.status === "packed" && o.courier === courier) {
          return { status: o.status, sr_order_id: null, changed: false } as T;
        }
        if (
          o.status !== "processed" || o.courier !== null || o.op_action !== null
        ) {
          throw raised(
            fn,
            `choose_manual: order must be processed for Shiprocket with no action in progress`,
          );
        }
        Object.assign(o, {
          status: "packed",
          courier,
          courier_name: courier === "porter" ? "Porter" : "Bindal's Creation",
          porter_fare: courier === "porter" ? args.p_fare : null,
          chosen_courier_id: null,
          chosen_rate: null,
          process_error: null,
        });
        return {
          status: o.status,
          sr_order_id: o.sr_order_id,
          changed: true,
        } as T;
      }
      case "online_order_manual_advance": {
        if (!isManualCourier(o.courier)) throw raised(fn, `manual_advance: order ${o.order_ref} is not a manual delivery`);
        const ranks = ["processed", "packed", "shipped", "out_for_delivery", "delivered"];
        const from = ranks.indexOf(o.status);
        const to = ranks.indexOf(args.p_target as string);
        if (from < 0) throw raised(fn, `manual_advance: order ${o.order_ref} cannot advance from status ${o.status}`);
        if (from >= to) return { status: o.status, bill_id: o.bill_id, changed: false } as T;
        if (from < 2 && to >= 2) o.bill_id = this.billId;
        o.status = args.p_target as string;
        return { status: o.status, bill_id: o.bill_id, changed: true } as T;
      }
      case "online_order_set_manual_tracking": {
        if (!isManualCourier(o.courier)) throw raised(fn, `set_manual_tracking: order ${o.order_ref} is not a manual delivery`);
        if (!["processed", "packed", "shipped", "out_for_delivery", "delivered"].includes(o.status)) {
          throw raised(fn, `set_manual_tracking: order ${o.order_ref} cannot take a tracking number in status ${o.status}`);
        }
        const name = (args.p_carrier as string | null) ?? (o.courier === "porter" ? "Porter" : "Bindal's Creation");
        Object.assign(o, { courier_name: name, manual_tracking_number: args.p_tracking_number });
        return { changed: true, courier_name: name, tracking_number: o.manual_tracking_number } as T;
      }
      case "online_order_mark_collected":
        if (o.status !== "ready_for_pickup") throw raised(fn, `mark_collected: order must be ready for pickup`);
        Object.assign(o, { status: "delivered", delivered_at: "2026-10-30T10:00:00Z" });
        return { status: o.status, delivered_at: o.delivered_at } as T;
      case "online_return_open":
        return "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as T;
      case "online_return_cancel":
        return null as T;
      case "online_return_preview":
        return { credit_part: 100, gateway_part: 400, shipping: 0, total: 500 } as T;
      case "online_return_receive":
        return { status: "refunded", refund_id: "refund-return", refund: { total: 500 } } as T;
      case "online_return_photo_path":
        return `${o.id}/${args.p_return_id}/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.${args.p_ext}` as T;
      case "online_return_add_photo":
        return "ffffffff-ffff-4fff-8fff-ffffffffffff" as T;
      case "online_packed_photo_path":
        return `${args.p_order_id}/packed/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.${args.p_ext}` as T;
      case "online_packed_photo_add":
        return "ffffffff-ffff-4fff-8fff-ffffffffffff" as T;
      case "online_packed_photo_remove":
        return (this.packedPhotoPaths.get(args.p_photo_id as string) ?? null) as T;
      case "online_order_apply_tracking":
        return { matched: true, changed: true, status: args.p_status } as T;
      default:
        throw new Error(`FakeDb: unexpected rpc ${fn}`);
    }
  }
}

type Method = keyof ShiprocketClient;

export class FakeShiprocket implements ShiprocketClient {
  calls: { method: Method; args: unknown[] }[] = [];
  /** Methods that fail on their next call only. */
  failOnce = new Set<Method>();
  /** HTTP status of an injected failure (200 = Shiprocket answered and refused). */
  failStatus = 200;
  /** Methods that wait on this promise before answering. */
  gates = new Map<Method, Promise<void>>();
  /** Answer for courierOptions(). */
  options: CourierOption[] = [];
  /** Answer for walletBalance(). */
  balance: number | null = 1000;
  trackResult: TrackResult = {
    hasData: true,
    shipmentStatusId: 7,
    currentStatus: "DELIVERED",
    trackUrl: "https://shiprocket.co/tracking/AWB1",
    etd: null,
  };

  count(method: Method): number {
    return this.calls.filter((c) => c.method === method).length;
  }

  methods(): Method[] {
    return this.calls.map((c) => c.method);
  }

  private async hit(method: Method, args: unknown[]): Promise<void> {
    this.calls.push({ method, args });
    const gate = this.gates.get(method);
    if (gate) await gate;
    if (this.failOnce.delete(method)) throw new ShiprocketError(this.failStatus, `${method}: injected failure`);
  }

  async token() {
    await this.hit("token", []);
    return "t";
  }
  async postcodeDetails(pincode: string): Promise<PostcodeDetails | null> {
    await this.hit("postcodeDetails", [pincode]);
    return { state: "Uttar Pradesh", city: "Ghaziabad" };
  }
  async rate(input: { deliveryPincode: string; weightKg: number; declaredValue: number }): Promise<RateQuote | null> {
    await this.hit("rate", [input]);
    return null;
  }
  async rates(input: { deliveryPincode: string; weightKg: number; declaredValue: number }): Promise<ShippingRates> {
    await this.hit("rates", [input]);
    return { standard: null, express: null };
  }
  async courierOptions(
    input: { deliveryPincode: string; pkg: PackageInput; declaredValue: number },
  ): Promise<CourierOption[]> {
    await this.hit("courierOptions", [input]);
    return structuredClone(this.options);
  }
  async walletBalance(): Promise<number | null> {
    await this.hit("walletBalance", []);
    return this.balance;
  }
  async createOrder(input: SrOrderInput, fallbackEmail: string): Promise<SrOrderIds> {
    await this.hit("createOrder", [input, fallbackEmail]);
    return { srOrderId: 111, shipmentId: 222 };
  }
  async updateOrder(input: SrOrderInput, fallbackEmail: string): Promise<SrOrderIds> {
    await this.hit("updateOrder", [input, fallbackEmail]);
    return { srOrderId: 111, shipmentId: 222 };
  }
  async assignAwb(shipmentId: number, courierId?: number): Promise<AwbResult> {
    await this.hit("assignAwb", [shipmentId, courierId]);
    return { awb: "AWB1", courierId: 10, courierName: "Delhivery" };
  }
  async pickup(shipmentId: number): Promise<PickupResult> {
    await this.hit("pickup", [shipmentId]);
    return { scheduledDate: "2026-10-24", tokenNumber: "PK1" };
  }
  async manifest(shipmentId: number, srOrderId: number): Promise<string> {
    await this.hit("manifest", [shipmentId, srOrderId]);
    return "https://example.test/manifest.pdf";
  }
  async label(shipmentId: number): Promise<string> {
    await this.hit("label", [shipmentId]);
    return "https://example.test/label.pdf";
  }
  async cancel(srOrderIds: number[]): Promise<void> {
    await this.hit("cancel", [srOrderIds]);
  }
  async cancelAwbs(awbs: string[]): Promise<void> {
    await this.hit("cancelAwbs", [awbs]);
  }
  async track(awb: string): Promise<TrackResult> {
    await this.hit("track", [awb]);
    return structuredClone(this.trackResult);
  }
}
