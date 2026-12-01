/**
 * WhatsApp Cloud API (Meta Graph API) client: upload media, send template messages.
 *
 * Failures are WhatsAppError. `permanent` tells a retrying job whether another
 * attempt can help: network errors, timeouts, 5xx and 429 are transient; any
 * other 4xx (bad template, bad number, bad token) is permanent.
 * The token is sent only in the Authorization header and scrubbed from messages.
 */

import type { FetchFn } from "./timeout.ts";

export const GRAPH_VERSION = "v23.0";
export const GRAPH_BASE_URL = `https://graph.facebook.com/${GRAPH_VERSION}`;
export const CALL_TIMEOUT_MS = 15_000;

export type WhatsAppConfig = { token: string; phoneNumberId: string };
export type MediaMime = "image/jpeg" | "image/png" | "application/pdf";
export type TemplateHeader = { type: "image" | "document"; mediaId: string; filename?: string };
export type SendTemplateInput = {
  to: string;
  name: string;
  lang: string;
  header?: TemplateHeader;
  bodyParams: string[];
};

export class WhatsAppError extends Error {
  constructor(
    /** HTTP status; 0 = no response (timeout/network). */
    readonly status: number,
    /** Meta error code, when the response carried one. */
    readonly code: number | null,
    message: string,
    /** True when retrying cannot help (4xx except 429, or a malformed success body). */
    readonly permanent: boolean,
  ) {
    super(message);
    this.name = "WhatsAppError";
  }
}

export type WhatsAppClient = {
  /** Uploads a file and returns its media id. */
  uploadMedia(bytes: Uint8Array, mime: MediaMime, filename: string): Promise<string>;
  /** Sends an approved template and returns the message id. */
  sendTemplate(p: SendTemplateInput): Promise<string>;
};

type MetaBody = { error?: { code?: number; message?: string }; id?: string; messages?: { id?: string }[] };

export function createWhatsApp(cfg: WhatsAppConfig, fetchFn: FetchFn = fetch): WhatsAppClient {
  const scrub = (s: string) => (cfg.token ? s.split(cfg.token).join("[redacted]") : s);

  async function call(path: string, init: RequestInit): Promise<MetaBody> {
    const url = `${GRAPH_BASE_URL}/${cfg.phoneNumberId}/${path}`;
    let res: Response;
    try {
      res = await fetchFn(url, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${cfg.token}` },
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch (e) {
      const reason = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      throw new WhatsAppError(0, null, scrub(`WhatsApp ${path} request failed: ${reason}`), false);
    }
    let body: MetaBody = {};
    try {
      body = await res.json();
    } catch {
      // Non-JSON body: the status alone decides below.
    }
    if (!res.ok) {
      const permanent = res.status >= 400 && res.status < 500 && res.status !== 429;
      const detail = body.error?.message ?? "no error body";
      throw new WhatsAppError(
        res.status,
        body.error?.code ?? null,
        scrub(`WhatsApp ${path} failed with HTTP ${res.status}: ${detail}`),
        permanent,
      );
    }
    return body;
  }

  return {
    async uploadMedia(bytes, mime, filename) {
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append("type", mime);
      form.append("file", new Blob([bytes.slice()], { type: mime }), filename);
      const body = await call("media", { method: "POST", body: form });
      if (!body.id) throw new WhatsAppError(200, null, "WhatsApp media upload returned no id", true);
      return body.id;
    },

    async sendTemplate(p) {
      const components: unknown[] = [];
      if (p.header) {
        const { type, mediaId, filename } = p.header;
        const media = type === "document" ? { id: mediaId, filename } : { id: mediaId };
        components.push({ type: "header", parameters: [{ type, [type]: media }] });
      }
      components.push({ type: "body", parameters: p.bodyParams.map((text) => ({ type: "text", text })) });
      const body = await call("messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: p.to,
          type: "template",
          template: { name: p.name, language: { code: p.lang }, components },
        }),
      });
      const id = body.messages?.[0]?.id;
      if (!id) throw new WhatsAppError(200, null, "WhatsApp send returned no message id", true);
      return id;
    },
  };
}

/** Null when WhatsApp is not configured, so callers can skip the alert instead of failing. */
export function whatsappFromEnv(get: (n: string) => string | undefined, fetchFn?: FetchFn): WhatsAppClient | null {
  const token = get("WHATSAPP_TOKEN");
  const phoneNumberId = get("WHATSAPP_PHONE_NUMBER_ID");
  if (!token || !phoneNumberId) return null;
  return createWhatsApp({ token, phoneNumberId }, fetchFn);
}
