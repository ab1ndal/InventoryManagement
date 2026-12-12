// auto_refund:<base refund id> jobs: money Cashfree captured that we can't keep (late payment
// whose holds are gone, a second payment, an R4 mismatch). Queued by confirm.ts through
// online_auto_refund_owed (schema/migration_auto_refund_retry.sql), data
// {order_ref, cf_payment_id, amount, reason}. run-jobs retries a throw with backoff, forever
// for this kind; the shop is emailed once after ALERT_AFTER_ATTEMPTS failed tries.
//
// Cashfree is the record of what was refunded. Each pass walks the payment's refund ids in
// order, base then base-R1 .. base-R<MAX_REISSUES>:
//   no such refund         → create it (refund id = idempotency key, so a repeat or a racing
//                            pass returns the same refund) and stop
//   CANCELLED/REJECTED/FAILED → email the shop once for that id, try the next id
//   anything else (PENDING, SUCCESS, ONHOLD, ...) → a live refund exists, stop
// A new id is created only after every earlier id is dead, so one payment never has two live
// refunds. When every id is dead the order is flagged for a manual refund.
// A payment that confirmed the order is never refunded here.
import { type CashfreeClient, CashfreeError, type CfRefund, toCfAmount } from "../cashfree.ts";
import { createStore, errorMessage, logEvent, type Store } from "../context.ts";
import type { JobContext, OrderJob } from "./types.ts";

export const MAX_REISSUES = 2;
export const ALERT_AFTER_ATTEMPTS = 3;
/** Refund statuses after which no money moves on that refund (Cashfree refunds skill: CANCELLED, FAILED; REJECTED seen in our type). */
export const DEAD_REFUND_STATUSES: ReadonlySet<string> = new Set(["CANCELLED", "REJECTED", "FAILED"]);
const UNPAID_ORDER_STATUSES = new Set(["pending_payment", "expired", "payment_failed"]);

/** n = 0 is the base id; reissues keep within Cashfree's 40-char refund_id limit. */
export function reissueId(base: string, n: number): string {
  return n === 0 ? base : `${base.slice(0, 37)}-R${n}`;
}

export type AutoRefundData = { order_ref: string; cf_payment_id: string; amount: number; reason: string };

export type AutoRefundAlert =
  | { alert: "refund_dead"; refund_id: string; refund_status: string; next_refund_id: string | null }
  | { alert: "refund_failing"; refund_id: string; attempts: number; error: string }
  | { alert: "payment_confirmed_order"; refund_id: string };

export type AutoRefundDeps = { store: Pick<Store, "rpc" | "orderById">; cashfree: CashfreeClient | null };

export type AutoRefundResult = "created" | "live" | "exhausted" | "skipped_confirmed";

export function parseJob(job: OrderJob): { base: string; data: AutoRefundData } {
  const [kind, base, ...rest] = job.kind.split(":");
  const d = (job.data ?? {}) as Record<string, unknown>;
  const amount = Number(d.amount);
  if (
    kind !== "auto_refund" || !base?.startsWith("AUTO-") || rest.length > 0 ||
    typeof d.order_ref !== "string" || !d.order_ref || typeof d.cf_payment_id !== "string" || !d.cf_payment_id ||
    !Number.isFinite(amount) || amount <= 0
  ) {
    throw new Error(`auto_refund: bad job ${JSON.stringify({ kind: job.kind, data: job.data })}`);
  }
  return {
    base,
    data: { order_ref: d.order_ref, cf_payment_id: d.cf_payment_id, amount: toCfAmount(amount), reason: String(d.reason ?? "") },
  };
}

async function alert(deps: AutoRefundDeps, orderId: string, key: string, a: AutoRefundAlert, data: AutoRefundData) {
  await deps.store.rpc("online_auto_refund_alert", {
    p_order_id: orderId,
    p_key: key,
    p_data: { ...a, order_ref: data.order_ref, cf_payment_id: data.cf_payment_id, amount: data.amount, reason: data.reason },
  });
}

