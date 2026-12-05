/**
 * Order emails (plan Task 12, spec §6). Pure: data in, message out. Plain text,
 * except the delivered thank-you, which also has an HTML part.
 * Wording is plain and short, matching the site's tone. No GST lines: the
 * shop is a composition dealer (Bill of Supply).
 */

export type EmailItem = {
  name: string;
  productId: string;
  size: string | null;
  color: string | null;
  qty: number;
  status: string;
  /** Product photo for the thank-you email; only that email looks it up. */
  photoUrl?: string | null;
  /** This sale took the last unit of that size and colour; only the thank-you email says so. */
  lastPiece?: boolean | null;
};

export type EmailOrder = {
  orderRef: string;
  status: string;
  fulfilment: "ship" | "pickup";
  contactName: string;
  contactPhone: string;
  contactEmail: string | null;
  address: Record<string, unknown>;
  items: EmailItem[];
  subtotal: number;
  promoDiscount: number;
  shipping: number;
  voucherApplied: number;
  creditApplied: number;
  gatewayAmount: number;
  awb: string | null;
  courier: "shiprocket" | "porter" | "self" | null;
  courierName: string | null;
  /** A manual delivery's carrier tracking number, typed by staff (never a Shiprocket AWB). */
  trackingNumber: string | null;
  leftoverVoucher: { code: string; value: number } | null;
  /** One-use code for the thank-you email (online_order_gift_code); validTill is an IST date, YYYY-MM-DD. */
  gift?: { code: string; validTill: string } | null;
};

export type Email = { subject: string; text: string; html?: string };

export const SHOP_NAME = "Bindals Creation";
export const SHOP_ADDRESS = "58 Sihani Gate Market, Near Durga Bhabhi Chowk, Ghaziabad, UP 201001";
const SHOP_DOMAIN = "bindalscreations.com";
const SHOP_WEBSITE = `www.${SHOP_DOMAIN}`;
// Same links as src/storefront/lib/siteConfig.js and the Contact page; keep them in step.
// Google does not allow asking only happy customers for a review, or giving anything for one,
// so the thank-you email asks everyone and ties no reward to it.
export const GOOGLE_REVIEW_URL = "https://g.page/r/CayP03i6bmA3EBE/review";
const INSTAGRAM_HANDLE = "bindals_creation_shop";
const INSTAGRAM_URL = `https://www.instagram.com/${INSTAGRAM_HANDLE}/`;
const WHATSAPP_URL = "https://wa.me/919810873280";

const inr = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });

/** courier_name of a self delivery until staff name a carrier (online_order_manual_process). */
const SHOP_COURIER_NAME = "Bindal's Creation";

export const trackingUrl = (awb: string) => `https://shiprocket.co/tracking/${encodeURIComponent(awb)}`;

function itemLine(i: EmailItem): string {
  const variant = [i.size, i.color].filter((x) => x && String(x).trim()).join(", ");
  const note = i.status === "unavailable" ? " (out of stock: we'll email you about the refund)" : "";
  return `- ${i.name}${variant ? ` (${variant})` : ""} x ${i.qty}, code ${i.productId}${note}`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || "there";
}

function moneyLines(o: EmailOrder): string[] {
  const lines = [`Items: ${inr(o.subtotal)}`];
  if (o.promoDiscount > 0) lines.push(`Discount: -${inr(o.promoDiscount)}`);
  lines.push(`Shipping: ${o.fulfilment === "pickup" ? "Free (store pickup)" : o.shipping > 0 ? inr(o.shipping) : "Free"}`);
  if (o.voucherApplied > 0) lines.push(`Voucher: -${inr(o.voucherApplied)}`);
  if (o.creditApplied > 0) lines.push(`Store credit: -${inr(o.creditApplied)}`);
  lines.push(`Order total: ${inr(o.subtotal - o.promoDiscount + o.shipping)}` +
    (o.voucherApplied + o.creditApplied > 0 ? ` (${inr(o.gatewayAmount)} paid online)` : ""));
  return lines;
}

function addressLines(a: Record<string, unknown>): string[] {
  const s = (k: string) => (typeof a[k] === "string" && (a[k] as string).trim() ? (a[k] as string).trim() : null);
  const landmark = s("landmark");
  return [
    s("line1"),
    s("line2"),
    landmark && `Landmark: ${landmark}`,
    [s("city"), s("state"), s("pincode")].filter(Boolean).join(", "),
  ].filter((x): x is string => !!x);
}

