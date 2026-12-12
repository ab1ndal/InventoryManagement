import { assert, assertEquals } from "@std/assert";
import { handler } from "./handler.ts";
import { sha256Hex } from "../_shared/context.ts";
import { CashfreeError } from "../_shared/cashfree.ts";
import { reconcilePayment } from "../_shared/confirm.ts";
import {
  ambiguousCfError,
  ATTEMPT,
  confirmLikeDb,
  dbRaise,
  definiteCfError,
  fakeShiprocket,
  FakeStore,
  order,
  ORIGIN,
  post,
  testDeps,
  USER,
  V1,
} from "../_shared/pay_testing.ts";

const URL_ = "https://fn.test/create-order";
const address = {
  name: "Asha Gupta",
  phone: "98765 43210",
  email: "asha@example.com",
  line1: "1 MG Road",
  city: "Ghaziabad",
  state: "Uttar Pradesh",
  pincode: "201001",
};
const body = (over: Record<string, unknown> = {}) => ({ attemptKey: ATTEMPT, items: [{ variantId: V1, qty: 1 }], address, ...over });

/** online_order_create stand-in: stores the order the way the DB would. */
function withCreate(store: FakeStore, gateway?: number) {
  store.impls.online_order_create = (args) => {
    const p = args.p_order as Record<string, number | string>;
    const o = order({
      id: "o-new",
      order_ref: "WEB-000042",
      attempt_key: String(p.attempt_key),
      cf_order_id: null,
      subtotal: Number(p.subtotal),
      shipping: Number(p.shipping),
      gateway_amount: gateway ?? Number(p.gateway_amount),
    });
    store.orders.push(o);
    if (p.holder_key) store.holders.set(o.id, String(p.holder_key));
    return [{ order_id: o.id, order_ref: o.order_ref, created: true }];
  };
  store.impls.online_order_confirm_payment = confirmLikeDb(store);
  return store;
}

async function call(b: unknown, depsOver: Parameters<typeof testDeps>[0] = {}, headers: Record<string, string> = {}) {
  const deps = testDeps({ store: withCreate(new FakeStore()), ...depsOver });
  const res = await handler(post(URL_, b, headers), deps);
  return { res, json: await res.json(), deps };
}

Deno.test("create-order: happy path creates the DB order then the Cashfree order", async () => {
  const { res, json, deps } = await call(body({ items: [{ variantId: V1, qty: 1, unitPrice: 1 }], total: 1 }));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("access-control-allow-origin"), ORIGIN);
  assertEquals(json.orderRef, "WEB-000042");
  assertEquals([json.paymentSessionId, json.cashfreeMode, json.paid], ["session-WEB-000042", "sandbox", false]);
  assert(/^[A-Za-z0-9_-]{43}$/.test(json.accessToken), "32 bytes base64url");

  const [create] = deps.store.callsTo("online_order_create");
  const p = create.p_order as Record<string, unknown>;
  assertEquals(p.access_token_hash, await sha256Hex(json.accessToken));
  assertEquals([p.subtotal, p.shipping, p.gateway_amount, p.attempt_key], [1000, 80, 1080, ATTEMPT]);
  assertEquals(p.promised_by, "2026-10-30", "latest delivery date shown at checkout");
  assertEquals((create.p_items as Record<string, unknown>[])[0].unit_price, 1000, "client price ignored");
  assertEquals(create.p_auth_user, null);

  const [cf] = deps.cashfree.created;
  assertEquals(cf.amount, 1080);
  assertEquals(cf.idempotencyKey, ATTEMPT);
  assertEquals(cf.customer, { id: 7, name: "Asha Gupta", phone: "9876543210", email: "asha@example.com" });
  assertEquals(cf.returnUrl, `https://www.bindalscreations.com/order/WEB-000042?t=${json.accessToken}`);
  assertEquals(cf.notifyUrl, "https://proj.supabase.co/functions/v1/cashfree-webhook");
  assertEquals(cf.expiresAt.toISOString(), "2026-10-23T10:30:00.000Z");
  assertEquals(deps.store.callsTo("online_order_checkpoint"), [
    { p_order_id: "o-new", p_step: "cf_order", p_data: { cf_order_id: "cf-WEB-000042" } },
  ]);
});

