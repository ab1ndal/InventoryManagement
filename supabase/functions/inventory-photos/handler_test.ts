import { assert, assertEquals } from "@std/assert";
import { type Deps, folderIdFromUrl, handler, MAX_BYTES, type PhotosDb, type ProductRow, sanitizeFileName } from "./handler.ts";
import { createDrive, TOKEN_URL } from "../_shared/googleDrive.ts";
import { type Call, fakeGoogle, THUMB_HOST } from "../_shared/googleDrive_fakes.ts";
import { type DriveItem, FOLDER_MIME } from "../_shared/googleDrive.ts";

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
  variants = new Map<string, string[]>();
  variantColors(productId: string) {
    return Promise.resolve(this.variants.get(productId) ?? []);
  }
}

function setup(
  opts: {
    configured?: boolean;
    folders?: Record<string, string>;
    items?: Record<string, DriveItem[]>;
    fail?: (c: Call) => Response | null;
    /** What the service account sees; left out = no service account key. */
    linkedItems?: Record<string, DriveItem[]>;
  } = {},
) {
  const db = new FakeDb();
  const google = fakeGoogle({ folders: opts.folders, items: opts.items, fail: opts.fail });
  const drive = opts.configured === false
    ? null
    : createDrive({ clientId: "cid", clientSecret: "s", refreshToken: "r", rootId: "root", fetch: google.fetch });
  const linkedGoogle = fakeGoogle({ items: opts.linkedItems });
  const linked = opts.linkedItems
    ? createDrive({ clientId: "sa", clientSecret: "s", refreshToken: "r", rootId: "root", fetch: linkedGoogle.fetch })
    : null;
  const deps: Deps = {
    db,
    drive,
    linked,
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
  return { db, google, linkedGoogle, call, body, created };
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

const folder = (id: string, name: string): DriveItem => ({ id, name, mimeType: FOLDER_MIME, thumbnailLink: null, parents: [] });
const image = (id: string, thumb: boolean = true): DriveItem => ({
  parents: [],
  id,
  name: `${id}.jpg`,
  mimeType: "image/jpeg",
  thumbnailLink: thumb ? `https://${THUMB_HOST}/${id}=s220` : null,
});
const dataUrl = (text: string) => `data:image/jpeg;base64,${btoa(text)}`;

// BC26001 has a folder under its category now and an older one from before a category move.
const LISTED_ITEMS: Record<string, DriveItem[]> = {
  catNow: [folder("bcNow", "BC26001"), folder("bcOther", "BC26009")],
  catOld: [folder("bcOld", "BC26001")],
  bcNow: [image("plain"), folder("red", "Red"), { ...image("notes"), mimeType: "text/plain" }],
  red: [image("red1"), image("red2", false)],
  bcOld: [folder("pink", "Pink")],
  pink: [image("pink1")],
  bcOther: [image("other1")],
};

Deno.test("list returns every photo of the code, by colour folder, with previews", async () => {
  const { call, google } = setup({ items: LISTED_ITEMS });
  const res = await call({ action: "list", productId: "bc26001" });
  assertEquals(res.status, 200);
  assertEquals(res.body, {
    photos: [
      { fileId: "plain", color: null, thumbnail: dataUrl("plain=s300") },
      { fileId: "red1", color: "Red", thumbnail: dataUrl("red1=s300") },
      { fileId: "red2", color: "Red", thumbnail: null },
      { fileId: "pink1", color: "Pink", thumbnail: dataUrl("pink1=s300") },
    ],
    truncated: false,
  });
  // Previews are fetched with the shop account's token, and nothing is created or uploaded.
  const thumbCalls = google.calls.filter((c) => c.url.includes(THUMB_HOST));
  assert(thumbCalls.every((c) => c.headers.get("authorization") === "Bearer tok-1"));
  assertEquals(google.calls.filter((c) => c.method === "POST" && c.url !== TOKEN_URL).length, 0);
});

Deno.test("list with no Drive folder yet is an empty list", async () => {
  const { call } = setup({ items: {} });
  assertEquals((await call({ action: "list", productId: "BC26002" })).body, { photos: [], truncated: false });
});

Deno.test("a preview Google refuses is null; the other photos still come back", async () => {
  const { call } = setup({
    items: LISTED_ITEMS,
    fail: (c) => (c.url.includes("/red1=") ? new Response("{}", { status: 403 }) : null),
  });
  const res = await call({ action: "list", productId: "BC26001" });
  assertEquals(res.status, 200);
  assertEquals(res.body.photos.find((p: { fileId: string }) => p.fileId === "red1").thumbnail, null);
  assertEquals(res.body.photos.find((p: { fileId: string }) => p.fileId === "plain").thumbnail, dataUrl("plain=s300"));
});

Deno.test("list refuses non-admins, unknown codes and unknown actions", async () => {
  const { call } = setup({ items: LISTED_ITEMS });
  assertEquals((await call({ action: "list", productId: "BC26001" }, "shopper-jwt")).status, 403);
  assertEquals((await call({ action: "list", productId: "BC26999" })).status, 404);
  assertEquals((await call({ action: "delete", productId: "BC26001" })).body.code, "bad_request");
});

Deno.test("a Drive listing error is 502 drive_error", async () => {
  const { call } = setup({
    items: LISTED_ITEMS,
    fail: (c) => (c.url.includes("/drive/v3/files?") ? new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429 }) : null),
  });
  const res = await call({ action: "list", productId: "BC26001" });
  assertEquals(res.status, 502);
  assertEquals(res.body.code, "drive_error");
});

