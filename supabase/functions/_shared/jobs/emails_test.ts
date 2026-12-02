import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { emailPhotoUrl, pickPhoto, sendOrderEmail } from "./emails.ts";
import type { JobContext, OrderJob } from "./types.ts";
import { FakeStore, item, order } from "../pay_testing.ts";

function setup(over: Parameters<typeof order>[0] = {}, mailerResult: unknown = { sent: true, messageId: "m" }) {
  const store = new FakeStore();
  const o = order({ id: "o-1", ...over });
  store.orders.push(o);
  store.items.set("o-1", [item()]);
  const sent: { to: string; subject: string; text: string; html?: string }[] = [];
  const ctx = {
    db: null,
    cashfree: null,
    shiprocket: null,
    mailer: {
      send: (m: { to: string; subject: string; text: string; html?: string }) => (sent.push(m), Promise.resolve(mailerResult)),
    },
    env: { siteUrl: "https://www.bindalscreations.com", shopEmail: "shop@example.com" },
  } as unknown as JobContext;
  const job = (kind: string): OrderJob => ({ id: "j", order_id: "o-1", kind, attempts: 1 });
  return { store, ctx, sent, job };
}

Deno.test("email jobs: confirmed → shopper, shop alert → shop inbox", async () => {
  const { store, ctx, sent, job } = setup();
  await sendOrderEmail(ctx, store, job("email_confirmed"));
  await sendOrderEmail(ctx, store, job("email_shop"));
  assertEquals(sent.map((m) => [m.to, m.subject]), [
    ["asha@example.com", "Bindals Creation: order WEB-000001 confirmed"],
    ["shop@example.com", "New online order WEB-000001"],
  ]);
});

Deno.test("email jobs: no shopper email → customer emails skipped (job succeeds), shop alert still sent", async () => {
  const { store, ctx, sent, job } = setup({ contact_email: null, awb: "AWB9" });
  for (const k of ["email_confirmed", "email_shipped", "email_delivered"]) await sendOrderEmail(ctx, store, job(k));
  assertEquals(sent, []);
  await sendOrderEmail(ctx, store, job("email_shop"));
  assertEquals(sent.length, 1);
});

Deno.test("email jobs: shipped carries the AWB; without an AWB it throws to retry", async () => {
  const a = setup({ awb: "AWB9", courier_name: "Delhivery" });
  await sendOrderEmail(a.ctx, a.store, a.job("email_shipped"));
  assertStringIncludes(a.sent[0].text, "https://shiprocket.co/tracking/AWB9");
  const b = setup();
  await assertRejects(() => sendOrderEmail(b.ctx, b.store, b.job("email_shipped")), Error, "no AWB");
});

Deno.test("email jobs: leftover voucher appears in the confirmation", async () => {
  const { store, ctx, sent, job } = setup({ leftover_voucher_id: "LEFTOVER12345678" });
  store.vouchers.set("LEFTOVER12345678", 400);
  await sendOrderEmail(ctx, store, job("email_confirmed"));
  assertStringIncludes(sent[0].text, "₹400 left over. Use this new code next time: LEFTOVER12345678");
});

Deno.test("email jobs: mailer not configured resolves (no retry storm); send errors and unknown kinds throw", async () => {
  const a = setup({}, { sent: false, reason: "not_configured" });
  await sendOrderEmail(a.ctx, a.store, a.job("email_confirmed"));
  const b = setup();
  (b.ctx.mailer as { send: unknown }).send = () => Promise.reject(new Error("smtp 535"));
  await assertRejects(() => sendOrderEmail(b.ctx, b.store, b.job("email_confirmed")), Error, "smtp 535");
  await assertRejects(() => sendOrderEmail(b.ctx, b.store, b.job("email_other")), Error, "unknown job kind");
  await assertRejects(() => sendOrderEmail(b.ctx, b.store, { ...b.job("email_shop"), order_id: "nope" }), Error, "not found");
});

Deno.test("email jobs: a rebooked order's second shipment (kind:attempt) still sends shipped / delivered", async () => {
  const { store, ctx, sent, job } = setup({ awb: "AWB2" });
  await sendOrderEmail(ctx, store, job("email_shipped:2"));
  await sendOrderEmail(ctx, store, job("email_delivered:2"));
  assertEquals(sent.length, 2);
  assertStringIncludes(sent[0].text, "https://shiprocket.co/tracking/AWB2");
});

Deno.test("email jobs: email_ready_for_pickup → shopper with the shop address", async () => {
  const { store, ctx, sent, job } = setup({ fulfilment: "pickup", shipping: 0, status: "ready_for_pickup" });
  await sendOrderEmail(ctx, store, job("email_ready_for_pickup"));
  assertEquals(sent.map((m) => [m.to, m.subject]), [["asha@example.com", "Bindals Creation: order WEB-000001 is ready for pickup"]]);
  assertStringIncludes(sent[0].text, "58 Sihani Gate Market");
});

Deno.test("email jobs: manual shipped email needs no AWB; points at /track, for Porter and self", async () => {
  for (const [courier, courierName, withCourier] of [["porter", "Porter", true], ["self", "Bindal's Creation", false]] as const) {
    const a = setup({ status: "shipped", courier, courier_name: courierName });
    await sendOrderEmail(a.ctx, a.store, a.job("email_shipped:manual"));
    assertEquals(a.sent.map((m) => m.subject), ["Bindals Creation: order WEB-000001 has been picked up for delivery"]);
    assertStringIncludes(a.sent[0].text, "/track with your order number and phone number");
    assertEquals(a.sent[0].text.includes(`with ${courierName}`), withCourier);
    assertEquals(/shiprocket|AWB|WhatsApp/.test(a.sent[0].text), false);
  }
});

