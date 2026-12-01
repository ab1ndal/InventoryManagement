import { assert, assertEquals, assertRejects } from "@std/assert";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildSrInput,
  CourierError,
  createLines,
  defaultPackage,
  ensureSrOrder,
  type OrderRow,
  runChooseManual,
  runChooseShipper,
  runConfirmStock,
  runCourierOptions,
  runPackageGuess,
  runProcess,
  runRebook,
  runRetry,
  runSendBack,
  shippableDiffers,
  supabaseOrdersDb,
} from "./process.ts";
import {
  fakeCourierOption,
  FakeDb,
  fakeItems,
  fakeOrder,
  FakeShiprocket,
  FULL_PLAN,
  ITEM_A,
  ITEM_B,
  ORDER_ID,
} from "./process_fakes.ts";
import { handle } from "./jobs/shiprocket_create.ts";
import type { JobContext } from "./jobs/types.ts";
import type { SrOrderInput } from "./shiprocket.ts";

const SHOP = "shop@example.com";

Deno.test("buildSrInput: bare ref on first attempt, -n suffix from attempt 2", () => {
  const lines = createLines(fakeItems());
  assertEquals(buildSrInput(fakeOrder(), lines).orderRef, "WEB-000123");
  assertEquals(buildSrInput(fakeOrder({ sr_attempt: 1 }), lines).orderRef, "WEB-000123");
  assertEquals(buildSrInput(fakeOrder({ sr_attempt: 2 }), lines).orderRef, "WEB-000123-2");
});

Deno.test("buildSrInput: paid values, sub_total, package dims, weight by category per unit", () => {
  const input = buildSrInput(fakeOrder(), createLines(fakeItems()));
  assertEquals(input.orderRef, "WEB-000123");
  assertEquals(input.items, [
    { name: "Lehenga / M / Red", sku: "BC25001-M-Red", units: 1, sellingPrice: 3000 },
    { name: "Kurti / L / Blue", sku: "BC25002-L-Blue", units: 2, sellingPrice: 500 },
  ]);
  assertEquals(input.subTotal, 4000);
  // Lehenga is the heaviest unit, so the parcel goes in the box.
  assertEquals([input.lengthCm, input.breadthCm, input.heightCm], [45, 35, 12]);
  // Lehenga 2 kg heaviest + 0.5 per extra unit (2 Kurtis)
  assertEquals(input.weightKg, 3);
  assertEquals(input.billing.phone, "9876543210");
  assertEquals(input.billing.address2, "Near Clock Tower");
  assertEquals(input.billing.state, "Uttar Pradesh");
});

Deno.test("buildSrInput: fully discounted item goes at list price with total_discount and paid shipping", () => {
  // WEB-000006: ₹500 kurti, WEB500 promo took ₹500, shopper paid ₹110 shipping.
  const items = [{ ...fakeItems()[1], qty: 1, stock_taken: 1, paid_value: 0 }];
  const input = buildSrInput(fakeOrder({ shipping: "110.00" }), createLines(items));
  assertEquals(input.items, [{ name: "Kurti / L / Blue", sku: "BC25002-L-Blue", units: 1, sellingPrice: 500 }]);
  assertEquals(input.subTotal, 500);
  assertEquals(input.totalDiscount, 500);
  assertEquals(input.shippingCharges, 110);
});

Deno.test("buildSrInput: no promo and free shipping → no total_discount or shipping_charges", () => {
  const input = buildSrInput(fakeOrder(), createLines(fakeItems()));
  assertEquals("totalDiscount" in input, false);
  assertEquals("shippingCharges" in input, false);
});

Deno.test("buildSrInput: landmark joins address_2; landmark alone; neither → no address2", () => {
  const lines = createLines(fakeItems());
  const withAddress = (a: Record<string, unknown>) => buildSrInput(fakeOrder({ address: { ...fakeOrder().address, ...a } }), lines);
  assertEquals(withAddress({ landmark: " Durga Bhabhi Chowk " }).billing.address2, "Near Clock Tower, Landmark: Durga Bhabhi Chowk");
  assertEquals(withAddress({ line2: null, landmark: "Durga Bhabhi Chowk" }).billing.address2, "Landmark: Durga Bhabhi Chowk");
  // Orders from before PR F have no landmark key.
  assertEquals("address2" in withAddress({ line2: "" }).billing, false);
});

Deno.test("createLines: stock-race units (never took stock) are left out", () => {
  const items = fakeItems();
  items[1] = { ...items[1], stock_taken: 1, refunded_qty: 1 };
  const lines = createLines(items);
  assertEquals(lines.map((l) => [l.item.id, l.units, l.value]), [[ITEM_A, 1, 3000], [ITEM_B, 1, 500]]);
});

Deno.test("shippableDiffers: same units → false; fewer units or a dropped line → true", () => {
  const items = fakeItems();
  assertEquals(shippableDiffers(items, FULL_PLAN), false);
  assertEquals(
    shippableDiffers(items, { ...FULL_PLAN, shippable_items: [{ item_id: ITEM_A, units: 1, paid_value: 3000 }] }),
    true,
  );
  assertEquals(
    shippableDiffers(items, {
      ...FULL_PLAN,
      shippable_items: [{ item_id: ITEM_A, units: 1, paid_value: 3000 }, {
        item_id: ITEM_B,
        units: 1,
        paid_value: 500,
      }],
    }),
    true,
  );
});

