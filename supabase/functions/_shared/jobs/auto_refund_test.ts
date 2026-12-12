import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import {
  ALERT_AFTER_ATTEMPTS,
  checkOpenAutoRefunds,
  isAlreadyRefundedError,
  reissueId,
  runAutoRefund,
} from "./auto_refund.ts";
import { alertEmail, sendAlert } from "./auto_refund_alert.ts";
import { handlerFor } from "./index.ts";
import { toOrderJob } from "../../run-jobs/handler.ts";
import { handler as webhook } from "../../cashfree-webhook/handler.ts";
import { reconcilePayment } from "../confirm.ts";
import { CashfreeError, type CfRefund } from "../cashfree.ts";
import { handler as runJobsHandler } from "../../run-jobs/handler.ts";
import { confirmLikeDb, CRON_SECRET, FakeStore, fakeJobQueue, order, signedWebhook, testDeps } from "../pay_testing.ts";
import type { OrderRow } from "../context.ts";

/** A late payment on an expired order whose holds are gone: the webhook records one owed refund. */
async function owed(o: OrderRow = order({ status: "expired" })) {
  const store = new FakeStore();
  store.orders.push(o);
  store.impls.online_order_confirm_payment = confirmLikeDb(store, { holdsGone: true });
  const deps = testDeps({ store });
  const queue = fakeJobQueue(store);
  deps.cashfree.pay(o);
  await reconcilePayment(deps, o.order_ref);
  const job = queue.of("auto_refund")[0];
  const run = (attempts = 1) => runAutoRefund(deps, queue.asOrderJob(job, attempts));
  return { store, deps, cashfree: deps.cashfree, queue, job, run };
}

const refundIds = (cf: { refunds: Map<string, unknown> }) => [...cf.refunds.keys()];

Deno.test("reissueId: base, then -R<n> within 40 chars", () => {
  assertEquals(reissueId("AUTO-WEB-000001-pay-1", 0), "AUTO-WEB-000001-pay-1");
  assertEquals(reissueId("AUTO-WEB-000001-pay-1", 1), "AUTO-WEB-000001-pay-1-R1");
  const long = "AUTO-WEB-000001-1234567890123456789012345";
  assertEquals(reissueId(long, 2).length, 40);
});

Deno.test("auto_refund: Cashfree refuses the create → job throws (run-jobs retries), next run refunds exactly once", async () => {
  const { cashfree, store, run } = await owed();
  cashfree.refundError = new CashfreeError(0, "timeout", "POST /refunds: timed out");
  await assertRejects(() => run(1), CashfreeError);
  assertEquals(refundIds(cashfree), []);
  cashfree.refundError = null;
  assertEquals(await run(2), "created");
  assertEquals(await run(3), "live", "a rerun finds the live refund and creates nothing");
  assertEquals(cashfree.createdRefunds, [{ orderRef: "WEB-000001", refundId: "AUTO-WEB-000001-pay-1", amount: 1080 }]);
  assertEquals(store.callsTo("online_order_log_event").filter((a) => a.p_kind === "auto_refund_created").length, 1);
});

Deno.test("auto_refund: a definite 4xx for an id Cashfree already holds counts as created", async () => {
  const { cashfree, run } = await owed();
  await run();
  cashfree.refunds.clear();
  cashfree.refundError = new CashfreeError(400, "refund_id_already_exists", "dup");
  await assertRejects(() => run(), CashfreeError, "dup", "not found on re-read → still a failure");
  cashfree.refunds.set("WEB-000001/AUTO-WEB-000001-pay-1", { cfRefundId: "c", refundId: "AUTO-WEB-000001-pay-1", status: "PENDING", amount: 1080 });
  cashfree.getRefund = (() => {
    let first = true;
    return (ref: string, id: string) => {
      if (first) return (first = false, Promise.resolve(null));
      return Promise.resolve(cashfree.refunds.get(`${ref}/${id}`) ?? null);
    };
  })();
  assertEquals(await run(), "created");
});