async function create(cashfree: CashfreeClient, data: AutoRefundData, refundId: string): Promise<CfRefund> {
  try {
    return await cashfree.createRefund(data.order_ref, {
      refundId,
      amount: data.amount,
      note: `Automatic refund: ${data.reason}`,
    });
  } catch (err) {
    // A definite 4xx may be Cashfree refusing a refund id it already accepted: look before failing.
    if (!(err instanceof CashfreeError) || err.ambiguous) throw err;
    const existing = await cashfree.getRefund(data.order_ref, refundId);
    if (!existing) throw err;
    return existing;
  }
}

async function attempt(deps: AutoRefundDeps & { cashfree: CashfreeClient }, job: OrderJob, base: string, data: AutoRefundData) {
  const order = await deps.store.orderById(job.order_id);
  if (!order) throw new Error(`auto_refund: order ${job.order_id} not found`);
  if (order.cf_payment_id === data.cf_payment_id && !UNPAID_ORDER_STATUSES.has(order.status)) {
    logEvent("error", "auto_refund_skipped_confirmed", { orderRef: data.order_ref, refundId: base, cfPaymentId: data.cf_payment_id });
    await alert(deps, job.order_id, `${base}:confirmed`, { alert: "payment_confirmed_order", refund_id: base }, data);
    return "skipped_confirmed" as const;
  }
  for (let n = 0; n <= MAX_REISSUES; n++) {
    const refundId = reissueId(base, n);
    const existing = await deps.cashfree.getRefund(data.order_ref, refundId);
    if (!existing) {
      const r = await create(deps.cashfree, data, refundId);
      logEvent("warn", "auto_refund_created", { orderRef: data.order_ref, refundId, amount: data.amount, reason: data.reason });
      await deps.store.rpc("online_order_log_event", {
        p_order_ref: data.order_ref,
        p_kind: "auto_refund_created",
        p_data: { refund_id: refundId, cf_refund_id: r.cfRefundId, amount: data.amount, reason: data.reason, refund_status: r.status },
      });
      return "created" as const;
    }
    if (!DEAD_REFUND_STATUSES.has(existing.status)) return "live" as const;
    const next = n < MAX_REISSUES ? reissueId(base, n + 1) : null;
    logEvent("error", "auto_refund_dead", { orderRef: data.order_ref, refundId, status: existing.status, next });
    await alert(deps, job.order_id, refundId, {
      alert: "refund_dead",
      refund_id: refundId,
      refund_status: existing.status,
      next_refund_id: next,
    }, data);
  }
  await deps.store.rpc("online_order_set_problem", {
    p_order_ref: data.order_ref,
    p_problem: `Automatic refund of ₹${data.amount} (payment ${data.cf_payment_id}) was cancelled or failed ${
      MAX_REISSUES + 1
    } times at Cashfree: refund it manually`,
  });
  return "exhausted" as const;
}

export async function runAutoRefund(deps: AutoRefundDeps, job: OrderJob): Promise<AutoRefundResult> {
  const { base, data } = parseJob(job);
  try {
    if (!deps.cashfree) throw new Error("auto_refund: Cashfree is not configured");
    return await attempt({ ...deps, cashfree: deps.cashfree }, job, base, data);
  } catch (err) {
    if (job.attempts >= ALERT_AFTER_ATTEMPTS) {
      try {
        await alert(deps, job.order_id, `${base}:failing`, {
          alert: "refund_failing",
          refund_id: base,
          attempts: job.attempts,
          error: errorMessage(err).slice(0, 300),
        }, data);
      } catch (alertErr) {
        logEvent("error", "auto_refund_alert_failed", { orderRef: data.order_ref, refundId: base, error: errorMessage(alertErr) });
      }
    }
    throw err;
  }
}

export async function handle(ctx: JobContext, job: OrderJob): Promise<void> {
  const result = await runAutoRefund({ store: createStore(ctx.db), cashfree: ctx.cashfree }, job);
  logEvent("info", "auto_refund_job", { jobId: job.id, kind: job.kind, result });
}
