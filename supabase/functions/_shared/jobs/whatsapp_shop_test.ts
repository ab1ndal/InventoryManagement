import { assert, assertEquals, assertRejects } from "@std/assert";
import { handle, sendShopWhatsApp, type ShopAlertDeps } from "./whatsapp_shop.ts";
import { handlerFor } from "./index.ts";
import type { OrderJob } from "./types.ts";
import { FakeStore, item, order } from "../pay_testing.ts";
import type { OrderRow } from "../context.ts";
import { createWhatsApp } from "../whatsapp.ts";
import { pickPhoto, templateParams, tileLabels } from "../shopAlert.ts";
import { jsonResponse } from "../testing.ts";

const MOCKUPS = "https://x.supabase.co/storage/v1/object/public/mockups/";
const PHOTO_URL = "https://www.bindalscreations.com/api/order-photo";
const TO = "910000000000";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

const env = (): ShopAlertDeps["env"] => ({
  to: TO,
  template: "shop_new_web_order",
  remitText: "1 working day",
  photoUrl: PHOTO_URL,
  photoSecret: "test-secret",
});

type Call = {
  url: string;
  headers: Headers;
  body: unknown;
  signal: AbortSignal | null;
  text: string;
};
type Route = (url: string) => Response | Promise<Response>;

const okRoute: Route = (url) => {
  if (url === PHOTO_URL) {
    return new Response(JPEG.slice(), {
      status: 200,
      headers: { "content-type": "image/jpeg" },
    });
  }
  if (url.endsWith("/media")) return jsonResponse(200, { id: "media-1" });
  if (url.endsWith("/messages")) {
    return jsonResponse(200, { messages: [{ id: "wamid.1" }] });
  }
  throw new Error(`unexpected ${url}`);
};

/** Records every request, including multipart bodies flattened to text, so PII checks see all of it. */
function recorder(route: Route = okRoute) {
  const calls: Call[] = [];
  const fetchFn = async (
    url: string,
    init?: RequestInit,
  ): Promise<Response> => {
    let body: unknown = init?.body;
    let text = "";
    if (typeof body === "string") {
      text = body;
      body = JSON.parse(body);
    } else if (body instanceof FormData) {
      for (const [k, v] of body.entries()) {
        text += `${k}=${typeof v === "string" ? v : `${v.name}:${await v.text()}`};`;
      }
    }
    calls.push({
      url,
      headers: new Headers(init?.headers),
      body,
      signal: init?.signal ?? null,
      text,
    });
    return route(url);
  };
  return { fetch: fetchFn as unknown as typeof fetch, calls };
}

const items = [
  item({
    productid: "BC25001",
    product_name: "Silk Kurti with Dupatta",
    color: "Red",
    size: "M",
    qty: 1,
  }),
  item({
    id: "i-2",
    line_no: 2,
    productid: "BC25002",
    product_name: "Cotton Suit",
    color: "Blue",
    size: "L",
    qty: 2,
  }),
];
const images = [
  {
    productid: "BC25001",
    productcolor: "Red",
    displayorder: 1,
    imageurl: MOCKUPS + "bc25001_red.webp",
  },
  {
    productid: "BC25002",
    productcolor: "Green",
    displayorder: 1,
    imageurl: MOCKUPS + "bc25002_green.webp",
  },
];

function setup(over: Partial<OrderRow> = {}, route?: Route) {
  const store = new FakeStore();
  store.orders.push(order({ id: "o-1", status: "paid", ...over }));
  store.items.set("o-1", items);
  store.images = images;
  const f = recorder(route);
  const deps: ShopAlertDeps = {
    store,
    whatsapp: createWhatsApp({
      token: "test-token",
      phoneNumberId: "100000000000000",
    }, f.fetch),
    env: env(),
    fetch: f.fetch,
  };
  const job: OrderJob = {
    id: "j",
    order_id: "o-1",
    kind: "whatsapp_shop",
    attempts: 1,
  };
  return { store, deps, calls: f.calls, job };
}

const alertItems = items.map((i) => ({
  productId: i.productid,
  productName: i.product_name,
  color: i.color,
  size: i.size,
  qty: i.qty,
  unavailableQty: 0,
}));

