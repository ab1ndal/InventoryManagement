/**
 * POST order-status (plan Task 5, R5, R10; HTTP contract).
 *
 * Access: `accessToken` matching the stored hash (online_order_access_ok),
 * or a verified JWT whose user owns the order. Unknown ref, wrong token and
 * rate-limited callers all get the same 404 body.
 *
 * A pending order is reconciled with Cashfree here (same path as the
 * webhook), so a missed webhook still converges while the shopper watches.
 *
 * R5 keeps an order payable after a failed or abandoned attempt, so the
 * status stays pending_payment. When Cashfree's latest attempt failed or was
 * dropped (and none is SUCCESS or PENDING), `paymentRetry` hands back the
 * order's own live session: the shopper pays the SAME Cashfree order again,
 * so a retry can never open a second payable order. Only the attempt's
 * outcome is returned, never Cashfree's error text or payment method.
 */

import { hashIp, optionalUser } from "../_shared/http.ts";
import {
  ApiError,
  type AppDeps,
  browserEndpoint,
  errorMessage,
  logEvent,
  readJsonBody,
  sha256Hex,
} from "../_shared/context.ts";
import type { CashfreeEnv, CfPayment } from "../_shared/cashfree.ts";
import { reconcilePayment } from "../_shared/confirm.ts";
import { packedPhotoUrlsOrNone } from "../_shared/packedPhotos.ts";

/** Failed lookups per IP hash per hour before every answer becomes 404. */
export const STATUS_FAILURE_LIMIT = 20;
const REF_RE = /^WEB-\d{6,}$/;

export type OrderStatusResponse = {
  orderRef: string;
  status: string;
  fulfilment: "ship" | "pickup";
  courier: "shiprocket" | "porter" | "self" | null;
  courierName: string | null;
  /** A manual delivery's carrier tracking number, typed by staff; null for Shiprocket (see trackingUrl). */
  trackingNumber: string | null;
  statusTimes: Record<string, string> | null;
  deliveryCity: string | null;
  deliveryPincode: string | null;
  packedPhotos: string[];
  items: {
    name: string;
    size: string | null;
    color: string | null;
    qty: number;
    status: string;
    imageUrl: string | null;
  }[];
  totals: {
    subtotal: number;
    promoDiscount: number;
    shipping: number;
    voucherApplied: number;
    creditApplied: number;
    gatewayAmount: number;
  };
  trackingUrl: string | null;
  leftoverVoucher: { code: string; value: number } | null;
  /** Set only while the order is pending and Cashfree's latest attempt failed or was dropped. */
  paymentRetry: PaymentRetry | null;
};

export type LastAttempt = "failed" | "dropped";
type PaymentRetry = { lastAttempt: LastAttempt; paymentSessionId: string; cashfreeMode: CashfreeEnv };

const ENDED_ATTEMPT: Partial<Record<CfPayment["status"], LastAttempt>> = { FAILED: "failed", USER_DROPPED: "dropped" };

function attemptOrder(a: CfPayment, b: CfPayment): number {
  return (Date.parse(a.time ?? "") || 0) - (Date.parse(b.time ?? "") || 0) ||
    a.cfPaymentId.localeCompare(b.cfPaymentId, "en", { numeric: true });
}

/** The latest attempt's outcome when it ended without money; null while any attempt succeeded or is still running. */
export function lastEndedAttempt(payments: CfPayment[]): LastAttempt | null {
  if (payments.some((p) => p.status === "SUCCESS" || p.status === "PENDING")) return null;
  const latest = [...payments].sort(attemptOrder).at(-1);
  return latest ? ENDED_ATTEMPT[latest.status] ?? null : null;
}

/** `_order_tracking_json` in schema/migration_online_orders_customer_tracking.sql. */
type OrderTracking = {
  status_times: Record<string, string>;
  delivery_city: string | null;
  delivery_pincode: string | null;
  item_images: Record<string, string>;
};

const notFound = () => new ApiError(404, "not_found", "order not found");