Deno.test("ensureSrOrder: skips when sr_order_id is already stored", async () => {
  const db = new FakeDb();
  const sr = new FakeShiprocket();
  assertEquals(await ensureSrOrder({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID), "exists");
  assertEquals(sr.calls.length, 0);
  assertEquals(db.calls.length, 0);
});

Deno.test("ensureSrOrder: creates, uses the shop email fallback (R17), stores ids as text", async () => {
  const db = new FakeDb({ sr_order_id: null, sr_shipment_id: null, contact_email: null });
  const sr = new FakeShiprocket();
  assertEquals(await ensureSrOrder({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID), "created");
  const [input, fallback] = sr.calls[0].args as [SrOrderInput, string];
  assertEquals(fallback, SHOP);
  assertEquals(input.billing.email, null);
  assertEquals(db.calls, [{
    fn: "online_order_checkpoint",
    args: { p_order_id: ORDER_ID, p_step: "sr_create", p_data: { sr_order_id: "111", sr_shipment_id: "222" } },
  }]);
  assertEquals(db.order.sr_order_id, "111");
});

Deno.test("ensureSrOrder: Shiprocket failure records sr_create_failed and rethrows", async () => {
  const db = new FakeDb({ sr_order_id: null, sr_shipment_id: null });
  const sr = new FakeShiprocket();
  sr.failOnce.add("createOrder");
  await assertRejects(() => ensureSrOrder({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID), CourierError);
  assertEquals(db.fns(), ["checkpoint:sr_create_failed"]);
  assertEquals(db.order.sr_sync_status, "failed");
  assert(String(db.order.sr_last_error).includes("injected failure"));
});

Deno.test("ensureSrOrder: queued job after a manual Process → skipped, no Shiprocket call", async () => {
  for (const courier of ["porter", "self"] as const) {
    const db = new FakeDb({ status: "processed", courier, sr_order_id: null, sr_shipment_id: null });
    const sr = new FakeShiprocket();
    assertEquals(await ensureSrOrder({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID), "skipped");
    assertEquals(sr.calls.length, 0);
  }
});

Deno.test("ensureSrOrder: cancelled before the job ran → skipped, no Shiprocket call", async () => {
  const db = new FakeDb({ sr_order_id: null, sr_shipment_id: null, status: "cancelled" });
  const sr = new FakeShiprocket();
  assertEquals(await ensureSrOrder({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID), "skipped");
  assertEquals(sr.calls.length, 0);
});

// ---------- the job handler, through a minimal supabase-js stand-in ----------

/** Just the supabase-js surface supabaseOrdersDb uses, backed by a FakeDb. */
function fakeClient(db: FakeDb): SupabaseClient {
  const query = (table: string) => {
    const filters: Record<string, unknown> = {};
    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters[col] = val;
        return builder;
      },
      order: async () => ({
        data: table === "order_items" ? await db.getItems(filters.order_id as string) : [],
        error: null,
      }),
      maybeSingle: async () => ({
        data: table === "orders" ? await db.getOrder(filters.id as string) : null,
        error: null,
      }),
    };
    return builder;
  };
  const client = {
    from: query,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      try {
        return { data: await db.rpc(fn, args), error: null };
      } catch (err) {
        return { data: null, error: { code: "P0001", message: (err as Error).message } };
      }
    },
  };
  return client as unknown as SupabaseClient;
}

function jobCtx(db: FakeDb, sr: FakeShiprocket | null): JobContext {
  return {
    db: fakeClient(db),
    cashfree: null,
    shiprocket: sr,
    mailer: { send: () => Promise.resolve() },
    env: { siteUrl: "https://www.bindalscreations.com", shopEmail: SHOP },
  };
}

const JOB = { id: "j1", order_id: ORDER_ID, kind: "shiprocket_create", attempts: 1 };

Deno.test("shiprocket_create job: skips when sr id exists", async () => {
  const db = new FakeDb();
  const sr = new FakeShiprocket();
  await handle(jobCtx(db, sr), JOB);
  assertEquals(sr.count("createOrder"), 0);
});

Deno.test("shiprocket_create job: creates and checkpoints", async () => {
  const db = new FakeDb({ sr_order_id: null, sr_shipment_id: null });
  const sr = new FakeShiprocket();
  await handle(jobCtx(db, sr), JOB);
  assertEquals(sr.count("createOrder"), 1);
  assertEquals(db.order.sr_order_id, "111");
});

Deno.test("shiprocket_create job: failure is recorded and thrown so the job retries", async () => {
  const db = new FakeDb({ sr_order_id: null, sr_shipment_id: null });
  const sr = new FakeShiprocket();
  sr.failOnce.add("createOrder");
  await assertRejects(() => handle(jobCtx(db, sr), JOB));
  assertEquals(db.order.sr_sync_status, "failed");
  // next attempt succeeds
  await handle(jobCtx(db, sr), JOB);
  assertEquals(db.order.sr_order_id, "111");
});

Deno.test("shiprocket_create job: no Shiprocket config → recorded failure, thrown", async () => {
  const db = new FakeDb({ sr_order_id: null, sr_shipment_id: null });
  await assertRejects(() => handle(jobCtx(db, null), JOB), Error, "not configured");
  assertEquals(db.fns(), ["checkpoint:sr_create_failed"]);
});

// ---------- runProcess: lease renewal and fencing ----------

/**
 * A Process claimed from 'paid' before Confirm stock existed (no saved shipper): the claim
 * resumes it by op key, and the AWB still goes to the quoted or cheapest courier.
 */
const LEGACY = {
  status: "processing",
  op_key: "op-1",
  op_action: "process",
  op_lease_until: null,
};

Deno.test("runProcess renews claim before AWB call", async () => {
  const db = new FakeDb(LEGACY);
  const sr = new FakeShiprocket();
  let release!: () => void;
  sr.gates.set("assignAwb", new Promise<void>((r) => (release = r)));
  const run = runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  while (sr.count("assignAwb") === 0) await new Promise((r) => setTimeout(r, 0));
  // renewal, then the AWB request is recorded, then the call
  const [renewal, attempt] = db.calls.slice(-2);
  assertEquals(renewal.fn, "online_order_claim");
  assertEquals(renewal.args, { p_order_id: ORDER_ID, p_action: "process", p_actor: "admin-1", p_op_key: "op-1" });
  assertEquals([attempt.args.p_step, attempt.args.p_op_key], ["awb_attempt", "op-1"]);
  release();
  const out = await run;
  assertEquals(out.kind, "packed");
  // every fenced write carries the op key
  for (const c of db.calls.filter((c) => c.fn === "online_order_checkpoint" || c.fn === "online_order_mark_packed")) {
    assertEquals(c.args.p_op_key, "op-1", c.fn);
  }
  // one renewal before each Shiprocket call (awb, pickup, manifest, label) after the first claim
  assertEquals(db.calls.filter((c) => c.fn === "online_order_claim").length, 5);
});

Deno.test("runProcess stops when renewal not claimed", async () => {
  class TakenOverDb extends FakeDb {
    override async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
      const out = await super.rpc<T>(fn, args);
      // Send back takes over (new key) while this worker is between steps.
      if (fn === "online_order_prepare_process") Object.assign(this.order, { op_key: "sb-1", op_action: "send_back" });
      return out;
    }
  }
  const db = new TakenOverDb(LEGACY);
  const sr = new FakeShiprocket();
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out, { kind: "busy" });
  assertEquals(sr.calls.length, 0);
  assert(!db.fns().includes("checkpoint:error"), "no error checkpoint over the new op");
  assertEquals(db.order.op_key, "sb-1");
  assertEquals(db.order.process_error, null);
});