Deno.test("create-order: express stores the speed, the express charge, courier and date", async () => {
  const express = { rate: 240, courierId: 44, courierName: "Air", etdDays: 1 };
  const { res, deps } = await call(body({ speed: "express" }), { shiprocket: fakeShiprocket({ express }).client });
  assertEquals(res.status, 200);
  const p = deps.store.callsTo("online_order_create")[0].p_order as Record<string, unknown>;
  assertEquals([p.shipping_speed, p.shipping, p.gateway_amount, p.quoted_courier_id, p.promised_by], [
    "express",
    240,
    1240,
    44,
    "2026-10-28",
  ]);
  const std = await call(body(), { shiprocket: fakeShiprocket({ express }).client });
  assertEquals((std.deps.store.callsTo("online_order_create")[0].p_order as Record<string, unknown>).shipping_speed, "standard");
});

Deno.test("create-order: express asked but no longer offered → 409 price_changed, no order", async () => {
  const { res, json, deps } = await call(body({ speed: "express" }));
  assertEquals([res.status, json.code], [409, "price_changed"]);
  assertEquals(deps.store.callsTo("online_order_create"), []);
  const bad = await call(body({ speed: "fast" }));
  assertEquals([bad.res.status, bad.json.code], [400, "bad_request"]);
});

Deno.test("create-order: an address outside Uttar Pradesh is accepted", async () => {
  const outside = { ...address, city: "Mumbai", state: "Maharashtra", pincode: "400001" };
  const { res, deps } = await call(body({ address: outside }), { shiprocket: fakeShiprocket({ rate: null }).client });
  assertEquals(res.status, 200);
  const [create] = deps.store.callsTo("online_order_create");
  assertEquals((create.p_order as Record<string, unknown>).shipping, 250, "national fallback slab");
});

Deno.test("create-order: landmark is stored in the address (trimmed, capped); absent → null", async () => {
  const { res, deps } = await call(body({ address: { ...address, line2: "Sector 5", landmark: "  Near Durga Bhabhi Chowk " } }));
  assertEquals(res.status, 200);
  const [create] = deps.store.callsTo("online_order_create");
  const a = (create.p_order as Record<string, unknown>).address as Record<string, unknown>;
  assertEquals([a.line2, a.landmark], ["Sector 5", "Near Durga Bhabhi Chowk"]);

  const plain = await call(body());
  const [c2] = plain.deps.store.callsTo("online_order_create");
  assertEquals(((c2.p_order as Record<string, unknown>).address as Record<string, unknown>).landmark, null);

  await expectError(body({ address: { ...address, landmark: "x".repeat(101) } }), 422, "invalid_address");
});

Deno.test("create-order: store pickup needs only the contact; ₹0 shipping, no pincode, no courier", async () => {
  const sr = fakeShiprocket();
  const contact = { name: "Asha Gupta", phone: "98765 43210", email: "" };
  const { res, deps } = await call(body({ fulfilment: "pickup", address: contact }), { shiprocket: sr.client });
  assertEquals(res.status, 200);
  const [create] = deps.store.callsTo("online_order_create");
  const p = create.p_order as Record<string, unknown>;
  assertEquals([p.fulfilment, p.shipping, p.gateway_amount], ["pickup", 0, 1000]);
  assertEquals(p.address, { name: "Asha Gupta", phone: "98765 43210" });
  assertEquals([sr.calls.postcode, sr.calls.rate], [[], []]);
  const bad = await call(body({ fulfilment: "drone" }));
  assertEquals([bad.res.status, bad.json.code], [400, "bad_request"]);
  const noPhone = await call(body({ fulfilment: "pickup", address: { name: "Asha" } }));
  assertEquals([noPhone.res.status, noPhone.json.code], [422, "invalid_address"]);
});

Deno.test("create-order: ship still requires the address lines", async () => {
  const { res, json } = await call(body({ address: { name: "Asha", phone: "9876543210" } }));
  assertEquals([res.status, json.code], [422, "invalid_address"]);
});

Deno.test("create-order: signed-in user id goes to online_order_create (R8)", async () => {
  const { json, deps } = await call(body(), {}, { authorization: "Bearer user.jwt" });
  assertEquals(json.paid, false);
  assertEquals(deps.store.callsTo("online_order_create")[0].p_auth_user, "44444444-4444-4444-8444-444444444444");
});