/**
 * Says who is writing and why they are writing. Our emails come from a free Gmail address, and
 * Gmail has filed them as spam, so each one names the shop, its address and the reason for the email.
 */
export function customerFooter(): string[] {
  return [
    `- ${SHOP_NAME}`,
    SHOP_ADDRESS,
    SHOP_WEBSITE,
    "",
    `You are getting this email because you placed an order at ${SHOP_DOMAIN}.`,
  ];
}

const customerSubject = (rest: string) => `${SHOP_NAME}: ${rest}`;

/**
 * Every order link in an email goes to /track with the number filled in. The order page needs an
 * access token, but only its hash is stored, so an email cannot carry one; /track takes the
 * order number plus the phone used at checkout, which works for guests and survives a retried checkout.
 */
function orderLinkLine(orderRef: string, siteUrl: string): string {
  return `Check your order (you'll need the phone number you used at checkout): ${siteUrl}/track?order=${encodeURIComponent(orderRef)}`;
}

export function orderConfirmed(o: EmailOrder, siteUrl: string): Email {
  const next = o.fulfilment === "pickup"
    ? `You chose store pickup at ${SHOP_ADDRESS}. We'll email you when your order is ready to collect (usually 1–2 days).`
    : "We'll email you again when your parcel ships.";
  const text = [
    `Hi ${firstName(o.contactName)},`,
    "",
    `Thank you for your order from ${SHOP_NAME}, our shop in Ghaziabad. We've received order ${o.orderRef}.`,
    "",
    ...o.items.map(itemLine),
    "",
    ...moneyLines(o),
    ...(o.leftoverVoucher
      ? ["", `Your voucher had ${inr(o.leftoverVoucher.value)} left over. Use this new code next time: ${o.leftoverVoucher.code}`]
      : []),
    "",
    next,
    "",
    orderLinkLine(o.orderRef, siteUrl),
    "",
    ...customerFooter(),
  ].join("\n");
  return { subject: customerSubject(`order ${o.orderRef} confirmed`), text };
}

export function shopNewOrder(o: EmailOrder, siteUrl: string): Email {
  const text = [
    `New online order ${o.orderRef}.`,
    "",
    `Customer: ${o.contactName}, ${o.contactPhone}${o.contactEmail ? `, ${o.contactEmail}` : ""}`,
    ...(o.fulfilment === "pickup" ? ["  Store pickup"] : addressLines(o.address).map((l) => `  ${l}`)),
    "",
    ...o.items.map(itemLine),
    "",
    ...moneyLines(o),
    "",
    o.fulfilment === "pickup"
      ? `Check the shelf and mark it ready for pickup: ${siteUrl}/admin/online-orders`
      : `Check the shelf and process it: ${siteUrl}/admin/online-orders`,
  ].join("\n");
  return {
    subject: `New online order ${o.orderRef}${o.fulfilment === "pickup" ? " (store pickup)" : ""}`,
    text,
  };
}

/**
 * A Shiprocket shipment needs its AWB. A manual delivery has none, and no tracker in another
 * app: the shopper follows the stages staff set, on /track, plus the carrier's tracking number
 * when staff typed one before the parcel was picked up.
 */
export function shipped(o: EmailOrder, siteUrl: string): Email {
  const manual = o.courier === "porter" || o.courier === "self";
  let tracking: string[];
  if (manual) {
    tracking = [
      ...(o.trackingNumber ? [`Tracking number: ${o.trackingNumber}`] : []),
      `Follow it at ${siteUrl}/track with your order number and phone number.`,
    ];
  } else {
    if (!o.awb) throw new Error(`order ${o.orderRef} has no AWB yet`);
    tracking = [`Tracking number (AWB): ${o.awb}`, `Track it here: ${trackingUrl(o.awb)}`];
  }
  // A self delivery's default courier name is the shop itself: "with Bindal's Creation" reads wrong.
  const withCourier = o.courierName && o.courierName !== SHOP_COURIER_NAME ? ` with ${o.courierName}` : "";
  const text = [
    `Hi ${firstName(o.contactName)},`,
    "",
    `Your order ${o.orderRef} is on its way${withCourier}.`,
    ...tracking,
    "",
    orderLinkLine(o.orderRef, siteUrl),
    "",
    ...customerFooter(),
  ].join("\n");
  const subject = customerSubject(`order ${o.orderRef} ${manual ? "has been picked up for delivery" : "has shipped"}`);
  return { subject, text };
}

