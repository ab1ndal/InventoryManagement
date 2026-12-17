import { listCategories } from "../lib/products";

// Reads for the phone "Add item" screens. Functions take the Supabase client.
// Products are read through products_admin: the storefront RLS on `products` hides
// products without photos or price, which is exactly what a phone-made draft is.

const RECENT_WINDOW = 30;

function yearPrefix(date) {
  return `BC${String(date.getFullYear()).slice(-2)}`;
}

// Same arithmetic as InventoryPage.getNextProductId / createDraftProduct.
async function maxSuffix(client, prefix) {
  const { data, error } = await client.rpc("get_max_product_suffix", { p_prefix: prefix });
  if (error) throw error;
  const yearDigits = prefix.slice(2);
  const maxStr = data ? String(data) : "";
  return maxStr.startsWith(yearDigits) ? parseInt(maxStr.slice(yearDigits.length) || "0", 10) : 0;
}

const productIdOf = (prefix, suffix) => `${prefix}${String(suffix).padStart(3, "0")}`;

// "BC25999" < "BC251000" numerically, though not as strings.
function codeOrder(id) {
  const m = /^BC(\d{2})(\d+)$/.exec(id);
  return m ? [Number(m[1]), Number(m[2])] : [-1, -1];
}

async function categoryNames(client, ids) {
  if (ids.length === 0) return {};
  const { data, error } = await client.from("categories").select("categoryid, name").in("categoryid", ids);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((c) => [c.categoryid, c.name]));
}

/**
 * The newest BC codes, newest first, each { productid, categoryid, category_name, producturl }.
 * String order puts BC25999 after BC251000, and products have no created date, so the
 * candidates are the last 30 codes counted down from the year's highest suffix (and last
 * year's, early in a year); a handful of deleted codes still leaves 10.
 */
export async function listNewestProducts(client, { count = 10, now = new Date() } = {}) {
  const prefix = yearPrefix(now);
  const candidates = [];
  const top = await maxSuffix(client, prefix);
  for (let s = top; s >= 1 && candidates.length < RECENT_WINDOW; s--) candidates.push(productIdOf(prefix, s));
  if (candidates.length < RECENT_WINDOW) {
    const lastYear = yearPrefix(new Date(now.getFullYear() - 1, 0, 1));
    const lastTop = await maxSuffix(client, lastYear);
    for (let s = lastTop; s >= 1 && candidates.length < RECENT_WINDOW; s--) candidates.push(productIdOf(lastYear, s));
  }
  if (candidates.length === 0) return [];

  const { data, error } = await client
    .from("products_admin")
    .select("productid, categoryid, producturl")
    .in("productid", candidates);
  if (error) throw error;
  const rows = (data ?? [])
    .sort((a, b) => {
      const [ya, na] = codeOrder(a.productid);
      const [yb, nb] = codeOrder(b.productid);
      return yb - ya || nb - na;
    })
    .slice(0, count);
  const names = await categoryNames(client, [...new Set(rows.map((r) => r.categoryid).filter(Boolean))]);
  return rows.map((r) => ({ ...r, category_name: names[r.categoryid] ?? null }));
}