/** Drive listing calls made, in order, as the parent ids each one asked for (or "search"). */
const listings = (calls: Call[]) =>
  calls
    .filter((c) => c.method === "GET" && c.url.includes("/drive/v3/files?"))
    .map((c) => {
      const q = new URL(c.url).searchParams.get("q") ?? "";
      return q.startsWith("name =") ? "search" : [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]).join("+");
    });

Deno.test("list starts on the product's own folder alongside the search, and asks for all colours at once", async () => {
  const { call, db, google } = setup({ items: { ...LISTED_ITEMS, bcNow: [...LISTED_ITEMS.bcNow, folder("green", "Green")], green: [image("g1")] } });
  db.products.get("BC26001")!.producturl = "https://drive.google.com/drive/folders/bcNow";
  const res = await call({ action: "list", productId: "BC26001" });
  assertEquals(res.body.photos.map((p: { fileId: string; color: string }) => `${p.color}:${p.fileId}`), [
    "null:plain", "Red:red1", "Red:red2", "Green:g1", "Pink:pink1",
  ]);
  // bcNow is listed once, together with the search; then the other BC folder; then every colour
  // folder in one go.
  const made = listings(google.calls);
  assertEquals([...made.slice(0, 2)].sort(), ["bcNow", "search"]);
  assertEquals(made.slice(2), ["bcOld", "red+green+pink"]);
});

Deno.test("an old link the app cannot list is dropped; the search still finds the photos", async () => {
  const { call, db } = setup({
    items: LISTED_ITEMS,
    fail: (c) => (c.url.includes("deadLink") ? new Response(JSON.stringify({ error: { message: "File not found" } }), { status: 404 }) : null),
  });
  db.products.get("BC26001")!.producturl = "https://drive.google.com/drive/folders/deadLink";
  const res = await call({ action: "list", productId: "BC26001" });
  assertEquals(res.status, 200);
  assertEquals(res.body.photos.length, 4);
});

Deno.test("a link to a folder the search did not find is never listed into the answer", async () => {
  const { call, db } = setup({ items: { ...LISTED_ITEMS, stranger: [image("notOurs")] } });
  db.products.get("BC26002")!.producturl = "https://drive.google.com/drive/folders/stranger";
  assertEquals((await call({ action: "list", productId: "BC26002" })).body.photos, []);
});

