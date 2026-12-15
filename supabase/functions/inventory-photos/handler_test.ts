import { assert, assertEquals } from "@std/assert";
import { type Deps, handler, MAX_BYTES, type PhotosDb, type ProductRow, sanitizeFileName } from "./handler.ts";
import { createDrive, TOKEN_URL } from "../_shared/googleDrive.ts";
import { type Call, fakeGoogle } from "../_shared/googleDrive_fakes.ts";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const SHOPPER = "33333333-3333-4333-8333-333333333333";
const TOKENS: Record<string, string> = { "admin-jwt": ADMIN, "shopper-jwt": SHOPPER };
const ORIGIN = "https://www.bindalscreations.com";
const NOW = new Date("2026-12-03T10:15:30.123Z");
const JPEG = btoa("\xff\xd8\xff\xe0fake");

class FakeDb implements PhotosDb {
  products = new Map<string, ProductRow>([
    ["BC26001", { productid: "BC26001", categoryid: "C1", producturl: null }],
    ["BC26002", { productid: "BC26002", categoryid: null, producturl: "https://drive.google.com/drive/folders/old" }],
  ]);
  categories = new Map([["C1", "Men's Kurta"]]);
  colors = ["Navy Blue", "Red"];
  urlWrites: { productId: string; url: string }[] = [];
  product(id: string) {
    return Promise.resolve(this.products.get(id) ?? null);
  }
  categoryName(id: string) {
    return Promise.resolve(this.categories.get(id) ?? null);
  }
  colorCode(color: string) {
    return Promise.resolve(this.colors.find((c) => c.toLowerCase() === color.toLowerCase()) ?? null);
  }
  setProducturlIfNull(productId: string, url: string) {
    this.urlWrites.push({ productId, url });
    const p = this.products.get(productId);
    if (p && p.producturl === null) p.producturl = url;
    return Promise.resolve();
  }
}

function setup(opts: { configured?: boolean; folders?: Record<string, string>; fail?: (c: Call) => Response | null } = {}) {
  const db = new FakeDb();
  const google = fakeGoogle({ folders: opts.folders, fail: opts.fail });
  const drive = opts.configured === false
    ? null
    : createDrive({ clientId: "cid", clientSecret: "s", refreshToken: "r", rootId: "root", fetch: google.fetch });
  const deps: Deps = {
    db,
    drive,
    verifyJwt: (jwt) => Promise.resolve(TOKENS[jwt] ? { id: TOKENS[jwt] } : null),
    isAdmin: (id) => Promise.resolve(id === ADMIN),
    publicKeys: ["anon-key"],
    allowedOrigins: [ORIGIN],
    now: () => NOW,
  };
  const call = async (body: Record<string, unknown>, jwt: string | null = "admin-jwt") => {
    const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
    if (jwt) headers.authorization = `Bearer ${jwt}`;
    const res = await handler(
      new Request("http://local/inventory-photos", { method: "POST", headers, body: JSON.stringify(body) }),
      deps,
    );
    return { status: res.status, body: await res.json() };
  };
  const body = (extra: Record<string, unknown> = {}) => ({
    productId: "bc26001",
    color: null,
    fileName: "IMG 0001.jpg",
    contentType: "image/jpeg",
    dataBase64: JPEG,
    ...extra,
  });
  /** Name and parent of every folder created, in order. */
  const created = () =>
    google.calls
      .filter((c) => c.method === "POST" && !c.url.includes("/upload/") && c.url !== TOKEN_URL)
      .map((c) => {
        const m = JSON.parse(String(c.body));
        return `${m.parents[0]}/${m.name}`;
      });
  return { db, google, call, body, created };
}

Deno.test("refuses a missing token, a non-admin and the anon key", async () => {
  const t = setup();
  assertEquals((await t.call(t.body(), null)).status, 401);
  assertEquals((await t.call(t.body(), "anon-key")).status, 401);
  const r = await t.call(t.body(), "shopper-jwt");
  assertEquals(r.status, 403);
  assertEquals(r.body.code, "forbidden");
  assertEquals(t.google.calls.length, 0);
});

Deno.test("rejects a malformed productId", async () => {
  const t = setup();
  for (const productId of ["BC123", "XX26001", "", 26001]) {
    const r = await t.call(t.body({ productId }));
    assertEquals(r.status, 400);
    assertEquals(r.body.code, "bad_request");
  }
});