Deno.test("runProcess: stale operation from a checkpoint → busy, no error checkpoint", async () => {
  class StaleDb extends FakeDb {
    override async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
      const out = await super.rpc<T>(fn, args);
      // Takeover lands after the renewal before the AWB call: the awb_attempt fence stops it.
      if (fn === "online_order_claim" && this.calls.filter((c) => c.fn === fn).length === 2) {
        Object.assign(this.order, { op_key: "sb-1", op_action: "send_back" });
      }
      return out;
    }
  }
  const db = new StaleDb(LEGACY);
  const sr = new FakeShiprocket();
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out, { kind: "busy" });
  assertEquals(sr.methods(), []);
  assertEquals(db.order.awb, null);
  assert(!db.fns().includes("checkpoint:error"), "no error checkpoint over the new op");
});

Deno.test("runProcess: takeover during a courier call that then fails → no error written under the new op", async () => {
  const lease = new Date(Date.now() + 5 * 60_000).toISOString();
  class TakeoverDb extends FakeDb {
    override async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
      const out = await super.rpc<T>(fn, args);
      // Send back takes over while assignAwb is in flight (after the renewal).
      if (fn === "online_order_claim" && this.calls.filter((c) => c.fn === fn).length === 2) {
        Object.assign(this.order, { op_key: "sb-1", op_action: "send_back", op_lease_until: lease });
      }
      return out;
    }
  }
  const db = new TakeoverDb(LEGACY);
  const sr = new FakeShiprocket();
  sr.failOnce.add("assignAwb");
  sr.failStatus = 0;
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out, { kind: "busy" });
  assertEquals(db.order.process_error, null);
  assertEquals(db.order.op_lease_until, lease);
  for (const c of db.calls.filter((c) => c.fn === "online_order_checkpoint")) assertEquals(c.args.p_op_key, "op-1");
});

Deno.test("runProcess: quoted courier refused → courier_error, no other courier tried", async () => {
  const db = new FakeDb(LEGACY);
  const sr = new FakeShiprocket();
  sr.failOnce.add("assignAwb");
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out.kind, "courier_error");
  assertEquals(sr.calls.filter((c) => c.method === "assignAwb").map((c) => c.args), [[222, 10]]);
  assert(String(db.order.process_error).includes("quoted courier 10 not booked"));
  assertEquals(db.order.awb, null);
});

Deno.test("runProcess: AWB call timed out → no second courier (an AWB may exist)", async () => {
  const db = new FakeDb(LEGACY);
  const sr = new FakeShiprocket();
  sr.failOnce.add("assignAwb");
  sr.failStatus = 0;
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out.kind, "courier_error");
  assertEquals(sr.count("assignAwb"), 1);
});

class RatedShiprocket extends FakeShiprocket {
  constructor(private quote: { rate: number; courierId: number } | null) {
    super();
  }
  override async rate(input: { deliveryPincode: string; weightKg: number; declaredValue: number }) {
    await super.rate(input);
    return this.quote && { ...this.quote, courierName: "Xpressbees", etdDays: 2 };
  }
}

Deno.test("runProcess: no quoted courier → cheapest courier when its rate fits the shipping paid", async () => {
  const db = new FakeDb({
    ...LEGACY,
    quoted_courier_id: null,
    shipping: "150.00",
  });
  const sr = new RatedShiprocket({ rate: 140, courierId: 33 });
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out.kind, "packed");
  const rateArgs = sr.calls.find((c) => c.method === "rate")!.args[0] as Record<string, unknown>;
  assertEquals(rateArgs.deliveryPincode, "201001");
  assertEquals(rateArgs.declaredValue, 4000);
  assertEquals(sr.calls.filter((c) => c.method === "assignAwb").map((c) => c.args), [[222, 33]]);
});

Deno.test("runProcess: no quoted courier, cheapest costs more than shipping paid → courier_error, nothing booked", async () => {
  const db = new FakeDb({
    ...LEGACY,
    quoted_courier_id: null,
    shipping: "150.00",
  });
  const sr = new RatedShiprocket({ rate: 160, courierId: 33 });
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out.kind, "courier_error");
  assertEquals(sr.count("assignAwb"), 0);
  assert(String(db.order.process_error).includes("costs ₹160, more than the ₹150 shipping paid"));
});

Deno.test("runProcess: no quoted courier and no rate → courier_error, nothing booked", async () => {
  const db = new FakeDb({
    ...LEGACY,
    quoted_courier_id: null,
    shipping: "150.00",
  });
  const sr = new RatedShiprocket(null);
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out.kind, "courier_error");
  assertEquals(sr.count("assignAwb"), 0);
});

Deno.test("runProcess: free shipping (no quote, ₹0 paid) → cheapest courier, no cap", async () => {
  const db = new FakeDb({ ...LEGACY, quoted_courier_id: null, shipping: 0 });
  const sr = new RatedShiprocket({ rate: 190, courierId: 33 });
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out.kind, "packed");
  assertEquals(sr.calls.filter((c) => c.method === "assignAwb").map((c) => c.args), [[222, 33]]);
});

Deno.test("runProcess: inline Shiprocket create checkpoints with the op key", async () => {
  const db = new FakeDb({ ...LEGACY, sr_order_id: null, sr_shipment_id: null });
  const sr = new FakeShiprocket();
  const out = await runProcess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "op-1");
  assertEquals(out.kind, "packed");
  const create = db.calls.find((c) => c.fn === "online_order_checkpoint" && c.args.p_step === "sr_create")!;
  assertEquals(create.args.p_op_key, "op-1");
});

// ---------- send back / rebook ----------

const PAST = "2026-10-26T00:00:00Z";
/** A Process that stalled after the AWB step (lease expired). */
const STUCK = { status: "processing", op_key: "op-1", op_action: "process", op_lease_until: PAST, awb: "AWB1" };
const PACKED = { status: "packed", awb: "AWB1", label_url: "https://example.test/label.pdf", bill_id: 9001 };
const MANUAL_TEXT = "Courier booking AWB AWB1 must be cancelled in the Shiprocket dashboard; " +
  "a superadmin then confirms it here.";

