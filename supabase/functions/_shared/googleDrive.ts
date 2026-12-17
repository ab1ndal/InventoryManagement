/**
 * Minimal Google Drive v3 REST client, acting as the shop Google account through an OAuth
 * refresh token (scope drive.file). A service account cannot own files in a personal My Drive
 * (no storage quota), so uploads must be made as the account itself.
 *
 * Secrets (set by scripts/drive-photos-setup.mjs): GOOGLE_OAUTH_CLIENT_ID,
 * GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN, DRIVE_PHOTOS_ROOT_ID.
 */

import type { FetchFn } from "./timeout.ts";

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
export const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
export const FOLDER_MIME = "application/vnd.google-apps.folder";
/** Refresh this long before Google's stated expiry so a token never dies mid-request. */
export const TOKEN_REFRESH_MARGIN_MS = 60_000;

/** A non-2xx answer from Google; `message` is Google's own text. */
export class DriveError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "DriveError";
  }
}

export type DriveConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  rootId: string;
  fetch?: FetchFn;
  now?: () => number;
};

/** A file or folder as listed: thumbnailLink is null for folders and not-yet-processed photos. */
export type DriveItem = { id: string; name: string; mimeType: string; thumbnailLink: string | null; parents: string[] };

/** Most items one listing returns; a product folder holds a few dozen at most. */
export const LIST_MAX_ITEMS = 200;

export type DriveClient = {
  /** Folder every category folder lives under (created by the setup script). */
  rootId: string;
  accessToken(): Promise<string>;
  findOrCreateFolder(name: string, parentId: string): Promise<string>;
  uploadFile(parentId: string, name: string, contentType: string, bytes: Uint8Array): Promise<string>;
  /** Every folder with this exact name that this app can see (drive.file: only ones it made). */
  findFoldersNamed(name: string): Promise<DriveItem[]>;
  /** The files and folders in any of these folders, oldest first, in one listing. */
  listChildren(parentIds: string[]): Promise<DriveItem[]>;
  /** The bytes behind a thumbnailLink, resized to `size` px on the long side. */
  thumbnail(link: string, size: number): Promise<{ contentType: string; bytes: Uint8Array }>;
  /** Moves a file from one folder to another (its only parent changes). */
  moveFile(fileId: string, fromParentId: string, toParentId: string): Promise<void>;
  /** Puts a file in the Drive trash (restorable there for 30 days). */
  trashFile(fileId: string): Promise<void>;
};

/** Drive query string literal: backslash and single quote are the only escapes. */
export function escapeQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

async function googleError(res: Response, what: string): Promise<DriveError> {
  const text = await res.text();
  let message = text.slice(0, 300);
  try {
    const body = JSON.parse(text);
    // Drive: {error: {code, message}}; OAuth token endpoint: {error, error_description}.
    if (typeof body?.error?.message === "string") message = body.error.message;
    else if (typeof body?.error_description === "string") message = `${body.error}: ${body.error_description}`;
    else if (typeof body?.error === "string") message = body.error;
  } catch {
    // not JSON: keep the raw text
  }
  return new DriveError(res.status, `${what} failed (${res.status}): ${message}`);
}