Deno.test("auto_refund: CANCELLED refund → reissued as -R1, shop alerted once; never two live refunds", async () => {
  const { cashfree, queue, run } = await owed();
  await run();
  cashfree.refunds.get("WEB-000001/AUTO-WEB-000001-pay-1")!.status = "CANCELLED";
  assertEquals(await run(), "created");
  assertEquals(refundIds(cashfree), ["WEB-000001/AUTO-WEB-000001-pay-1", "WEB-000001/AUTO-WEB-000001-pay-1-R1"]);
  assertEquals(await run(), "live", "R1 is live: nothing new");
  assertEquals(cashfree.createdRefunds.map((r) => r.refundId), ["AUTO-WEB-000001-pay-1", "AUTO-WEB-000001-pay-1-R1"]);
  const alerts = queue.of("auto_refund_alert");
  assertEquals(alerts.map((a) => [a.ref_id, a.data.alert, a.data.refund_status, a.data.next_refund_id]), [
    ["AUTO-WEB-000001-pay-1", "refund_dead", "CANCELLED", "AUTO-WEB-000001-pay-1-R1"],
  ]);
});

Deno.test("auto_refund: every reissue dead → order flagged for a manual refund, one alert per dead id", async () => {
  const { cashfree, store, queue, run } = await owed();
  for (let i = 0; i < 3; i++) {
    await run();
    for (const r of cashfree.refunds.values()) r.status = "REJECTED";
  }
  assertEquals(await run(), "exhausted");
  assertEquals(await run(), "exhausted");
  assertEquals(cashfree.createdRefunds.length, 3);
  assertEquals(queue.of("auto_refund_alert").map((a) => a.data.next_refund_id), ["AUTO-WEB-000001-pay-1-R1", "AUTO-WEB-000001-pay-1-R2", null]);
  assertStringIncludes(String(store.callsTo("online_order_set_problem").at(-1)?.p_problem), "refund it manually");
});

Deno.test("auto_refund: repeated failure → shop alerted once, from attempt 3 on", async () => {
  const { cashfree, queue, run } = await owed();
  cashfree.refundError = new CashfreeError(503, "http_503", "down");
  for (let a = 1; a <= 6; a++) await assertRejects(() => run(a), CashfreeError);
  const alerts = queue.of("auto_refund_alert");
  assertEquals(alerts.map((x) => [x.ref_id, x.data.alert, x.data.attempts]), [
    ["AUTO-WEB-000001-pay-1:failing", "refund_failing", ALERT_AFTER_ATTEMPTS],
  ]);
});

Deno.test("auto_refund: webhook + poll + concurrent job runs → one owed job, one refund at Cashfree", async () => {
  const { deps, store, cashfree, queue, run } = await owed();
  const success = {
    type: "PAYMENT_SUCCESS_WEBHOOK",
    data: { order: { order_id: "WEB-000001" }, payment: { cf_payment_id: "pay-1", payment_status: "SUCCESS" } },
  };
  assertEquals((await webhook(await signedWebhook(success), deps)).status, 200);
  await reconcilePayment(deps, "WEB-000001"); // order-status poll / expiry sweep
  assertEquals(queue.of("auto_refund").length, 1);
  await Promise.all([run(), run(), run()]);
  await reconcilePayment(deps, "WEB-000001");
  await run();
  assertEquals(refundIds(cashfree), ["WEB-000001/AUTO-WEB-000001-pay-1"]);
  assertEquals(new Set(cashfree.createdRefunds.map((r) => r.refundId)), new Set(["AUTO-WEB-000001-pay-1"]));
  assertEquals(store.callsTo("online_auto_refund_owed").length, 4, "recorded by every path, kept once");
});

Deno.test("auto_refund: a payment that confirmed the order is never refunded", async () => {
  const { store, cashfree, queue, run } = await owed();
  store.orders[0].status = "paid"; // e.g. staff fixed the order by hand
  assertEquals(await run(), "skipped_confirmed");
  assertEquals(cashfree.createdRefunds, []);
  assertEquals(queue.of("auto_refund_alert").map((a) => a.data.alert), ["payment_confirmed_order"]);
});