Deno.test("runSendBack: cancels the AWB, checkpoints sr_cancelled, finalizes", async () => {
  const db = new FakeDb(STUCK);
  const sr = new FakeShiprocket();
  const out = await runSendBack({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "sb-1", false, true);
  assertEquals(out, { kind: "done", status: "paid", refundId: null });
  assertEquals(sr.methods(), ["cancelAwbs"]);
  assertEquals(sr.calls[0].args, [["AWB1"]]);
  assertEquals(db.fns(), ["online_order_claim", "checkpoint:sr_cancelled", "online_order_send_back"]);
  const cp = db.calls[1].args;
  assertEquals(cp.p_op_key, "sb-1");
  assertEquals(cp.p_data, { awb: "AWB1", sr_order_id: "111" });
  assertEquals(db.calls[2].args, { p_order_id: ORDER_ID, p_actor: "admin-1", p_op_key: "sb-1" });
  assertEquals([db.order.status, db.order.awb, db.order.sr_attempt], ["paid", null, 2]);
});

Deno.test("runSendBack: no AWB → verified order cancel, even with the AWB-cancel flag off", async () => {
  const db = new FakeDb({ ...STUCK, awb: null });
  const sr = new FakeShiprocket();
  const out = await runSendBack({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "sb-1", false, false);
  assertEquals(out.kind, "done");
  assertEquals(sr.methods(), ["cancel"]);
  assertEquals(sr.calls[0].args, [[111]]);
});

Deno.test("runSendBack: no Shiprocket ids → finalizes without any courier call", async () => {
  const db = new FakeDb({ ...STUCK, awb: null, sr_order_id: null, sr_shipment_id: null });
  const sr = new FakeShiprocket();
  const out = await runSendBack({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "sb-1", false, false);
  assertEquals(out.kind, "done");
  assertEquals(sr.calls.length, 0);
  assertEquals(db.fns(), ["online_order_claim", "online_order_send_back"]);
});

Deno.test("runSendBack: retry with the same key skips the cancel after sr_cancelled", async () => {
  // First attempt cancelled + checkpointed, then died before finalizing.
  const db = new FakeDb({ ...STUCK, op_key: "sb-1", op_action: "send_back", sr_cancelled_op_key: "sb-1" });
  const sr = new FakeShiprocket();
  const out = await runSendBack({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "sb-1", false, true);
  assertEquals(out, { kind: "done", status: "paid", refundId: null });
  assertEquals(sr.calls.length, 0);
  assertEquals(db.fns(), ["online_order_claim", "online_order_send_back"]);
});

Deno.test("runSendBack: cancel failure → cancel_failed with problem, not finalized", async () => {
  const db = new FakeDb(STUCK);
  const sr = new FakeShiprocket();
  sr.failOnce.add("cancelAwbs");
  const out = await runSendBack({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "sb-1", false, true);
  const problem = "Cancel AWB AWB1 / Shiprocket order 111 in Shiprocket dashboard";
  assertEquals(out, { kind: "cancel_failed", problem });
  assertEquals(db.order.problem, problem);
  assertEquals([db.order.status, db.order.op_action, db.order.awb], ["processing", "send_back", "AWB1"]);
  assert(!db.fns().includes("online_order_send_back"));
  assert(!db.fns().includes("checkpoint:sr_cancelled"));
});

Deno.test("runSendBack: AWB-cancel flag off → cancel_failed asking for manual confirmation", async () => {
  const db = new FakeDb(STUCK);
  const sr = new FakeShiprocket();
  const out = await runSendBack({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "admin-1", "sb-1", false, false);
  assertEquals(out, { kind: "cancel_failed", problem: MANUAL_TEXT });
  assertEquals(sr.calls.length, 0);
  assertEquals(db.order.problem, MANUAL_TEXT);
  assertEquals(db.order.op_action, "send_back");
});

Deno.test("runSendBack: manual confirmation → confirm RPC, no courier call, finalized", async () => {
  const db = new FakeDb(STUCK);
  const sr = new FakeShiprocket();
  const out = await runSendBack({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "super-1", "sb-1", true, false);
  assertEquals(out.kind, "done");
  assertEquals(sr.calls.length, 0);
  assertEquals(db.fns(), ["online_order_claim", "online_order_confirm_manual_cancel", "online_order_send_back"]);
  assertEquals(db.calls[1].args, { p_order_id: ORDER_ID, p_actor: "super-1", p_op_key: "sb-1" });
});

Deno.test("runSendBack: live Process lease → busy; not processing → bad_state", async () => {
  const live = new FakeDb({ ...STUCK, op_lease_until: new Date(Date.now() + 60_000).toISOString() });
  const sr = new FakeShiprocket();
  assertEquals(await runSendBack({ db: live, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "a", "sb-1", false, true), {
    kind: "busy",
  });
  const paid = new FakeDb();
  assertEquals(await runSendBack({ db: paid, shiprocket: sr, shopEmail: SHOP }, ORDER_ID, "a", "sb-1", false, true), {
    kind: "bad_state",
    status: "paid",
  });
  assertEquals(sr.calls.length, 0);
});

Deno.test("runSendBack: lost-response repeat with the finalizing key → done; other key → bad_state", async () => {
  const db = new FakeDb(STUCK);
  const sr = new FakeShiprocket();
  const deps = { db, shiprocket: sr, shopEmail: SHOP };
  await runSendBack(deps, ORDER_ID, "admin-1", "sb-1", false, true);
  assertEquals(await runSendBack(deps, ORDER_ID, "admin-1", "sb-1", false, true), {
    kind: "done",
    status: "paid",
    refundId: null,
  });
  assertEquals(await runSendBack(deps, ORDER_ID, "admin-1", "sb-2", false, true), {
    kind: "bad_state",
    status: "paid",
  });
  assertEquals(sr.count("cancelAwbs"), 1);
});

Deno.test("runRebook: flag off and no confirmation → cancel_failed asking for manual confirmation", async () => {
  const db = new FakeDb(PACKED);
  const sr = new FakeShiprocket();
  const out = await runRebook(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    "admin-1",
    "rb-1",
    false,
    "courier lost it",
    false,
    false,
  );
  assertEquals(out, { kind: "cancel_failed", problem: MANUAL_TEXT });
  assertEquals(sr.calls.length, 0);
  assertEquals([db.order.status, db.order.op_action], ["packed", "rebook"]);
  assert(!db.fns().includes("online_order_rebook"));
});

Deno.test("runRebook: flag on → AWB cancelled, checkpointed, rebooked with note and parcelLost", async () => {
  const db = new FakeDb(PACKED);
  const sr = new FakeShiprocket();
  const out = await runRebook(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    "admin-1",
    "rb-1",
    true,
    "lost in transit",
    false,
    true,
  );
  assertEquals(out, { kind: "done", status: "cancelled", refundId: "refund-rebook" });
  assertEquals(sr.methods(), ["cancelAwbs"]);
  assertEquals(db.fns(), ["online_order_claim", "checkpoint:sr_cancelled", "online_order_rebook"]);
  assertEquals(db.calls[2].args, {
    p_order_id: ORDER_ID,
    p_actor: "admin-1",
    p_op_key: "rb-1",
    p_parcel_lost: true,
    p_note: "lost in transit",
  });
});

Deno.test("runRebook: superadmin manual confirmation finalizes without the API", async () => {
  const db = new FakeDb(PACKED);
  const sr = new FakeShiprocket();
  const out = await runRebook(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    "super-1",
    "rb-1",
    false,
    "wrong item packed",
    true,
    false,
  );
  assertEquals(out, { kind: "done", status: "paid", refundId: null });
  assertEquals(sr.calls.length, 0);
  assertEquals(db.fns(), ["online_order_claim", "online_order_confirm_manual_cancel", "online_order_rebook"]);
});

// ---------- confirm stock ----------

Deno.test("runConfirmStock: paid → processed, nothing cancelled at Shiprocket", async () => {
  const db = new FakeDb();
  const sr = new FakeShiprocket();
  const out = await runConfirmStock(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    "admin-1",
  );
  assertEquals(out, { kind: "processed", refundId: null, problem: null });
  assertEquals(db.calls[0], {
    fn: "online_order_confirm_stock",
    args: { p_order_id: ORDER_ID, p_actor: "admin-1" },
  });
  assertEquals([db.order.status, db.order.process_plan], [
    "processed",
    FULL_PLAN,
  ]);
  assertEquals(sr.calls.length, 0);
});

const NONE_LEFT = {
  shippable_items: [],
  all_unavailable: true,
  refund_id: "refund-all",
};

Deno.test("runConfirmStock: all unavailable cancels the Shiprocket order", async () => {
  const db = new FakeDb({}, NONE_LEFT);
  const sr = new FakeShiprocket();
  const out = await runConfirmStock(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    "admin-1",
  );
  assertEquals(out, {
    kind: "cancelled",
    refundId: "refund-all",
    problem: null,
  });
  assertEquals(sr.calls.map((c) => [c.method, c.args]), [["cancel", [[111]]]]);
  assertEquals(db.order.status, "cancelled");
});

Deno.test("runConfirmStock: all unavailable, Shiprocket cancel fails → problem on the order", async () => {
  const db = new FakeDb({}, NONE_LEFT);
  const sr = new FakeShiprocket();
  sr.failOnce.add("cancel");
  const out = await runConfirmStock(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    "admin-1",
  );
  assertEquals(out.kind, "cancelled");
  assert(
    out.problem?.startsWith("Shiprocket order 111 not cancelled"),
    out.problem ?? "",
  );
  assertEquals(db.order.problem, out.problem);
});

// ---------- courier options ----------

const opt = fakeCourierOption;

/** Confirm stock done, nothing chosen yet. */
const PROCESSED = { status: "processed", process_plan: FULL_PLAN };

class PostcodeShiprocket extends FakeShiprocket {
  constructor(private details: { state: string; city: string | null } | null) {
    super();
  }
  override async postcodeDetails(pincode: string) {
    await super.postcodeDetails(pincode);
    return this.details;
  }
}

Deno.test("runCourierOptions: default package, recommendation, wallet, shipping paid, no flags", async () => {
  const db = new FakeDb({ ...PROCESSED, shipping: "120.00" });
  const sr = new FakeShiprocket();
  sr.options = [opt(1, 90, { rating: 3 }), opt(2, 110), opt(3, 130)];
  sr.balance = 500;
  const r = await runCourierOptions(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    null,
  );
  // Lehenga (heavy, box) + 2 Kurtis: 2 + 0.5 + 0.5 kg.
  assertEquals(r.package, {
    weightKg: 3,
    lengthCm: 45,
    breadthCm: 35,
    heightCm: 12,
  });
  assertEquals(r.package, defaultPackage(createLines(fakeItems())));
  assertEquals(r.chargeableKg, 3.78);
  assertEquals(r.recommendedId, 2);
  assertEquals(r.options.map((o) => o.courierId), [1, 2, 3]);
  assertEquals([r.optionsError, r.walletBalance, r.shippingPaid, r.flags], [
    null,
    500,
    120,
    [],
  ]);
  assertEquals(r.porter, true); // 201001
  const call = sr.calls.find((c) => c.method === "courierOptions")!
    .args[0] as Record<string, unknown>;
  assertEquals(call, {
    deliveryPincode: "201001",
    pkg: r.package,
    declaredValue: 4000,
  });
});

Deno.test("runCourierOptions: given package is priced; Porter for 122017, not for 400001", async () => {
  const pkg = { weightKg: 1.5, lengthCm: 30, breadthCm: 20, heightCm: 5 };
  for (
    const [pincode, porter] of [["122017", true], ["400001", false]] as const
  ) {
    const db = new FakeDb({
      ...PROCESSED,
      address: { ...fakeOrder().address, pincode },
    });
    const sr = new FakeShiprocket();
    const r = await runCourierOptions(
      { db, shiprocket: sr, shopEmail: SHOP },
      ORDER_ID,
      pkg,
    );
    assertEquals([r.package, r.chargeableKg, r.porter], [pkg, 1.5, porter]);
    assertEquals(
      (sr.calls.find((c) => c.method === "courierOptions")!.args[0] as {
        pkg: unknown;
      }).pkg,
      pkg,
    );
  }
});

Deno.test("runCourierOptions: bad phone, earlier RTO and address mismatch flags", async () => {
  const db = new FakeDb({ ...PROCESSED, contact_phone: "+911234567890" });
  db.otherOrders = [{
    id: "other",
    contact_phone: "+919999999999",
    contact_email: "ASHA@example.com ",
    status: "rto",
  }];
  const sr = new PostcodeShiprocket({ state: "Haryana", city: "Gurgaon" });
  const r = await runCourierOptions(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    null,
  );
  assertEquals(r.flags, ["address_mismatch", "bad_phone", "earlier_rto"]);
});

Deno.test("runCourierOptions: address check compares state only, ignoring case and spaces", async () => {
  const cases: [{ state: string; city: string | null } | null, boolean][] = [
    [{ state: " uttar pradesh ", city: "GHAZIABAD" }, false],
    [{ state: "Uttar Pradesh", city: null }, false],
    // Pincode data often holds an old name or the district (Gurgaon for Gurugram): no flag.
    [{ state: "Uttar Pradesh", city: "Gautam Buddha Nagar" }, false],
    [{ state: "Haryana", city: "Ghaziabad" }, true],
    [null, false],
  ];
  for (const [details, mismatch] of cases) {
    const db = new FakeDb(PROCESSED);
    const r = await runCourierOptions(
      { db, shiprocket: new PostcodeShiprocket(details), shopEmail: SHOP },
      ORDER_ID,
      null,
    );
    assertEquals(
      r.flags.includes("address_mismatch"),
      mismatch,
      JSON.stringify(details),
    );
  }
});

Deno.test("runCourierOptions: earlier RTO only for the same phone or email, other order, RTO status", async () => {
  const other = {
    id: "other",
    contact_phone: "+918888888888",
    contact_email: null,
    status: "rto_received",
  };
  const cases: [Partial<OrderRow>, boolean][] = [
    [{ ...other, contact_phone: "+919876543210" }, true],
    [{ ...other, contact_email: "Asha@Example.com" }, true],
    [{ ...other, contact_phone: "+919876543210", status: "delivered" }, false],
    [{ ...other }, false],
    [{ ...other, id: ORDER_ID, contact_phone: "+919876543210" }, false],
  ];
  for (const [row, flagged] of cases) {
    const db = new FakeDb(PROCESSED);
    db.otherOrders = [row];
    assertEquals(
      await db.hasEarlierRto(ORDER_ID),
      flagged,
      JSON.stringify(row),
    );
  }
});

Deno.test("runCourierOptions: courier list failure → optionsError, empty list, rest still answered (RF4)", async () => {
  const db = new FakeDb(PROCESSED);
  const sr = new FakeShiprocket();
  sr.options = [opt(1, 90)];
  sr.failOnce.add("courierOptions");
  const r = await runCourierOptions(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    null,
  );
  assertEquals([r.options, r.recommendedId], [[], null]);
  assert(r.optionsError?.includes("injected failure"), r.optionsError ?? "");
  assertEquals([r.porter, r.walletBalance], [true, 1000]);
});

Deno.test("runPackageGuess: the category guess, Porter, shipping paid; no Shiprocket call", async () => {
  const db = new FakeDb({ ...PROCESSED, shipping: "120.00" });
  const sr = new FakeShiprocket();
  const r = await runPackageGuess({ db, shiprocket: sr, shopEmail: SHOP }, ORDER_ID);
  assertEquals(r, {
    package: defaultPackage(createLines(fakeItems())),
    chargeableKg: 3.78,
    porter: true,
    shippingPaid: 120,
  });
  assertEquals(sr.calls.length, 0);
  assertEquals(db.calls.length, 0);
});

Deno.test("runPackageGuess: a saved package wins over the guess, as in runCourierOptions", async () => {
  const saved = { package_weight_kg: "1.5", package_length_cm: 30, package_breadth_cm: 20, package_height_cm: 5 };
  const db = new FakeDb({ ...PROCESSED, ...saved, address: { ...fakeOrder().address, pincode: "400001" } });
  const sr = new FakeShiprocket();
  const deps = { db, shiprocket: sr, shopEmail: SHOP };
  const pkg = { weightKg: 1.5, lengthCm: 30, breadthCm: 20, heightCm: 5 };
  const guess = await runPackageGuess(deps, ORDER_ID);
  assertEquals([guess.package, guess.chargeableKg, guess.porter], [pkg, 1.5, false]);
  assertEquals(sr.calls.length, 0);
  const options = await runCourierOptions(deps, ORDER_ID, null);
  assertEquals(
    [options.package, options.chargeableKg, options.porter, options.shippingPaid],
    [guess.package, guess.chargeableKg, guess.porter, guess.shippingPaid],
  );
});

// ---------- choose shipper ----------

const PKG = { weightKg: 2.5, lengthCm: 40, breadthCm: 30, heightCm: 10 };
const CHOICE = { pkg: PKG, courierId: 42, rate: 140 };

function choosing(over: Partial<OrderRow> = {}) {
  const db = new FakeDb({ ...PROCESSED, quoted_courier_id: 7, ...over });
  const sr = new FakeShiprocket();
  sr.options = [opt(41, 120), opt(42, 140)];
  return { db, sr, deps: { db, shiprocket: sr, shopEmail: SHOP } };
}

Deno.test("runChooseShipper books the chosen courier", async () => {
  const { db, sr, deps } = choosing();
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(out, { kind: "packed", billId: 9001, refundId: null });
  assertEquals(db.calls[0], {
    fn: "online_order_set_choice",
    args: {
      p_order_id: ORDER_ID,
      p_actor: "admin-1",
      p_package: PKG,
      p_courier_id: 42,
      p_rate: 140,
    },
  });
  assertEquals(db.calls[1].fn, "online_order_claim");
  const [input] = sr.calls.find((c) => c.method === "updateOrder")!.args as [
    SrOrderInput,
  ];
  assertEquals([
    input.weightKg,
    input.lengthCm,
    input.breadthCm,
    input.heightCm,
  ], [2.5, 40, 30, 10]);
  const recheck = sr.calls.find((c) => c.method === "courierOptions")!.args[0];
  assertEquals(recheck, {
    deliveryPincode: "201001",
    pkg: PKG,
    declaredValue: 4000,
  });
  assertEquals(
    sr.calls.filter((c) => c.method === "assignAwb").map((c) => c.args),
    [[222, 42]],
  );
  assertEquals(sr.methods(), [
    "updateOrder",
    "courierOptions",
    "assignAwb",
    "pickup",
    "manifest",
    "label",
  ]);
  assertEquals(db.order.status, "packed");
});

Deno.test("runChooseShipper: same op key after a lost response resumes without saving the choice again", async () => {
  const { db, sr, deps } = choosing();
  sr.failOnce.add("pickup");
  await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(db.order.status, "processing");
  db.calls = [];
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(out.kind, "packed");
  assert(!db.fns().includes("online_order_set_choice"));
  assertEquals(sr.count("assignAwb"), 1);
});

Deno.test("runChooseShipper: bad package is refused before any write", async () => {
  const { db, sr, deps } = choosing();
  await assertRejects(
    () =>
      runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", {
        ...CHOICE,
        pkg: { ...PKG, heightCm: 151 },
      }),
    RangeError,
  );
  assertEquals([db.calls.length, sr.calls.length], [0, 0]);
});

Deno.test("runChooseShipper price drift stops before AWB", async () => {
  const { db, sr, deps } = choosing();
  sr.options = [opt(41, 120), opt(42, 151)];
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(out, { kind: "price_changed", options: sr.options });
  assertEquals(sr.count("assignAwb"), 0);
  const back = db.calls.find((c) => c.fn === "online_order_return_to_processed")!;
  assertEquals([back.args.p_op_key, back.args.p_actor], ["op-1", "admin-1"]);
  assert(
    String(back.args.p_error).includes("₹140") &&
      String(back.args.p_error).includes("₹151"),
    String(back.args.p_error),
  );
  assertEquals([db.order.status, db.order.op_key, db.order.sr_updated_at], [
    "processed",
    null,
    null,
  ]);
  assert(!db.fns().includes("checkpoint:error"));
});

Deno.test("runChooseShipper: chosen courier gone from the re-check → price_changed", async () => {
  const { db, sr, deps } = choosing();
  sr.options = [opt(41, 120)];
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(out.kind, "price_changed");
  assertEquals(sr.count("assignAwb"), 0);
  assertEquals(db.order.status, "processed");
});

Deno.test("runChooseShipper: a ₹10 move is not drift", async () => {
  const { sr, deps } = choosing();
  sr.options = [opt(42, 150)];
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(out.kind, "packed");
});

Deno.test("runChooseShipper courier refusal stays processing (AWB was requested; Retry / Send back)", async () => {
  const { db, sr, deps } = choosing();
  sr.failOnce.add("assignAwb");
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(out.kind, "courier_error");
  assertEquals([db.order.status, db.order.awb, db.order.op_key], [
    "processing",
    null,
    "op-1",
  ]);
  assert(!db.fns().includes("online_order_return_to_processed"));
  assert(
    String(db.order.process_error).includes("chosen courier 42 not booked"),
    String(db.order.process_error),
  );
  assertEquals(db.fns().at(-1), "checkpoint:error");
});

Deno.test("runChooseShipper: AWB call timed out → stays processing for Retry (an AWB may exist)", async () => {
  const { db, sr, deps } = choosing();
  sr.failOnce.add("assignAwb");
  sr.failStatus = 0;
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(out.kind, "courier_error");
  assertEquals(db.order.status, "processing");
  assert(!db.fns().includes("online_order_return_to_processed"));
});

for (const [name, retryFails] of [["price drift", "drift"], ["a 4xx refusal", "refusal"]] as const) {
  Deno.test(`runChooseShipper: AWB timeout, then Retry hits ${name} → still processing, never back to processed`, async () => {
    const { db, sr, deps } = choosing();
    sr.failOnce.add("assignAwb");
    sr.failStatus = 0;
    assertEquals((await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE)).kind, "courier_error");
    assertEquals([db.order.status, db.order.awb], ["processing", null]);
    assert(db.order.awb_attempted_at !== null, "AWB request recorded before the call");

    if (retryFails === "drift") sr.options = [opt(42, 200)];
    else {
      sr.failOnce.add("assignAwb");
      sr.failStatus = 400;
    }
    const later = () => new Date(Date.now() + 1000);
    const retry = await runRetry(deps, ORDER_ID, "admin-1", later);
    assertEquals(retry.kind, "courier_error");
    assertEquals([db.order.status, db.order.op_key], ["processing", "op-1"]);
    assert(!db.fns().includes("online_order_return_to_processed"), "never failed back");
    // The price is re-checked on every attempt, also after an AWB request.
    assertEquals(sr.count("courierOptions"), 2);
    if (retryFails === "drift") {
      assertEquals(retry.kind === "courier_error" && retry.step, "rate_check");
      assert(String(db.order.process_error).includes("₹200"), String(db.order.process_error));
      assertEquals(sr.calls.filter((c) => c.method === "assignAwb").map((c) => c.args[1]), [42]);
    } else {
      assertEquals(sr.calls.filter((c) => c.method === "assignAwb").map((c) => c.args[1]), [42, 42]);
    }
  });
}

Deno.test("runRetry after a refused AWB request: price unchanged → books the chosen courier", async () => {
  const { db, sr, deps } = choosing();
  sr.failOnce.add("assignAwb");
  sr.failStatus = 400;
  assertEquals((await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE)).kind, "courier_error");
  const retry = await runRetry(deps, ORDER_ID, "admin-1", () => new Date(Date.now() + 1000));
  assertEquals(retry.kind, "packed");
  assertEquals(db.order.status, "packed");
  assertEquals(sr.count("courierOptions"), 2);
  assertEquals(sr.calls.filter((c) => c.method === "assignAwb").map((c) => c.args[1]), [42, 42]);
});

Deno.test("runChooseShipper: update failure before AWB returns to processed", async () => {
  const { db, sr, deps } = choosing();
  sr.failOnce.add("updateOrder");
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(out.kind, "courier_error");
  assertEquals(db.order.status, "processed");
  assertEquals(sr.count("assignAwb"), 0);
});

Deno.test("runChooseShipper failure after AWB stays processing", async () => {
  const { db, sr, deps } = choosing();
  sr.failOnce.add("pickup");
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE);
  assertEquals(out.kind, "courier_error");
  assertEquals([db.order.status, db.order.awb], ["processing", "AWB1"]);
  assert(!db.fns().includes("online_order_return_to_processed"));
  const later = () => new Date(Date.now() + 1000);
  const retry = await runRetry(deps, ORDER_ID, "admin-1", later);
  assertEquals(retry.kind, "packed");
  assertEquals(sr.count("assignAwb"), 1);
  assertEquals(sr.count("courierOptions"), 1);
});

Deno.test("runRetry before AWB uses chosen_courier_id (RF2)", async () => {
  const { sr, deps } = choosing({
    status: "processing",
    op_key: "op-1",
    op_action: "process",
    op_lease_until: "2026-10-26T00:00:00Z",
    chosen_courier_id: 42,
    chosen_rate: 140,
    package_weight_kg: 2.5,
    package_length_cm: 40,
    package_breadth_cm: 30,
    package_height_cm: 10,
  });
  const out = await runRetry(deps, ORDER_ID, "admin-1", () => new Date());
  assertEquals(out.kind, "packed");
  assertEquals(
    sr.calls.filter((c) => c.method === "assignAwb").map((c) => c.args),
    [[222, 42]],
  );
});

Deno.test("runRetry: price drift on a resumed Choose → courier_error, back to processed", async () => {
  const { db, sr, deps } = choosing({
    status: "processing",
    op_key: "op-1",
    op_action: "process",
    op_lease_until: "2026-10-26T00:00:00Z",
    chosen_courier_id: 42,
    chosen_rate: 140,
    package_weight_kg: 2.5,
    package_length_cm: 40,
    package_breadth_cm: 30,
    package_height_cm: 10,
  });
  sr.options = [opt(42, 200)];
  const out = await runRetry(deps, ORDER_ID, "admin-1", () => new Date());
  assertEquals(out.kind, "courier_error");
  assertEquals(db.order.status, "processed");
  assertEquals(sr.count("assignAwb"), 0);
});

Deno.test("second choose after fail-back sends the new package (RF1)", async () => {
  const { sr, deps } = choosing();
  sr.options = [opt(42, 151)]; // first Choose fails back on the price re-check
  assertEquals(
    (await runChooseShipper(deps, ORDER_ID, "admin-1", "op-1", CHOICE)).kind,
    "price_changed",
  );
  const small = { weightKg: 1, lengthCm: 30, breadthCm: 20, heightCm: 5 };
  sr.options = [opt(42, 100)];
  const out = await runChooseShipper(deps, ORDER_ID, "admin-1", "op-2", {
    pkg: small,
    courierId: 42,
    rate: 100,
  });
  assertEquals(out.kind, "packed");
  const updates = sr.calls.filter((c) => c.method === "updateOrder").map((c) => c.args[0] as SrOrderInput);
  assertEquals(
    updates.map((u) => [u.weightKg, u.lengthCm, u.breadthCm, u.heightCm]),
    [[2.5, 40, 30, 10], [1, 30, 20, 5]],
  );
});

// ---------- choose Porter / own delivery ----------

Deno.test("runChooseManual porter: fare saved, packed, Shiprocket order cancelled best effort", async () => {
  const db = new FakeDb(PROCESSED);
  const sr = new FakeShiprocket();
  const out = await runChooseManual(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    "admin-1",
    "porter",
    180,
  );
  assertEquals(out, { changed: true, problem: null });
  assertEquals(db.calls[0], {
    fn: "online_order_choose_manual",
    args: {
      p_order_id: ORDER_ID,
      p_actor: "admin-1",
      p_courier: "porter",
      p_fare: 180,
    },
  });
  assertEquals(sr.calls.map((c) => [c.method, c.args]), [["cancel", [[111]]]]);
  assertEquals([db.order.status, db.order.courier, db.order.porter_fare], [
    "packed",
    "porter",
    180,
  ]);
  // Repeat: nothing changes, nothing cancelled again.
  assertEquals(
    await runChooseManual(
      { db, shiprocket: sr, shopEmail: SHOP },
      ORDER_ID,
      "admin-1",
      "porter",
      180,
    ),
    {
      changed: false,
      problem: null,
    },
  );
  assertEquals(sr.count("cancel"), 1);
});

Deno.test("runChooseManual self: cancel failure → problem, still packed", async () => {
  const db = new FakeDb(PROCESSED);
  const sr = new FakeShiprocket();
  sr.failOnce.add("cancel");
  const out = await runChooseManual(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    "admin-1",
    "self",
    null,
  );
  assertEquals(out.changed, true);
  assert(
    out.problem?.startsWith("Shiprocket order 111 not cancelled"),
    out.problem ?? "",
  );
  assertEquals([db.order.status, db.order.courier, db.order.porter_fare], [
    "packed",
    "self",
    null,
  ]);
});

// ---------- send back of a Choose ----------

Deno.test("runSendBack: a stuck Choose (plan stored) goes back to processed, choice cleared", async () => {
  const db = new FakeDb({
    ...STUCK,
    process_plan: FULL_PLAN,
    chosen_courier_id: 42,
    chosen_rate: 140,
  });
  const sr = new FakeShiprocket();
  const out = await runSendBack(
    { db, shiprocket: sr, shopEmail: SHOP },
    ORDER_ID,
    "admin-1",
    "sb-1",
    false,
    true,
  );
  assertEquals(out, { kind: "done", status: "processed", refundId: null });
  assertEquals([
    db.order.process_plan,
    db.order.chosen_courier_id,
    db.order.chosen_rate,
  ], [FULL_PLAN, null, null]);
});

// ---------- supabaseOrdersDb.hasEarlierRto ----------

/** Records each query's filters; `rtoRows` answers the RTO lookups by the filter that matched. */
function rtoClient(
  order: Record<string, unknown>,
  rtoRows: (filters: string[]) => unknown[],
) {
  const queries: string[][] = [];
  const query = () => {
    const filters: string[] = [];
    queries.push(filters);
    const add = (f: string) => {
      filters.push(f);
      return builder;
    };
    const builder = {
      select: (cols: string) => add(`select ${cols}`),
      eq: (c: string, v: unknown) => add(`eq ${c} ${v}`),
      neq: (c: string, v: unknown) => add(`neq ${c} ${v}`),
      in: (c: string, v: unknown[]) => add(`in ${c} ${v.join(",")}`),
      ilike: (c: string, v: unknown) => add(`ilike ${c} ${v}`),
      maybeSingle: () => Promise.resolve({ data: order, error: null }),
      limit: (n: number) => {
        add(`limit ${n}`);
        return Promise.resolve({ data: rtoRows(filters), error: null });
      },
    };
    return builder;
  };
  return { client: { from: query } as unknown as SupabaseClient, queries };
}

Deno.test("supabaseOrdersDb.hasEarlierRto: phone first, then email as a literal ilike, other orders in RTO", async () => {
  const order = {
    contact_phone: "+919876543210",
    contact_email: " Asha_V@Example.com ",
  };
  const none = rtoClient(order, () => []);
  assertEquals(
    await supabaseOrdersDb(none.client).hasEarlierRto(ORDER_ID),
    false,
  );
  const rto = `in status rto,rto_received`;
  const other = `neq id ${ORDER_ID}`;
  assertEquals(none.queries.slice(1), [
    ["select id", rto, other, "eq contact_phone +919876543210", "limit 1"],
    [
      "select id",
      rto,
      other,
      "ilike contact_email Asha\\_V@Example.com",
      "limit 1",
    ],
  ]);

  const byEmail = rtoClient(
    order,
    (f) => (f.some((x) => x.startsWith("ilike")) ? [{ id: "x" }] : []),
  );
  assertEquals(
    await supabaseOrdersDb(byEmail.client).hasEarlierRto(ORDER_ID),
    true,
  );

  const noEmail = rtoClient({ ...order, contact_email: null }, () => []);
  assertEquals(
    await supabaseOrdersDb(noEmail.client).hasEarlierRto(ORDER_ID),
    false,
  );
  assertEquals(noEmail.queries.length, 2);
});