Deno.test("email jobs: shipped is dropped once the journey has ended; delivered still sends", async () => {
  for (const status of ["delivered", "rto", "rto_received"]) {
    const { store, ctx, sent, job } = setup({ status, courier: "porter", courier_name: "Porter" });
    await sendOrderEmail(ctx, store, job("email_shipped:manual"));
    assertEquals(sent, [], status);
  }
  const { store, ctx, sent, job } = setup({ status: "delivered", courier: "porter", courier_name: "Porter" });
  await sendOrderEmail(ctx, store, job("email_shipped:manual"));
  await sendOrderEmail(ctx, store, job("email_delivered"));
  assertEquals(sent.map((m) => m.subject), ["Bindals Creation: order WEB-000001 delivered: thank you, Asha ji"]);
});

Deno.test("email jobs: shipped still sends while the parcel is out", async () => {
  for (const status of ["shipped", "out_for_delivery"]) {
    const { store, ctx, sent, job } = setup({ status, courier: "porter", courier_name: "Porter" });
    await sendOrderEmail(ctx, store, job("email_shipped:manual"));
    assertEquals(sent.length, 1, status);
  }
});

Deno.test("email jobs: thank-you shows the bought colour's photo, else the first, as an HTML part", async () => {
  const BUCKET = "https://abc.supabase.co/storage/v1/object/public/mockups";
  const { store, ctx, sent, job } = setup({ status: "delivered" });
  store.items.set("o-1", [item({ productid: "BC25001", color: "Red" }), item({ id: "i-2", productid: "BC25009", color: "Blue" })]);
  store.photos = [
    { productid: "BC25001", imageurl: `${BUCKET}/p1/green.webp`, productcolor: "Green" },
    { productid: "BC25001", imageurl: `${BUCKET}/p1/red.webp`, productcolor: "red" },
    { productid: "BC25009", imageurl: `${BUCKET}/p9/first.webp`, productcolor: null },
  ];
  await sendOrderEmail(ctx, store, job("email_delivered"));
  assertStringIncludes(sent[0].html!, "https://www.bindalscreations.com/images/p1/red_600.webp");
  assertStringIncludes(sent[0].html!, "https://www.bindalscreations.com/images/p9/first_600.webp");
  assertEquals(sent[0].html!.includes("green"), false);
});

Deno.test("emailPhotoUrl: bucket files go through the site at 600px; other URLs unchanged", () => {
  assertEquals(
    emailPhotoUrl("https://abc.supabase.co/storage/v1/object/public/mockups/a/b.webp", "https://www.bindalscreations.com"),
    "https://www.bindalscreations.com/images/a/b_600.webp",
  );
  assertEquals(emailPhotoUrl("https://example.com/x.jpg", "https://s"), "https://example.com/x.jpg");
});

Deno.test("pickPhoto: exact colour, else a close shade (same family), else untagged, never another colour", () => {
  const fam = new Map([["Cream", ["White/Cream"]], ["Off White", ["White/Cream"]], ["Lavender", ["Purple"]]]);
  const row = (productcolor: string | null, f: string) => ({ productid: "P", imageurl: f, productcolor });
  assertEquals(pickPhoto([row("Lavender", "lav"), row("cream", "cr")], fam, "P", "Cream"), "cr");
  assertEquals(pickPhoto([row("Lavender", "lav"), row("Off White", "ow")], fam, "P", "Cream"), "ow");
  assertEquals(pickPhoto([row("Lavender", "lav"), row(null, "plain")], fam, "P", "Cream"), "plain");
  assertEquals(pickPhoto([row("Lavender", "lav")], fam, "P", "Cream"), null);
  assertEquals(pickPhoto([row("Lavender", "lav")], fam, "Q", "Lavender"), null, "other product's photos never used");
});

Deno.test("email jobs: thank-you issues the one-use gift code and shows it; last piece flows through", async () => {
  const { store, ctx, sent, job } = setup({ status: "delivered" });
  store.impls.online_order_gift_code = () => ({ code: "ASHA-7K3Q", valid_till: "2027-01-31" });
  store.items.set("o-1", [item({ last_piece: true })]);
  await sendOrderEmail(ctx, store, job("email_delivered"));
  assertEquals(store.callsTo("online_order_gift_code"), [{ p_order_id: "o-1" }]);
  assertStringIncludes(sent[0].text, "A gift from us\nASHA-7K3Q\n");
  assertStringIncludes(sent[0].text, "valid till 31 January 2027.");
  assertStringIncludes(sent[0].html!, ">ASHA-7K3Q</p>");
  assertStringIncludes(sent[0].text, "(the last one we had in this size and colour)");
});

Deno.test("email jobs: no shopper email → no gift code issued; a failing gift code throws to retry", async () => {
  const a = setup({ status: "delivered", contact_email: null });
  a.store.impls.online_order_gift_code = () => ({ code: "X", valid_till: "2027-01-31" });
  await sendOrderEmail(a.ctx, a.store, a.job("email_delivered"));
  assertEquals(a.store.callsTo("online_order_gift_code"), []);
  assertEquals(a.sent, []);
  const b = setup({ status: "delivered" });
  b.store.impls.online_order_gift_code = () => {
    throw new Error("db down");
  };
  await assertRejects(() => sendOrderEmail(b.ctx, b.store, b.job("email_delivered")), Error, "db down");
  assertEquals(b.sent, []);
});