Deno.test("webhook: CANCELLED AUTO refund → its job runs again (re-reads Cashfree) and reissues", async () => {
  const { deps, cashfree, queue, job, run } = await owed();
  await run();
  job.status = "done";
  cashfree.refunds.get("WEB-000001/AUTO-WEB-000001-pay-1")!.status = "CANCELLED";
  const kicks = deps.kicks.n;
  const body = {
    type: "REFUND_STATUS_WEBHOOK",
    data: { refund: { refund_id: "AUTO-WEB-000001-pay-1", order_id: "WEB-000001", refund_status: "CANCELLED" } },
  };
  assertEquals((await webhook(await signedWebhook(body), deps)).status, 200);
  assertEquals(job.status, "pending");
  assertEquals(deps.kicks.n, kicks + 1);
  assertEquals(await run(), "created");
  assertEquals(cashfree.createdRefunds.at(-1)?.refundId, "AUTO-WEB-000001-pay-1-R1");
  // A SUCCESS status only logs.
  job.status = "done";
  const ok = { type: "REFUND_STATUS_WEBHOOK", data: { refund: { ...body.data.refund, refund_id: "AUTO-WEB-000001-pay-1-R1", refund_status: "SUCCESS" } } };
  await webhook(await signedWebhook(ok), deps);
  assertEquals(job.status, "done");
  assertEquals(queue.of("auto_refund").length, 1);
});

Deno.test("webhook: owed-refund record fails → 500 so Cashfree redelivers", async () => {
  const { deps, store } = await owed();
  store.impls.online_auto_refund_owed = () => {
    throw new Error("db down");
  };
  const success = { type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "WEB-000001" } } };
  assertEquals((await webhook(await signedWebhook(success), deps)).status, 500);
});

Deno.test("run-jobs: job data reaches the handler; both kinds dispatch", () => {
  const j = toOrderJob({ id: "j", order_id: "o", kind: "auto_refund", ref_id: "AUTO-WEB-000001-pay-1", attempts: 1, data: { amount: 5 } });
  assertEquals([j.kind, j.data], ["auto_refund:AUTO-WEB-000001-pay-1", { amount: 5 }]);
  assertEquals(handlerFor(j.kind) !== null, true);
  assertEquals(handlerFor("auto_refund_alert:AUTO-WEB-000001-pay-1:failing") !== null, true);
});

Deno.test("auto_refund_alert: emails the shop; unsent mail or no inbox throws so it retries", async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const ctx = (result: unknown, shopEmail = "shop@example.com") => ({
    mailer: { send: (m: { to: string; subject: string; text: string }) => (sent.push(m), Promise.resolve(result)) },
    env: { siteUrl: "https://site", shopEmail },
  });
  const job = {
    id: "j",
    order_id: "o",
    kind: "auto_refund_alert:AUTO-WEB-000001-pay-1",
    attempts: 1,
    data: { alert: "refund_dead", order_ref: "WEB-000001", refund_id: "AUTO-WEB-000001-pay-1", refund_status: "CANCELLED", next_refund_id: null, amount: 1080, cf_payment_id: "pay-1", reason: "holds_unavailable" },
  };
  await sendAlert(ctx({ sent: true }), job);
  assertEquals(sent[0].to, "shop@example.com");
  assertEquals(sent[0].subject, "Automatic refund needs attention: WEB-000001");
  assertStringIncludes(sent[0].text, "refund it manually");
  await assertRejects(() => sendAlert(ctx({ sent: false, reason: "no creds" }), job), Error, "mail not sent");
  await assertRejects(() => sendAlert(ctx({ sent: true }, ""), job), Error, "not set");
  assertStringIncludes(alertEmail({ ...job.data, next_refund_id: "AUTO-WEB-000001-pay-1-R1" }, "s").text, "sent again as AUTO-WEB-000001-pay-1-R1");
});

// ---- Cashfree already refunded / over-refund cap (sandbox 2026-12-12, API 2026-01-01) ----

const BASE = "AUTO-WEB-000001-pay-1";
const capError = () =>
  new CashfreeError(400, "refund_post_failed", "POST /orders/WEB-000001/refunds: Total amount of Refunds cannot be greater than the transaction amount");
/** A refund Cashfree made on its own (duplicate / late payment auto refund). */
const cashfreeAutoRefund = (over: Partial<CfRefund> = {}): CfRefund => ({
  cfRefundId: "cf-auto-1",
  refundId: "cf-auto-1",
  status: "SUCCESS",
  amount: 1080,
  cfPaymentId: "pay-1",
  refundType: "PAYMENT_AUTO_REFUND",
  ...over,
});
const settlement = (job: { data: Record<string, unknown> }) => job.data.settlement as Record<string, unknown> | undefined;