/** PATCH calls made: "move <file> <from>→<to>" or "trash <file>". */
const patches = (calls: Call[]) =>
  calls
    .filter((c) => c.method === "PATCH")
    .map((c) => {
      const u = new URL(c.url);
      const file = u.pathname.split("/").pop();
      return u.searchParams.has("addParents")
        ? `move ${file} ${u.searchParams.get("removeParents")}→${u.searchParams.get("addParents")}`
        : `trash ${file} ${String(c.body)}`;
    });

Deno.test("move files a no-colour photo into a new colour folder under its BC folder", async () => {
  const t = setup({ items: LISTED_ITEMS });
  const res = await t.call({ action: "move", productId: "bc26001", fileId: "plain", color: "navy blue" });
  assertEquals(res.status, 200);
  assertEquals(res.body, { fileId: "plain", color: "Navy Blue" });
  assertEquals(t.created(), ["bcNow/Navy Blue"]);
  assertEquals(patches(t.google.calls), ["move plain bcNow→folder-1"]);
});

Deno.test("move between colours reuses the existing colour folder of the photo's own BC folder", async () => {
  const t = setup({ items: LISTED_ITEMS, folders: { "bcOld/Red": "redOld" } });
  const res = await t.call({ action: "move", productId: "BC26001", fileId: "pink1", color: "Red" });
  assertEquals(res.status, 200);
  assertEquals(t.created(), []);
  assertEquals(patches(t.google.calls), ["move pink1 pink→redOld"]);
});

Deno.test("move into the folder the photo is already in changes nothing", async () => {
  const t = setup({ items: LISTED_ITEMS, folders: { "bcNow/Red": "red" } });
  const res = await t.call({ action: "move", productId: "BC26001", fileId: "red1", color: "red" });
  assertEquals(res.status, 200);
  assertEquals(res.body, { fileId: "red1", color: "Red" });
  assertEquals(patches(t.google.calls), []);
  assertEquals(t.created(), []);
});

Deno.test("move finds a photo past the first LIST_MAX_PHOTOS", async () => {
  const many = Array.from({ length: 70 }, (_, i) => image(`p${i}`));
  const t = setup({ items: { catNow: [folder("bc", "BC26001")], bc: many } });
  const res = await t.call({ action: "move", productId: "BC26001", fileId: "p69", color: "Red" });
  assertEquals(res.status, 200);
  assertEquals(patches(t.google.calls), ["move p69 bc→folder-1"]);
});

Deno.test("move with an unknown, missing or non-string colour is 400 before Drive is touched", async () => {
  const t = setup({ items: LISTED_ITEMS });
  const unknown = await t.call({ action: "move", productId: "BC26001", fileId: "plain", color: "Teal" });
  assertEquals(unknown.status, 400);
  assertEquals(unknown.body.error, "unknown colour Teal");
  for (const color of [undefined, null, "", 5]) {
    assertEquals((await t.call({ action: "move", productId: "BC26001", fileId: "plain", color })).status, 400);
  }
  assertEquals(t.google.calls.length, 0);
});

Deno.test("move and trash refuse a bad fileId", async () => {
  const t = setup({ items: LISTED_ITEMS });
  for (const fileId of [undefined, "", "a/b", "x?y", 7]) {
    assertEquals((await t.call({ action: "move", productId: "BC26001", fileId, color: "Red" })).status, 400);
    assertEquals((await t.call({ action: "trash", productId: "BC26001", fileId })).status, 400);
  }
  assertEquals(t.google.calls.length, 0);
});

Deno.test("move and trash of a file that is not the product's photo are 404", async () => {
  const t = setup({ items: LISTED_ITEMS });
  // other1 belongs to BC26009; notes is not an image; red is a folder.
  for (const fileId of ["other1", "notes", "red", "nowhere"]) {
    const moved = await t.call({ action: "move", productId: "BC26001", fileId, color: "Red" });
    assertEquals(moved.status, 404);
    assertEquals(moved.body, { code: "not_found", error: `photo ${fileId} is not a photo of BC26001` });
    assertEquals((await t.call({ action: "trash", productId: "BC26001", fileId })).status, 404);
  }
  assertEquals(patches(t.google.calls), []);
});