Deno.test("create-order: zero gateway confirms with NO_GATEWAY and never calls Cashfree", async () => {
  const store = withCreate(new FakeStore(), 0);
  const { json, deps } = await call(body(), { store });
  assertEquals([json.paid, json.paymentSessionId], [true, null]);
  assertEquals(deps.cashfree.created.length, 0);
  assertEquals(deps.store.callsTo("online_order_confirm_payment")[0].p_cf_payment_id, "NO_GATEWAY");
  assertEquals(deps.kicks.n, 1);
});

Deno.test("create-order R6: repeated attemptKey returns the same order and session, fresh token, no new order", async () => {
  const store = withCreate(new FakeStore());
  const existing = order({ id: "o-1", order_ref: "WEB-000001" });
  store.orders.push(existing);
  const deps = testDeps({ store });
  deps.cashfree.orders.set("WEB-000001", {
    cfOrderId: "cf-1",
    orderRef: "WEB-000001",
    status: "ACTIVE",
    amount: 1080,
    currency: "INR",
    paymentSessionId: "session-old",
  });
  const res = await handler(post(URL_, body()), deps);
  const json = await res.json();
  assertEquals([res.status, json.orderRef, json.paymentSessionId, json.paid], [200, "WEB-000001", "session-old", false]);
  assertEquals(store.callsTo("online_order_create").length, 0);
  assertEquals(deps.cashfree.created.length, 0);
  assertEquals(store.tokenHashes.get("o-1"), await sha256Hex(json.accessToken));
});

Deno.test("create-order PAY-4: retry on an active session keeps the token its return URL carries", async () => {
  const store = withCreate(new FakeStore());
  store.orders.push(order({ id: "o-1", order_ref: "WEB-000001" }));
  const firstToken = "first-token";
  const firstHash = await sha256Hex(firstToken);
  store.tokenHashes.set("o-1", firstHash);
  store.impls.online_order_access_ok = (a) => a.p_token_hash === firstHash;
  const deps = testDeps({ store });
  deps.cashfree.orders.set("WEB-000001", {
    cfOrderId: "cf-1",
    orderRef: "WEB-000001",
    status: "ACTIVE",
    amount: 1080,
    currency: "INR",
    paymentSessionId: "session-old",
    returnUrl: `https://www.bindalscreations.com/order/WEB-000001?t=${firstToken}`,
  });
  const json = await (await handler(post(URL_, body()), deps)).json();
  assertEquals([json.accessToken, json.paymentSessionId], [firstToken, "session-old"]);
  assertEquals(store.tokenHashes.get("o-1"), firstHash);
});

Deno.test("create-order PAY-4: a return URL token that no longer matches gets a fresh token", async () => {
  const store = withCreate(new FakeStore());
  store.orders.push(order({ id: "o-1", order_ref: "WEB-000001" }));
  store.impls.online_order_access_ok = () => false;
  const deps = testDeps({ store });
  deps.cashfree.orders.set("WEB-000001", {
    cfOrderId: "cf-1",
    orderRef: "WEB-000001",
    status: "ACTIVE",
    amount: 1080,
    currency: "INR",
    paymentSessionId: "session-old",
    returnUrl: "https://www.bindalscreations.com/order/WEB-000001?t=stale",
  });
  const json = await (await handler(post(URL_, body()), deps)).json();
  assertEquals(json.accessToken === "stale", false);
  assertEquals(store.tokenHashes.get("o-1"), await sha256Hex(json.accessToken));
});

Deno.test("create-order PAY-4: a Cashfree lookup failure changes no token", async () => {
  const store = withCreate(new FakeStore());
  store.orders.push(order({ id: "o-1", order_ref: "WEB-000001" }));
  const deps = testDeps({ store });
  deps.cashfree.getOrder = () => Promise.reject(new Error("down"));
  const res = await handler(post(URL_, body()), deps);
  assertEquals(res.status, 502);
  assertEquals(store.tokenHashes.has("o-1"), false);
});

Deno.test("create-order R6: DB says created=false (concurrent twin) → existing order's session", async () => {
  const store = new FakeStore();
  const existing = order({ id: "o-1", order_ref: "WEB-000001", attempt_key: "other" });
  store.orders.push(existing);
  store.impls.online_order_create = () => [{ order_id: "o-1", order_ref: "WEB-000001", created: false }];
  const deps = testDeps({ store });
  deps.cashfree.orders.set("WEB-000001", { cfOrderId: "cf-1", orderRef: "WEB-000001", status: "ACTIVE", amount: 1080, currency: "INR", paymentSessionId: "s1" });
  const json = await (await handler(post(URL_, body()), deps)).json();
  assertEquals([json.orderRef, json.paymentSessionId], ["WEB-000001", "s1"]);
});