Deno.test("whatsapp_shop: photo tiles → upload → template with media id and params", async () => {
  const { deps, calls, job } = setup();
  assertEquals(await sendShopWhatsApp(deps, job), "sent");
  assertEquals(calls.map((c) => c.url.split("/").pop()), [
    "order-photo",
    "media",
    "messages",
  ]);

  const photo = calls[0];
  assertEquals(photo.headers.get("x-order-photo-secret"), "test-secret");
  assertEquals(photo.headers.get("content-type"), "application/json");
  assert(
    photo.signal instanceof AbortSignal,
    "photo call carries a timeout signal",
  );
  const expectedTiles = alertItems.map((it, i) => {
    const p = pickPhoto(it, images);
    return { imageUrl: p.url, ...tileLabels(i + 1, it, p.otherColour) };
  });
  assertEquals(photo.body, { tiles: expectedTiles });
  assertEquals(expectedTiles.map((t) => t.imageUrl), [
    MOCKUPS + "bc25001_red_600.webp",
    MOCKUPS + "bc25002_green_600.webp",
  ]);

  assert(calls[1].text.includes("file=WEB-000001.jpg:"), "uploads the JPEG");
  const send = calls[2].body as {
    to: string;
    template: {
      name: string;
      language: { code: string };
      components: unknown[];
    };
  };
  assertEquals(send.to, TO);
  assertEquals(send.template.name, "shop_new_web_order");
  assertEquals(send.template.language.code, "en");
  assertEquals(send.template.components, [
    {
      type: "header",
      parameters: [{ type: "image", image: { id: "media-1" } }],
    },
    {
      type: "body",
      parameters: templateParams({
        orderRef: "WEB-000001",
        gatewayAmount: 1080,
        remitText: "1 working day",
        items: alertItems,
      })
        .map((text) => ({ type: "text", text })),
    },
  ]);
});

Deno.test("whatsapp_shop: no customer name, phone, email or address in any request", async () => {
  const { deps, calls, job } = setup();
  await sendShopWhatsApp(deps, job);
  const o = order();
  const pii = [
    o.contact_name,
    o.contact_phone,
    o.contact_phone.replace("+", ""),
    o.contact_email!,
    ...Object.values(o.address).map(String),
  ];
  for (const c of calls) {
    const text = c.text || JSON.stringify(c.body ?? "");
    for (const p of pii) assert(!text.includes(p), `${c.url} leaks ${p}`);
  }
});

Deno.test("whatsapp_shop: not configured → no fetch, no throw", async () => {
  for (
    const patch of [{ whatsapp: null }, { env: { ...env(), to: "" } }, {
      env: { ...env(), photoSecret: "" },
    }]
  ) {
    const { deps, calls, job } = setup();
    assertEquals(
      await sendShopWhatsApp({ ...deps, ...patch }, job),
      "not_configured",
    );
    assertEquals(calls.length, 0);
  }
});

Deno.test("whatsapp_shop: photo service 5xx/429, network error or timeout → throws (retry), nothing sent to Meta", async () => {
  const routes: Route[] = [
    (u) => u === PHOTO_URL ? jsonResponse(500, { error: "boom" }) : okRoute(u),
    (u) => u === PHOTO_URL ? jsonResponse(429, { error: "slow down" }) : okRoute(u),
    (u) => u === PHOTO_URL ? Promise.reject(new TypeError("network down")) : okRoute(u),
    (u) => u === PHOTO_URL ? Promise.reject(new DOMException("signal timed out", "TimeoutError")) : okRoute(u),
  ];
  for (const r of routes) {
    const { deps, calls, job } = setup({}, r);
    await assertRejects(() => sendShopWhatsApp(deps, job));
    assertEquals(calls.length, 1);
  }
});

Deno.test("whatsapp_shop: Meta 500 → throws; Meta 400 → logs whatsapp_shop_failed and returns failed_permanent", async () => {
  const a = setup(
    {},
    (u) => u.endsWith("/messages") ? jsonResponse(500, { error: { code: 1, message: "down" } }) : okRoute(u),
  );
  await assertRejects(() => sendShopWhatsApp(a.deps, a.job));
  assertEquals(a.store.callsTo("online_order_log_event"), []);

  const b = setup(
    {},
    (u) =>
      u.endsWith("/messages")
        ? jsonResponse(400, {
          error: { code: 132001, message: "template missing" },
        })
        : okRoute(u),
  );
  assertEquals(await sendShopWhatsApp(b.deps, b.job), "failed_permanent");
  const logged = b.store.callsTo("online_order_log_event");
  assertEquals(logged.length, 1);
  assertEquals(logged[0].p_order_ref, "WEB-000001");
  assertEquals(logged[0].p_kind, "whatsapp_shop_failed");
  const data = logged[0].p_data as { code: number; message: string };
  assertEquals(data.code, 132001);
  assert(data.message.includes("template missing"));
});