Deno.test("move and trash of an unknown product are 404", async () => {
  const t = setup({ items: LISTED_ITEMS });
  assertEquals((await t.call({ action: "move", productId: "BC26999", fileId: "plain", color: "Red" })).status, 404);
  assertEquals((await t.call({ action: "trash", productId: "BC26999", fileId: "plain" })).status, 404);
});

Deno.test("trash puts the product's photo in the Drive trash", async () => {
  const t = setup({ items: LISTED_ITEMS });
  const res = await t.call({ action: "trash", productId: "bc26001", fileId: "red2" });
  assertEquals(res.status, 200);
  assertEquals(res.body, { fileId: "red2" });
  assertEquals(patches(t.google.calls), [`trash red2 {"trashed":true}`]);
});

Deno.test("a refused move is 502 drive_error", async () => {
  const t = setup({
    items: LISTED_ITEMS,
    fail: (c) => (c.method === "PATCH" ? new Response(JSON.stringify({ error: { message: "no access" } }), { status: 403 }) : null),
  });
  const res = await t.call({ action: "move", productId: "BC26001", fileId: "plain", color: "Red" });
  assertEquals(res.status, 502);
  assertEquals(res.body.code, "drive_error");
});

Deno.test("move and trash refuse non-admins", async () => {
  const t = setup({ items: LISTED_ITEMS });
  assertEquals((await t.call({ action: "move", productId: "BC26001", fileId: "plain", color: "Red" }, "shopper-jwt")).status, 403);
  assertEquals((await t.call({ action: "trash", productId: "BC26001", fileId: "plain" }, "shopper-jwt")).status, 403);
  assertEquals(t.google.calls.length, 0);
});

// BC26002 links to a folder made by hand in Drive: only the service account sees it.
const HAND_LINK = "https://drive.google.com/drive/folders/hand?usp=drive_link";
const HAND_ITEMS: Record<string, DriveItem[]> = {
  women: [folder("hand", "Bc26002")],
  hand: [
    image("loose"),
    { ...image("clip"), mimeType: "video/mp4" },
    folder("handRed", "red"),
    folder("handSet", "new set"),
    folder("nested", "BC26009"),
  ],
  handRed: [image("r1")],
  handSet: [image("s1")],
  nested: [image("someoneElses")],
};
function handSetup(variants: string[], opts: Parameters<typeof setup>[0] = {}) {
  const t = setup({ linkedItems: HAND_ITEMS, ...opts });
  t.db.products.get("BC26002")!.producturl = HAND_LINK;
  t.db.variants.set("BC26002", variants);
  return t;
}
const colours = (photos: { fileId: string; color: string | null }[]) => photos.map((p) => `${p.color}:${p.fileId}`);

Deno.test("list shows the photos of a hand-made linked folder; videos and nested products are left out", async () => {
  const t = handSetup(["Red", "Navy Blue"]);
  const res = await t.call({ action: "list", productId: "BC26002" });
  assertEquals(res.status, 200);
  // A subfolder counts as a colour only when the product has that colour.
  assertEquals(colours(res.body.photos), ["null:loose", "Red:r1", "null:s1"]);
  assertEquals(res.body.photos[0].thumbnail, dataUrl("loose=s300"));
  assertEquals(patches(t.linkedGoogle.calls), []);
});

Deno.test("hand-added photos of a product with one colour are shown under that colour", async () => {
  const t = handSetup(["Red", "Red"]);
  const res = await t.call({ action: "list", productId: "BC26002" });
  assertEquals(colours(res.body.photos), ["Red:loose", "Red:r1", "Red:s1"]);
});