Deno.test("create-order R6: retry of an order whose Cashfree create never happened creates it now", async () => {
  const store = withCreate(new FakeStore());
  store.orders.push(order({ id: "o-1", order_ref: "WEB-000001", cf_order_id: null }));
  const deps = testDeps({ store });
  const json = await (await handler(post(URL_, body()), deps)).json();
  assertEquals([json.orderRef, json.paymentSessionId], ["WEB-000001", "session-WEB-000001"]);
  assertEquals(deps.cashfree.created.length, 1);
});

Deno.test("create-order: definite Cashfree failure → online_order_fail + 502 gateway_error", async () => {
  const deps = testDeps({ store: withCreate(new FakeStore()) });
  deps.cashfree.createError = definiteCfError();
  const res = await handler(post(URL_, body()), deps);
  assertEquals([res.status, (await res.json()).code], [502, "gateway_error"]);
  const [fail] = deps.store.callsTo("online_order_fail");
  assertEquals([fail.p_order_ref, fail.p_status], ["WEB-000042", "payment_failed"]);
});

Deno.test("create-order: ambiguous Cashfree failure → 502 but the order is NOT failed", async () => {
  const deps = testDeps({ store: withCreate(new FakeStore()) });
  deps.cashfree.createError = ambiguousCfError();
  const res = await handler(post(URL_, body()), deps);
  assertEquals([res.status, (await res.json()).code], [502, "gateway_error"]);
  assertEquals(deps.store.callsTo("online_order_fail").length, 0);
});

Deno.test("create-order: Cashfree not configured → order failed, 502", async () => {
  const deps = { ...testDeps({ store: withCreate(new FakeStore()) }), cashfree: null };
  const res = await handler(post(URL_, body()), deps);
  assertEquals([res.status, (await res.json()).code], [502, "gateway_error"]);
});

async function expectError(b: unknown, status: number, code: string, setup: (s: FakeStore) => void = () => {}, over = {}) {
  const store = withCreate(new FakeStore());
  setup(store);
  const { res, json, deps } = await call(b, { store, ...over });
  assertEquals([res.status, json.code], [status, code], JSON.stringify(json));
  return deps;
}

Deno.test("create-order: checkout_live false → 403 checkout_off, nothing written", async () => {
  const deps = await expectError(body(), 403, "checkout_off", (s) => (s.live = false));
  assertEquals(deps.store.callsTo("online_order_create").length, 0);
  await expectError(body(), 403, "checkout_off", (s) => (s.impls.online_order_create = dbRaise("checkout is not live", "42501")));
});

Deno.test("create-order: every contract error code", async () => {
  await expectError(body({ attemptKey: "not-a-uuid" }), 400, "bad_request");
  await expectError("{oops", 400, "bad_request");
  await expectError(body({ address: { ...address, line1: "" } }), 422, "invalid_address");
  await expectError(body({ address: { ...address, phone: "12345" } }), 422, "invalid_address");
  await expectError(body({ address: { ...address, pincode: "2010" } }), 422, "invalid_address");
  await expectError(body({ address: { ...address, pincode: "012345" } }), 422, "invalid_address");
  await expectError(body({ code: "NOPE" }), 422, "invalid_code", (s) => (s.impls.online_code_check = () => ({ status: "invalid" })));
  await expectError(body({ code: "NOPE" }), 429, "rate_limited", (s) => (s.impls.online_code_check = () => ({ status: "rate_limited" })));
  await expectError(body({ items: [{ variantId: V1, qty: 9 }] }), 409, "out_of_stock");
  await expectError(body(), 409, "price_changed", (s) => (s.impls.online_order_create = dbRaise("line 1: price changed (1000 vs 1200)")));
  await expectError(body(), 409, "price_changed", (s) => (s.impls.online_order_create = dbRaise("store credit balance is lower than requested")));
  await expectError(body(), 422, "invalid_code", (s) => (s.impls.online_order_create = dbRaise("code not valid")));
  await expectError(body(), 422, "invalid_address", (s) => (s.impls.online_order_create = dbRaise("invalid pincode 012345")));
  await expectError(body(), 409, "out_of_stock", (s) => (s.impls.online_order_create = dbRaise(`out of stock: variant ${V1}`)));
  await expectError(body({ holderKey: "u:someone" }), 400, "bad_request");
  // 502 gateway_error: see the Cashfree failure tests above.
});