Deno.test("isAlreadyRefundedError: refund_post_failed or an already-refunded message, never an ambiguous failure", () => {
  assertEquals(isAlreadyRefundedError(capError()), true);
  assertEquals(isAlreadyRefundedError(new CashfreeError(400, "http_400", "POST x: Payment has already been refunded")), true);
  assertEquals(isAlreadyRefundedError(new CashfreeError(400, "refund_amount_invalid", "bad amount")), false);
  assertEquals(isAlreadyRefundedError(new CashfreeError(502, "refund_post_failed", "gateway")), false);
  assertEquals(isAlreadyRefundedError(new Error("refund_post_failed")), false);
});

Deno.test("auto_refund: cap error and Cashfree already refunded the payment → settled as refunded by Cashfree, no alert, no retry", async () => {
  const { cashfree, queue, job, store, run } = await owed();
  // Cashfree's own auto refund lands between our pre-check and our create (the race the cap catches).
  let lists = 0;
  cashfree.listRefunds = () => Promise.resolve(lists++ === 0 ? [] : [cashfreeAutoRefund()]);
  cashfree.refundError = capError();
  assertEquals(await run(), "refunded_by_cashfree", "returns normally: run-jobs marks the job done");
  assertEquals(cashfree.createdRefunds, []);
  assertEquals(queue.of("auto_refund_alert"), []);
  assertEquals(store.callsTo("online_order_set_problem"), []);
  const st = settlement(job)!;
  assertEquals([st.by, st.final], ["cashfree", true]);
  assertStringIncludes(String(st.note), "already refunded at Cashfree");
  assertEquals(st.refunds, [{ refund_id: "cf-auto-1", cf_refund_id: "cf-auto-1", refund_type: "PAYMENT_AUTO_REFUND", status: "SUCCESS", amount: 1080 }]);
});

Deno.test("auto_refund: Cashfree refund already covers the payment before we try → nothing sent", async () => {
  const { cashfree, queue, job, run } = await owed();
  cashfree.refunds.set("WEB-000001/cf-auto-1", cashfreeAutoRefund({ status: "PENDING", refundType: "UNRECONCILED_AUTO_REFUND" }));
  // A refund on another payment of the same order does not count.
  cashfree.refunds.set("WEB-000001/cf-auto-2", cashfreeAutoRefund({ refundId: "cf-auto-2", cfPaymentId: "pay-9" }));
  assertEquals(await run(), "refunded_by_cashfree");
  assertEquals(cashfree.createdRefunds, []);
  assertEquals(queue.of("auto_refund_alert"), []);
  assertEquals([settlement(job)!.by, settlement(job)!.final], ["cashfree", false], "PENDING: the daily check follows it");
});

Deno.test("auto_refund: cap error with only a partial refund at Cashfree → shop alerted once, order flagged, not retried", async () => {
  const { cashfree, queue, job, store, run } = await owed();
  cashfree.refunds.set("WEB-000001/cf-auto-1", cashfreeAutoRefund({ amount: 500 }));
  cashfree.refunds.set("WEB-000001/cf-dead", cashfreeAutoRefund({ refundId: "cf-dead", status: "CANCELLED", amount: 580 }));
  cashfree.refundError = capError();
  assertEquals(await run(1), "capped", "returns normally: no endless retry");
  assertEquals(await run(2), "capped");
  const alerts = queue.of("auto_refund_alert");
  assertEquals(alerts.map((a) => [a.ref_id, a.data.alert, a.data.refunded_total, a.data.refund_id]), [
    [`${BASE}:capped`, "refund_capped", 500, BASE],
  ]);
  assertStringIncludes(String(store.callsTo("online_order_set_problem").at(-1)?.p_problem), "refund the rest by hand");
  assertEquals([settlement(job)!.by, settlement(job)!.final], ["staff", true]);
  assertStringIncludes(alertEmail(alerts[0].data, "https://site").text, "already refunded on that payment");
});

