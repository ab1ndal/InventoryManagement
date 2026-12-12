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
//
// Cashfree may refund a payment itself (PAYMENT_AUTO_REFUND / UNRECONCILED_AUTO_REFUND for
// duplicate or late payments; seen in production docs, never in sandbox) and caps the total
// refunded per payment: over the cap Create Refund answers HTTP 400 refund_post_failed "Total
// amount of Refunds cannot be greater than the transaction amount" (sandbox 2026-12-12). So
// before each create, and again when Cashfree refuses one that way, the job sums the payment's
// SUCCESS/PENDING refunds from List Refunds, whoever made them:
//   covers the amount  → settled (refunded by Cashfree), nothing sent
//   short of it (cap)  → the shop is emailed once, the order flagged, the job settled for
//                        staff: retrying a capped refund can never succeed
// What a job ended as is kept in order_jobs.data.settlement (online_auto_refund_settle);
// final=false means money is still moving, and checkOpenAutoRefunds (run-jobs mode
// refund_check, daily) re-reads those and the never-settled ones after 24 h.
import { type CashfreeClient, CashfreeError, type CfRefund, toCfAmount } from "../cashfree.ts";
import { createStore, errorMessage, logEvent, type Store } from "../context.ts";
import type { JobContext, OrderJob } from "./types.ts";

export const MAX_REISSUES = 2;
export const ALERT_AFTER_ATTEMPTS = 3;
/** Refund statuses after which no money moves on that refund (Cashfree refunds skill: CANCELLED, FAILED; REJECTED seen in our type). */
export const DEAD_REFUND_STATUSES: ReadonlySet<string> = new Set(["CANCELLED", "REJECTED", "FAILED"]);
/** Refund statuses counted as money going back when summing a payment's refunds. */
export const COUNTED_REFUND_STATUSES: ReadonlySet<string> = new Set(["SUCCESS", "PENDING"]);
/** run-jobs refund_check looks at auto refunds owed longer than this. */
export const OPEN_REFUND_MIN_AGE = "24 hours";
const UNPAID_ORDER_STATUSES = new Set(["pending_payment", "expired", "payment_failed"]);

/** n = 0 is the base id; reissues keep within Cashfree's 40-char refund_id limit. */
export function reissueId(base: string, n: number): string {
  return n === 0 ? base : `${base.slice(0, 37)}-R${n}`;
}

export type AutoRefundData = { order_ref: string; cf_payment_id: string; amount: number; reason: string };

export type AutoRefundAlert =
  | { alert: "refund_dead"; refund_id: string; refund_status: string; next_refund_id: string | null }
  | { alert: "refund_failing"; refund_id: string; attempts: number; error: string }
  | { alert: "payment_confirmed_order"; refund_id: string }
  | { alert: "refund_capped"; refund_id: string; refunded_total: number; error: string }
  | { alert: "refund_stuck"; refund_id: string; refund_status: string; since: string };

export type AutoRefundDeps = { store: Pick<Store, "rpc" | "orderById">; cashfree: CashfreeClient | null };

export type AutoRefundResult =
  | "created"
  | "live"
  | "exhausted"
  | "skipped_confirmed"
  | "refunded_by_cashfree"
  | "capped";

/** A refund as kept in order_jobs.data.settlement. */
export type SettledRefund = {
  refund_id: string;
  cf_refund_id: string;
  refund_type: string | null;
  status: string;
  amount: number;
};

/**
 * order_jobs.data.settlement: how an auto refund ended. final=true: nothing left to watch
 * (refund SUCCESS, or handed to staff with an alert). by:
 *   ours     our AUTO- refund
 *   cashfree Cashfree's own refunds already cover the payment (note says so)
 *   staff    could not be refunded automatically; the shop was emailed and the order flagged
 */
export type Settlement = {
  by: "ours" | "cashfree" | "staff";
  final: boolean;
  note: string;
  refunds: SettledRefund[];
};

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

/** Queues one shop email per key; false when that key was already queued. */
async function alert(deps: AutoRefundDeps, orderId: string, key: string, a: AutoRefundAlert, data: AutoRefundData): Promise<boolean> {
  return await deps.store.rpc<boolean>("online_auto_refund_alert", {
    p_order_id: orderId,
    p_key: key,
    p_data: { ...a, order_ref: data.order_ref, cf_payment_id: data.cf_payment_id, amount: data.amount, reason: data.reason },
  });
}

async function settle(deps: AutoRefundDeps, jobId: string, s: Settlement): Promise<void> {
  await deps.store.rpc("online_auto_refund_settle", { p_job_id: jobId, p_settlement: s });
}