export function readyForPickup(o: EmailOrder, siteUrl: string): Email {
  const text = [
    `Hi ${firstName(o.contactName)},`,
    "",
    `Your order ${o.orderRef} is ready to collect at our shop:`,
    SHOP_NAME,
    SHOP_ADDRESS,
    "",
    ...o.items.map(itemLine),
    "",
    `Please bring your order number (${o.orderRef}). It's already paid.`,
    "If you have a question, reply to this email or WhatsApp us.",
    "",
    orderLinkLine(o.orderRef, siteUrl),
    "",
    ...customerFooter(),
  ].join("\n");
  return { subject: customerSubject(`order ${o.orderRef} is ready for pickup`), text };
}

/** "Asha ji": the respectful way a shopkeeper greets a customer. No name, no "ji". */
function nameJi(contactName: string): string | null {
  const first = contactName.trim().split(/\s+/)[0];
  return first ? `${first} ji` : null;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "2027-01-31" → "31 January 2027". Read from the string itself: a Date would shift it to UTC. */
function longDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month) throw new Error(`gift code: bad valid-till date ${ymd}`);
  return `${Number(m[3])} ${month} ${m[1]}`;
}

/** Thank-you copy shared by the text and HTML parts, so the two never say different things. */
function thankYouCopy(o: EmailOrder) {
  const who = nameJi(o.contactName);
  return {
    who,
    // Every customer subject starts with the order number, which the shopper (and we) search by.
    subject: customerSubject(
      `order ${o.orderRef} ${o.fulfilment === "pickup" ? "collected" : "delivered"}: thank you${who ? `, ${who}` : ""}`,
    ),
    // Text part only: the HTML part's heading already says "Thank you, <name> ji" (owner 2026-12-02).
    greeting: who ? `Namaste ${who},` : "Namaste,",
    opening: o.fulfilment === "pickup"
      ? `Thank you for collecting your order ${o.orderRef}. We hope you love it as much as we loved packing it for you.`
      : `Your order ${o.orderRef} has reached you. We hope you love it as much as we loved packing it for you.`,
    family:
      "We are a family shop in Ghaziabad, here since 2017, and every order from our website still makes our day. Thank you so much for trusting us.",
    // Links differ between the parts (a bare URL in text, an anchor in HTML), so they are passed in.
    showUs: (instagram: string) =>
      `Wear it, love it, and show us! Reply with a photo, or tag ${instagram} on Instagram. We would love to see it on you.`,
    // The gift is for everyone and sits apart from the review ask: Google forbids rewarding reviews.
    // The site is named, not linked (owner 2026-12-02: few links in mail from a Gmail address).
    gift: o.gift
      ? {
        heading: "A gift from us",
        code: o.gift.code,
        body: `10% off, up to ₹1,000, on your next order of ₹5,000 or more on ${SHOP_DOMAIN}. ` +
          `Use it yourself or gift it to someone special. One use only, valid till ${longDate(o.gift.validTill)}.`,
      }
      : null,
    lastPiece: "The last one we had in this size and colour",
    // Owner wording 2026-12-02: promises only what the published returns policy says.
    // No policy link (owner 2026-12-02).
    help: (whatsapp: string) =>
      `If anything is not right, reply to this email or ${whatsapp} with your order number. ` +
      "Unused pieces with tags can be returned within 7 days of delivery.",
    review:
      "One small request: if you enjoyed shopping with us, a Google review helps other families find a shop they can trust.",
    // Owner 2026-12-02: signed by the shop, as customers know it.
    signOff: ["With love,", "Bindal's Creation"],
  };
}

/** Items that reached the shopper: an out-of-stock line was refunded, never sent. */
const receivedItems = (o: EmailOrder) => o.items.filter((i) => i.status !== "unavailable" && i.status !== "refunded");

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The delivered email is the thank-you: the last email of an order, so the one that is remembered.
 * It asks for one thing (a Google review) and shows what they bought, plus a one-use gift code when
 * one was issued, never tied to the review. Links are kept few (review, WhatsApp, Instagram): mail
 * from a free Gmail address with many links reads as marketing.
 */