/** One product with its category name, or null when the code does not exist. */
export async function getProductForPhotos(client, productId) {
  const { data, error } = await client
    .from("products_admin")
    .select("productid, name, unit_type, categoryid, producturl")
    .eq("productid", productId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const names = await categoryNames(client, data.categoryid ? [data.categoryid] : []);
  return { ...data, category_name: names[data.categoryid] ?? null };
}

// Categories change rarely: one load per app session, started as Home opens, so the Add
// screen has them before it is tapped. A failed load is retried by the next call.
let categoriesPromise = null;

/** Categories [{ categoryid, name }] by name, loaded once per page load. */
export function loadCategories(client) {
  if (!categoriesPromise) {
    categoriesPromise = listCategories(client);
    categoriesPromise.catch(() => {
      categoriesPromise = null;
    });
  }
  return categoriesPromise;
}

/** Test hook: forget the cached categories. */
export function resetCategories() {
  categoriesPromise = null;
}

/** A product's variants, [{ variantid, color, size, stock }] with stock as a number. */
export async function listVariantStock(client, productId) {
  const { data, error } = await client
    .from("productsizecolors")
    .select("variantid, color, size, stock")
    .eq("productid", productId)
    .order("color");
  if (error) throw error;
  return (data ?? []).map((v) => ({ ...v, stock: Number(v.stock ?? 0) }));
}

/** Colour codes from the colours table, alphabetical. */
export async function listColorCodes(client) {
  const { data, error } = await client.from("colors").select("code").order("code");
  if (error) throw error;
  return (data ?? []).map((c) => c.code);
}

/** Size codes from the sizes table, in the shop's size order. */
export async function listSizeCodes(client) {
  const { data, error } = await client.from("sizes").select("code").order("sort_order");
  if (error) throw error;
  return (data ?? []).map((s) => s.code);
}

/**
 * Everything ProductEditDialog needs for one product, or null when the code does not
 * exist: the full product row, its variants, the categories, and whether the signed-in
 * user is a superadmin (who sees cost prices). Same reads as the desktop inventory.
 */
export async function getProductForEdit(client, productId) {
  const [productRes, variantsRes, categoriesRes, userRes] = await Promise.all([
    client.from("products_admin").select("*").eq("productid", productId).maybeSingle(),
    client.from("productsizecolors").select("*").eq("productid", productId),
    client.from("categories").select("*"),
    client.auth.getUser(),
  ]);
  for (const res of [productRes, variantsRes, categoriesRes]) if (res.error) throw res.error;
  if (!productRes.data) return null;

  const uid = userRes.data?.user?.id;
  let isSuperAdmin = false;
  if (uid) {
    const { data, error } = await client.from("profiles").select("role").eq("id", uid).maybeSingle();
    if (error) throw error;
    isSuperAdmin = data?.role === "superadmin";
  }
  return {
    product: productRes.data,
    variants: variantsRes.data ?? [],
    categories: categoriesRes.data ?? [],
    isSuperAdmin,
  };
}

const SEARCH_SHOWN = 30;
const SEARCH_FETCHED = 200;

// Lowercase words of letters, digits and hyphens. Anything else is dropped: commas,
// dots and parentheses are PostgREST or() syntax and must not reach the filter.
export function searchWords(query) {
  return String(query ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
}

// Categories and colour codes are short lists that rarely change: load them once per
// page load so a search is one round trip (two when a word names a colour), not four.
let lookupsPromise = null;

export function loadSearchLookups(client) {
  if (!lookupsPromise) {
    lookupsPromise = Promise.all([
      client.from("categories").select("categoryid, name"),
      client.from("colors").select("code"),
    ]).then(([cats, colors]) => {
      if (cats.error) throw cats.error;
      if (colors.error) throw colors.error;
      return {
        categories: cats.data ?? [],
        colors: (colors.data ?? []).map((c) => String(c.code).toLowerCase()),
      };
    });
    // A failed load is retried by the next search instead of being cached.
    lookupsPromise.catch(() => {
      lookupsPromise = null;
    });
  }
  return lookupsPromise;
}

/** Test hook: forget the cached lookups. */
export function resetSearchLookups() {
  lookupsPromise = null;
}

/**
 * Products matching every typed word, newest code first (at most 30), each
 * { productid, categoryid, category_name, producturl, name }. A word matches part of
 * the BC code, the name, the fabric, the title detail, the category name, or a variant colour.
 */
export async function searchProducts(client, query) {
  const words = searchWords(query);
  if (words.length === 0) return [];
  const { categories, colors } = await loadSearchLookups(client);

  // Variant colours live on productsizecolors: only ask when the word names a colour.
  const perWord = await Promise.all(
    words.map(async (w) => {
      const categoryIds = categories.filter((c) => c.name.toLowerCase().includes(w)).map((c) => c.categoryid);
      let colorProductIds = [];
      if (colors.some((c) => c.includes(w))) {
        const { data, error } = await client.from("productsizecolors").select("productid").ilike("color", `%${w}%`);
        if (error) throw error;
        colorProductIds = [...new Set((data ?? []).map((r) => r.productid))];
      }
      return { w, categoryIds, colorProductIds };
    })
  );

  let q = client
    .from("products_admin")
    .select("productid, categoryid, producturl, name")
    .order("productid", { ascending: false })
    .limit(SEARCH_FETCHED);
  // One or() per word; PostgREST ANDs them, so every word must match somewhere.
  for (const { w, categoryIds, colorProductIds } of perWord) {
    const parts = [`productid.ilike.*${w}*`, `name.ilike.*${w}*`, `fabric.ilike.*${w}*`, `title_detail.ilike.*${w}*`];
    if (categoryIds.length) parts.push(`categoryid.in.(${categoryIds.join(",")})`);
    if (colorProductIds.length) parts.push(`productid.in.(${colorProductIds.join(",")})`);
    q = q.or(parts.join(","));
  }
  const { data, error } = await q;
  if (error) throw error;

  const names = Object.fromEntries(categories.map((c) => [c.categoryid, c.name]));
  return (data ?? [])
    .sort((a, b) => {
      const [ya, na] = codeOrder(a.productid);
      const [yb, nb] = codeOrder(b.productid);
      return yb - ya || nb - na;
    })
    .slice(0, SEARCH_SHOWN)
    .map((r) => ({ ...r, category_name: names[r.categoryid] ?? null }));
}
