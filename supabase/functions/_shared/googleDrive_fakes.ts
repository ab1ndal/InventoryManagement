/** Fake Google OAuth + Drive endpoints for tests; no network. */

import { TOKEN_URL } from "./googleDrive.ts";

export type Call = { url: string; method: string; headers: Headers; body: BodyInit | null | undefined };

/** Fake Google: answers token, list, create and upload calls; no network. */
export function fakeGoogle(opts: { folders?: Record<string, string>; fail?: (c: Call) => Response | null } = {}) {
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
    if (u.pathname.startsWith("/upload/")) return Promise.resolve(ok({ id: `file-${nextId++}` }));
    if (call.method === "GET") {
      const q = u.searchParams.get("q") ?? "";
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