export function handler(req: Request, deps: AppDeps): Promise<Response> {
  return browserEndpoint(req, deps.env.allowedOrigins, "order_status", async (): Promise<OrderStatusResponse> => {
    const body = await readJsonBody(req);
    const ref = typeof body.orderRef === "string" ? body.orderRef.trim().toUpperCase() : "";
    const token = typeof body.accessToken === "string" ? body.accessToken.trim() : "";
    const user = await optionalUser(req, deps.verifyJwt, deps.env.anonKey ? [deps.env.anonKey] : []);

    const ipHash = deps.env.ipHashSalt ? await hashIp(req, deps.env.ipHashSalt) : null;
    const limitKey = ipHash ? `status-ip:${ipHash}` : null;
    if (limitKey && (await deps.store.recentStatusFailures(limitKey)) >= STATUS_FAILURE_LIMIT) throw notFound();
    const deny = async () => {
      if (limitKey) await deps.store.recordStatusFailure(limitKey);
      return notFound();
    };

    if (!REF_RE.test(ref) || (!token && !user)) throw await deny();
    let order = await deps.store.orderByRef(ref);
    if (!order) throw await deny();
    const allowed = token
      ? await deps.store.rpc<boolean>("online_order_access_ok", { p_order_ref: ref, p_token_hash: await sha256Hex(token) })
      : order.auth_user_id !== null && order.auth_user_id === user?.id;
    if (!allowed) throw await deny();

    let paymentRetry: PaymentRetry | null = null;
    if (order.status === "pending_payment" || (order.status === "expired" && order.cf_payment_id === null)) {
      try {
        const r = await reconcilePayment(deps, ref);
        if (r.outcome !== "not_paid" && r.outcome !== "not_configured") order = (await deps.store.orderByRef(ref)) ?? order;
        if (r.outcome === "not_paid" && r.paymentSessionId && order.status === "pending_payment" && deps.cashfree) {
          const lastAttempt = lastEndedAttempt(await deps.cashfree.getPayments(ref));
          if (lastAttempt) paymentRetry = { lastAttempt, paymentSessionId: r.paymentSessionId, cashfreeMode: deps.env.cashfreeMode };
        }
      } catch (err) {
        // The shopper keeps polling; the webhook or the expiry sweep settles it.
        logEvent("warn", "order_status_reconcile_failed", { orderRef: ref, error: errorMessage(err) });
      }
    }

    const items = await deps.store.orderItems(order.id);
    const leftoverValue = order.leftover_voucher_id ? await deps.store.voucherValue(order.leftover_voucher_id) : null;
    let tracking: OrderTracking | null = null;
    try {
      tracking = await deps.store.rpc<OrderTracking | null>("_order_tracking_json", { p_order_id: order.id });
    } catch (err) {
      // These details only reassure; the order's status must still reach a shopper waiting on payment.
      logEvent("warn", "order_status_tracking_failed", { orderRef: ref, error: errorMessage(err) });
    }
    return {
      orderRef: order.order_ref,
      status: order.status,
      fulfilment: order.fulfilment,
      courier: order.courier,
      courierName: order.courier_name,
      trackingNumber: order.manual_tracking_number,
      statusTimes: tracking?.status_times ?? null,
      deliveryCity: tracking?.delivery_city ?? null,
      deliveryPincode: tracking?.delivery_pincode ?? null,
      packedPhotos: await packedPhotoUrlsOrNone(deps, order.id, order.order_ref),
      items: items.map((i) => ({
        name: i.product_name,
        productId: i.productid,
        size: i.size,
        color: i.color,
        qty: i.qty,
        status: i.status,
        imageUrl: tracking?.item_images[String(i.line_no)] ?? null,
      })),
      totals: {
        subtotal: order.subtotal,
        promoDiscount: order.promo_discount,
        shipping: order.shipping,
        voucherApplied: order.voucher_applied,
        creditApplied: order.credit_applied,
        gatewayAmount: order.gateway_amount,
      },
      trackingUrl: order.awb
        ? `https://shiprocket.co/tracking/${encodeURIComponent(order.awb)}`
        : order.courier === "porter"
        ? order.manual_tracking_url
        : null,
      leftoverVoucher: order.leftover_voucher_id && leftoverValue !== null
        ? { code: order.leftover_voucher_id, value: leftoverValue }
        : null,
      paymentRetry,
    };
  });
}
