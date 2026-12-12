import { assert, assertEquals } from "@std/assert";
import { type Deps, handler } from "./index.ts";
import { fakeCourierOption, FakeDb, FakeShiprocket, FULL_PLAN, ITEM_A, ITEM_B, ORDER_ID } from "../_shared/process_fakes.ts";
import type { ProcessPlan } from "../_shared/process.ts";
import type { SrOrderInput } from "../_shared/shiprocket.ts";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const SUPER = "22222222-2222-4222-8222-222222222222";
const SHOPPER = "33333333-3333-4333-8333-333333333333";
const TOKENS: Record<string, string> = { "admin-jwt": ADMIN, "super-jwt": SUPER, "shopper-jwt": SHOPPER };
const ORIGIN = "https://www.bindalscreations.com";

function setup(
  order: ConstructorParameters<typeof FakeDb>[0] = {},
  plan: ProcessPlan = FULL_PLAN,
  rebookApiCancel = false,
) {
  const db = new FakeDb(order, plan);
  const sr = new FakeShiprocket();
  const storageCalls: Record<string, unknown>[] = [];
  const deps: Deps = {
    db,
    shiprocket: sr,
    shopEmail: "shop@example.com",
    verifyJwt: (jwt) => Promise.resolve(TOKENS[jwt] ? { id: TOKENS[jwt] } : null),
    isAdmin: (id) => Promise.resolve(id === ADMIN || id === SUPER),
    isSuperadmin: (id) => Promise.resolve(id === SUPER),
    storage: {
      createUploadUrl: (path) => {
        storageCalls.push({ fn: "upload", path });
        return Promise.resolve({
          uploadUrl: `https://storage.test/upload/${path}?token=t`,
          token: "t",
        });
      },
      removeObject: (path) => {
        storageCalls.push({ fn: "remove", path });
        return path.startsWith("stuck/") ? Promise.reject(new Error("storage down")) : Promise.resolve();
      },
      createViewUrl: (path, seconds) => {
        storageCalls.push({ fn: "view", path, seconds });
        return Promise.resolve(path.startsWith("gone/") ? null : `https://storage.test/view/${path}`);
      },
    },
    publicKeys: ["anon-key"],
    allowedOrigins: [ORIGIN],
    rebookApiCancel,
  };
  const call = async (body: unknown, jwt = "admin-jwt") => {
    const res = await handler(
      new Request("http://local/admin-order-action", {
        method: "POST",
        headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify(body),
      }),
      deps,
    );
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  return { db, sr, deps, call, storageCalls };
}

const PROCESS = { action: "process", orderId: ORDER_ID, opKey: "op-1" };
const STEPS = ["assignAwb", "pickup", "manifest", "label"] as const;
/**
 * The process action now only claims a Shiprocket order at 'processed' with a saved shipper
 * (Choose); these tests run it on a Process claimed from 'paid' before Confirm stock existed,
 * which the same op key resumes (quoted / cheapest courier, category package).
 */
const LEGACY = {
  status: "processing",
  op_key: "op-1",
  op_action: "process",
  op_lease_until: null,
};

Deno.test("non-admin JWT → 403, no DB call", async () => {
  const { db, call } = setup();
  const r = await call(PROCESS, "shopper-jwt");
  assertEquals(r.status, 403);
  assertEquals(r.body.code, "forbidden");
  assertEquals(db.calls.length, 0);
});

Deno.test("anon key bearer → 401", async () => {
  const { call } = setup();
  assertEquals((await call(PROCESS, "anon-key")).status, 401);
});

Deno.test("preflight from the allowed origin → 204 with CORS; CORS echoed on POST", async () => {
  const { deps, call } = setup();
  const pre = await handler(new Request("http://local/x", { method: "OPTIONS", headers: { origin: ORIGIN } }), deps);
  assertEquals(pre.status, 204);
  assertEquals(pre.headers.get("access-control-allow-origin"), ORIGIN);
  const r = await call({ action: "nope" });
  assertEquals(r.status, 400);
  assertEquals(r.headers.get("access-control-allow-origin"), ORIGIN);
});

Deno.test("set_availability → DB function with actor; returns the order", async () => {
  const { db, call } = setup();
  const r = await call({ action: "set_availability", orderId: ORDER_ID, itemId: ITEM_B, availableQty: 1 });
  assertEquals(r.status, 200);
  assertEquals(r.body.ok, true);
  assertEquals(r.body.order.id, ORDER_ID);
  assertEquals(db.calls, [{
    fn: "online_order_set_availability",
    args: { p_order_id: ORDER_ID, p_item_id: ITEM_B, p_available_qty: 1, p_actor: ADMIN },
  }]);
});

Deno.test("set_availability refused by the DB → 409 bad_state; bad qty → 400", async () => {
  const { call } = setup({ status: "packed" });
  const r = await call({ action: "set_availability", orderId: ORDER_ID, itemId: ITEM_B, availableQty: 1 });
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  const bad = await call({ action: "set_availability", orderId: ORDER_ID, itemId: ITEM_B, availableQty: -1 });
  assertEquals([bad.status, bad.body.code], [400, "invalid_request"]);
});

Deno.test("process happy path: steps in order, checkpoints after each, marks packed", async () => {
  const { db, sr, call } = setup(LEGACY);
  const r = await call(PROCESS);
  assertEquals(r.status, 200);
  assertEquals(r.body.billId, 9001);
  assertEquals(r.body.order.status, "packed");
  assertEquals(sr.methods(), ["assignAwb", "pickup", "manifest", "label"]);
  assertEquals(sr.calls[0].args, [222, 10]); // quoted courier preferred
  assertEquals(sr.calls[2].args, [222, 111]);
  // the lease is renewed (same op key) right before each Shiprocket call
  assertEquals(db.fns(), [
    "online_order_claim",
    "online_order_prepare_process",
    "online_order_claim",
    "checkpoint:awb_attempt",
    "checkpoint:awb",
    "online_order_claim",
    "checkpoint:pickup",
    "online_order_claim",
    "checkpoint:manifest",
    "online_order_claim",
    "checkpoint:label",
    "online_order_mark_packed",
  ]);
  const packed = db.calls.at(-1)!.args;
  assertEquals(packed.p_shipment, {
    awb: "AWB1",
    courier_id: 10,
    courier_name: "Delhivery",
    manifest_url: "https://example.test/manifest.pdf",
    label_url: "https://example.test/label.pdf",
  });
});

Deno.test("process with partial availability updates the Shiprocket order first", async () => {
  const plan: ProcessPlan = {
    shippable_items: [{ item_id: ITEM_A, units: 1, paid_value: 3000 }, { item_id: ITEM_B, units: 1, paid_value: 500 }],
    all_unavailable: false,
    refund_id: "refund-unavail",
  };
  const { db, sr, call } = setup(LEGACY, plan);
  const r = await call(PROCESS);
  assertEquals(r.status, 200);
  assertEquals(r.body.refundId, "refund-unavail");
  assertEquals(sr.methods(), ["updateOrder", "assignAwb", "pickup", "manifest", "label"]);
  const input = sr.calls[0].args[0] as SrOrderInput;
  assertEquals(input.items.map((i) => [i.sku, i.units, i.sellingPrice]), [["BC25001-M-Red", 1, 3000], [
    "BC25002-L-Blue",
    1,
    500,
  ]]);
  assertEquals(input.subTotal, 3500);
  assertEquals(input.weightKg, 2.5);
  assertEquals(db.fns().slice(2, 4), ["online_order_claim", "checkpoint:sr_update"]);
});

Deno.test("process when the create job never succeeded runs it inline first", async () => {
  const { sr, call } = setup({
    ...LEGACY,
    sr_order_id: null,
    sr_shipment_id: null,
  });
  const r = await call(PROCESS);
  assertEquals(r.status, 200);
  assertEquals(sr.methods(), ["createOrder", "assignAwb", "pickup", "manifest", "label"]);
});

for (const failing of STEPS) {
  Deno.test(`process: ${failing} fails → 502 courier_error; retry resumes without repeating earlier calls`, async () => {
    const { db, sr, call } = setup(LEGACY);
    sr.failOnce.add(failing);
    // A timeout: assignAwb must not fall back to another courier after one.
    sr.failStatus = 0;
    const first = await call(PROCESS);
    assertEquals([first.status, first.body.code], [502, "courier_error"]);
    assertEquals(db.order.status, "processing");
    assert(String(db.order.process_error).includes("injected failure"));
    assertEquals(db.fns().at(-1), "checkpoint:error");

    const retry = await call({ action: "retry", orderId: ORDER_ID });
    assertEquals(retry.status, 200, JSON.stringify(retry.body));
    assertEquals(retry.body.order.status, "packed");
    assertEquals(retry.body.billId, 9001);
    for (const step of STEPS) {
      assertEquals(sr.count(step), step === failing ? 2 : 1, `${step} calls after ${failing} failed`);
    }
    // retry reused the stored op key (initial claims and per-step renewals alike)
    const claims = db.calls.filter((c) => c.fn === "online_order_claim").map((c) => c.args.p_op_key);
    assertEquals(new Set(claims), new Set(["op-1"]));
  });
}

Deno.test("concurrent process with another op key → 409 busy, first still completes", async () => {
  const { sr, call } = setup(LEGACY);
  let release!: () => void;
  sr.gates.set("assignAwb", new Promise<void>((r) => (release = r)));
  const first = call(PROCESS);
  while (sr.count("assignAwb") === 0) await new Promise((r) => setTimeout(r, 0));
  const second = await call({ ...PROCESS, opKey: "op-2" });
  assertEquals([second.status, second.body.code], [409, "busy"]);
  release();
  const done = await first;
  assertEquals(done.status, 200);
  assertEquals(sr.count("assignAwb"), 1);
});

Deno.test("retry while a live process holds the lease → 409 busy, no Shiprocket call", async () => {
  const { sr, call } = setup({
    status: "processing",
    op_key: "op-1",
    op_action: "process",
    op_lease_until: new Date(Date.now() + 60_000).toISOString(),
  });
  const r = await call({ action: "retry", orderId: ORDER_ID });
  assertEquals([r.status, r.body.code], [409, "busy"]);
  assertEquals(sr.calls.length, 0);
});

Deno.test("process refuses an order that is not mid-Process: packed, or paid (stock not confirmed yet) → 409 bad_state", async () => {
  for (const status of ["packed", "paid"]) {
    const { call } = setup({ status });
    const r = await call(PROCESS);
    assertEquals([r.status, r.body.code], [409, "bad_state"], status);
  }
});

Deno.test("all units unavailable → Shiprocket order cancelled, refund returned, no AWB", async () => {
  const { db, sr, call } = setup(LEGACY, {
    shippable_items: [],
    all_unavailable: true,
    refund_id: "refund-all",
  });
  const r = await call(PROCESS);
  assertEquals(r.status, 200);
  assertEquals(r.body.refundId, "refund-all");
  assertEquals(r.body.order.status, "cancelled");
  assertEquals(sr.methods(), ["cancel"]);
  assertEquals(sr.calls[0].args, [[111]]);
  assertEquals(db.order.problem, null);
});

Deno.test("cancel before AWB: DB cancel + refund, then Shiprocket order cancelled", async () => {
  const { db, sr, call } = setup();
  const r = await call({ action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: "customer asked", requestedBy: "shop" });
  assertEquals(r.status, 200);
  assertEquals(r.body.refundId, "refund-cancel");
  assertEquals(r.body.order.status, "cancelled");
  assertEquals(db.fns(), ["online_order_claim", "online_order_cancel"]);
  assertEquals(db.calls[1].args, {
    p_order_id: ORDER_ID,
    p_actor: ADMIN,
    p_reason: "customer asked",
    p_requested_by: "shop",
    p_refund_choice: "original",
  });
  assertEquals(sr.methods(), ["cancel"]);
  assertEquals(sr.calls[0].args, [[111]]);
});

Deno.test("cancel after AWB: no Shiprocket cancel, problem set, still cancelled + refunded", async () => {
  const { db, sr, call } = setup({ awb: "AWB9" });
  const r = await call({ action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: "customer asked", requestedBy: "shop" });
  assertEquals(r.status, 200);
  assertEquals(r.body.refundId, "refund-cancel");
  assertEquals(sr.calls.length, 0);
  assert(String(db.order.problem).startsWith("Cancel the AWB in Shiprocket dashboard"));
  assertEquals(db.order.status, "cancelled");
});

Deno.test("cancel: Shiprocket cancel failure → problem set, order still cancelled", async () => {
  const { db, sr, call } = setup();
  sr.failOnce.add("cancel");
  const r = await call({ action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: "customer asked", requestedBy: "shop" });
  assertEquals(r.status, 200);
  assert(String(db.order.problem).includes("Shiprocket cancel failed"));
});

Deno.test("cancel while processing → 409 busy; missing reason → 400", async () => {
  const { call } = setup({
    status: "processing",
    op_key: "op-1",
    op_action: "process",
    op_lease_until: new Date(Date.now() + 60_000).toISOString(),
  });
  const r = await call({ action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: "x", requestedBy: "shop" });
  assertEquals([r.status, r.body.code], [409, "busy"]);
  const noReason = await call({ action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: " ", requestedBy: "shop" });
  assertEquals(noReason.status, 400);
});

const CANCEL = { action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: "customer asked" };

Deno.test("cancel: customer asks for store credit before shipping → choice passed to the DB cancel", async () => {
  const { db, call } = setup();
  const r = await call({ ...CANCEL, requestedBy: "customer", refundChoice: "store_credit" });
  assertEquals([r.status, r.body.order.status], [200, "cancelled"]);
  assertEquals(db.fns(), ["online_order_claim", "online_order_cancel"]);
  assertEquals(
    [db.calls[1].args.p_requested_by, db.calls[1].args.p_refund_choice],
    ["customer", "store_credit"],
  );
});

Deno.test("cancel: refundChoice defaults to the original payment", async () => {
  const { db, call } = setup();
  const r = await call({ ...CANCEL, requestedBy: "customer" });
  assertEquals(r.status, 200);
  assertEquals(
    [db.calls[1].args.p_requested_by, db.calls[1].args.p_refund_choice],
    ["customer", "original"],
  );
});

Deno.test("cancel: requestedBy required; bad requestedBy / refundChoice → 400, nothing called", async () => {
  for (
    const body of [
      CANCEL,
      { ...CANCEL, requestedBy: "staff" },
      { ...CANCEL, requestedBy: "customer", refundChoice: "credit" },
    ]
  ) {
    const { db, sr, call } = setup();
    const r = await call(body);
    assertEquals([r.status, r.body.code], [400, "invalid_request"], JSON.stringify(body));
    assertEquals([db.calls, sr.methods()], [[], []]);
  }
});

Deno.test("cancel: store credit when the shop cancels → 400 credit_needs_customer, nothing called", async () => {
  const { db, sr, call } = setup();
  const r = await call({ ...CANCEL, requestedBy: "shop", refundChoice: "store_credit" });
  assertEquals([r.status, r.body.code], [400, "credit_needs_customer"]);
  assertEquals([db.calls, sr.methods(), db.order.status], [[], [], "paid"]);
});

Deno.test("cancel: store credit after the order shipped → 409 already_shipped, nothing called", async () => {
  for (const status of ["shipped", "out_for_delivery", "delivered", "rto", "rto_received"]) {
    const { db, sr, call } = setup({ status });
    const r = await call({ ...CANCEL, requestedBy: "customer", refundChoice: "store_credit" });
    assertEquals([r.status, r.body.code], [409, "already_shipped"], status);
    assertEquals([db.calls, sr.methods()], [[], []], status);
  }
});

Deno.test("retry on a paid order: resets jobs, never creates a Shiprocket order (made at booking)", async () => {
  const { db, sr, call } = setup({ sr_order_id: null, sr_shipment_id: null });
  db.jobsReset = 1;
  const r = await call({ action: "retry", orderId: ORDER_ID });
  assertEquals(r.status, 200);
  assertEquals(db.fns(), ["online_job_retry"]);
  assertEquals(sr.methods(), []);
  assertEquals(r.body.order.sr_order_id, null);
});

Deno.test("rto_received only records the parcel: no refund yet", async () => {
  const { call } = setup({ status: "rto" });
  const r = await call({ action: "rto_received", orderId: ORDER_ID });
  assertEquals(r.status, 200);
  assertEquals(r.body.refundId, null);
  assertEquals(r.body.order.status, "rto_received");
});

Deno.test("rto_check maps camelCase items and note to the RPC → refund id", async () => {
  const { db, call } = setup({ status: "rto_received" });
  const r = await call({
    action: "rto_check",
    orderId: ORDER_ID,
    items: [{ itemId: ITEM_A, receivedUnits: 1, restockUnits: 0 }],
    note: " stained ",
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.refundId, "refund-rto");
  assertEquals(r.body.order.id, ORDER_ID);
  assertEquals(db.calls[0], {
    fn: "online_order_rto_check",
    args: {
      p_order_id: ORDER_ID,
      p_actor: ADMIN,
      p_items: [{ item_id: ITEM_A, received_units: 1, restock_units: 0 }],
      p_note: "stained",
    },
  });
});

Deno.test("rto_check input validation → 400, no DB call; DB refusal → 409 bad_state", async () => {
  const { db, call } = setup({ status: "rto" });
  for (
    const items of [
      undefined,
      [],
      [{ itemId: ITEM_A, receivedUnits: 1, restockUnits: 2 }],
      [{ itemId: ITEM_A, receivedUnits: -1, restockUnits: 0 }],
      [{ itemId: "x", receivedUnits: 1, restockUnits: 1 }],
    ]
  ) assertEquals((await call({ action: "rto_check", orderId: ORDER_ID, items })).status, 400);
  assertEquals((await call({ action: "rto_check", orderId: "x", items: [] })).status, 400);
  assertEquals(db.calls.length, 0);
  const r = await call({
    action: "rto_check",
    orderId: ORDER_ID,
    items: [{ itemId: ITEM_A, receivedUnits: 1, restockUnits: 1 }],
  });
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  assert(r.body.error.includes("mark the parcel received"));
});

Deno.test("set_live: admin → 403; superadmin → DB function", async () => {
  const { db, call } = setup();
  const denied = await call({ action: "set_live", live: true });
  assertEquals(denied.status, 403);
  assertEquals(db.calls.length, 0);
  const ok = await call({ action: "set_live", live: true }, "super-jwt");
  assertEquals(ok.status, 200);
  assertEquals(ok.body, { ok: true, order: null, live: true });
  assertEquals(db.calls, [{ fn: "online_set_checkout_live", args: { p_live: true, p_actor: SUPER } }]);
});

Deno.test("cancel on an order a rebook already cancelled → 200 with the order, no refundId", async () => {
  const { db, sr, call } = setup({ status: "cancelled" });
  const r = await call({ action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: "customer asked", requestedBy: "shop" });
  assertEquals(r.status, 200);
  assertEquals(r.body.ok, true);
  assertEquals(r.body.order.status, "cancelled");
  assert(!("refundId" in r.body));
  assertEquals(db.fns(), ["online_order_claim"]);
  assertEquals(sr.calls.length, 0);
});

const STUCK = { status: "processing", op_key: "op-1", op_action: "process", op_lease_until: "2026-10-26T00:00:00Z" };
const PACKED = { status: "packed", awb: "AWB1", label_url: "https://example.test/label.pdf", bill_id: 9001 };
const SEND_BACK = { action: "send_back", orderId: ORDER_ID, opKey: "sb-1" };
const REBOOK = { action: "rebook", orderId: ORDER_ID, opKey: "rb-1", parcelLost: false, note: "wrong item packed" };

Deno.test("send_back: cancels the AWB and returns the order back in paid", async () => {
  const { db, sr, call } = setup({ ...STUCK, awb: "AWB1" }, FULL_PLAN, true);
  const r = await call(SEND_BACK);
  assertEquals(r.status, 200);
  assertEquals(r.body.ok, true);
  assertEquals(r.body.order.status, "paid");
  assert(!("refundId" in r.body));
  assertEquals(sr.methods(), ["cancelAwbs"]);
  assertEquals(db.fns(), ["online_order_claim", "checkpoint:sr_cancelled", "online_order_send_back"]);
});

Deno.test("send_back: live Process → 409 busy; paid order → 409 bad_state; missing opKey → 400", async () => {
  const live = setup({ ...STUCK, op_lease_until: new Date(Date.now() + 60_000).toISOString() });
  const busy = await live.call(SEND_BACK);
  assertEquals([busy.status, busy.body.code], [409, "busy"]);
  const paid = setup();
  const r = await paid.call(SEND_BACK);
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  assertEquals((await paid.call({ action: "send_back", orderId: ORDER_ID })).status, 400);
});

Deno.test("send_back: courier cancel fails → 502 courier_error with the problem text", async () => {
  const { sr, call } = setup({ ...STUCK, awb: "AWB1" }, FULL_PLAN, true);
  sr.failOnce.add("cancelAwbs");
  const r = await call(SEND_BACK);
  assertEquals([r.status, r.body.code], [502, "courier_error"]);
  assertEquals(r.body.error, "Cancel AWB AWB1 / Shiprocket order 111 in Shiprocket dashboard");
});

Deno.test("manual cancel confirmation by an admin → 403, no DB call", async () => {
  const { db, call } = setup(PACKED);
  const r = await call({ ...REBOOK, manualCancelConfirmed: true });
  assertEquals([r.status, r.body.code], [403, "forbidden"]);
  const sb = await call({ ...SEND_BACK, manualCancelConfirmed: true });
  assertEquals(sb.status, 403);
  assertEquals(db.calls.length, 0);
});

Deno.test("manual cancel confirmation by a superadmin finalizes without the API", async () => {
  const { db, sr, call } = setup(PACKED);
  const r = await call({ ...REBOOK, manualCancelConfirmed: true }, "super-jwt");
  assertEquals(r.status, 200);
  assertEquals(r.body.order.status, "paid");
  assertEquals(sr.calls.length, 0);
  assertEquals(db.fns(), ["online_order_claim", "online_order_confirm_manual_cancel", "online_order_rebook"]);
  assertEquals(db.calls[1].args, { p_order_id: ORDER_ID, p_actor: SUPER, p_op_key: "rb-1" });
});

Deno.test("rebook with REBOOK_API_CANCEL off and no confirmation → 502 asking for manual confirmation", async () => {
  const { db, sr, call } = setup(PACKED);
  const r = await call(REBOOK);
  assertEquals([r.status, r.body.code], [502, "courier_error"]);
  assertEquals(
    r.body.error,
    "Courier booking AWB AWB1 must be cancelled in the Shiprocket dashboard; a superadmin then confirms it here.",
  );
  assertEquals(sr.calls.length, 0);
  assertEquals(db.order.status, "packed");
});

Deno.test("rebook with REBOOK_API_CANCEL on: parcel lost, nothing left → cancelled with refundId", async () => {
  const { sr, call } = setup(PACKED, FULL_PLAN, true);
  const r = await call({ ...REBOOK, parcelLost: true });
  assertEquals(r.status, 200);
  assertEquals(r.body.refundId, "refund-rebook");
  assertEquals(r.body.order.status, "cancelled");
  assertEquals(sr.methods(), ["cancelAwbs"]);
});

Deno.test("rebook note required (400)", async () => {
  const { db, call } = setup(PACKED);
  const r = await call({ ...REBOOK, note: "  " });
  assertEquals([r.status, r.body.code], [400, "invalid_request"]);
  assertEquals((await call({ ...REBOOK, note: undefined })).status, 400);
  assertEquals(db.calls.length, 0);
});

Deno.test("rebook parcelLost must be boolean (400); manualCancelConfirmed must be boolean (400)", async () => {
  const { db, call } = setup(PACKED);
  assertEquals((await call({ ...REBOOK, parcelLost: "yes" })).status, 400);
  assertEquals((await call({ ...REBOOK, parcelLost: undefined })).status, 400);
  assertEquals((await call({ ...REBOOK, manualCancelConfirmed: "true" })).status, 400);
  assertEquals(db.calls.length, 0);
});

const RELEASE = { action: "release_op", orderId: ORDER_ID, opKey: "rb-1" };

Deno.test("release_op: abandons a rebook claim (any admin) → 200 with the order, op cleared", async () => {
  const { db, sr, call } = setup({ ...PACKED, op_key: "rb-1", op_action: "rebook", op_lease_until: new Date(Date.now() + 60_000).toISOString() });
  const r = await call(RELEASE);
  assertEquals(r.status, 200);
  assertEquals(r.body.ok, true);
  assertEquals(r.body.order.status, "packed");
  assertEquals(r.body.order.op_action, null);
  assertEquals(db.calls, [{ fn: "online_order_release_op", args: { p_order_id: ORDER_ID, p_actor: ADMIN, p_op_key: "rb-1" } }]);
  assertEquals(sr.calls.length, 0);
});

Deno.test("release_op: send_back released → stalled Process again (lease expired, Retry can resume)", async () => {
  const { db, call } = setup({ ...STUCK, op_key: "sb-1", op_action: "send_back", op_lease_until: new Date(Date.now() + 60_000).toISOString() });
  const r = await call({ ...RELEASE, opKey: "sb-1" });
  assertEquals(r.status, 200);
  assertEquals([r.body.order.status, r.body.order.op_action, r.body.order.op_key], ["processing", "process", "sb-1"]);
  assert(Date.parse(db.order.op_lease_until!) < Date.now());
});

Deno.test("release_op refused by the DB (booking already cancelled / other key, live lease) → 409 bad_state", async () => {
  const cancelled = setup({ ...PACKED, op_key: "rb-1", op_action: "rebook", sr_cancelled_op_key: "rb-1", op_lease_until: new Date(Date.now() + 60_000).toISOString() });
  const r = await cancelled.call(RELEASE);
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  assert(r.body.error.includes("release: courier booking already cancelled — finish the action"), r.body.error);
  assertEquals(cancelled.db.order.op_action, "rebook");
  const live = setup({ ...PACKED, op_key: "rb-other", op_action: "rebook", op_lease_until: new Date(Date.now() + 60_000).toISOString() });
  assertEquals((await live.call(RELEASE)).body.code, "bad_state");
});

Deno.test("release_op: opKey and orderId required (400), no DB call", async () => {
  const { db, call } = setup(PACKED);
  assertEquals((await call({ action: "release_op", orderId: ORDER_ID })).status, 400);
  assertEquals((await call({ action: "release_op", orderId: "x", opKey: "k" })).status, 400);
  assertEquals(db.calls.length, 0);
});
const RETURN_ID = "99999999-9999-4999-8999-999999999999";
const PHOTO_ID = "88888888-8888-4888-8888-888888888888";
const OPEN_RETURN = {
  action: "return_open",
  orderId: ORDER_ID,
  reason: "damaged_wrong",
  contactedAt: "2026-10-20T10:00:00Z",
  items: [{ itemId: ITEM_A, units: 1 }],
  note: "torn seam",
  refundChoice: "store_credit",
};

Deno.test("mark_delivered: admin → 403, no DB call; superadmin → RPC with actor", async () => {
  const body = {
    action: "mark_delivered",
    orderId: ORDER_ID,
    deliveredAt: "2026-10-20T10:00:00Z",
    reason: "courier confirmed",
  };
  const { db, call } = setup();
  const denied = await call(body);
  assertEquals([denied.status, denied.body.code], [403, "forbidden"]);
  assertEquals(db.calls.length, 0);
  const ok = await call(body, "super-jwt");
  assertEquals(ok.status, 200);
  assertEquals(db.calls, [{
    fn: "online_order_mark_delivered",
    args: {
      p_order_id: ORDER_ID,
      p_actor: SUPER,
      p_delivered_at: "2026-10-20T10:00:00Z",
      p_reason: "courier confirmed",
    },
  }]);
  assertEquals((await call({ ...body, reason: " " }, "super-jwt")).status, 400);
  assertEquals(
    (await call({ ...body, deliveredAt: "yesterday" }, "super-jwt")).status,
    400,
  );
});

Deno.test("return_open passes the superadmin flag (false for admin, true for superadmin) and returns returnId", async () => {
  const { db, call } = setup();
  const a = await call(OPEN_RETURN);
  assertEquals(a.status, 200);
  assertEquals(a.body.returnId, "dddddddd-dddd-4ddd-8ddd-dddddddddddd");
  assertEquals(db.calls[0].args.p_is_superadmin, false);
  await call({ ...OPEN_RETURN, overrideReason: "VIP" }, "super-jwt");
  assertEquals(db.calls[1].args.p_is_superadmin, true);
  assertEquals(db.calls[1].args.p_override_reason, "VIP");
  assertEquals(db.calls[0].args.p_items, [{ item_id: ITEM_A, units: 1 }]);
  assertEquals(db.calls[0].args.p_refund_choice, "store_credit");
  await call({ ...OPEN_RETURN, refundChoice: "original" });
  assertEquals(db.calls[2].args.p_refund_choice, "original");
});

Deno.test("return_open input validation → 400, no DB call", async () => {
  const { db, call } = setup();
  for (
    const bad of [
      { ...OPEN_RETURN, note: undefined },
      { ...OPEN_RETURN, reason: "regret" },
      { ...OPEN_RETURN, items: [{ itemId: ITEM_A, units: 1.5 }] },
      { ...OPEN_RETURN, refundChoice: undefined },
      { ...OPEN_RETURN, refundChoice: "voucher" },
    ]
  ) assertEquals((await call(bad)).status, 400);
  assertEquals(db.calls.length, 0);
});

Deno.test("return_open refused by the DB → 409 bad_state with the message", async () => {
  const { db, call } = setup();
  db.rpcRaises.set("online_return_open", "outside the 48 h window");
  const r = await call(OPEN_RETURN);
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  assert(r.body.error.includes("outside the 48 h window"));
});

Deno.test("return_photo_url: ext from content type, path from the RPC, orderId/path fields ignored", async () => {
  const { db, call, storageCalls } = setup();
  db.returnOrders.set(RETURN_ID, ORDER_ID);
  const r = await call({
    action: "return_photo_url",
    returnId: RETURN_ID,
    contentType: "image/heif",
    orderId: "other",
    path: "../evil/x.jpg",
  });
  assertEquals(r.status, 200);
  const path = `${ORDER_ID}/${RETURN_ID}/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.heic`;
  assertEquals(r.body, {
    ok: true,
    uploadUrl: `https://storage.test/upload/${path}?token=t`,
    path,
    token: "t",
  });
  assertEquals(db.calls, [{
    fn: "online_return_photo_path",
    args: { p_return_id: RETURN_ID, p_ext: "heic" },
  }]);
  assertEquals(storageCalls, [{ fn: "upload", path }]);
});

Deno.test("return_photo_url: application/pdf → 400, nothing called", async () => {
  const { db, call, storageCalls } = setup();
  const r = await call({
    action: "return_photo_url",
    returnId: RETURN_ID,
    contentType: "application/pdf",
  });
  assertEquals(r.status, 400);
  assertEquals(db.calls.length + storageCalls.length, 0);
});

Deno.test("return_photo_add → RPC with actor; the client path is passed through for the DB to validate", async () => {
  const { db, call } = setup();
  db.returnOrders.set(RETURN_ID, ORDER_ID);
  const r = await call({
    action: "return_photo_add",
    returnId: RETURN_ID,
    path: "p.jpg",
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.photoId, "ffffffff-ffff-4fff-8fff-ffffffffffff");
  assertEquals(db.calls, [{
    fn: "online_return_add_photo",
    args: { p_return_id: RETURN_ID, p_path: "p.jpg", p_actor: ADMIN },
  }]);
  assertEquals(
    (await call({ action: "return_photo_add", returnId: RETURN_ID })).status,
    400,
  );
});

Deno.test("return_photo_add replayed path (unique violation 23505) → 409 bad_state, not 500", async () => {
  const { db, call } = setup();
  db.returnOrders.set(RETURN_ID, ORDER_ID);
  db.rpcErrorCodes.set("online_return_add_photo", "23505");
  const r = await call({ action: "return_photo_add", returnId: RETURN_ID, path: "p.jpg" });
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
});

Deno.test("return_photo_view: unknown photo → 404; known → signed url for 10 minutes", async () => {
  const { db, call, storageCalls } = setup();
  const miss = await call({ action: "return_photo_view", photoId: PHOTO_ID });
  assertEquals([miss.status, miss.body.code], [404, "not_found"]);
  assertEquals(storageCalls.length, 0);
  db.photoPaths.set(PHOTO_ID, "o/r/p.jpg");
  const ok = await call({ action: "return_photo_view", photoId: PHOTO_ID });
  assertEquals(ok.body, {
    ok: true,
    url: "https://storage.test/view/o/r/p.jpg",
  });
  assertEquals(storageCalls, [{ fn: "view", path: "o/r/p.jpg", seconds: 600 }]);
});

Deno.test("return_preview and return_receive map camelCase items to RPC jsonb", async () => {
  const { db, call } = setup();
  db.returnOrders.set(RETURN_ID, ORDER_ID);
  const items = [{ itemId: ITEM_A, receivedUnits: 1, restockUnits: 0 }];
  const rpcItems = [{ item_id: ITEM_A, received_units: 1, restock_units: 0 }];
  const prev = await call({
    action: "return_preview",
    returnId: RETURN_ID,
    items,
  });
  assertEquals(prev.body, {
    ok: true,
    preview: { credit_part: 100, gateway_part: 400, shipping: 0, total: 500 },
  });
  const rec = await call({
    action: "return_receive",
    returnId: RETURN_ID,
    items,
    note: " ok ",
  });
  assertEquals(rec.status, 200);
  assertEquals(rec.body.refundId, "refund-return");
  assertEquals(rec.body.order.id, ORDER_ID);
  assertEquals(db.calls[0], {
    fn: "online_return_preview",
    args: { p_return_id: RETURN_ID, p_items: rpcItems },
  });
  assertEquals(db.calls[1], {
    fn: "online_return_receive",
    args: {
      p_return_id: RETURN_ID,
      p_actor: ADMIN,
      p_items: rpcItems,
      p_note: "ok",
    },
  });
});

Deno.test("return_receive DB raise → 409 bad_state; unknown return → 404", async () => {
  const { db, call } = setup();
  db.returnOrders.set(RETURN_ID, ORDER_ID);
  db.rpcRaises.set("online_return_receive", "at least one photo is required");
  const items = [{ itemId: ITEM_A, receivedUnits: 1, restockUnits: 1 }];
  const r = await call({
    action: "return_receive",
    returnId: RETURN_ID,
    items,
  });
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  assert(r.body.error.includes("at least one photo"));
  const none = await call({
    action: "return_receive",
    returnId: "77777777-7777-4777-8777-777777777777",
    items,
  });
  assertEquals([none.status, none.body.code], [404, "not_found"]);
});

Deno.test("return_cancel → RPC with actor and note; note required", async () => {
  const { db, call } = setup();
  db.returnOrders.set(RETURN_ID, ORDER_ID);
  const r = await call({
    action: "return_cancel",
    returnId: RETURN_ID,
    note: "customer changed mind",
  });
  assertEquals(r.status, 200);
  assertEquals(db.calls, [{
    fn: "online_return_cancel",
    args: {
      p_return_id: RETURN_ID,
      p_actor: ADMIN,
      p_note: "customer changed mind",
    },
  }]);
  assertEquals(
    (await call({ action: "return_cancel", returnId: RETURN_ID })).status,
    400,
  );
});

Deno.test("the order in a response carries its returns", async () => {
  const { db, call } = setup();
  db.returns = [{
    id: RETURN_ID,
    items: [],
    photos: [{ id: PHOTO_ID, uploaded_at: "2026-10-21T00:00:00Z" }],
  }];
  const r = await call({
    action: "set_availability",
    orderId: ORDER_ID,
    itemId: ITEM_B,
    availableQty: 1,
  });
  assertEquals(r.body.order.returns[0].photos[0].id, PHOTO_ID);
});

Deno.test("return_photo_view: object missing in Storage → 404 not_found", async () => {
  const { db, call } = setup();
  db.photoPaths.set(PHOTO_ID, "gone/r/p.jpg");
  const r = await call({ action: "return_photo_view", photoId: PHOTO_ID });
  assertEquals([r.status, r.body.code], [404, "not_found"]);
});

for (
  const [name, order, body] of [
    ["process", LEGACY, PROCESS],
    ["cancel", {}, {
      action: "cancel",
      orderId: ORDER_ID,
      opKey: "c-1",
      reason: "customer asked",
      requestedBy: "shop",
    }],
    ["send_back", { ...STUCK, awb: "AWB1" }, SEND_BACK],
  ] as const
) {
  Deno.test(`${name}: internal reads use getOrder; only the response uses getOrderWithReturns`, async () => {
    const { db, call } = setup({ ...order }, FULL_PLAN, true);
    const r = await call(body);
    assertEquals(r.status, 200);
    // everything before the final response read is a plain getOrder (or no order read at all)
    assertEquals(db.orderReads.at(-1), "getOrderWithReturns");
    assertEquals(db.orderReads.slice(0, -1).filter((x) => x !== "getOrder"), []);
  });
}

// ---------- store pickup ----------

const PICKUP = { fulfilment: "pickup" as const, sr_order_id: null, sr_shipment_id: null, shipping: 0 };

Deno.test("pickup: process → 409 bad_state with a pickup reason, no claim, no Shiprocket", async () => {
  const { db, sr, call } = setup(PICKUP);
  const r = await call(PROCESS);
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  assert(String(r.body.error).includes("store pickup"));
  assertEquals([db.fns(), sr.methods()], [[], []]);
});

Deno.test("pickup: mark_ready → RPC with actor; returns the order and billId", async () => {
  const { db, sr, call } = setup(PICKUP);
  const r = await call({ action: "mark_ready", orderId: ORDER_ID });
  assertEquals(r.status, 200);
  assertEquals([r.body.order.status, r.body.billId, r.body.refundId], ["ready_for_pickup", 77, undefined]);
  assertEquals(db.calls, [{ fn: "online_order_mark_ready", args: { p_order_id: ORDER_ID, p_actor: ADMIN } }]);
  assertEquals(sr.methods(), []);
});

Deno.test("pickup: mark_ready on a ship order / twice → 409 bad_state; orderId required (400)", async () => {
  const ship = setup();
  assertEquals((await ship.call({ action: "mark_ready", orderId: ORDER_ID })).status, 409);
  const p = setup(PICKUP);
  await p.call({ action: "mark_ready", orderId: ORDER_ID });
  assertEquals((await p.call({ action: "mark_ready", orderId: ORDER_ID })).body.code, "bad_state");
  assertEquals((await p.call({ action: "mark_ready" })).status, 400);
});

Deno.test("pickup: mark_collected → delivered; from paid → 409 bad_state", async () => {
  const { db, call } = setup({ ...PICKUP, status: "ready_for_pickup" });
  const r = await call({ action: "mark_collected", orderId: ORDER_ID });
  assertEquals([r.status, r.body.order.status], [200, "delivered"]);
  assertEquals(db.calls, [{ fn: "online_order_mark_collected", args: { p_order_id: ORDER_ID, p_actor: ADMIN } }]);
  const paid = setup(PICKUP);
  assertEquals((await paid.call({ action: "mark_collected", orderId: ORDER_ID })).body.code, "bad_state");
});

Deno.test("pickup: cancel from ready_for_pickup → claim + DB cancel, no Shiprocket call or problem", async () => {
  const { db, sr, call } = setup({ ...PICKUP, status: "ready_for_pickup", bill_id: 77 });
  const r = await call({ action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: "not collected", requestedBy: "shop" });
  assertEquals([r.status, r.body.order.status, r.body.refundId], [200, "cancelled", "refund-cancel"]);
  assertEquals(db.fns(), ["online_order_claim", "online_order_cancel"]);
  assertEquals([sr.methods(), db.order.problem], [[], null]);
});

Deno.test("pickup: retry never books Shiprocket for a paid pickup order", async () => {
  const { sr, call } = setup(PICKUP);
  const r = await call({ action: "retry", orderId: ORDER_ID });
  assertEquals(r.status, 200);
  assertEquals(sr.methods(), []);
});

// ---------- manual delivery (Porter, self) ----------

const MANUAL = { action: "manual_process", orderId: ORDER_ID, courier: "porter" };
const PORTER_SHIPPED = { status: "shipped", courier: "porter" as const, courier_name: "Porter", bill_id: 9001 };

Deno.test("manual_process → RPC with the courier; processed, no bill; Shiprocket order from payment cancelled", async () => {
  const { db, sr, call } = setup();
  const r = await call(MANUAL);
  assertEquals(r.status, 200);
  assertEquals([r.body.order.status, r.body.order.courier, r.body.billId], ["processed", "porter", undefined]);
  assertEquals(db.calls[0], {
    fn: "online_order_manual_process",
    args: { p_order_id: ORDER_ID, p_actor: ADMIN, p_courier: "porter" },
  });
  assertEquals(sr.calls, [{ method: "cancel", args: [[111]] }]);
  assertEquals(db.order.problem, null);
});

Deno.test("manual_process: self sets the shop as courier name", async () => {
  const { call } = setup();
  const r = await call({ ...MANUAL, courier: "self" });
  assertEquals([r.status, r.body.order.courier, r.body.order.courier_name], [200, "self", "Bindal's Creation"]);
});

Deno.test("manual_process: Shiprocket cancel fails → still processed, problem recorded for a dashboard cancel", async () => {
  const { db, sr, call } = setup();
  sr.failOnce.add("cancel");
  const r = await call(MANUAL);
  assertEquals([r.status, r.body.order.status], [200, "processed"]);
  assert(String(db.order.problem).includes("Shiprocket order 111 not cancelled"));
  assertEquals(db.fns(), ["online_order_manual_process", "online_order_set_problem"]);
});

Deno.test("manual_process: no Shiprocket order yet → no courier call; repeat → stored result, no second cancel", async () => {
  const none = setup({ sr_order_id: null, sr_shipment_id: null });
  assertEquals((await none.call(MANUAL)).status, 200);
  assertEquals(none.sr.methods(), []);
  const { sr, call } = setup();
  await call(MANUAL);
  const again = await call(MANUAL);
  assertEquals([again.status, again.body.order.status], [200, "processed"]);
  assertEquals(sr.count("cancel"), 1);
});

Deno.test("manual_process: nothing on the shelf → cancelled with refund; Shiprocket order cancelled", async () => {
  const { sr, call } = setup({}, { shippable_items: [], all_unavailable: true, refund_id: "refund-unavailable" });
  const r = await call(MANUAL);
  assertEquals([r.status, r.body.order.status, r.body.refundId], [200, "cancelled", "refund-unavailable"]);
  assertEquals(sr.methods(), ["cancel"]);
});

Deno.test("manual_process: bad courier → 400 before any DB call; DB refusal → 409 bad_state", async () => {
  for (const courier of ["shiprocket", "PORTER", "", null, 5, undefined]) {
    const { db, call } = setup();
    const r = await call({ ...MANUAL, courier });
    assertEquals([r.status, r.body.code], [400, "invalid_request"], String(courier));
    assertEquals(db.calls, []);
  }
  const pickup = setup(PICKUP);
  assertEquals((await pickup.call(MANUAL)).body.code, "bad_state");
  assertEquals(pickup.sr.methods(), []);
  assertEquals((await setup({ status: "packed" }).call(MANUAL)).body.code, "bad_state");
});

Deno.test("dispatch_manual is gone", async () => {
  const { db, call } = setup();
  const r = await call({ action: "dispatch_manual", orderId: ORDER_ID });
  assertEquals([r.status, r.body.code], [400, "invalid_request"]);
  assertEquals(db.calls, []);
});

const PROCESSED = { status: "processed", courier: "self" as const, courier_name: "Bindal's Creation" };

Deno.test("manual_advance → RPC with the target; billId once the bill exists; no courier call", async () => {
  const { db, sr, call } = setup(PROCESSED);
  const packed = await call({ action: "manual_advance", orderId: ORDER_ID, target: "packed" });
  assertEquals([packed.status, packed.body.order.status, packed.body.billId], [200, "packed", undefined]);
  assertEquals(db.calls[0], {
    fn: "online_order_manual_advance",
    args: { p_order_id: ORDER_ID, p_actor: ADMIN, p_target: "packed" },
  });
  const shipped = await call({ action: "manual_advance", orderId: ORDER_ID, target: "shipped" });
  assertEquals([shipped.status, shipped.body.order.status, shipped.body.billId], [200, "shipped", 9001]);
  assertEquals(sr.methods(), []);
});

Deno.test("manual_advance: a repeat or a step back changes nothing", async () => {
  const { db, call } = setup({ ...PROCESSED, status: "out_for_delivery", bill_id: 9001 });
  const r = await call({ action: "manual_advance", orderId: ORDER_ID, target: "packed" });
  assertEquals([r.status, r.body.order.status, r.body.billId], [200, "out_for_delivery", 9001]);
  assertEquals(db.order.status, "out_for_delivery");
});

Deno.test("manual_advance: bad target → 400 before any DB call; Shiprocket or cancelled order → 409 bad_state", async () => {
  for (const target of ["delivered", "processed", "", null, 5, undefined]) {
    const { db, call } = setup(PROCESSED);
    const r = await call({ action: "manual_advance", orderId: ORDER_ID, target });
    assertEquals([r.status, r.body.code], [400, "invalid_request"], String(target));
    assertEquals(db.calls, []);
  }
  const advance = { action: "manual_advance", orderId: ORDER_ID, target: "shipped" };
  assertEquals((await setup({ status: "packed", awb: "AWB1" }).call(advance)).body.code, "bad_state");
  assertEquals((await setup({ ...PROCESSED, status: "cancelled" }).call(advance)).body.code, "bad_state");
});

// ---------- manual tracking number ----------

const TRACK = { action: "manual_tracking", orderId: ORDER_ID, carrier: " India Post ", trackingNumber: " EE123456789IN " };

Deno.test("manual_tracking → RPC with trimmed values; order returned with the carrier and number", async () => {
  const { db, sr, call } = setup({ ...PROCESSED, status: "shipped" });
  const r = await call(TRACK);
  assertEquals(r.status, 200);
  assertEquals(db.calls[0], {
    fn: "online_order_set_manual_tracking",
    args: { p_order_id: ORDER_ID, p_actor: ADMIN, p_carrier: "India Post", p_tracking_number: "EE123456789IN" },
  });
  assertEquals([r.body.order.courier_name, r.body.order.manual_tracking_number], ["India Post", "EE123456789IN"]);
  assertEquals(sr.methods(), []);
});

Deno.test("manual_tracking: empty values clear; neither field → 400", async () => {
  const { db, call } = setup({ ...PROCESSED, courier_name: "DTDC", manual_tracking_number: "D1" });
  const r = await call({ ...TRACK, carrier: "", trackingNumber: "  " });
  assertEquals(r.status, 200);
  assertEquals(db.calls[0].args, { p_order_id: ORDER_ID, p_actor: ADMIN, p_carrier: null, p_tracking_number: null });
  assertEquals([r.body.order.courier_name, r.body.order.manual_tracking_number], ["Bindal's Creation", null]);
  const none = setup(PROCESSED);
  const n = await none.call({ action: "manual_tracking", orderId: ORDER_ID });
  assertEquals([n.status, n.body.code], [400, "invalid_request"]);
  assertEquals(none.db.calls, []);
});

Deno.test("manual_tracking: unsafe or long values → 400 before any DB call", async () => {
  const bad = [
    { trackingNumber: "EE1;drop" },
    { trackingNumber: "<b>1</b>" },
    { trackingNumber: "9".repeat(41) },
    { trackingNumber: "-1" },
    { trackingNumber: 123 },
    { carrier: "<script>" },
    { carrier: "a".repeat(41) },
    { carrier: ["India Post"] },
  ];
  for (const over of bad) {
    const { db, call } = setup(PROCESSED);
    const r = await call({ ...TRACK, ...over });
    assertEquals([r.status, r.body.code], [400, "invalid_request"], JSON.stringify(over));
    assertEquals(db.calls, []);
  }
  const ok = setup(PROCESSED);
  const r = await ok.call({ ...TRACK, carrier: "Shree Maruti (B&D) Co. / Ltd-1", trackingNumber: "9".repeat(40) });
  assertEquals(r.status, 200);
});

Deno.test("manual_tracking: Shiprocket or cancelled order → 409 bad_state", async () => {
  assertEquals((await setup({ status: "packed", awb: "AWB1" }).call(TRACK)).body.code, "bad_state");
  assertEquals((await setup({ ...PROCESSED, status: "cancelled" }).call(TRACK)).body.code, "bad_state");
});

Deno.test("manual_process with a carrier and number: processed first, then the number is saved", async () => {
  const { db, call } = setup();
  const r = await call({ ...MANUAL, courier: "self", carrier: "India Post", trackingNumber: "EE1" });
  assertEquals(r.status, 200);
  assertEquals(db.fns(), ["online_order_manual_process", "online_order_set_manual_tracking"]);
  assertEquals([r.body.order.status, r.body.order.courier_name, r.body.order.manual_tracking_number], [
    "processed",
    "India Post",
    "EE1",
  ]);
});

Deno.test("manual_process: blank tracking fields or a cancelled order → no tracking call; bad number → 400 first", async () => {
  const blank = setup();
  await blank.call({ ...MANUAL, carrier: "", trackingNumber: "" });
  assertEquals(blank.db.fns(), ["online_order_manual_process"]);
  const cancelled = setup({}, { shippable_items: [], all_unavailable: true, refund_id: "refund-unavailable" });
  const c = await cancelled.call({ ...MANUAL, trackingNumber: "EE1" });
  assertEquals([c.status, c.body.order.status], [200, "cancelled"]);
  assertEquals(cancelled.db.fns(), ["online_order_manual_process"]);
  const bad = setup();
  const b = await bad.call({ ...MANUAL, trackingNumber: "EE1;" });
  assertEquals([b.status, b.body.code], [400, "invalid_request"]);
  assertEquals(bad.db.calls, []);
  assertEquals(bad.sr.methods(), []);
});

Deno.test("manual_advance with a number: saved before the advance that queues the shipped email", async () => {
  const { db, call } = setup(PROCESSED);
  const r = await call({ action: "manual_advance", orderId: ORDER_ID, target: "shipped", trackingNumber: "EE1" });
  assertEquals(r.status, 200);
  assertEquals(db.fns(), ["online_order_set_manual_tracking", "online_order_manual_advance"]);
  assertEquals([r.body.order.status, r.body.order.manual_tracking_number, r.body.billId], ["shipped", "EE1", 9001]);
  const plain = setup(PROCESSED);
  await plain.call({ action: "manual_advance", orderId: ORDER_ID, target: "packed" });
  assertEquals(plain.db.fns(), ["online_order_manual_advance"]);
});

Deno.test("cancel: a manual order at processed or packed cancels, without a second Shiprocket cancel", async () => {
  for (const status of ["processed", "packed"]) {
    const { db, sr, call } = setup({ ...PROCESSED, status, sr_order_id: "111" });
    const r = await call({ action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: "customer asked", requestedBy: "shop" });
    assertEquals([r.status, r.body.order.status, r.body.refundId], [200, "cancelled", "refund-cancel"], status);
    assertEquals([sr.methods(), db.order.problem], [[], null]);
  }
});

Deno.test("cancel: a manual order already picked up is refused", async () => {
  const { sr, call } = setup({ ...PROCESSED, status: "shipped" });
  const r = await call({ action: "cancel", orderId: ORDER_ID, opKey: "c-1", reason: "customer asked", requestedBy: "shop" });
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  assertEquals(sr.methods(), []);
});

Deno.test("Porter order: process / rebook refused (no Shiprocket); retry never creates a Shiprocket order", async () => {
  const { db, sr, call } = setup({ ...PORTER_SHIPPED, sr_order_id: null, sr_shipment_id: null });
  assertEquals((await call(PROCESS)).body.code, "bad_state");
  const rebook = await call({ action: "rebook", orderId: ORDER_ID, opKey: "rb-1", parcelLost: false, note: "x" });
  assertEquals(rebook.body.code, "bad_state");
  assertEquals((await call({ action: "retry", orderId: ORDER_ID })).status, 200);
  assertEquals([sr.methods(), db.order.status], [[], "shipped"]);
});

Deno.test("manual order: retry never creates a Shiprocket order, even while paid", async () => {
  for (const courier of ["porter", "self"] as const) {
    const { sr, call } = setup({ courier, sr_order_id: null, sr_shipment_id: null });
    assertEquals((await call({ action: "retry", orderId: ORDER_ID })).status, 200);
    assertEquals(sr.methods(), []);
  }
});

Deno.test("manual order at processed: retry never creates a Shiprocket order", async () => {
  const { db, sr, call } = setup({ ...PROCESSED, sr_order_id: null, sr_shipment_id: null });
  assertEquals((await call({ action: "retry", orderId: ORDER_ID })).status, 200);
  assertEquals([sr.methods(), db.order.status], [[], "processed"]);
});

Deno.test("mark_delivered: any admin for a Porter order, reason optional; Shiprocket order stays superadmin-only", async () => {
  const { db, call } = setup(PORTER_SHIPPED);
  const md = { action: "mark_delivered", orderId: ORDER_ID, deliveredAt: "2026-10-29T10:00:00Z" };
  const r = await call(md);
  assertEquals(r.status, 200);
  assertEquals(db.calls, [{
    fn: "online_order_mark_delivered",
    args: { p_order_id: ORDER_ID, p_actor: ADMIN, p_delivered_at: "2026-10-29T10:00:00Z", p_reason: null },
  }]);
  const again = setup(PORTER_SHIPPED);
  const withReason = await again.call({ ...md, reason: " rider confirmed " });
  assertEquals([withReason.status, again.db.calls[0].args.p_reason], [200, "rider confirmed"]);
  const ship = setup({ status: "shipped", awb: "AWB1" });
  const denied = await ship.call({ ...md, reason: "x" });
  assertEquals([denied.status, ship.db.calls.length], [403, 0]);
});

Deno.test("mark_delivered: a manual order below shipped crosses shipped first; any admin; self allowed", async () => {
  const md = { action: "mark_delivered", orderId: ORDER_ID, deliveredAt: "2026-10-29T10:00:00Z" };
  for (const status of ["processed", "packed"]) {
    const { db, call } = setup({ ...PROCESSED, status });
    const r = await call(md);
    assertEquals([r.status, r.body.order.status, r.body.order.bill_id], [200, "delivered", 9001], status);
    assertEquals(db.calls, [
      {
        fn: "online_order_manual_advance",
        args: { p_order_id: ORDER_ID, p_actor: ADMIN, p_target: "shipped" },
      },
      {
        fn: "online_order_mark_delivered",
        args: { p_order_id: ORDER_ID, p_actor: ADMIN, p_delivered_at: "2026-10-29T10:00:00Z", p_reason: null },
      },
    ]);
  }
});

Deno.test("mark_delivered: a manual order already out for delivery does not advance again", async () => {
  const { db, call } = setup({ ...PROCESSED, status: "out_for_delivery", bill_id: 9001 });
  assertEquals((await call({ action: "mark_delivered", orderId: ORDER_ID, deliveredAt: "2026-10-29T10:00:00Z" })).status, 200);
  assertEquals(db.fns(), ["online_order_mark_delivered"]);
});

Deno.test("mark_delivered: a bad date on a manual order is refused before it is billed", async () => {
  const { db, call } = setup(PROCESSED);
  const r = await call({ action: "mark_delivered", orderId: ORDER_ID, deliveredAt: "yesterday" });
  assertEquals([r.status, r.body.code, db.calls.length], [400, "invalid_request", 0]);
});

Deno.test("mark_delivered: a cancelled manual order is refused, nothing advanced", async () => {
  const { db, call } = setup({ ...PROCESSED, status: "cancelled" });
  const r = await call({ action: "mark_delivered", orderId: ORDER_ID, deliveredAt: "2026-10-29T10:00:00Z" });
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  assertEquals(db.fns(), ["online_order_mark_delivered"]);
});

const PACKED_ORDER = "11111111-1111-4111-8111-111111111111";

Deno.test("packed_photo_url: path from the RPC, a client path is ignored", async () => {
  const { db, call } = setup();
  const r = await call({ action: "packed_photo_url", orderId: PACKED_ORDER, contentType: "image/jpeg", path: "../evil.jpg" });
  assertEquals(r.status, 200);
  assertEquals(r.body.path, `${PACKED_ORDER}/packed/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.jpg`);
  assert(db.calls.some((c) => c.fn === "online_packed_photo_path"));
});

Deno.test("packed_photo_url: refused type → 400; HEIC refused by the DB → 409", async () => {
  const { db, call } = setup();
  assertEquals((await call({ action: "packed_photo_url", orderId: PACKED_ORDER, contentType: "application/pdf" })).status, 400);
  db.rpcRaises.set("online_packed_photo_path", "unsupported photo type heic, use jpg, png or webp");
  const r = await call({ action: "packed_photo_url", orderId: PACKED_ORDER, contentType: "image/heic" });
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
});

Deno.test("packed_photo_add: RPC with actor; a fifth photo refused by the DB → 409", async () => {
  const { db, call } = setup();
  const r = await call({ action: "packed_photo_add", orderId: PACKED_ORDER, path: "p.jpg" });
  assertEquals([r.status, r.body.photoId], [200, "ffffffff-ffff-4fff-8fff-ffffffffffff"]);
  db.rpcRaises.set("online_packed_photo_add", "an order can have at most 4 packed photos");
  assertEquals((await call({ action: "packed_photo_add", orderId: PACKED_ORDER, path: "p.jpg" })).status, 409);
});

Deno.test("packed_photo_view: unknown → 404; known → 10 minute link", async () => {
  const { db, call, storageCalls } = setup();
  assertEquals((await call({ action: "packed_photo_view", photoId: PHOTO_ID })).status, 404);
  db.packedPhotoPaths.set(PHOTO_ID, "o/packed/a.jpg");
  const r = await call({ action: "packed_photo_view", photoId: PHOTO_ID });
  assertEquals(r.body.url, "https://storage.test/view/o/packed/a.jpg");
  assertEquals(storageCalls.at(-1), { fn: "view", path: "o/packed/a.jpg", seconds: 600 });
});

Deno.test("packed_photo_remove: deletes row and file; a stuck file still succeeds; unknown → 404", async () => {
  const { db, call, storageCalls } = setup();
  assertEquals((await call({ action: "packed_photo_remove", photoId: PHOTO_ID })).status, 404);
  db.packedPhotoPaths.set(PHOTO_ID, "o/packed/a.jpg");
  assertEquals((await call({ action: "packed_photo_remove", photoId: PHOTO_ID })).status, 200);
  assertEquals(storageCalls.at(-1), { fn: "remove", path: "o/packed/a.jpg" });
  db.packedPhotoPaths.set(PHOTO_ID, "stuck/a.jpg");
  assertEquals((await call({ action: "packed_photo_remove", photoId: PHOTO_ID })).status, 200);
});

// ---------- confirm stock / choose shipper ----------

const CONFIRM = { action: "confirm_stock", orderId: ORDER_ID };
const PKG = { weightKg: 2.5, lengthCm: 40, breadthCm: 30, heightCm: 10 };
const PROCESSED_ORDER = { status: "processed", process_plan: FULL_PLAN };
const CHOOSE = { action: "choose_shipper", orderId: ORDER_ID, opKey: "op-9", package: PKG, courierId: 42, rate: 140 };
const opt = fakeCourierOption;

function withOptions(sr: FakeShiprocket) {
  sr.options = [opt(41, 120), opt(42, 140)];
}

Deno.test("confirm_stock on an order paid before this deploy (plain paid fixture) → processed, no refund", async () => {
  const { db, call } = setup();
  const r = await call(CONFIRM);
  assertEquals([r.status, r.body.ok, r.body.order.status], [200, true, "processed"]);
  assertEquals(r.body.refundId, undefined);
  assertEquals(db.calls[0], { fn: "online_order_confirm_stock", args: { p_order_id: ORDER_ID, p_actor: ADMIN } });
});

Deno.test("confirm_stock: nothing on the shelf → cancelled with refundId; Shiprocket order cancelled", async () => {
  const { sr, call } = setup({}, { shippable_items: [], all_unavailable: true, refund_id: "refund-unavailable" });
  const r = await call(CONFIRM);
  assertEquals([r.status, r.body.order.status, r.body.refundId], [200, "cancelled", "refund-unavailable"]);
  assertEquals(sr.methods(), ["cancel"]);
});

Deno.test("confirm_stock: a Shiprocket cancel failure comes back as problem", async () => {
  const { sr, call } = setup({}, { shippable_items: [], all_unavailable: true, refund_id: "refund-unavailable" });
  sr.failOnce.add("cancel");
  const r = await call(CONFIRM);
  assertEquals([r.status, r.body.order.status], [200, "cancelled"]);
  assert(String(r.body.problem).includes("111"), String(r.body.problem));
});

Deno.test("confirm_stock: bad orderId → 400; refused by the DB (packed) → 409 bad_state", async () => {
  assertEquals((await setup().call({ action: "confirm_stock", orderId: "x" })).status, 400);
  const r = await setup({ status: "packed" }).call(CONFIRM);
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
});

Deno.test("courier_options at processed → 200 with the options, nothing written", async () => {
  const { db, sr, call } = setup(PROCESSED_ORDER);
  withOptions(sr);
  const r = await call({ action: "courier_options", orderId: ORDER_ID, package: PKG });
  assertEquals([r.status, r.body.ok], [200, true]);
  assertEquals(r.body.package, PKG);
  assertEquals(r.body.options.length, 2);
  assertEquals(r.body.recommendedId, 41);
  assertEquals(r.body.promisedBy, null);
  assertEquals(r.body.options.map((o: { late: boolean }) => o.late), [false, false]);
  assertEquals(db.calls, []);
});

Deno.test("courier_options: promisedBy from the order; a courier past it is late", async () => {
  // Fixed dates either side of any clock: every courier makes 2099, none makes 2000.
  for (const [promisedBy, late] of [["2099-01-01", false], ["2000-01-01", true]] as const) {
    const { sr, call } = setup({ ...PROCESSED_ORDER, promised_by: promisedBy });
    withOptions(sr);
    const r = await call({ action: "courier_options", orderId: ORDER_ID, package: PKG });
    assertEquals(r.body.promisedBy, promisedBy);
    assertEquals(r.body.options.map((o: { late: boolean }) => o.late), [late, late]);
  }
});

Deno.test("courier_options without a package uses the default guess", async () => {
  const { call } = setup(PROCESSED_ORDER);
  const r = await call({ action: "courier_options", orderId: ORDER_ID });
  assertEquals(r.status, 200);
  assert(r.body.package.weightKg > 0);
});

Deno.test("courier_options: a paid, packed or manual order → 409 bad_state, no Shiprocket call", async () => {
  for (const o of [{}, { status: "packed" }, { ...PROCESSED_ORDER, courier: "porter" as const }]) {
    const { sr, call } = setup(o);
    const r = await call({ action: "courier_options", orderId: ORDER_ID });
    assertEquals([r.status, r.body.code], [409, "bad_state"], JSON.stringify(o));
    assertEquals(sr.calls.length, 0);
  }
});

Deno.test("courier_options: bad package → 400 with the range message; unknown order → 404", async () => {
  const { sr, call } = setup(PROCESSED_ORDER);
  const r = await call({ action: "courier_options", orderId: ORDER_ID, package: { ...PKG, heightCm: 151 } });
  assertEquals([r.status, r.body.code], [400, "invalid_request"]);
  assert(r.body.error.includes("heightCm"), r.body.error);
  assertEquals(sr.calls.length, 0);
  const missing = await call({ action: "courier_options", orderId: "00000000-0000-4000-8000-0000000000ff" });
  assertEquals([missing.status, missing.body.code], [404, "not_found"]);
});

Deno.test("package_guess at processed → 200 with the guess, Porter and shipping paid; no Shiprocket call", async () => {
  const { db, sr, call } = setup({ ...PROCESSED_ORDER, shipping: "80.00" });
  const r = await call({ action: "package_guess", orderId: ORDER_ID });
  assertEquals([r.status, r.body.ok, r.body.porter, r.body.shippingPaid], [200, true, true, 80]);
  assertEquals(r.body.package, { weightKg: 3, lengthCm: 45, breadthCm: 35, heightCm: 12 });
  assertEquals(r.body.chargeableKg, 3.78);
  assertEquals([r.body.options, r.body.flags, r.body.walletBalance], [undefined, undefined, undefined]);
  assertEquals(sr.calls.length, 0);
  assertEquals(db.calls, []);
});

Deno.test("package_guess: the saved package wins over the guess", async () => {
  const { sr, call } = setup({
    ...PROCESSED_ORDER,
    package_weight_kg: 2.5,
    package_length_cm: 40,
    package_breadth_cm: 30,
    package_height_cm: 10,
  });
  const r = await call({ action: "package_guess", orderId: ORDER_ID });
  assertEquals([r.status, r.body.package], [200, PKG]);
  assertEquals(sr.calls.length, 0);
});

Deno.test("package_guess: a paid, packed or manual order → 409 bad_state; unknown order → 404; bad id → 400", async () => {
  for (const o of [{}, { status: "packed" }, { ...PROCESSED_ORDER, courier: "porter" as const }]) {
    const { sr, call } = setup(o);
    const r = await call({ action: "package_guess", orderId: ORDER_ID });
    assertEquals([r.status, r.body.code], [409, "bad_state"], JSON.stringify(o));
    assertEquals(sr.calls.length, 0);
  }
  const { call } = setup(PROCESSED_ORDER);
  const missing = await call({ action: "package_guess", orderId: "00000000-0000-4000-8000-0000000000ff" });
  assertEquals([missing.status, missing.body.code], [404, "not_found"]);
  assertEquals((await call({ action: "package_guess", orderId: "x" })).status, 400);
});

Deno.test("choose_shipper happy path: choice saved, then booked → packed with a bill", async () => {
  const { db, sr, call } = setup(PROCESSED_ORDER);
  withOptions(sr);
  const r = await call(CHOOSE);
  assertEquals([r.status, r.body.ok, r.body.billId, r.body.order.status], [200, true, 9001, "packed"]);
  const saved = db.calls.find((c) => c.fn === "online_order_set_choice")!;
  assertEquals(saved.args, {
    p_order_id: ORDER_ID,
    p_actor: ADMIN,
    p_package: PKG,
    p_courier_id: 42,
    p_rate: 140,
  });
  assertEquals(sr.count("assignAwb"), 1);
});

Deno.test("choose_shipper: a price that moved → 409 price_changed carrying the options; no AWB", async () => {
  const { db, sr, call } = setup(PROCESSED_ORDER);
  sr.options = [opt(42, 200)];
  const r = await call(CHOOSE);
  assertEquals([r.status, r.body.code], [409, "price_changed"]);
  assertEquals(r.body.options, sr.options);
  assertEquals(sr.count("assignAwb"), 0);
  assertEquals(db.order.status, "processed");
});

Deno.test("choose_shipper: courier refusal at the AWB → 502 courier_error, order stays processing", async () => {
  const { db, sr, call } = setup(PROCESSED_ORDER);
  withOptions(sr);
  sr.failOnce.add("assignAwb");
  const r = await call(CHOOSE);
  assertEquals([r.status, r.body.code], [502, "courier_error"]);
  assertEquals(db.order.status, "processing");
});

Deno.test("choose_shipper: the same opKey after a lost response resumes without saving the choice again", async () => {
  const { db, sr, call } = setup(PROCESSED_ORDER);
  withOptions(sr);
  sr.failOnce.add("assignAwb");
  assertEquals((await call(CHOOSE)).status, 502);
  const again = await call(CHOOSE);
  assertEquals([again.status, again.body.order.status], [200, "packed"]);
  assertEquals(db.calls.filter((c) => c.fn === "online_order_set_choice").length, 1);
});

Deno.test("choose_shipper: another opKey while one holds the order → 409 bad_state", async () => {
  const { sr, call } = setup({
    ...PROCESSED_ORDER,
    status: "processing",
    op_key: "op-1",
    op_action: "process",
    op_lease_until: new Date(Date.now() + 60_000).toISOString(),
  });
  const r = await call(CHOOSE);
  assertEquals([r.status, r.body.code], [409, "bad_state"]);
  assertEquals(sr.calls.length, 0);
});

Deno.test("choose_shipper: a paid, packed or manual order → 409 bad_state", async () => {
  for (const o of [{}, { status: "packed" }, { ...PROCESSED_ORDER, courier: "self" as const }]) {
    const { sr, call } = setup(o);
    const r = await call(CHOOSE);
    assertEquals([r.status, r.body.code], [409, "bad_state"], JSON.stringify(o));
    assertEquals(sr.calls.length, 0);
  }
});

Deno.test("choose_shipper: bad input → 400 before any DB write", async () => {
  const bad: Record<string, unknown>[] = [
    { package: { ...PKG, heightCm: 151 } },
    { package: undefined },
    { courierId: 0 },
    { courierId: 1.5 },
    { courierId: "42" },
    { rate: 0 },
    { rate: -5 },
    { rate: "140" },
    { rate: null },
    { opKey: "" },
  ];
  for (const over of bad) {
    const { db, call } = setup(PROCESSED_ORDER);
    const r = await call({ ...CHOOSE, ...over });
    assertEquals([r.status, r.body.code], [400, "invalid_request"], JSON.stringify(over));
    assertEquals(db.calls, []);
  }
});

const CHOOSE_MANUAL = { action: "choose_manual", orderId: ORDER_ID, courier: "porter", fare: 250 };

Deno.test("choose_manual porter with a fare: packed; Shiprocket order from payment cancelled", async () => {
  const { db, sr, call } = setup(PROCESSED_ORDER);
  const r = await call(CHOOSE_MANUAL);
  assertEquals([r.status, r.body.ok, r.body.order.status, r.body.order.courier], [200, true, "packed", "porter"]);
  assertEquals(db.calls[0], {
    fn: "online_order_choose_manual",
    args: { p_order_id: ORDER_ID, p_actor: ADMIN, p_courier: "porter", p_fare: 250 },
  });
  assertEquals(sr.methods(), ["cancel"]);
});

Deno.test("choose_manual self without a fare passes null; a failed Shiprocket cancel comes back as problem", async () => {
  const { db, sr, call } = setup(PROCESSED_ORDER);
  sr.failOnce.add("cancel");
  const r = await call({ ...CHOOSE_MANUAL, courier: "self", fare: undefined });
  assertEquals(r.status, 200);
  assertEquals(db.calls[0].args.p_fare, null);
  assert(String(r.body.problem).includes("111"), String(r.body.problem));
});

Deno.test("choose_manual with a carrier and number: packed first, then the number is saved", async () => {
  const { db, call } = setup(PROCESSED_ORDER);
  const r = await call({ ...CHOOSE_MANUAL, carrier: "India Post", trackingNumber: "EE123" });
  assertEquals(r.status, 200);
  assertEquals(db.fns(), ["online_order_choose_manual", "online_order_set_manual_tracking"]);
  assertEquals([r.body.order.courier_name, r.body.order.manual_tracking_number], ["India Post", "EE123"]);
});

Deno.test("choose_manual: bad courier / fare / tracking → 400 before any DB call; DB refusal → 409 bad_state", async () => {
  const bad: Record<string, unknown>[] = [
    { courier: "dhl" },
    { courier: undefined },
    { fare: -1 },
    { fare: 100001 },
    { fare: "250" },
    { trackingNumber: "bad;value" },
  ];
  for (const over of bad) {
    const { db, call } = setup(PROCESSED_ORDER);
    const r = await call({ ...CHOOSE_MANUAL, ...over });
    assertEquals([r.status, r.body.code], [400, "invalid_request"], JSON.stringify(over));
    assertEquals(db.calls, []);
  }
  const paid = await setup().call(CHOOSE_MANUAL);
  assertEquals([paid.status, paid.body.code], [409, "bad_state"]);
});
