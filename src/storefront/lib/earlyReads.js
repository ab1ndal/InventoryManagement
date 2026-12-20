// The first database read of a page, described so two places send the very same request: the server's
// HTML starts it while the app's script is still downloading (src/seoRender/html.js), and the app's
// own query then picks up that answer (src/lib/supabaseFetch.js) instead of asking again.
// A query that changes on one side only still works, but is sent twice: earlyReads.test.js compares them.

// Columns one ProductCard needs. Photos, and the variant colours that order them, come embedded so the
// cards skip a second round trip before their images can load.
export const CARD_COLUMNS =
  "productid, public_id, name:display_title, retailprice, producturl, fabric, categoryid, categories(name), productsizecolors(stock, color), productimages(imageurl, displayorder, productcolor)";

export const PRODUCT_COLUMNS =
  "productid, public_id, name:display_title, description, categoryid, fabric, retailprice, producturl, unit_type, categories(name), productsizecolors(variantid, size, color, stock), productimages(imageurl, displayorder, productcolor)";

export const GRID_PAGE_SIZE = 24;

const columns = (list) => list.replace(/\s/g, "");
const read = (params, headers) => ({ query: `products?${new URLSearchParams(params)}`, headers });

// useProduct's read.
export const productRead = (publicId) =>
  read(
    {
      select: columns(PRODUCT_COLUMNS),
      public_id: `eq.${publicId}`,
      "productsizecolors.order": "size.asc,color.asc",
    },
    { Accept: "application/vnd.pgrst.object+json" }
  );

// useShopFilters' first page with no filters, newest first; every product when no category is given.
export const gridRead = (categoryIds = null) =>
  read(
    {
      select: columns(CARD_COLUMNS),
      ...(categoryIds && { categoryid: `in.(${categoryIds.join(",")})` }),
      order: "added_seq.desc",
      offset: "0",
      limit: String(GRID_PAGE_SIZE),
    },
    { Prefer: "count=exact" }
  );
