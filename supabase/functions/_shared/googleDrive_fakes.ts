/** Fake Google OAuth + Drive endpoints for tests; no network. */

import { type DriveItem, TOKEN_URL } from "./googleDrive.ts";

export type Call = { url: string; method: string; headers: Headers; body: BodyInit | null | undefined };

/** Host of fake thumbnailLinks; a GET there answers the link's path as JPEG bytes. */
export const THUMB_HOST = "thumb.test";

/**
 * Fake Google: answers token, list, create, upload, thumbnail and PATCH (move, trash) calls; no network.
 * `folders` ("parent/name" → id) serves findOrCreateFolder; `items` (parent id → children)
 * serves listChildren and findFoldersNamed.
 */
export function fakeGoogle(
  opts: {
    folders?: Record<string, string>;
    items?: Record<string, DriveItem[]>;
    fail?: (c: Call) => Response | null;
  } = {},
) {
  const calls: Call[] = [];
  const folders = { ...(opts.folders ?? {}) }; // "parent/name" → id
  let nextId = 1;
  let tokens = 0;
  const fetch = (url: string, init?: RequestInit): Promise<Response> => {
    const call: Call = { url, method: init?.method ?? "GET", headers: new Headers(init?.headers), body: init?.body };
    calls.push(call);
    const failed = opts.fail?.(call);
    if (failed) return Promise.resolve(failed);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url === TOKEN_URL) {
      tokens++;
      return Promise.resolve(ok({ access_token: `tok-${tokens}`, expires_in: 3600 }));
    }
    const u = new URL(url);
    if (u.host === THUMB_HOST) {
      return Promise.resolve(new Response(u.pathname.slice(1), { status: 200, headers: { "content-type": "image/jpeg" } }));
    }
    if (u.pathname.startsWith("/upload/")) return Promise.resolve(ok({ id: `file-${nextId++}` }));
    if (call.method === "PATCH") return Promise.resolve(ok({ id: decodeURIComponent(u.pathname.split("/").pop() ?? "") }));
    const fileId = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname)?.[1];
    if (call.method === "GET" && fileId) {
      const file = Object.values(opts.items ?? {}).flat().find((f) => f.id === decodeURIComponent(fileId));
      return Promise.resolve(
        file ? ok(file) : new Response(JSON.stringify({ error: { message: "File not found" } }), { status: 404 }),
      );
    }
    if (call.method === "GET") {
      const q = u.searchParams.get("q") ?? "";
      const items = opts.items ?? {};
      if (q.startsWith("(")) {
        const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
        return Promise.resolve(ok({ files: parents.flatMap((p) => (items[p] ?? []).map((f) => ({ ...f, parents: [p] }))) }));
      }
      if (!q.includes(" in parents")) {
        const wanted = /^name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1].replace(/\\(.)/g, "$1") ?? "";
        const named = Object.entries(items).flatMap(([p, fs]) =>
          fs.filter((f) => f.name === wanted && f.mimeType.endsWith(".folder")).map((f) => ({ ...f, parents: [p] }))
        );
        return Promise.resolve(ok({ files: named }));
      }
      const name = /^name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1].replace(/\\(.)/g, "$1") ?? "";
      const parent = /'([^']+)' in parents/.exec(q)?.[1] ?? "";
      const id = folders[`${parent}/${name}`];
      return Promise.resolve(ok({ files: id ? [{ id, name }] : [] }));
    }
    const meta = JSON.parse(String(call.body));
    const id = `folder-${nextId++}`;
    folders[`${meta.parents[0]}/${meta.name}`] = id;
    return Promise.resolve(ok({ id }));
  };
  return { fetch, calls, folders, tokenCount: () => tokens };
}
