// AI-written captions wrap phrases in Markdown bold (**…**) and italic (*dupatta*). The
// storefront shows plain prose, so the markers are dropped — paired or not —
// rather than half-rendered as stray asterisks.
export function stripMarkdown(text) {
  return (text ?? "").replace(/\*/g, "").replace(/[ \t]{2,}/g, " ").trim();
}

const WHATSAPP_NUMBER = "919810873280";

// Orders and questions are handled on WhatsApp; the product id lets the shop
// find the exact piece without the customer describing it.
export function whatsappProductUrl({ name, productid, pageUrl, soldOut = false }) {
  const message = soldOut
    ? `Hi, ${name} (${productid}) is sold out. Can you make it for me? ${pageUrl}`
    : `Hi, I'm interested in ${name} (${productid}). ${pageUrl}`;
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}

// Lets a shopper who found nothing ask the shop for it, with their search words.
export function whatsappSearchUrl(query) {
  const message = `Hi, I'm looking for "${query}" and could not find it on the website.`;
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}
