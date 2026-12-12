import {
  productItem,
  cartLineItem,
  orderLineItem,
  viewItemPayload,
  itemListPayload,
  selectItemPayload,
  addToCartPayload,
  cartPayload,
  searchPayload,
  unreportedListItems,
  variantLabel,
} from "../lib/ecommerceEvents";

const PRODUCT = {
  productid: "BC25001",
  public_id: 42,
  name: "Red Silk Saree",
  retailprice: "2499",
  categories: { name: "Saree" },
  productsizecolors: [{ stock: 1 }],
};

const LINE = {
  variant_id: "v1",
  product_id: "BC25001",
  quantity: 2,
  name: "Red Silk Saree",
  category: "Saree",
  size: "FREE",
  color: "Red",
  price: 2499,
  image_url: "https://x/y.webp",
  stock: 3,
};

describe("productItem", () => {
  it("maps a product row to a GA4 item with numeric price", () => {
    expect(productItem(PRODUCT)).toEqual({
      item_id: "BC25001",
      item_name: "Red Silk Saree",
      item_category: "Saree",
      price: 2499,
    });
  });

  it("leaves out unknown category and price instead of sending empty keys", () => {
    expect(productItem({ productid: "BC25002", name: "Kurta", retailprice: null })).toEqual({
      item_id: "BC25002",
      item_name: "Kurta",
    });
  });
});

describe("cart and order lines", () => {
  it("carries size and colour as item_variant, and the given quantity", () => {
    expect(cartLineItem(LINE, 1)).toEqual({
      item_id: "BC25001",
      item_name: "Red Silk Saree",
      item_category: "Saree",
      item_variant: "FREE / Red",
      price: 2499,
      quantity: 1,
    });
    expect(cartLineItem(LINE).quantity).toBe(2);
  });

  it("variantLabel skips a missing part", () => {
    expect(variantLabel("M", "")).toBe("M");
    expect(variantLabel(null, "Blue")).toBe("Blue");
    expect(variantLabel(null, null)).toBe("");
  });

  it("orderLineItem has code, name, variant and quantity", () => {
    expect(orderLineItem({ productId: "BC25001", name: "Red Silk Saree", size: "FREE", color: "Red", qty: 1, status: "ordered" })).toEqual({
      item_id: "BC25001",
      item_name: "Red Silk Saree",
      item_variant: "FREE / Red",
      quantity: 1,
    });
  });
});

describe("event payloads", () => {
  it("view_item has INR value of the product price", () => {
    expect(viewItemPayload(PRODUCT)).toEqual({
      currency: "INR",
      value: 2499,
      items: [productItem(PRODUCT)],
    });
  });

  it("view_item_list numbers items from the start index and tags the list", () => {
    const p2 = { ...PRODUCT, productid: "BC25002" };
    const payload = itemListPayload({ id: "shop", name: "Shop" }, [PRODUCT, p2], 24);
    expect(payload.item_list_id).toBe("shop");
    expect(payload.item_list_name).toBe("Shop");
    expect(payload.items.map((i) => [i.item_id, i.index, i.item_list_id])).toEqual([
      ["BC25001", 24, "shop"],
      ["BC25002", 25, "shop"],
    ]);
  });

  it("select_item is a one-item list at the card's position", () => {
    const payload = selectItemPayload({ id: "home_sarees", name: "Sarees" }, PRODUCT, 3);
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]).toMatchObject({ item_id: "BC25001", index: 3, item_list_name: "Sarees" });
    expect(payload).not.toHaveProperty("search_term");
  });

  it("select_item from a search list carries the search term", () => {
    const payload = selectItemPayload({ id: "search_results", name: "Search results", searchTerm: "silk" }, PRODUCT, 0);
    expect(payload.search_term).toBe("silk");
  });

  it("add_to_cart values only the units added", () => {
    expect(addToCartPayload(LINE, 1)).toEqual({
      currency: "INR",
      value: 2499,
      items: [cartLineItem(LINE, 1)],
    });
  });

  it("cart payload sums lines and lets the caller set value and extra keys", () => {
    const other = { ...LINE, variant_id: "v2", product_id: "BC25003", price: 1000, quantity: 1 };
    expect(cartPayload([LINE, other]).value).toBe(5998);
    expect(cartPayload([LINE], { value: 2000, shipping_tier: "pickup" })).toMatchObject({
      value: 2000,
      shipping_tier: "pickup",
      currency: "INR",
    });
  });

  it("never puts shopper details in cart payloads", () => {
    const json = JSON.stringify(cartPayload([{ ...LINE, email: "a@b.c", phone: "9810000000" }]));
    expect(json).not.toMatch(/a@b\.c|9810000000|image_url|stock/);
  });
});

describe("searchPayload", () => {
  it("sends the trimmed term", () => {
    expect(searchPayload("  silk saree ")).toEqual({ search_term: "silk saree" });
    expect(searchPayload("BC25001")).toEqual({ search_term: "BC25001" });
  });

  it("sends nothing for empty terms, phone numbers or emails", () => {
    expect(searchPayload("")).toBeNull();
    expect(searchPayload(undefined)).toBeNull();
    expect(searchPayload("9810012345")).toBeNull();
    expect(searchPayload("98100 12345")).toBeNull();
    expect(searchPayload("me@example.com")).toBeNull();
  });
});

describe("unreportedListItems", () => {
  const p = (id) => ({ productid: id });

  it("reports a whole new list", () => {
    const out = unreportedListItems([], [p("A"), p("B")]);
    expect(out.products.map((x) => x.productid)).toEqual(["A", "B"]);
    expect(out.startIndex).toBe(0);
    expect(out.ids).toEqual(["A", "B"]);
  });

  it("reports only the appended page of a growing list", () => {
    const out = unreportedListItems(["A", "B"], [p("A"), p("B"), p("C")]);
    expect(out.products.map((x) => x.productid)).toEqual(["C"]);
    expect(out.startIndex).toBe(2);
  });

  it("reports nothing for the same list again", () => {
    expect(unreportedListItems(["A", "B"], [p("A"), p("B")]).products).toEqual([]);
  });

  it("treats a reordered or replaced list as new", () => {
    const out = unreportedListItems(["A", "B"], [p("B"), p("A")]);
    expect(out.startIndex).toBe(0);
    expect(out.products).toHaveLength(2);
  });
});