Deno.test("create-order: forged JWT → 401, preflight and GET handled", async () => {
  const { res } = await call(body(), {}, { authorization: "Bearer forged" });
  assertEquals(res.status, 401);
  const deps = testDeps();
  const pre = await handler(new Request(URL_, { method: "OPTIONS", headers: { origin: ORIGIN } }), deps);
  assertEquals(pre.status, 204);
  const get = await handler(new Request(URL_, { headers: { origin: ORIGIN } }), deps);
  assertEquals(get.status, 405);
});

Deno.test("create-order: holder key → quote availability and p_order.holder_key (guest key, or u:<uid> from the JWT)", async () => {
  const g = "g:55555555-5555-4555-8555-555555555555";
  const guest = await call(body({ holderKey: g }));
  assertEquals(guest.res.status, 200);
  assertEquals((guest.deps.store.callsTo("online_order_create")[0].p_order as Record<string, unknown>).holder_key, g);
  assertEquals(guest.deps.store.callsTo("variant_availability")[0].p_holder_key, g);

  const user = await call(body({ holderKey: g }), {}, { authorization: "Bearer user.jwt" });
  assertEquals((user.deps.store.callsTo("online_order_create")[0].p_order as Record<string, unknown>).holder_key, `u:${USER}`);

  const none = await call(body());
  assertEquals((none.deps.store.callsTo("online_order_create")[0].p_order as Record<string, unknown>).holder_key, null);
});

Deno.test("create-order: units held by others → 409 out_of_stock before any order is created", async () => {
  const { res, json, deps } = await call(body(), {
    store: (() => {
      const s = withCreate(new FakeStore());
      s.impls.variant_availability = () => [{ variant_id: V1, stock: 5, held_by_others: 5, available: 0, my_held: 0, others_expire_at: null }];
      return s;
    })(),
  });
  assertEquals([res.status, json.code], [409, "out_of_stock"]);
  assertEquals(deps.store.callsTo("online_order_create"), []);
});

// ---------------------------------------------------------------- one payable order per shopper

const HOLDER = "g:55555555-5555-4555-8555-555555555555";
const OTHER_HOLDER = "g:77777777-7777-4777-8777-777777777777";

/** online_order_fail stand-in: pending_payment → the given status (holds released), else a no-op. */
function failLikeDb(store: FakeStore) {
  store.impls.online_order_fail = (a) => {
    const o = store.orders.find((x) => x.order_ref === a.p_order_ref);
    if (o?.status === "pending_payment") o.status = String(a.p_status);
    return null;
  };
}

/** A shopper with an earlier checkout still pending_payment, its Cashfree order ACTIVE. */
function earlierCheckout(holder = HOLDER, ref = "WEB-000041", id = "o-old") {
  const store = withCreate(new FakeStore());
  failLikeDb(store);
  const deps = testDeps({ store });
  const old = addEarlier(deps, holder, ref, id);
  return { store, deps, old };
}

function addEarlier(deps: ReturnType<typeof testDeps>, holder: string, ref: string, id: string) {
  const old = order({ id, order_ref: ref, attempt_key: `66666666-6666-4666-8666-${id.padStart(12, "0").slice(-12)}`, cf_order_id: `cf-${ref}` });
  deps.store.orders.push(old);
  deps.store.holders.set(id, holder);
  deps.cashfree.orders.set(ref, {
    cfOrderId: `cf-${ref}`,
    orderRef: ref,
    status: "ACTIVE",
    amount: 1080,
    currency: "INR",
    paymentSessionId: `session-${ref}`,
  });
  return old;
}

const fnOrder = (store: FakeStore) => store.calls.map((c) => c.fn).filter((f) => f === "online_order_fail" || f === "online_order_create");

