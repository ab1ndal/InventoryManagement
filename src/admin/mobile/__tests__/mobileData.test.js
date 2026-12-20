import { listNewestProducts, getProductForPhotos, listSizeCodes, listVariantStock } from "../mobileData";
import { fakeSupabase } from "../../lib/testing/fakeSupabase";

const now = new Date(2026, 11, 3);

test("newest codes sort by number, so BC261000 comes before BC26999", async () => {
  const client = fakeSupabase({
    "rpc.get_max_product_suffix": { data: 261001, error: null },
    "products_admin.select": {
      data: [
        { productid: "BC26999", categoryid: "SA", producturl: null, categories: { name: "Saree" } },
        { productid: "BC261001", categoryid: "KU", producturl: "https://drive.google.com/drive/folders/x", categories: { name: "Kurti" } },
        { productid: "BC261000", categoryid: "SA", producturl: null, categories: { name: "Saree" } },
      ],
      error: null,
    },
  });
  const rows = await listNewestProducts(client, { now });
  expect(rows.map((r) => [r.productid, r.category_name])).toEqual([
    ["BC261001", "Kurti"],
    ["BC261000", "Saree"],
    ["BC26999", "Saree"],
  ]);
  const ids = client.calls.find((c) => c.table === "products_admin").filters[0][2];
  expect(ids).toHaveLength(30);
  expect(ids.slice(0, 3)).toEqual(["BC261001", "BC261000", "BC26999"]);
  // Category names come with the items: no separate categories call.
  expect(client.calls.some((c) => c.table === "categories")).toBe(false);
  expect(rows[0]).not.toHaveProperty("categories");
});

test("early in a year, last year's newest codes fill the list", async () => {
  const client = fakeSupabase({
    "rpc.get_max_product_suffix": (call) => ({ data: call.args.p_prefix === "BC26" ? 26002 : 25701, error: null }),
    "products_admin.select": { data: [], error: null },
  });
  await listNewestProducts(client, { now });
  const ids = client.calls.find((c) => c.table === "products_admin").filters[0][2];
  expect(ids.slice(0, 4)).toEqual(["BC26002", "BC26001", "BC25701", "BC25700"]);
  expect(ids).toHaveLength(30);
});

test("getProductForPhotos brings the category name in the same call", async () => {
  const client = fakeSupabase({
    "products_admin.select": { data: { productid: "BC26380", categoryid: "KP", producturl: null, categories: { name: "Kurta Pajama" } }, error: null },
  });
  await expect(getProductForPhotos(client, "BC26380")).resolves.toEqual({
    productid: "BC26380", categoryid: "KP", producturl: null, category_name: "Kurta Pajama",
  });
  expect(client.calls).toHaveLength(1);
});

test("getProductForPhotos returns null for an unknown code", async () => {
  const client = fakeSupabase({ "products_admin.select": { data: null, error: null } });
  await expect(getProductForPhotos(client, "BC1")).resolves.toBeNull();
});

describe("searchProducts", () => {
  const { searchProducts, searchWords } = require("../mobileData");

  test("keeps only letters, digits and hyphens so input cannot break the filter", () => {
    expect(searchWords("  Pink, (Silk) Saree.. ")).toEqual(["pink", "silk", "saree"]);
    expect(searchWords("),productid.eq.x")).toEqual(["productid", "eq", "x"]);
    expect(searchWords("")).toEqual([]);
  });

  beforeEach(() => require("../mobileData").resetSearchLookups());

  test("each word must match code, name, fabric, detail, category or colour; newest first", async () => {
    const client = fakeSupabase({
      "categories.select": { data: [{ categoryid: "SA", name: "Saree" }, { categoryid: "KU", name: "Kurti" }], error: null },
      "products_admin.select": {
        data: [
          { productid: "BC25999", categoryid: "SA", producturl: null, name: "Silk - Saree" },
          { productid: "BC26001", categoryid: "SA", producturl: "u", name: "Silk - Saree" },
        ],
        error: null,
      },
    });
    const rows = await searchProducts(client, "pink saree");
    expect(rows.map((r) => [r.productid, r.category_name])).toEqual([
      ["BC26001", "Saree"],
      ["BC25999", "Saree"],
    ]);
    const { filters } = client.calls.find((c) => c.table === "products_admin");
    const ors = filters.filter((f) => f[0] === "or").map((f) => f[1]);
    expect(ors).toEqual([
      "productid.ilike.*pink*,name.ilike.*pink*,fabric.ilike.*pink*,title_detail.ilike.*pink*,colour0.not.is.null",
      "productid.ilike.*saree*,name.ilike.*saree*,fabric.ilike.*saree*,title_detail.ilike.*saree*,colour1.not.is.null,categoryid.in.(SA)",
    ]);
    expect(filters.filter((f) => f[0] === "ilike")).toEqual([
      ["ilike", "colour0.color", "%pink%"],
      ["ilike", "colour1.color", "%saree%"],
    ]);
    // Variants are never read on their own: that read stops at 1000 rows and loses products.
    expect(client.calls.some((c) => c.table === "productsizecolors")).toBe(false);
    await searchProducts(client, "368");
    expect(client.calls.filter((c) => c.table === "categories")).toHaveLength(1);
  });

  test("blank search asks nothing", async () => {
    const client = fakeSupabase({});
    await expect(searchProducts(client, " ,. ")).resolves.toEqual([]);
    expect(client.calls).toHaveLength(0);
  });
});

test("size codes come in the shop's size order", async () => {
  const client = fakeSupabase({ "sizes.select": { data: [{ code: "S" }, { code: "M" }], error: null } });
  expect(await listSizeCodes(client)).toEqual(["S", "M"]);
  expect(client.calls.find((c) => c.table === "sizes")).toBeTruthy();
});

test("a product's stock lists each colour's sizes in size order", async () => {
  const v = (color, size) => ({ variantid: `${color}-${size}`, color, size, stock: "1.000" });
  const client = fakeSupabase({
    "productsizecolors.select": {
      data: [v("Red", "M|38"), v("Coffee", "L|40"), v("Coffee", "2XL|44"), v("Coffee", "S|36"), v("Red", "S|36"), v("Coffee", "XL|42"), v("Coffee", "M|38")],
      error: null,
    },
  });
  const rows = await listVariantStock(client, "BC26380");
  expect(rows.map((r) => `${r.color} ${r.size}`)).toEqual([
    "Coffee S|36", "Coffee M|38", "Coffee L|40", "Coffee XL|42", "Coffee 2XL|44", "Red S|36", "Red M|38",
  ]);
  expect(rows[0].stock).toBe(1);
});
