import { assert, assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { createWhatsApp, GRAPH_VERSION, WhatsAppError, whatsappFromEnv } from "./whatsapp.ts";
import { fakeFetch, jsonResponse } from "./testing.ts";

const TOKEN = "test-token";
const PHONE_ID = "100000000000000";
const cfg = { token: TOKEN, phoneNumberId: PHONE_ID };

Deno.test("uploadMedia posts multipart to the media endpoint and returns the id", async () => {
  let seen: { url: string; auth: string | null; form: FormData } | undefined;
  const fetchFn = (url: string, init?: RequestInit) => {
    seen = {
      url,
      auth: new Headers(init?.headers).get("authorization"),
      form: init?.body as FormData,
    };
    return Promise.resolve(jsonResponse(200, { id: "media-1" }));
  };
  const id = await createWhatsApp(cfg, fetchFn).uploadMedia(new Uint8Array([1, 2, 3]), "image/jpeg", "a.jpg");
  assertEquals(id, "media-1");
  assertEquals(seen!.url, `https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/media`);
  assertEquals(GRAPH_VERSION, "v25.0");
  assertEquals(seen!.auth, `Bearer ${TOKEN}`);
  assertEquals(seen!.form.get("messaging_product"), "whatsapp");
  assertEquals(seen!.form.get("type"), "image/jpeg");
  const file = seen!.form.get("file") as File;
  assertEquals(file.name, "a.jpg");
  assertEquals(file.type, "image/jpeg");
  assertEquals(new Uint8Array(await file.arrayBuffer()), new Uint8Array([1, 2, 3]));
});

Deno.test("sendTemplate posts image-header template JSON and returns the message id", async () => {
  const f = fakeFetch(() => jsonResponse(200, { messages: [{ id: "wamid.1" }] }));
  const id = await createWhatsApp(cfg, f.fetch).sendTemplate({
    to: "910000000000",
    name: "order_alert",
    lang: "en",
    header: { type: "image", mediaId: "media-1" },
    bodyParams: ["WEB-000001", "1,234"],
  });
  assertEquals(id, "wamid.1");
  const c = f.calls[0];
  assertEquals(c.url, `https://graph.facebook.com/v25.0/${PHONE_ID}/messages`);
  assertEquals(c.method, "POST");
  assertEquals(c.headers.get("authorization"), `Bearer ${TOKEN}`);
  assertEquals(c.headers.get("content-type"), "application/json");
  assertEquals(c.body, {
    messaging_product: "whatsapp",
    to: "910000000000",
    type: "template",
    template: {
      name: "order_alert",
      language: { code: "en" },
      components: [
        { type: "header", parameters: [{ type: "image", image: { id: "media-1" } }] },
        { type: "body", parameters: [{ type: "text", text: "WEB-000001" }, { type: "text", text: "1,234" }] },
      ],
    },
  });
});

Deno.test("sendTemplate document header carries id and filename", async () => {
  const f = fakeFetch(() => jsonResponse(200, { messages: [{ id: "wamid.2" }] }));
  await createWhatsApp(cfg, f.fetch).sendTemplate({
    to: "910000000000",
    name: "bill",
    lang: "en",
    header: { type: "document", mediaId: "m2", filename: "bill.pdf" },
    bodyParams: [],
  });
  const comps = (f.calls[0].body as { template: { components: unknown[] } }).template.components;
  assertEquals(comps, [
    { type: "header", parameters: [{ type: "document", document: { id: "m2", filename: "bill.pdf" } }] },
    { type: "body", parameters: [] },
  ]);
});

Deno.test("sendTemplate without header omits the header component", async () => {
  const f = fakeFetch(() => jsonResponse(200, { messages: [{ id: "wamid.3" }] }));
  await createWhatsApp(cfg, f.fetch).sendTemplate({ to: "910000000000", name: "t", lang: "en", bodyParams: ["x"] });
  const comps = (f.calls[0].body as { template: { components: { type: string }[] } }).template.components;
  assertEquals(comps.map((c) => c.type), ["body"]);
});

Deno.test("Meta 400 is a permanent WhatsAppError with code and message", async () => {
  const f = fakeFetch(() => jsonResponse(400, { error: { code: 132001, message: "Template does not exist" } }));
  const err = await assertRejects(
    () => createWhatsApp(cfg, f.fetch).sendTemplate({ to: "910000000000", name: "x", lang: "en", bodyParams: [] }),
    WhatsAppError,
  );
  assertEquals(err.permanent, true);
  assertEquals(err.status, 400);
  assertEquals(err.code, 132001);
  assert(err.message.includes("Template does not exist"));
});

Deno.test("429 and 500 are transient", async () => {
  for (const status of [429, 500]) {
    const f = fakeFetch(() => jsonResponse(status, { error: { code: 4, message: "slow down" } }));
    const err = await assertRejects(
      () => createWhatsApp(cfg, f.fetch).uploadMedia(new Uint8Array([1]), "image/png", "a.png"),
      WhatsAppError,
    );
    assertEquals(err.permanent, false);
    assertEquals(err.status, status);
  }
});

Deno.test("network failure is transient with status 0", async () => {
  const fetchFn = () => Promise.reject(new TypeError(`connect failed with ${TOKEN}`));
  const err = await assertRejects(
    () => createWhatsApp(cfg, fetchFn).sendTemplate({ to: "910000000000", name: "x", lang: "en", bodyParams: [] }),
    WhatsAppError,
  );
  assertEquals(err.permanent, false);
  assertEquals(err.status, 0);
  assertEquals(err.code, null);
  assert(!err.message.includes(TOKEN));
});

Deno.test("timeout is transient", async () => {
  const fetchFn = (_u: string, init?: RequestInit) =>
    init?.signal?.aborted ? Promise.reject(init.signal.reason) : new Promise<Response>(() => {});
  const orig = AbortSignal.timeout;
  AbortSignal.timeout = () => AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
  try {
    const err = await assertRejects(
      () => createWhatsApp(cfg, fetchFn).sendTemplate({ to: "910000000000", name: "x", lang: "en", bodyParams: [] }),
      WhatsAppError,
    );
    assertEquals(err.permanent, false);
    assertEquals(err.status, 0);
  } finally {
    AbortSignal.timeout = orig;
  }
});

Deno.test("2xx without a message id is a permanent error", async () => {
  const f = fakeFetch(() => jsonResponse(200, {}));
  await assertRejects(
    () => createWhatsApp(cfg, f.fetch).sendTemplate({ to: "910000000000", name: "x", lang: "en", bodyParams: [] }),
    WhatsAppError,
  );
});

Deno.test("token never appears in error messages", async () => {
  const f = fakeFetch(() => jsonResponse(401, { error: { code: 190, message: `Invalid token ${TOKEN}` } }));
  const err = await assertRejects(
    () => createWhatsApp(cfg, f.fetch).sendTemplate({ to: "910000000000", name: "x", lang: "en", bodyParams: [] }),
  );
  assertInstanceOf(err, WhatsAppError);
  assert(!err.message.includes(TOKEN));
});

Deno.test("whatsappFromEnv is null unless both vars are set", () => {
  const env = (m: Record<string, string>) => (n: string) => m[n];
  assertEquals(whatsappFromEnv(env({})), null);
  assertEquals(whatsappFromEnv(env({ WHATSAPP_TOKEN: "t" })), null);
  assertEquals(whatsappFromEnv(env({ WHATSAPP_PHONE_NUMBER_ID: "1" })), null);
  assertEquals(whatsappFromEnv(env({ WHATSAPP_TOKEN: "", WHATSAPP_PHONE_NUMBER_ID: "1" })), null);
  assert(whatsappFromEnv(env({ WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "1" })) !== null);
});