// siteUrl kept for the same signature as the other customer emails; the thank-you links no site page.
export function delivered(o: EmailOrder, _siteUrl: string): Email {
  const c = thankYouCopy(o);
  const items = receivedItems(o);
  const text = [
    c.greeting,
    "",
    c.opening,
    "",
    ...items.map((i) => itemLine(i) + (i.lastPiece === true ? ` (${c.lastPiece.toLowerCase()})` : "")),
    "",
    c.family,
    "",
    ...(c.gift ? [c.gift.heading, c.gift.code, c.gift.body, ""] : []),
    c.showUs(`@${INSTAGRAM_HANDLE}`),
    "",
    c.help(`WhatsApp us (${WHATSAPP_URL})`),
    "",
    c.review,
    `Leave a review: ${GOOGLE_REVIEW_URL}`,
    "",
    ...c.signOff,
    "",
    ...customerFooter(),
  ].join("\n");

  const p = (body: string, extra = "") =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#44403C;${extra}">${body}</p>`;
  const link = (href: string, label: string) =>
    `<a href="${esc(href)}" style="color:#92400E;text-decoration:underline;">${esc(label)}</a>`;
  const itemCards = items.map((i) => {
    const variant = [i.size, i.color].filter((x) => x && String(x).trim()).join(", ");
    const photo = i.photoUrl
      ? `<img src="${esc(i.photoUrl)}" width="120" alt="${esc(i.name)}" style="display:block;width:120px;height:auto;border-radius:6px;border:0;">`
      : "";
    return `<tr>
<td width="132" valign="top" style="padding:0 12px 16px 0;">${photo}</td>
<td valign="top" style="padding:0 0 16px;font-size:15px;line-height:1.5;color:#1C1917;">
<strong>${esc(i.name)}</strong>${variant ? `<br><span style="color:#78716C;">${esc(variant)}</span>` : ""}${
      i.lastPiece === true ? `<br><span style="font-size:13px;color:#A16207;">${esc(c.lastPiece)}</span>` : ""
    }
</td></tr>`;
  }).join("\n");
  const giftBox = c.gift
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border:2px dashed #D6B26E;border-radius:8px;background:#FFFBEB;">
<tr><td style="padding:20px;text-align:center;">
<p style="margin:0 0 8px;font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#1C1917;">${esc(c.gift.heading)}</p>
<p style="margin:0 0 12px;font-family:'Courier New',Courier,monospace;font-size:24px;font-weight:bold;letter-spacing:4px;color:#92400E;">${esc(c.gift.code)}</p>
${p(esc(c.gift.body), "margin-bottom:0;font-size:15px;")}
</td></tr></table>`
    : "";
  const footer = customerFooter().filter((l) => l !== "").map(esc).join("<br>");

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.subject)}</title></head>
<body style="margin:0;padding:0;background:#FAFAF9;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FAFAF9;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border:1px solid #D6D3D1;border-radius:10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
<tr><td style="padding:28px 24px 8px;">
<p style="margin:0 0 4px;font-family:Georgia,'Times New Roman',serif;font-size:14px;letter-spacing:2px;text-transform:uppercase;color:#A16207;">${esc(SHOP_NAME)}</p>
<h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.25;font-weight:normal;color:#1C1917;">Thank you${c.who ? `, ${esc(c.who)}` : ""}</h1>
${p("Namaste,")}
${p(esc(c.opening))}
</td></tr>
${items.length ? `<tr><td style="padding:0 24px 8px;"><table role="presentation" cellpadding="0" cellspacing="0">${itemCards}</table></td></tr>` : ""}
<tr><td style="padding:0 24px;">
${p(esc(c.family))}
${giftBox}
${p(c.showUs(link(INSTAGRAM_URL, "@" + INSTAGRAM_HANDLE)))}
${p(c.help(link(WHATSAPP_URL, "WhatsApp us")))}
</td></tr>
<tr><td style="padding:8px 24px 8px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FAFAF9;border-radius:8px;">
<tr><td style="padding:20px;text-align:center;">
${p(esc(c.review), "margin-bottom:16px;")}
<a href="${esc(GOOGLE_REVIEW_URL)}" style="display:inline-block;background:#A16207;color:#FFFFFF;text-decoration:none;font-size:16px;font-weight:bold;padding:12px 24px;border-radius:6px;">Leave a Google review</a>
</td></tr></table>
</td></tr>
<tr><td style="padding:20px 24px 28px;">
${p(c.signOff.map(esc).join("<br>"), "margin-bottom:0;color:#1C1917;")}
</td></tr>
</table>
<p style="max-width:560px;margin:16px auto 0;font-family:Arial,sans-serif;font-size:12px;line-height:1.5;color:#78716C;text-align:center;">${footer}</p>
</td></tr></table>
</body></html>`;
  return { subject: c.subject, text, html };
}
