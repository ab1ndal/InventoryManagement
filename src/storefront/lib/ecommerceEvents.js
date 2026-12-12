// GA4 ecommerce event payloads. Pure builders: no gtag, no React. Only
// product facts (code, title, category, price, size/colour) and money ever go
// in — never anything about who the shopper is.

export const CURRENCY = "INR";

function priceOf(value) {
  const n = Number(value);
  return value !== null && value !== undefined && value !== "" && Number.isFinite(n) ? n : undefined;
}

// Drops undefined/null/"" so GA4 never receives empty keys.
function compact(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

export function variantLabel(size, color) {
  return [size, color].filter(Boolean).join(" / ");
}

// A product row as the storefront reads it (`name` is the display title,
// `categories.name` the category).
export function productItem(product, extra = {}) {
  return compact({
    item_id: product.productid,
    item_name: product.name,
    item_category: product.categories?.name,
    price: priceOf(product.retailprice),
    ...extra,
  });
}

// A cart line (CartContext shape).
export function cartLineItem(line, quantity = line.quantity) {
  return compact({
    item_id: line.product_id,
    item_name: line.name,
    item_category: line.category,
    item_variant: variantLabel(line.size, line.color),
    price: priceOf(line.price),
    quantity,
  });
}

// An order-status line (ordersApi normalizeOrder shape). The order read
// carries no unit price, so purchase items have none; the event's value does.
export function orderLineItem(line) {
  return compact({
    item_id: line.productId,
    item_name: line.name,
    item_variant: variantLabel(line.size, line.color),
    quantity: line.qty,
  });
}

function valueOf(items) {
  return items.reduce((sum, i) => sum + (i.price ?? 0) * (i.quantity ?? 1), 0);
}

export function viewItemPayload(product) {
  const item = productItem(product);
  return { currency: CURRENCY, value: item.price ?? 0, items: [item] };
}

// `list` is { id, name }.
export function itemListPayload(list, products, startIndex = 0) {
  return {
    item_list_id: list.id,
    item_list_name: list.name,
    items: products.map((p, i) =>
      productItem(p, { item_list_id: list.id, item_list_name: list.name, index: startIndex + i })
    ),
  };
}

// A list of search results may carry `searchTerm` (already passed through
// searchPayload), so a tap from search says which search led to it.
export function selectItemPayload(list, product, index) {
  const payload = itemListPayload(list, [product], index);
  return list.searchTerm ? { ...payload, search_term: list.searchTerm } : payload;
}

export function addToCartPayload(line, quantity) {
  const item = cartLineItem(line, quantity);
  return { currency: CURRENCY, value: valueOf([item]), items: [item] };
}

// view_cart, begin_checkout. `extra` carries event-specific keys
// (shipping_tier, an authoritative value from the quote).
export function cartPayload(lines, extra = {}) {
  const items = lines.map((l) => cartLineItem(l));
  return { currency: CURRENCY, value: valueOf(items), items, ...extra };
}

// A phone number or email typed into search must not reach GA.
const PERSONAL = /@|\d{7,}|(?:\d[\s-]?){10}/;

export function searchPayload(term) {
  const clean = (term ?? "").trim();
  if (!clean || PERSONAL.test(clean)) return null;
  return { search_term: clean };
}

// Which products of a list are new since the last view_item_list, so a list
// that grows (infinite scroll, "show more") reports only the added page and a
// re-render reports nothing. A list whose start changed (new filters, new
// sort) is a fresh list and is reported whole.
export function unreportedListItems(reportedIds, products) {
  const ids = products.map((p) => p.productid);
  const continues =
    reportedIds.length > 0 &&
    reportedIds.length <= ids.length &&
    reportedIds.every((id, i) => ids[i] === id);
  const startIndex = continues ? reportedIds.length : 0;
  return { products: products.slice(startIndex), startIndex, ids };
}