function settled(r: CfRefund): SettledRefund {
  return { refund_id: r.refundId, cf_refund_id: r.cfRefundId, refund_type: r.refundType ?? null, status: r.status, amount: r.amount };
}

/** Cashfree's refusal when the payment is already (partly) refunded: retrying it never succeeds. */
export function isAlreadyRefundedError(err: unknown): boolean {
  return err instanceof CashfreeError && !err.ambiguous &&
    (err.code === "refund_post_failed" ||
      /already (been )?refunded|cannot be greater than the transaction amount/i.test(err.message));
}

/** SUCCESS/PENDING refunds Cashfree holds against this payment, ours or its own auto refunds. */
export async function refundedAtCashfree(
  cashfree: CashfreeClient,
  data: AutoRefundData,
): Promise<{ total: number; refunds: CfRefund[] }> {
  const refunds = (await cashfree.listRefunds(data.order_ref))
    .filter((r) => r.cfPaymentId === data.cf_payment_id && COUNTED_REFUND_STATUSES.has(r.status));
  return { total: toCfAmount(refunds.reduce((sum, r) => sum + r.amount, 0)), refunds };
}

/** Settles the job when Cashfree's refunds already cover the payment; true when they do. */
async function coveredByCashfree(
  deps: AutoRefundDeps,
  jobId: string,
  base: string,
  data: AutoRefundData,
  covered: { total: number; refunds: CfRefund[] },
): Promise<boolean> {
  if (covered.total < data.amount) return false;
  const final = covered.refunds.every((r) => r.status === "SUCCESS");
  const types = [...new Set(covered.refunds.map((r) => r.refundType ?? "unknown type"))].join(", ");
  logEvent("warn", "auto_refund_refunded_by_cashfree", { orderRef: data.order_ref, refundId: base, total: covered.total, final });
  await settle(deps, jobId, {
    by: "cashfree",
    final,
    note: `Payment ${data.cf_payment_id} is already refunded at Cashfree (₹${covered.total}, ${types}); no automatic refund sent`,
    refunds: covered.refunds.map(settled),
  });
  return true;
}