Deno.test("unknown product is 404", async () => {
  const t = setup();
  const r = await t.call(t.body({ productId: "BC99999" }));
  assertEquals(r.status, 404);
  assertEquals(r.body.code, "not_found");
  assertEquals(t.google.calls.length, 0);
});

Deno.test("unknown colour is 400", async () => {
  const t = setup();
  const r = await t.call(t.body({ color: "Teal" }));
  assertEquals(r.status, 400);
  assertEquals(r.body.code, "bad_request");
});

Deno.test("unsupported content type is 400", async () => {
  const t = setup();
  for (const contentType of ["image/gif", "application/pdf", undefined]) {
    assertEquals((await t.call(t.body({ contentType }))).status, 400);
  }
});

Deno.test("empty, invalid and over-10 MB data are 400", async () => {
  const t = setup();
  assertEquals((await t.call(t.body({ dataBase64: "" }))).status, 400);
  assertEquals((await t.call(t.body({ dataBase64: "not base64!" }))).status, 400);
  const big = btoa("a".repeat(MAX_BYTES + 1));
  const r = await t.call(t.body({ dataBase64: big }));
  assertEquals(r.status, 400);
  assert(r.body.error.includes("10 MB"));
});

Deno.test("drive not configured is 503", async () => {
  const t = setup({ configured: false });
  const r = await t.call(t.body());
  assertEquals(r.status, 503);
  assertEquals(r.body.code, "drive_not_configured");
});

Deno.test("happy path creates category → BC → colour folders, uploads and sets producturl", async () => {
  const t = setup();
  const r = await t.call(t.body({ color: "navy blue" }));
  assertEquals(r.status, 200);
  assertEquals(t.created(), ["root/Men's Kurta", "folder-1/BC26001", "folder-2/Navy Blue"]);
  const upload = t.google.calls.find((c) => c.url.includes("/upload/"))!;
  const text = new TextDecoder().decode(upload.body as Uint8Array);
  assert(text.includes(`"name":"20261203T101530123Z-IMG_0001.jpg","parents":["folder-3"]`));
  assertEquals(r.body, {
    fileId: "file-4",
    folderUrl: "https://drive.google.com/drive/folders/folder-2",
    producturlKept: false,
  });
  assertEquals(t.db.urlWrites, [{ productId: "BC26001", url: "https://drive.google.com/drive/folders/folder-2" }]);
});

Deno.test("existing folders are reused and the token is fetched once across calls", async () => {
  const t = setup({ folders: { "root/Men's Kurta": "cat", "cat/BC26001": "bc" } });
  const first = await t.call(t.body());
  assertEquals(first.status, 200);
  assertEquals(first.body.folderUrl, "https://drive.google.com/drive/folders/bc");
  const second = await t.call(t.body());
  assertEquals(second.status, 200);
  assertEquals(second.body.producturlKept, false);
  assertEquals(t.created(), []);
  assertEquals(t.google.tokenCount(), 1);
  assertEquals(t.db.urlWrites.length, 1);
});

Deno.test("a different existing producturl is kept; no category goes to Uncategorised", async () => {
  const t = setup();
  const r = await t.call(t.body({ productId: "BC26002" }));
  assertEquals(r.status, 200);
  assertEquals(r.body.producturlKept, true);
  assertEquals(t.created(), ["root/Uncategorised", "folder-1/BC26002"]);
  assertEquals(t.db.urlWrites, []);
});

Deno.test("a Google error is 502 drive_error with Google's message", async () => {
  const t = setup({
    fail: (c) =>
      c.url.includes("/upload/")
        ? new Response(JSON.stringify({ error: { code: 403, message: "Insufficient permissions for this file." } }), {
          status: 403,
        })
        : null,
  });
  const r = await t.call(t.body());
  assertEquals(r.status, 502);
  assertEquals(r.body.code, "drive_error");
  assert(r.body.error.includes("Insufficient permissions for this file."));
  assertEquals(t.db.urlWrites, []);
});

Deno.test("sanitizeFileName keeps safe characters and caps length", () => {
  assertEquals(sanitizeFileName("../../etc/pass wd.jpg"), "etc_pass_wd.jpg");
  assertEquals(sanitizeFileName(""), "photo.jpg");
  assertEquals(sanitizeFileName(null), "photo.jpg");
  assertEquals(sanitizeFileName("a".repeat(150) + ".jpg").length, 100);
});
