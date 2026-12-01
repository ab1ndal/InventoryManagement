// whatsapp_shop job: a WhatsApp alert to shop staff when a web order is paid.
// Loads the order, picks one photo per item, has the Vercel order-photo endpoint
// compose them into one JPEG, uploads it to Meta and sends the approved template.
//
// Only product ids, colours, sizes, quantities, the order ref and the gateway amount
// leave this function: never the customer's name, phone, email or address.
//
// Not configured (no WhatsApp client, recipient or photo secret) finishes the job
// without sending, like the mailer. An order the confirm step cancelled (no item had
// stock) is skipped: there is nothing for staff to find. Photo-service 5xx/429,
// network errors and transient Meta errors throw so run-jobs retries; a permanent
// error (photo-service 4xx such as a secret mismatch, or Meta's bad template, number,
// token) is logged on the order and the job finishes, since retrying cannot help and
// run-jobs would otherwise overwrite orders.problem after its last attempt.
// At-least-once: a retry after a send whose finish was lost repeats the alert.
import type { JobContext, OrderJob, WhatsAppEnv } from "./types.ts";
import { createStore, errorMessage, logEvent, type Store } from "../context.ts";
import { type AlertItem, MAX_TILES, pickPhoto, templateParams, tileLabels } from "../shopAlert.ts";
import { type WhatsAppClient, WhatsAppError } from "../whatsapp.ts";

const PHOTO_TIMEOUT_MS = 30_000;
const TEMPLATE_LANG = "en";

export type ShopAlertDeps = {
  store: Store;
  whatsapp: WhatsAppClient | null;
  env: WhatsAppEnv;
  fetch: typeof fetch;
};

export type ShopAlertResult = "sent" | "not_configured" | "skipped" | "failed_permanent";

type Tile = { imageUrl: string | null; line1: string; line2: string };

// 408 and 429 are "try again later"; every other 4xx from the photo service is a request it will
// never accept (wrong secret, URL or body), so retrying cannot help.
const RETRYABLE_4XX = new Set([408, 429]);
const isPermanentPhotoStatus = (status: number) => status >= 400 && status < 500 && !RETRYABLE_4XX.has(status);

class PhotoServiceRejected extends Error {
  constructor(readonly status: number, readonly detail: string) {
    super(`order-photo ${status}`);
  }
}

// Same rule as the email_shop item note (status "unavailable"), plus units the confirm step refunded
// because another order took the stock first (they leave the item "refunded" or "ordered").
function unavailableQty(i: { qty: number; status: string; refunded_qty: number }): number {
  return i.status === "unavailable" ? i.qty : Math.min(i.refunded_qty, i.qty);
}

async function composePhoto(
  deps: ShopAlertDeps,
  orderRef: string,
  tiles: Tile[],
): Promise<Uint8Array> {
  const res = await deps.fetch(deps.env.photoUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-order-photo-secret": deps.env.photoSecret,
    },
    body: JSON.stringify({ tiles }),
    signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS),
  });
  if (isPermanentPhotoStatus(res.status)) {
    const detail = await res.text().catch(() => "");
    throw new PhotoServiceRejected(res.status, detail.slice(0, 200));
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `order-photo for ${orderRef} failed with HTTP ${res.status}: ${detail.slice(0, 200)}`,
    );
  }
  // A wrong ORDER_PHOTO_URL can hit the storefront SPA rewrite and get 200 HTML; never upload that.
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("image/jpeg")) {
    await res.body?.cancel();
    throw new Error(`order-photo for ${orderRef} returned ${type || "no content-type"}, not image/jpeg`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function sendShopWhatsApp(
  deps: ShopAlertDeps,
  job: OrderJob,
): Promise<ShopAlertResult> {
  const { store, whatsapp, env } = deps;
  if (!whatsapp || !env.to || !env.photoSecret) {
    logEvent("info", "whatsapp_not_configured", {
      kind: job.kind,
      orderId: job.order_id,
    });
    return "not_configured";
  }
  const o = await store.orderById(job.order_id);
  if (!o) throw new Error(`order ${job.order_id} not found`);
  if (o.status === "cancelled") {
    logEvent("info", "whatsapp_shop_skipped_cancelled", { orderRef: o.order_ref });
    return "skipped";
  }
  const items: AlertItem[] = (await store.orderItems(o.id)).map((i) => ({
    productId: i.productid,
    productName: i.product_name,
    color: i.color,
    size: i.size,
    qty: i.qty,
    unavailableQty: unavailableQty(i),
  }));
  const images = await store.productImages([
    ...new Set(items.map((i) => i.productId)),
  ]);
  const tiles = items.slice(0, MAX_TILES).map((item, idx) => {
    const photo = pickPhoto(item, images);
    return {
      imageUrl: photo.url,
      ...tileLabels(idx + 1, item, photo.otherColour),
    };
  });
  try {
    const jpeg = await composePhoto(deps, o.order_ref, tiles);
    const mediaId = await whatsapp.uploadMedia(
      jpeg,
      "image/jpeg",
      `${o.order_ref}.jpg`,
    );
    const messageId = await whatsapp.sendTemplate({
      to: env.to,
      name: env.template,
      lang: TEMPLATE_LANG,
      header: { type: "image", mediaId },
      bodyParams: templateParams({
        orderRef: o.order_ref,
        gatewayAmount: o.gateway_amount,
        remitText: env.remitText,
        items,
      }),
    });
    logEvent("info", "whatsapp_shop_sent", {
      orderRef: o.order_ref,
      messageId,
    });
    return "sent";
  } catch (err) {
    let data: { code: number | null; message: string };
    if (err instanceof PhotoServiceRejected) data = { code: err.status, message: err.message };
    else if (err instanceof WhatsAppError && err.permanent) data = { code: err.code, message: errorMessage(err) };
    else throw err;
    await store.rpc("online_order_log_event", {
      p_order_ref: o.order_ref,
      p_kind: "whatsapp_shop_failed",
      p_data: data,
    });
    logEvent("error", "whatsapp_shop_failed", {
      orderRef: o.order_ref,
      status: err.status,
      ...data,
      ...(err instanceof PhotoServiceRejected && { detail: err.detail }),
    });
    return "failed_permanent";
  }
}

export async function handle(ctx: JobContext, job: OrderJob): Promise<void> {
  await sendShopWhatsApp(
    {
      store: createStore(ctx.db),
      whatsapp: ctx.whatsapp,
      env: ctx.env.whatsapp,
      fetch,
    },
    job,
  );
}