Deno.test("whatsapp_shop: running the same job twice sends twice without error", async () => {
  const { deps, calls, job } = setup();
  assertEquals(await sendShopWhatsApp(deps, job), "sent");
  assertEquals(await sendShopWhatsApp(deps, job), "sent");
  assertEquals(calls.filter((c) => c.url.endsWith("/messages")).length, 2);
});

Deno.test("whatsapp_shop: pickup and zero-gateway orders send normally", async () => {
  for (
    const over of [{ fulfilment: "pickup" as const, shipping: 0 }, {
      gateway_amount: 0,
      voucher_applied: 1080,
    }]
  ) {
    const { deps, calls, job } = setup(over);
    assertEquals(await sendShopWhatsApp(deps, job), "sent");
    const send = calls[2].body as {
      template: {
        components: { type: string; parameters: { text: string }[] }[];
      };
    };
    assertEquals(
      send.template.components[1].parameters[1].text,
      over.gateway_amount === 0 ? "0" : "1,080",
    );
    assertEquals(
      send.template.components[1].parameters[2].text,
      over.gateway_amount === 0 ? "no remittance (paid by store credit)" : "1 working day",
    );
  }
});

Deno.test("whatsapp_shop: cancelled order (no item had stock) → skipped, nothing fetched or sent", async () => {
  const { deps, calls, job } = setup({ status: "cancelled" });
  assertEquals(await sendShopWhatsApp(deps, job), "skipped");
  assertEquals(calls.length, 0);
});

Deno.test("whatsapp_shop: items the confirm step could not stock are marked, not dropped", async () => {
  const { store, deps, calls, job } = setup();
  store.items.set("o-1", [
    { ...items[0], status: "refunded", refunded_qty: 1 },
    { ...items[1], status: "ordered", refunded_qty: 1 },
  ]);
  assertEquals(await sendShopWhatsApp(deps, job), "sent");
  const tiles = (calls[0].body as { tiles: { line2: string }[] }).tiles;
  assertEquals(tiles.length, 2);
  assert(tiles[0].line2.startsWith("OUT OF STOCK · "), tiles[0].line2);
  assert(tiles[1].line2.startsWith("1 of 2 OUT OF STOCK · "), tiles[1].line2);
  const send = calls[2].body as { template: { components: { parameters: { text: string }[] }[] } };
  assertEquals(
    send.template.components[1].parameters[4].text,
    "BC25001 Red M x1 (out of stock); BC25002 Blue L x2 (1 out of stock)",
  );
});

Deno.test("whatsapp_shop: item status unavailable counts the whole line out of stock", async () => {
  const { store, deps, calls, job } = setup();
  store.items.set("o-1", [{ ...items[0], status: "unavailable" }]);
  assertEquals(await sendShopWhatsApp(deps, job), "sent");
  const tiles = (calls[0].body as { tiles: { line2: string }[] }).tiles;
  assert(tiles[0].line2.startsWith("OUT OF STOCK · "), tiles[0].line2);
});

Deno.test("whatsapp_shop: photo service 4xx (e.g. secret mismatch) → whatsapp_shop_failed, failed_permanent, nothing sent to Meta", async () => {
  for (const status of [400, 401, 403, 404, 405]) {
    const { store, deps, calls, job } = setup(
      {},
      (u) => u === PHOTO_URL ? jsonResponse(status, { error: "nope" }) : okRoute(u),
    );
    assertEquals(await sendShopWhatsApp(deps, job), "failed_permanent");
    assertEquals(calls.length, 1);
    const logged = store.callsTo("online_order_log_event");
    assertEquals(logged.length, 1);
    assertEquals(logged[0].p_kind, "whatsapp_shop_failed");
    assertEquals(logged[0].p_data, { code: status, message: `order-photo ${status}` });
  }
});

Deno.test("whatsapp_shop: missing order throws", async () => {
  const { deps, job } = setup();
  await assertRejects(
    () => sendShopWhatsApp(deps, { ...job, order_id: "nope" }),
    Error,
    "not found",
  );
});

Deno.test("whatsapp_shop: run-jobs dispatches the kind to this handler", () => {
  assertEquals(handlerFor("whatsapp_shop"), handle);
});

Deno.test("whatsapp_shop: photo service 200 that is not a JPEG (SPA HTML) → throws, nothing sent to Meta", async () => {
  const html: Route = (u) =>
    u === PHOTO_URL
      ? new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } })
      : okRoute(u);
  const { deps, calls, job } = setup({}, html);
  await assertRejects(() => sendShopWhatsApp(deps, job), Error, "text/html");
  assertEquals(calls.length, 1);
});
