import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { createDrive, DriveError, driveFromEnv, escapeQueryValue, linkedDriveFromEnv, TOKEN_URL } from "./googleDrive.ts";
import { fakeGoogle } from "./googleDrive_fakes.ts";

const CONFIG = { clientId: "cid", clientSecret: "secret", refreshToken: "refresh", rootId: "root" };

Deno.test("escapeQueryValue escapes backslash then quote", () => {
  assertEquals(escapeQueryValue(`Men's \\ Kurta`), `Men\\'s \\\\ Kurta`);
});

Deno.test("accessToken uses refresh grant and caches until 60s before expiry", async () => {
  const g = fakeGoogle();
  let clock = 0;
  const drive = createDrive({ ...CONFIG, fetch: g.fetch, now: () => clock });
  assertEquals(await drive.accessToken(), "tok-1");
  const form = new URLSearchParams(String(g.calls[0].body));
  assertEquals(form.get("grant_type"), "refresh_token");
  assertEquals(form.get("refresh_token"), "refresh");
  assertEquals(form.get("client_id"), "cid");
  clock = 3_539_000;
  assertEquals(await drive.accessToken(), "tok-1");
  await drive.findOrCreateFolder("A", "root");
  assertEquals(g.tokenCount(), 1);
  clock = 3_540_000;
  assertEquals(await drive.accessToken(), "tok-2");
});

Deno.test("findOrCreateFolder reuses an existing folder with a quoted name", async () => {
  const g = fakeGoogle({ folders: { "root/Men's": "existing" } });
  const drive = createDrive({ ...CONFIG, fetch: g.fetch });
  assertEquals(await drive.findOrCreateFolder("Men's", "root"), "existing");
  const list = new URL(g.calls[1].url);
  assert(list.searchParams.get("q")!.includes(`name = 'Men\\'s'`));
  assert(list.searchParams.get("q")!.includes("trashed = false"));
  assertEquals(list.searchParams.get("supportsAllDrives"), "true");
  assertEquals(list.searchParams.get("includeItemsFromAllDrives"), "true");
  assertEquals(g.calls[1].headers.get("authorization"), "Bearer tok-1");
  assertEquals(g.calls.length, 2);
});

Deno.test("findOrCreateFolder creates a missing folder under the parent", async () => {
  const g = fakeGoogle();
  const drive = createDrive({ ...CONFIG, fetch: g.fetch });
  const id = await drive.findOrCreateFolder("Kurti", "root");
  assertEquals(g.folders["root/Kurti"], id);
  const create = g.calls[2];
  assertEquals(create.method, "POST");
  assertEquals(JSON.parse(String(create.body)), {
    name: "Kurti",
    mimeType: "application/vnd.google-apps.folder",
    parents: ["root"],
  });
});

Deno.test("uploadFile sends a multipart body with metadata and bytes", async () => {
  const g = fakeGoogle();
  const drive = createDrive({ ...CONFIG, fetch: g.fetch });
  const id = await drive.uploadFile("parent", "a.jpg", "image/jpeg", new Uint8Array([1, 2, 3]));
  assertEquals(id, "file-1");
  const up = g.calls[1];
  assertEquals(new URL(up.url).searchParams.get("uploadType"), "multipart");
  assert(up.headers.get("content-type")!.startsWith("multipart/related; boundary="));
  const text = new TextDecoder().decode(up.body as Uint8Array);
  assert(text.includes(`{"name":"a.jpg","parents":["parent"]}`));
  assert(text.includes("content-type: image/jpeg\r\n\r\n\u0001\u0002\u0003\r\n"));
});

Deno.test("moveFile swaps the parent with one PATCH", async () => {
  const g = fakeGoogle();
  const drive = createDrive({ ...CONFIG, fetch: g.fetch });
  await drive.moveFile("file1", "fromFolder", "toFolder");
  const move = g.calls[1];
  assertEquals(move.method, "PATCH");
  const url = new URL(move.url);
  assertEquals(`${url.origin}${url.pathname}`, "https://www.googleapis.com/drive/v3/files/file1");
  assertEquals(url.searchParams.get("addParents"), "toFolder");
  assertEquals(url.searchParams.get("removeParents"), "fromFolder");
  assertEquals(url.searchParams.get("supportsAllDrives"), "true");
  assertEquals(JSON.parse(String(move.body)), {});
  assertEquals(move.headers.get("authorization"), "Bearer tok-1");
  assertEquals(g.calls.length, 2);
});