Deno.test("create-order ONE-PAYABLE: a second checkout terminates the earlier order, expires it, then creates the new one", async () => {
  const { store, deps, old } = earlierCheckout();
  const res = await handler(post(URL_, body({ holderKey: HOLDER })), deps);
  const json = await res.json();
  assertEquals([res.status, json.orderRef, json.paymentSessionId, json.paid], [200, "WEB-000042", "session-WEB-000042", false]);
  assertEquals(deps.cashfree.terminated, ["WEB-000041"]);
  assertEquals(deps.cashfree.orders.get("WEB-000041")?.status, "TERMINATED");
  const [fail] = store.callsTo("online_order_fail");
  assertEquals([fail.p_order_ref, fail.p_status], ["WEB-000041", "expired"]);
  assertEquals(old.status, "expired");
  assertEquals(fnOrder(store), ["online_order_fail", "online_order_create"], "earlier holds released before the new order");
});

Deno.test("create-order ONE-PAYABLE: earlier order already paid at Cashfree → confirmed and returned, no new order", async () => {
  const { store, deps, old } = earlierCheckout();
  store.impls.online_order_confirm_payment = confirmLikeDb(store);
  deps.cashfree.pay(old);
  const res = await handler(post(URL_, body({ holderKey: HOLDER })), deps);
  const json = await res.json();
  assertEquals([res.status, json.orderRef, json.paymentSessionId, json.paid], [200, "WEB-000041", null, true]);
  assertEquals(old.status, "paid");
  assertEquals(store.tokenHashes.get("o-old"), await sha256Hex(json.accessToken), "the returned token opens that order");
  assertEquals(store.callsTo("online_order_create"), []);
  assertEquals([deps.cashfree.created.length, deps.cashfree.terminated.length], [0, 0]);
});

Deno.test("create-order ONE-PAYABLE: a payment still in progress on the earlier order → 409, nothing terminated or created", async () => {
  const { store, deps } = earlierCheckout();
  deps.cashfree.payments.set("WEB-000041", [{ cfPaymentId: "p-1", status: "PENDING", amount: 1080, currency: "INR", time: null }]);
  const token = "earlier-token";
  store.impls.online_order_access_ok = async (a) => a.p_token_hash === (await sha256Hex(token));
  const cfOld = deps.cashfree.orders.get("WEB-000041")!;
  deps.cashfree.orders.set("WEB-000041", { ...cfOld, returnUrl: `https://www.bindalscreations.com/order/WEB-000041?t=${token}` });
  const res = await handler(post(URL_, body({ holderKey: HOLDER })), deps);
  const json = await res.json();
  assertEquals([res.status, json.code, json.orderRef, json.accessToken], [409, "payment_in_progress", "WEB-000041", token]);
  assertEquals(store.tokenHashes.has("o-old"), false, "the return URL token is kept, not rotated");
  assertEquals([deps.cashfree.terminated.length, deps.cashfree.created.length], [0, 0]);
  assertEquals(fnOrder(store), []);
});

Deno.test("create-order ONE-PAYABLE: Cashfree refusing (or timing out on) the terminate → 409, earlier order left pending", async () => {
  for (const err of [new CashfreeError(400, "order_terminate_failed", "PATCH: payment in progress"), new CashfreeError(0, "timeout", "PATCH: timed out")]) {
    const { store, deps, old } = earlierCheckout();
    deps.cashfree.terminateError = err;
    const res = await handler(post(URL_, body({ holderKey: HOLDER })), deps);
    const json = await res.json();
    assertEquals([res.status, json.code, json.orderRef], [409, "payment_in_progress", "WEB-000041"]);
    assert(typeof json.accessToken === "string" && json.accessToken.length > 0);
    assertEquals(store.tokenHashes.get("o-old"), await sha256Hex(json.accessToken));
    assertEquals([old.status, deps.cashfree.terminated], ["pending_payment", ["WEB-000041"]]);
    assertEquals(fnOrder(store), []);
  }
  const { store, deps } = earlierCheckout();
  deps.cashfree.terminateStatus = "TERMINATION_REQUESTED";
  const res = await handler(post(URL_, body({ holderKey: HOLDER })), deps);
  assertEquals([res.status, (await res.json()).code], [409, "payment_in_progress"]);
  assertEquals(fnOrder(store), []);
});

Deno.test("create-order ONE-PAYABLE: retrying the new order's attemptKey returns it and never terminates it", async () => {
  const { store, deps } = earlierCheckout();
  const first = await (await handler(post(URL_, body({ holderKey: HOLDER })), deps)).json();
  const again = await handler(post(URL_, body({ holderKey: HOLDER })), deps);
  const json = await again.json();
  assertEquals([again.status, json.orderRef, json.paymentSessionId], [200, first.orderRef, first.paymentSessionId]);
  assertEquals(deps.cashfree.terminated, ["WEB-000041"], "only the earlier order");
  assertEquals(store.callsTo("online_order_create").length, 1);
  assertEquals(store.orders.find((o) => o.order_ref === "WEB-000042")?.status, "pending_payment");
});