export function createDrive(config: DriveConfig): DriveClient {
  const fetchFn: FetchFn = config.fetch ?? ((input, init) => fetch(input, init));
  const now = config.now ?? (() => Date.now());
  let cached: { token: string; refreshAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (cached && now() < cached.refreshAt) return cached.token;
    const res = await fetchFn(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: config.refreshToken,
      }).toString(),
    });
    if (!res.ok) throw await googleError(res, "Google token refresh");
    const body = await res.json();
    if (typeof body?.access_token !== "string") throw new DriveError(502, "Google token refresh: no access_token");
    const expiresInMs = Number(body.expires_in ?? 3600) * 1000;
    cached = { token: body.access_token, refreshAt: now() + expiresInMs - TOKEN_REFRESH_MARGIN_MS };
    return cached.token;
  }

  async function authed(url: string, init: RequestInit, what: string): Promise<Record<string, unknown>> {
    const token = await accessToken();
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    const res = await fetchFn(url, { ...init, headers });
    if (!res.ok) throw await googleError(res, what);
    return await res.json();
  }

  async function findOrCreateFolder(name: string, parentId: string): Promise<string> {
    const q = `name = '${escapeQueryValue(name)}' and mimeType = '${FOLDER_MIME}' and ` +
      `'${escapeQueryValue(parentId)}' in parents and trashed = false`;
    const params = new URLSearchParams({
      q,
      fields: "files(id,name)",
      pageSize: "10",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    const list = await authed(`${DRIVE_FILES_URL}?${params}`, { method: "GET" }, "Drive folder lookup");
    const files = Array.isArray(list.files) ? list.files as { id?: unknown }[] : [];
    const found = files.find((f) => typeof f.id === "string");
    if (found) return found.id as string;

    const created = await authed(
      `${DRIVE_FILES_URL}?supportsAllDrives=true&fields=id`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
      },
      "Drive folder create",
    );
    if (typeof created.id !== "string") throw new DriveError(502, "Drive folder create: no id returned");
    return created.id;
  }

  async function uploadFile(parentId: string, name: string, contentType: string, bytes: Uint8Array): Promise<string> {
    const boundary = `bc-${crypto.randomUUID()}`;
    const enc = new TextEncoder();
    const head = enc.encode(
      `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n` +
        JSON.stringify({ name, parents: [parentId] }) +
        `\r\n--${boundary}\r\ncontent-type: ${contentType}\r\n\r\n`,
    );
    const tail = enc.encode(`\r\n--${boundary}--\r\n`);
    const body = new Uint8Array(head.length + bytes.length + tail.length);
    body.set(head, 0);
    body.set(bytes, head.length);
    body.set(tail, head.length + bytes.length);

    const uploaded = await authed(
      `${DRIVE_UPLOAD_URL}?uploadType=multipart&supportsAllDrives=true&fields=id`,
      { method: "POST", headers: { "content-type": `multipart/related; boundary=${boundary}` }, body },
      "Drive upload",
    );
    if (typeof uploaded.id !== "string") throw new DriveError(502, "Drive upload: no id returned");
    return uploaded.id;
  }

  async function list(q: string, what: string): Promise<DriveItem[]> {
    const items: DriveItem[] = [];
    let pageToken = "";
    do {
      const params = new URLSearchParams({
        q,
        fields: "nextPageToken,files(id,name,mimeType,thumbnailLink,parents)",
        orderBy: "createdTime",
        pageSize: "100",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const page = await authed(`${DRIVE_FILES_URL}?${params}`, { method: "GET" }, what);
      for (const f of Array.isArray(page.files) ? page.files as Record<string, unknown>[] : []) {
        if (typeof f.id !== "string") continue;
        items.push({
          id: f.id,
          name: typeof f.name === "string" ? f.name : "",
          mimeType: typeof f.mimeType === "string" ? f.mimeType : "",
          thumbnailLink: typeof f.thumbnailLink === "string" ? f.thumbnailLink : null,
          parents: Array.isArray(f.parents) ? f.parents.filter((p): p is string => typeof p === "string") : [],
        });
      }
      pageToken = typeof page.nextPageToken === "string" ? page.nextPageToken : "";
    } while (pageToken && items.length < LIST_MAX_ITEMS);
    return items.slice(0, LIST_MAX_ITEMS);
  }

  function findFoldersNamed(name: string): Promise<DriveItem[]> {
    return list(`name = '${escapeQueryValue(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false`, "Drive folder search");
  }

  async function listChildren(parentIds: string[]): Promise<DriveItem[]> {
    if (parentIds.length === 0) return [];
    const inAny = parentIds.map((id) => `'${escapeQueryValue(id)}' in parents`).join(" or ");
    return await list(`(${inAny}) and trashed = false`, "Drive folder listing");
  }

  async function thumbnail(link: string, size: number): Promise<{ contentType: string; bytes: Uint8Array }> {
    // thumbnailLink ends in "=s220"; the number picks the size.
    const url = /=s\d+$/.test(link) ? link.replace(/=s\d+$/, `=s${size}`) : link;
    const res = await fetchFn(url, { method: "GET", headers: { authorization: `Bearer ${await accessToken()}` } });
    if (!res.ok) throw await googleError(res, "Drive thumbnail");
    return {
      contentType: res.headers.get("content-type")?.split(";")[0] || "image/jpeg",
      bytes: new Uint8Array(await res.arrayBuffer()),
    };
  }

  async function moveFile(fileId: string, fromParentId: string, toParentId: string): Promise<void> {
    const params = new URLSearchParams({
      addParents: toParentId,
      removeParents: fromParentId,
      supportsAllDrives: "true",
      fields: "id",
    });
    await authed(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?${params}`,
      { method: "PATCH", headers: { "content-type": "application/json" }, body: "{}" },
      "Drive move",
    );
  }

  async function trashFile(fileId: string): Promise<void> {
    await authed(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id`,
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ trashed: true }) },
      "Drive trash",
    );
  }

  return {
    rootId: config.rootId,
    accessToken,
    findOrCreateFolder,
    uploadFile,
    findFoldersNamed,
    listChildren,
    thumbnail,
    moveFile,
    trashFile,
  };
}

/** null when any of the four secrets is missing (the function then answers 503). */
export function driveFromEnv(
  get: (name: string) => string | undefined = (n) => Deno.env.get(n),
  fetchFn?: FetchFn,
): DriveClient | null {
  const clientId = get("GOOGLE_OAUTH_CLIENT_ID")?.trim();
  const clientSecret = get("GOOGLE_OAUTH_CLIENT_SECRET")?.trim();
  const refreshToken = get("GOOGLE_DRIVE_REFRESH_TOKEN")?.trim();
  const rootId = get("DRIVE_PHOTOS_ROOT_ID")?.trim();
  if (!clientId || !clientSecret || !refreshToken || !rootId) return null;
  return createDrive({ clientId, clientSecret, refreshToken, rootId, fetch: fetchFn });
}