Deno.test("auto_refund: retries reuse one refund id per payment (Cashfree idempotency key)", async () => {
  const { cashfree, deps, queue, run } = await owed();
  const sent: string[] = [];
  const create = cashfree.createRefund.bind(cashfree);
  cashfree.createRefund = (ref, r) => (sent.push(r.refundId), create(ref, r));
  cashfree.refundError = new CashfreeError(0, "timeout", "POST /refunds: timed out");
  for (let a = 1; a <= 3; a++) await assertRejects(() => run(a), CashfreeError);
  cashfree.refundError = null;
  await reconcilePayment(deps, "WEB-000001"); // a redelivered webhook records nothing new
  assertEquals(await run(4), "created");
  assertEquals(await run(5), "live");
  assertEquals(sent, [BASE, BASE, BASE, BASE]);
  assertEquals(queue.of("auto_refund").map((j) => j.ref_id), [BASE]);
  assertEquals(cashfree.createdRefunds.map((r) => r.refundId), [BASE]);
});

// ---- daily open-refund check (run-jobs mode refund_check) ----

Deno.test("refund_check: a refund still PENDING after a day → shop emailed once, however often the check runs", async () => {
  const { deps, cashfree, queue, job, run } = await owed();
  await run();
  job.status = "done";
  assertEquals(await checkOpenAutoRefunds(deps), { checked: 1, completed: 0, stuck: 1, requeued: 0, errors: 0 });
  assertEquals(await checkOpenAutoRefunds(deps), { checked: 1, completed: 0, stuck: 1, requeued: 0, errors: 0 });
  const alerts = queue.of("auto_refund_alert");
  assertEquals(alerts.map((a) => [a.ref_id, a.data.alert, a.data.refund_id, a.data.refund_status]), [
    [`${BASE}:stuck`, "refund_stuck", BASE, "PENDING"],
  ]);
  assertStringIncludes(alertEmail(alerts[0].data, "s").text, "still PENDING at Cashfree");
  // It goes through: settled, and the check stops looking at it.
  cashfree.refunds.get(`WEB-000001/${BASE}`)!.status = "SUCCESS";
  assertEquals(await checkOpenAutoRefunds(deps), { checked: 1, completed: 1, stuck: 0, requeued: 0, errors: 0 });
  assertEquals([settlement(job)!.by, settlement(job)!.final], ["ours", true]);
  assertEquals(await checkOpenAutoRefunds(deps), { checked: 0, completed: 0, stuck: 0, requeued: 0, errors: 0 });
  assertEquals(queue.of("auto_refund_alert").length, 1);
  assertEquals(job.status, "done");
});

Deno.test("refund_check: refund cancelled and the webhook lost → its job runs again and reissues", async () => {
  const { deps, cashfree, job, run } = await owed();
  await run();
  job.status = "done";
  cashfree.refunds.get(`WEB-000001/${BASE}`)!.status = "CANCELLED";
  assertEquals((await checkOpenAutoRefunds(deps)).requeued, 1);
  assertEquals(job.status, "pending");
  assertEquals(await run(), "created");
  assertEquals(cashfree.createdRefunds.at(-1)?.refundId, `${BASE}-R1`);
});

Deno.test("refund_check: a Cashfree auto refund that was PENDING settles once it succeeds", async () => {
  const { deps, cashfree, queue, job, run } = await owed();
  cashfree.refunds.set("WEB-000001/cf-auto-1", cashfreeAutoRefund({ status: "PENDING" }));
  await run();
  job.status = "done";
  assertEquals((await checkOpenAutoRefunds(deps)).stuck, 1);
  assertEquals(queue.of("auto_refund_alert").map((a) => a.data.refund_id), ["cf-auto-1"]);
  cashfree.refunds.get("WEB-000001/cf-auto-1")!.status = "SUCCESS";
  assertEquals((await checkOpenAutoRefunds(deps)).completed, 1);
  assertEquals([settlement(job)!.by, settlement(job)!.final], ["cashfree", true]);
  assertEquals(cashfree.createdRefunds, []);
});

Deno.test("refund_check: one Cashfree error doesn't stop the check; run-jobs routes the mode", async () => {
  const { deps, cashfree, job, run } = await owed();
  await run();
  job.status = "done";
  cashfree.getRefund = () => Promise.reject(new CashfreeError(0, "timeout", "GET: timed out"));
  const res = await runJobsHandler(
    new Request("https://fn.test/run-jobs", { method: "POST", headers: { "x-cron-secret": CRON_SECRET }, body: '{"mode":"refund_check"}' }),
    { ...deps, jobContext: {} as never },
  );
  assertEquals(await res.json(), { mode: "refund_check", checked: 1, completed: 0, stuck: 0, requeued: 0, errors: 1 });
});
