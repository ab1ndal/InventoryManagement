// Email job handlers (Pay slice): email_confirmed, email_shop, email_shipped,
// email_delivered, email_ready_for_pickup. Enqueued by the DB (confirm, apply_tracking,
// mark_ready, mark_collected) and run by run-jobs.
//
// Missing shopper email skips the customer email and finishes the job (R17);
// a mailer without credentials resolves {sent:false} and also finishes, so
// jobs don't retry forever before Gmail is set up. A real send failure throws
// and run-jobs retries with backoff. A retry after a send that succeeded but
// whose finish was lost can repeat one email; that is accepted (at-least-once).
//
// A shipped email is dropped once the parcel's journey has ended: staff often record a
// manual delivery after the fact, jumping straight to delivered, and Shiprocket tracking
// can jump too. "On its way" minutes before "thank you" for a parcel already in hand
// is noise, so the shopper gets only the thank-you.
import type { JobContext, OrderJob } from "./types.ts";
import { createStore, logEvent, type ProductPhotoRow, type Store } from "../context.ts";
import {
  delivered,
  type Email,
  type EmailOrder,
  orderConfirmed,
  readyForPickup,
  shipped,
  shopNewOrder,
} from "../emails.ts";

/** Order statuses after which a "your order is on its way" email is stale. */
const JOURNEY_ENDED = new Set(["delivered", "rto", "rto_received"]);

// Pre-generated WebP widths sit beside each original in the public `mockups` bucket as
// `{stem}_{w}.webp`, served through the site's /images/ path (see src/storefront/lib/imageVariant.js).
const MOCKUP_FILE = /^https:\/\/[^/]+\.supabase\.co\/storage\/v1\/object\/public\/mockups\/(.+)$/;
const EMAIL_PHOTO_WIDTH = 600;

export function emailPhotoUrl(imageurl: string, siteUrl: string): string {
  const file = MOCKUP_FILE.exec(imageurl)?.[1];
  if (!file) return imageurl;
  return `${siteUrl}/images/${file}`.replace(/\.webp$/i, `_${EMAIL_PHOTO_WIDTH}.webp`);
}

/**
 * The photo of the colour bought; else a close shade (owner 2026-12-02: Off White for Cream is fine),
 * meaning a colour sharing one of its families; else an untagged photo. Never a different colour:
 * no photo beats showing Lavender to someone who bought Cream.
 */
export function pickPhoto(
  rows: ProductPhotoRow[],
  families: Map<string, string[]>,
  productId: string,
  color: string | null,
): string | null {
  const mine = rows.filter((r) => r.productid === productId && r.imageurl);
  const norm = (c: string | null | undefined) => c?.trim().toLowerCase() || "";
  const want = norm(color);
  const exact = want ? mine.find((r) => norm(r.productcolor) === want) : undefined;
  const wantFamilies = new Set(color ? families.get(color.trim()) ?? [] : []);
  const close = mine.find((r) =>
    r.productcolor && (families.get(r.productcolor.trim()) ?? []).some((f) => wantFamilies.has(f))
  );
  const untagged = mine.find((r) => !norm(r.productcolor));
  return (exact ?? close ?? untagged)?.imageurl ?? null;
}

async function withPhotos(store: Store, order: EmailOrder, siteUrl: string): Promise<EmailOrder> {
  const rows = await store.productPhotos([...new Set(order.items.map((i) => i.productId))]);
  const codes = [...rows.map((r) => r.productcolor), ...order.items.map((i) => i.color)]
    .filter((c): c is string => !!c?.trim()).map((c) => c.trim());
  const families = await store.colorFamilies([...new Set(codes)]);
  return {
    ...order,
    items: order.items.map((i) => {
      const url = pickPhoto(rows, families, i.productId, i.color);
      return { ...i, photoUrl: url ? emailPhotoUrl(url, siteUrl) : null };
    }),
  };
}

export async function loadEmailOrder(store: Store, orderId: string): Promise<EmailOrder> {
  const o = await store.orderById(orderId);
  if (!o) throw new Error(`order ${orderId} not found`);
  const items = await store.orderItems(o.id);
  const leftoverValue = o.leftover_voucher_id ? await store.voucherValue(o.leftover_voucher_id) : null;
  return {
    orderRef: o.order_ref,
    status: o.status,
    fulfilment: o.fulfilment,
    contactName: o.contact_name,
    contactPhone: o.contact_phone,
    contactEmail: o.contact_email?.trim() || null,
    address: o.address ?? {},
    items: items.map((i) => ({ name: i.product_name, productId: i.productid, size: i.size, color: i.color, qty: i.qty, status: i.status, lastPiece: i.last_piece })),
    subtotal: o.subtotal,
    promoDiscount: o.promo_discount,
    shipping: o.shipping,
    voucherApplied: o.voucher_applied,
    creditApplied: o.credit_applied,
    gatewayAmount: o.gateway_amount,
    awb: o.awb,
    courier: o.courier,
    courierName: o.courier_name,
    trackingNumber: o.manual_tracking_number,
    leftoverVoucher: o.leftover_voucher_id && leftoverValue !== null
      ? { code: o.leftover_voucher_id, value: leftoverValue }
      : null,
  };
}

export async function sendOrderEmail(ctx: JobContext, store: Store, job: OrderJob): Promise<void> {
  const order = await loadEmailOrder(store, job.order_id);
  const site = ctx.env.siteUrl;
  let to: string | null;
  let mail: Email;
  // A rebooked order's later shipment queues "email_shipped:<attempt>" (see apply_tracking).
  switch (job.kind.split(":")[0]) {
    case "email_confirmed":
      to = order.contactEmail;
      mail = orderConfirmed(order, site);
      break;
    case "email_shop":
      to = ctx.env.shopEmail || null;
      mail = shopNewOrder(order, site);
      break;
    case "email_shipped":
      if (JOURNEY_ENDED.has(order.status)) {
        logEvent("info", "email_skipped_stale", { kind: job.kind, orderRef: order.orderRef, status: order.status });
        return;
      }
      to = order.contactEmail;
      mail = shipped(order, site);
      break;
    case "email_delivered": {
      to = order.contactEmail;
      // A code is issued only when there is someone to send it to. The function is idempotent, so a
      // retried job sends the same code; if it throws, run-jobs retries the whole email.
      const gift = to
        ? await store.rpc<{ code: string; valid_till: string }>("online_order_gift_code", { p_order_id: job.order_id })
        : null;
      const withGift = gift ? { ...order, gift: { code: gift.code, validTill: gift.valid_till } } : order;
      mail = delivered(await withPhotos(store, withGift, site), site);
      break;
    }
    case "email_ready_for_pickup":
      to = order.contactEmail;
      mail = readyForPickup(order, site);
      break;
    default:
      throw new Error(`emails: unknown job kind ${job.kind}`);
  }
  if (!to) {
    logEvent("info", "email_skipped_no_recipient", { kind: job.kind, orderRef: order.orderRef });
    return;
  }
  const res = await ctx.mailer.send({ to, subject: mail.subject, text: mail.text, html: mail.html });
  const sent = (res as { sent?: unknown } | null)?.sent !== false;
  logEvent("info", sent ? "email_sent" : "email_not_sent", { kind: job.kind, orderRef: order.orderRef });
}

export function handle(ctx: JobContext, job: OrderJob): Promise<void> {
  return sendOrderEmail(ctx, createStore(ctx.db), job);
}