Deno.test("create-order ONE-PAYABLE: another shopper's pending order (same phone even) is never touched", async () => {
  const { store, deps, old } = earlierCheckout();
  const theirs = addEarlier(deps, OTHER_HOLDER, "WEB-000040", "o-theirs");
  const signedIn = addEarlier(deps, `u:${USER}`, "WEB-000039", "o-user");
  assertEquals([theirs.contact_phone, signedIn.contact_phone], [old.contact_phone, old.contact_phone]);
  const res = await handler(post(URL_, body({ holderKey: HOLDER })), deps);
  assertEquals(res.status, 200);
  assertEquals(deps.cashfree.terminated, ["WEB-000041"]);
  assertEquals(store.callsTo("online_order_fail").map((a) => a.p_order_ref), ["WEB-000041"]);
  assertEquals([theirs.status, signedIn.status], ["pending_payment", "pending_payment"]);
  assertEquals([deps.cashfree.orders.get("WEB-000040")?.status, deps.cashfree.orders.get("WEB-000039")?.status], ["ACTIVE", "ACTIVE"]);
});

Deno.test("create-order ONE-PAYABLE: a signed-in shopper's earlier order is found by u:<uid>, not by a guest key in the body", async () => {
  const { store, deps } = earlierCheckout(`u:${USER}`);
  addEarlier(deps, HOLDER, "WEB-000040", "o-guest");
  const res = await handler(post(URL_, body({ holderKey: HOLDER }), { authorization: "Bearer user.jwt" }), deps);
  assertEquals(res.status, 200);
  assertEquals(deps.cashfree.terminated, ["WEB-000041"]);
  assertEquals(store.orders.find((o) => o.order_ref === "WEB-000040")?.status, "pending_payment");
});

Deno.test("create-order ONE-PAYABLE: a late success on the terminated order is refunded, never kept", async () => {
  const { store, deps, old } = earlierCheckout();
  // The new order now holds the units, so the late order cannot re-take them (DB: holds unavailable).
  store.impls.online_order_confirm_payment = confirmLikeDb(store, { holdsGone: true });
  assertEquals((await handler(post(URL_, body({ holderKey: HOLDER })), deps)).status, 200);
  deps.cashfree.pay(old, "late-pay");
  const r = await reconcilePayment(deps, "WEB-000041");
  assertEquals(r, { outcome: "refund_required", refunds: ["AUTO-WEB-000041"] });
  assertEquals(deps.cashfree.createdRefunds, [{ orderRef: "WEB-000041", refundId: "AUTO-WEB-000041", amount: 1080 }]);
  assertEquals(store.orders.find((o) => o.order_ref === "WEB-000042")?.status, "pending_payment");
});

Deno.test("create-order ONE-PAYABLE: earlier order with no Cashfree order, or already EXPIRED there, is expired without a terminate call", async () => {
  for (const cfStatus of [null, "EXPIRED"] as const) {
    const { store, deps, old } = earlierCheckout();
    if (cfStatus === null) deps.cashfree.orders.delete("WEB-000041");
    else deps.cashfree.orders.set("WEB-000041", { ...deps.cashfree.orders.get("WEB-000041")!, status: cfStatus });
    const res = await handler(post(URL_, body({ holderKey: HOLDER })), deps);
    assertEquals([res.status, (await res.json()).orderRef], [200, "WEB-000042"]);
    assertEquals([deps.cashfree.terminated.length, old.status], [0, "expired"]);
    assertEquals(fnOrder(store), ["online_order_fail", "online_order_create"]);
  }
});

Deno.test("create-order ONE-PAYABLE: Cashfree unreachable while checking the earlier order → 502, no new order", async () => {
  const { store, deps, old } = earlierCheckout();
  deps.cashfree.getPayments = () => Promise.reject(new CashfreeError(0, "timeout", "GET payments: timed out"));
  const res = await handler(post(URL_, body({ holderKey: HOLDER })), deps);
  assertEquals([res.status, (await res.json()).code], [502, "gateway_error"]);
  assertEquals([old.status, fnOrder(store)], ["pending_payment", []]);
});