Deno.test("photos of the app's own folder and of the linked folder are listed together", async () => {
  const app = { cat: [folder("app", "BC26002")], app: [image("fromPhone")] };
  const t = handSetup(["Red", "Navy Blue"], { items: app, linkedItems: { ...HAND_ITEMS, ...app } });
  const res = await t.call({ action: "list", productId: "BC26002" });
  assertEquals(colours(res.body.photos).sort(), ["Red:r1", "null:fromPhone", "null:loose", "null:s1"]);
});

Deno.test("a photo dropped by hand into the app's own folder is listed", async () => {
  const t = setup({
    items: { cat: [folder("app", "BC26002")], app: [image("fromPhone")] },
    linkedItems: { cat: [folder("app", "BC26002")], app: [image("fromPhone"), image("dropped")] },
  });
  t.db.products.get("BC26002")!.producturl = "https://drive.google.com/drive/folders/app";
  const res = await t.call({ action: "list", productId: "BC26002" });
  assertEquals(colours(res.body.photos), ["null:fromPhone", "null:dropped"]);
});

Deno.test("a link to another product's folder is not used", async () => {
  const t = handSetup(["Red"], { linkedItems: { ...HAND_ITEMS, women: [folder("hand", "BC26001")] } });
  assertEquals((await t.call({ action: "list", productId: "BC26002" })).body.photos, []);
  const moved = await t.call({ action: "move", productId: "BC26002", fileId: "loose", color: "Red" });
  assertEquals(moved.status, 404);
});

Deno.test("a linked folder that is gone leaves the app's own photos", async () => {
  const app = { cat: [folder("app", "BC26002")], app: [image("fromPhone")] };
  const t = setup({ items: app, linkedItems: app });
  t.db.products.get("BC26002")!.producturl = HAND_LINK;
  const res = await t.call({ action: "list", productId: "BC26002" });
  assertEquals(res.status, 200);
  assertEquals(colours(res.body.photos), ["null:fromPhone"]);
});

Deno.test("move of a hand-added photo makes the colour folder inside the linked folder", async () => {
  const t = handSetup(["Red", "Navy Blue"]);
  const res = await t.call({ action: "move", productId: "BC26002", fileId: "loose", color: "Navy Blue" });
  assertEquals(res.status, 200);
  assertEquals(t.linkedGoogle.folders, { "hand/Navy Blue": "folder-1" });
  assertEquals(patches(t.linkedGoogle.calls), ["move loose hand→folder-1"]);
  assertEquals(patches(t.google.calls), []);
  assertEquals(t.created(), []);
});

Deno.test("trash of a hand-added photo is 409 hand_added: only its owner can delete it", async () => {
  for (const [status, message] of [[404, "File not found: loose."], [403, "The user has not granted the app 1 write access to the file loose."]] as const) {
    const t = handSetup(["Red"], {
      fail: (c) => (c.method === "PATCH" ? new Response(JSON.stringify({ error: { message } }), { status }) : null),
    });
    const res = await t.call({ action: "trash", productId: "BC26002", fileId: "loose" });
    assertEquals(res.status, 409);
    assertEquals(res.body.code, "hand_added");
    assertEquals(patches(t.linkedGoogle.calls), []);
  }
});

Deno.test("folderIdFromUrl reads every folder link style and refuses anything else", () => {
  for (const url of [
    "https://drive.google.com/drive/folders/ab_1-2",
    "https://drive.google.com/drive/folders/ab_1-2?usp=drive_link",
    "https://drive.google.com/open?id=ab_1-2&usp=drive_fs",
    "https://drive.google.com/drive/u/1/folders/ab_1-2",
  ]) assertEquals(folderIdFromUrl(url), "ab_1-2");
  for (const url of [null, "", "https://drive.google.com/file/d/ab/view", "https://evil.test/drive/folders/ab"]) {
    assertEquals(folderIdFromUrl(url), null);
  }
});
