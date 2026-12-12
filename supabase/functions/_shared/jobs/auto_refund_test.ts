import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { ALERT_AFTER_ATTEMPTS, reissueId, runAutoRefund } from "./auto_refund.ts";
import { alertEmail, sendAlert } from "./auto_refund_alert.ts";
import { handlerFor } from "./index.ts";
import { toOrderJob } from "../../run-jobs/handler.ts";
import { handler as webhook } from "../../cashfree-webhook/handler.ts";
import { reconcilePayment } from "../confirm.ts";
import { CashfreeError } from "../cashfree.ts";
import { confirmLikeDb, FakeStore, fakeJobQueue, order, signedWebhook, testDeps } from "../pay_testing.ts";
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
  assertEquals(reissueId("AUTO-WEB-000001", 0), "AUTO-WEB-000001");
  assertEquals(reissueId("AUTO-WEB-000001", 1), "AUTO-WEB-000001-R1");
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
  assertEquals(cashfree.createdRefunds, [{ orderRef: "WEB-000001", refundId: "AUTO-WEB-000001", amount: 1080 }]);
  assertEquals(store.callsTo("online_order_log_event").filter((a) => a.p_kind === "auto_refund_created").length, 1);
});

Deno.test("auto_refund: a definite 4xx for an id Cashfree already holds counts as created", async () => {
  const { cashfree, run } = await owed();
  await run();
  cashfree.refunds.clear();
  cashfree.refundError = new CashfreeError(400, "refund_id_already_exists", "dup");
  await assertRejects(() => run(), CashfreeError, "dup", "not found on re-read → still a failure");
  cashfree.refunds.set("WEB-000001/AUTO-WEB-000001", { cfRefundId: "c", refundId: "AUTO-WEB-000001", status: "PENDING", amount: 1080 });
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
  cashfree.refunds.get("WEB-000001/AUTO-WEB-000001")!.status = "CANCELLED";
  assertEquals(await run(), "created");
  assertEquals(refundIds(cashfree), ["WEB-000001/AUTO-WEB-000001", "WEB-000001/AUTO-WEB-000001-R1"]);
  assertEquals(await run(), "live", "R1 is live: nothing new");
  assertEquals(cashfree.createdRefunds.map((r) => r.refundId), ["AUTO-WEB-000001", "AUTO-WEB-000001-R1"]);
  const alerts = queue.of("auto_refund_alert");
  assertEquals(alerts.map((a) => [a.ref_id, a.data.alert, a.data.refund_status, a.data.next_refund_id]), [
    ["AUTO-WEB-000001", "refund_dead", "CANCELLED", "AUTO-WEB-000001-R1"],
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
  assertEquals(queue.of("auto_refund_alert").map((a) => a.data.next_refund_id), ["AUTO-WEB-000001-R1", "AUTO-WEB-000001-R2", null]);
  assertStringIncludes(String(store.callsTo("online_order_set_problem").at(-1)?.p_problem), "refund it manually");
});

Deno.test("auto_refund: repeated failure → shop alerted once, from attempt 3 on", async () => {
  const { cashfree, queue, run } = await owed();
  cashfree.refundError = new CashfreeError(503, "http_503", "down");
  for (let a = 1; a <= 6; a++) await assertRejects(() => run(a), CashfreeError);
  const alerts = queue.of("auto_refund_alert");
  assertEquals(alerts.map((x) => [x.ref_id, x.data.alert, x.data.attempts]), [
    ["AUTO-WEB-000001:failing", "refund_failing", ALERT_AFTER_ATTEMPTS],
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
  assertEquals(refundIds(cashfree), ["WEB-000001/AUTO-WEB-000001"]);
  assertEquals(new Set(cashfree.createdRefunds.map((r) => r.refundId)), new Set(["AUTO-WEB-000001"]));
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
  cashfree.refunds.get("WEB-000001/AUTO-WEB-000001")!.status = "CANCELLED";
  const kicks = deps.kicks.n;
  const body = {
    type: "REFUND_STATUS_WEBHOOK",
    data: { refund: { refund_id: "AUTO-WEB-000001", order_id: "WEB-000001", refund_status: "CANCELLED" } },
  };
  assertEquals((await webhook(await signedWebhook(body), deps)).status, 200);
  assertEquals(job.status, "pending");
  assertEquals(deps.kicks.n, kicks + 1);
  assertEquals(await run(), "created");
  assertEquals(cashfree.createdRefunds.at(-1)?.refundId, "AUTO-WEB-000001-R1");
  // A SUCCESS status only logs.
  job.status = "done";
  const ok = { type: "REFUND_STATUS_WEBHOOK", data: { refund: { ...body.data.refund, refund_id: "AUTO-WEB-000001-R1", refund_status: "SUCCESS" } } };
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
  const j = toOrderJob({ id: "j", order_id: "o", kind: "auto_refund", ref_id: "AUTO-WEB-000001", attempts: 1, data: { amount: 5 } });
  assertEquals([j.kind, j.data], ["auto_refund:AUTO-WEB-000001", { amount: 5 }]);
  assertEquals(handlerFor(j.kind) !== null, true);
  assertEquals(handlerFor("auto_refund_alert:AUTO-WEB-000001:failing") !== null, true);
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
    kind: "auto_refund_alert:AUTO-WEB-000001",
    attempts: 1,
    data: { alert: "refund_dead", order_ref: "WEB-000001", refund_id: "AUTO-WEB-000001", refund_status: "CANCELLED", next_refund_id: null, amount: 1080, cf_payment_id: "pay-1", reason: "holds_unavailable" },
  };
  await sendAlert(ctx({ sent: true }), job);
  assertEquals(sent[0].to, "shop@example.com");
  assertEquals(sent[0].subject, "Automatic refund needs attention: WEB-000001");
  assertStringIncludes(sent[0].text, "refund it manually");
  await assertRejects(() => sendAlert(ctx({ sent: false, reason: "no creds" }), job), Error, "mail not sent");
  await assertRejects(() => sendAlert(ctx({ sent: true }, ""), job), Error, "not set");
  assertStringIncludes(alertEmail({ ...job.data, next_refund_id: "AUTO-WEB-000001-R1" }, "s").text, "sent again as AUTO-WEB-000001-R1");
});