/** Cashfree refused the create as over-refunding: settle if covered, else hand to staff once. */
async function onCapped(
  deps: AutoRefundDeps & { cashfree: CashfreeClient },
  job: OrderJob,
  base: string,
  data: AutoRefundData,
  refundId: string,
  err: unknown,
): Promise<AutoRefundResult> {
  const covered = await refundedAtCashfree(deps.cashfree, data);
  if (await coveredByCashfree(deps, job.id, base, data, covered)) return "refunded_by_cashfree";
  const error = errorMessage(err).slice(0, 300);
  logEvent("error", "auto_refund_capped", { orderRef: data.order_ref, refundId, refundedTotal: covered.total, error });
  await alert(deps, job.order_id, `${base}:capped`, {
    alert: "refund_capped",
    refund_id: refundId,
    refunded_total: covered.total,
    error,
  }, data);
  await deps.store.rpc("online_order_set_problem", {
    p_order_ref: data.order_ref,
    p_problem: `Cashfree refused automatic refund of ₹${data.amount} (payment ${data.cf_payment_id}) as more than the payment; ` +
      `₹${covered.total} is refunded there: check and refund the rest by hand if owed`,
  });
  await settle(deps, job.id, {
    by: "staff",
    final: true,
    note: `Cashfree refused the refund (${error}); ₹${covered.total} refunded at Cashfree`,
    refunds: covered.refunds.map(settled),
  });
  return "capped";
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

async function attempt(
  deps: AutoRefundDeps & { cashfree: CashfreeClient },
  job: OrderJob,
  base: string,
  data: AutoRefundData,
): Promise<AutoRefundResult> {
  const order = await deps.store.orderById(job.order_id);
  if (!order) throw new Error(`auto_refund: order ${job.order_id} not found`);
  if (order.cf_payment_id === data.cf_payment_id && !UNPAID_ORDER_STATUSES.has(order.status)) {
    logEvent("error", "auto_refund_skipped_confirmed", { orderRef: data.order_ref, refundId: base, cfPaymentId: data.cf_payment_id });
    await alert(deps, job.order_id, `${base}:confirmed`, { alert: "payment_confirmed_order", refund_id: base }, data);
    await settle(deps, job.id, { by: "staff", final: true, note: "Not refunded: that payment confirmed the order", refunds: [] });
    return "skipped_confirmed";
  }
  for (let n = 0; n <= MAX_REISSUES; n++) {
    const refundId = reissueId(base, n);
    const existing = await deps.cashfree.getRefund(data.order_ref, refundId);
    if (!existing) {
      const covered = await refundedAtCashfree(deps.cashfree, data);
      if (await coveredByCashfree(deps, job.id, base, data, covered)) return "refunded_by_cashfree";
      let r: CfRefund;
      try {
        r = await create(deps.cashfree, data, refundId);
      } catch (err) {
        if (!isAlreadyRefundedError(err)) throw err;
        return await onCapped(deps, job, base, data, refundId, err);
      }
      logEvent("warn", "auto_refund_created", { orderRef: data.order_ref, refundId, amount: data.amount, reason: data.reason });
      await deps.store.rpc("online_order_log_event", {
        p_order_ref: data.order_ref,
        p_kind: "auto_refund_created",
        p_data: { refund_id: refundId, cf_refund_id: r.cfRefundId, amount: data.amount, reason: data.reason, refund_status: r.status },
      });
      return "created";
    }
    if (!DEAD_REFUND_STATUSES.has(existing.status)) {
      if (existing.status === "SUCCESS") {
        await settle(deps, job.id, { by: "ours", final: true, note: `Refunded as ${refundId}`, refunds: [settled(existing)] });
      }
      return "live";
    }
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
  await settle(deps, job.id, {
    by: "staff",
    final: true,
    note: `Every refund id was cancelled or failed at Cashfree (last ${reissueId(base, MAX_REISSUES)})`,
    refunds: [],
  });
  return "exhausted";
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

/** A done auto_refund job as online_auto_refund_open returns it. */
export type OpenAutoRefund = {
  id: string;
  order_id: string;
  ref_id: string;
  data: Record<string, unknown> | null;
  created_at: string;
};

export type OpenRefundOutcome = "completed" | "stuck" | "requeued";

/**
 * One owed refund that is not settled for good a day on: Cashfree says SUCCESS → settled;
 * still moving (PENDING, ONHOLD, ...) → the shop is emailed once (key <base>:stuck, so a
 * daily re-check never repeats it); nothing live and not covered → its job runs again.
 */
export async function checkOpenAutoRefund(
  deps: AutoRefundDeps & { cashfree: CashfreeClient },
  row: OpenAutoRefund,
): Promise<OpenRefundOutcome> {
  const job: OrderJob = { id: row.id, order_id: row.order_id, kind: `auto_refund:${row.ref_id}`, attempts: 0, data: row.data ?? {} };
  const { base, data } = parseJob(job);
  let live: CfRefund | null = null;
  for (let n = 0; n <= MAX_REISSUES && !live; n++) {
    const r = await deps.cashfree.getRefund(data.order_ref, reissueId(base, n));
    if (!r) break;
    if (!DEAD_REFUND_STATUSES.has(r.status)) live = r;
  }
  if (live?.status === "SUCCESS") {
    await settle(deps, job.id, { by: "ours", final: true, note: `Refunded as ${live.refundId}`, refunds: [settled(live)] });
    return "completed";
  }
  if (!live) {
    const covered = await refundedAtCashfree(deps.cashfree, data);
    if (!(await coveredByCashfree(deps, job.id, base, data, covered))) {
      await deps.store.rpc("online_auto_refund_recheck", { p_order_ref: data.order_ref, p_refund_id: base });
      logEvent("warn", "auto_refund_requeued", { orderRef: data.order_ref, refundId: base });
      return "requeued";
    }
    live = covered.refunds.find((r) => r.status !== "SUCCESS") ?? null;
    if (!live) return "completed";
  }
  logEvent("warn", "auto_refund_stuck", { orderRef: data.order_ref, refundId: live.refundId, status: live.status });
  await alert(deps, job.order_id, `${base}:stuck`, {
    alert: "refund_stuck",
    refund_id: live.refundId,
    refund_status: live.status,
    since: row.created_at,
  }, data);
  return "stuck";
}

/** run-jobs mode refund_check (daily): every auto refund owed over 24 h and not settled for good. */
export async function checkOpenAutoRefunds(
  deps: AutoRefundDeps,
): Promise<{ checked: number; completed: number; stuck: number; requeued: number; errors: number }> {
  const tally = { checked: 0, completed: 0, stuck: 0, requeued: 0, errors: 0 };
  const rows = (await deps.store.rpc<OpenAutoRefund[]>("online_auto_refund_open", { p_min_age: OPEN_REFUND_MIN_AGE })) ?? [];
  if (!deps.cashfree) {
    if (rows.length > 0) logEvent("warn", "refund_check_skipped_no_cashfree", { open: rows.length });
    return tally;
  }
  for (const row of rows) {
    tally.checked++;
    try {
      tally[await checkOpenAutoRefund({ ...deps, cashfree: deps.cashfree }, row)]++;
    } catch (err) {
      tally.errors++;
      logEvent("error", "refund_check_failed", { jobId: row.id, refundId: row.ref_id, error: errorMessage(err) });
    }
  }
  return tally;
}