Deno.test("trashFile sets trashed with one PATCH", async () => {
  const g = fakeGoogle();
  const drive = createDrive({ ...CONFIG, fetch: g.fetch });
  await drive.trashFile("file1");
  const trash = g.calls[1];
  assertEquals(trash.method, "PATCH");
  const url = new URL(trash.url);
  assertEquals(`${url.origin}${url.pathname}`, "https://www.googleapis.com/drive/v3/files/file1");
  assertEquals(url.searchParams.get("supportsAllDrives"), "true");
  assertEquals(JSON.parse(String(trash.body)), { trashed: true });
  assertEquals(trash.headers.get("content-type"), "application/json");
  assertEquals(g.calls.length, 2);
});

Deno.test("a refused move or trash is a DriveError", async () => {
  const g = fakeGoogle({
    fail: (c) =>
      c.method === "PATCH"
        ? new Response(JSON.stringify({ error: { code: 403, message: "The user does not have sufficient permissions." } }), {
          status: 403,
        })
        : null,
  });
  const drive = createDrive({ ...CONFIG, fetch: g.fetch });
  const moveErr = await assertRejects(() => drive.moveFile("f", "a", "b"), DriveError);
  assertEquals(moveErr.status, 403);
  assert(moveErr.message.startsWith("Drive move failed (403)"));
  const trashErr = await assertRejects(() => drive.trashFile("f"), DriveError);
  assert(trashErr.message.startsWith("Drive trash failed (403)"));
});

Deno.test("a Google error carries its status and message", async () => {
  const g = fakeGoogle({
    fail: (c) =>
      c.url.includes("/upload/")
        ? new Response(JSON.stringify({ error: { code: 403, message: "The user's Drive storage quota has been exceeded." } }), {
          status: 403,
        })
        : null,
  });
  const drive = createDrive({ ...CONFIG, fetch: g.fetch });
  const err = await assertRejects(() => drive.uploadFile("p", "a.jpg", "image/jpeg", new Uint8Array([1])), DriveError);
  assertEquals(err.status, 403);
  assert(err.message.includes("storage quota has been exceeded"));
});

Deno.test("a token refresh error carries the OAuth error description", async () => {
  const g = fakeGoogle({
    fail: (c) =>
      c.url === TOKEN_URL
        ? new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), {
          status: 400,
        })
        : null,
  });
  const drive = createDrive({ ...CONFIG, fetch: g.fetch });
  const err = await assertRejects(() => drive.accessToken(), DriveError);
  assertEquals(err.status, 400);
  assert(err.message.includes("invalid_grant: Token has been expired or revoked."));
});

Deno.test("driveFromEnv is null when any secret is missing", () => {
  const env: Record<string, string> = {
    GOOGLE_OAUTH_CLIENT_ID: "a",
    GOOGLE_OAUTH_CLIENT_SECRET: "b",
    GOOGLE_DRIVE_REFRESH_TOKEN: "c",
    DRIVE_PHOTOS_ROOT_ID: "d",
  };
  assertEquals(driveFromEnv((n) => env[n])?.rootId, "d");
  for (const key of Object.keys(env)) {
    assertEquals(driveFromEnv((n) => (n === key ? "" : env[n])), null);
  }
});

Deno.test("linkedDriveFromEnv signs in as the service account with a verifiable assertion", async () => {
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const pair = await crypto.subtle.generateKey(
    { ...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
  const env: Record<string, string> = {
    GOOGLE_DRIVE_SA_JSON_B64: btoa(JSON.stringify({ client_email: "reader@test", private_key: pem })),
    DRIVE_PHOTOS_ROOT_ID: "root",
  };
  const g = fakeGoogle();
  assertEquals(await linkedDriveFromEnv((n) => env[n], g.fetch)!.accessToken(), "tok-1");
  const form = new URLSearchParams(String(g.calls[0].body));
  assertEquals(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  const [head, claims, signature] = form.get("assertion")!.split(".");
  const bytes = (part: string) => Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const claim = JSON.parse(new TextDecoder().decode(bytes(claims)));
  assertEquals([claim.iss, claim.aud, claim.exp - claim.iat], ["reader@test", TOKEN_URL, 3600]);
  const signed = new TextEncoder().encode(`${head}.${claims}`);
  assert(await crypto.subtle.verify(algorithm.name, pair.publicKey, bytes(signature), signed));
});

Deno.test("linkedDriveFromEnv is null without the secret and never quotes a bad one", () => {
  assertEquals(linkedDriveFromEnv(() => undefined), null);
  for (const secret of ["%%%", btoa("hunter2"), btoa("{}")]) {
    const err = assertThrows(() => linkedDriveFromEnv(() => secret), Error, "GOOGLE_DRIVE_SA_JSON_B64");
    assert(!err.message.includes("hunter2"));
  }
});
