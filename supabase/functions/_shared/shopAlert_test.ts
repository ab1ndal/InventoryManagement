import { assert, assertEquals } from "@std/assert";
import { cleanParam, formatSize, pickPhoto, templateParams, tileLabels, type AlertItem, type ProductImage } from "./shopAlert.ts";

const BASE = "https://x.supabase.co/storage/v1/object/public/mockups/";
const img = (productid: string, productcolor: string | null, displayorder: number | null, file: string): ProductImage => ({
  productid,
  productcolor,
  displayorder,
  imageurl: BASE + file,
});
const item = (o: Partial<AlertItem> = {}): AlertItem => ({
  productId: "BC26191",
  productName: "Malai Silk 3 Piece Jodhpuri Suit with Geometric Self Weave and Jewelled Buttons",
  color: "Cream",
  size: "XL|42",
  qty: 1,
  unavailableQty: 0,
  ...o,
});

Deno.test("pickPhoto: exact colour, swapped to _600", () => {
  const r = pickPhoto(item(), [img("BC26191", "Off White", 0, "BC26191/ow_0_a.webp"), img("BC26191", "Cream", 0, "BC26191/cream_0_b.webp")]);
  assertEquals(r, { url: BASE + "BC26191/cream_0_b_600.webp", otherColour: null });
});

Deno.test("pickPhoto: colour match ignores case and whitespace", () => {
  const r = pickPhoto(item({ color: " cream " }), [img("BC26191", "Cream", 0, "BC26191/c_0_a.webp")]);
  assertEquals(r.otherColour, null);
  assert(r.url!.endsWith("c_0_a_600.webp"));
});

Deno.test("pickPhoto: lowest displayorder wins", () => {
  const r = pickPhoto(item(), [img("BC26191", "Cream", 2, "BC26191/c_2.webp"), img("BC26191", "Cream", 1, "BC26191/c_1.webp")]);
  assert(r.url!.endsWith("c_1_600.webp"));
});

Deno.test("pickPhoto: fallback to first image of another colour", () => {
  const r = pickPhoto(item(), [img("BC26191", "Off White", 1, "BC26191/ow_1.webp"), img("BC26191", "Off White", 0, "BC26191/ow_0.webp"), img("BC25379", "Cream", 0, "BC25379/x.webp")]);
  assertEquals(r, { url: BASE + "BC26191/ow_0_600.webp", otherColour: "Off White" });
});

Deno.test("pickPhoto: no images", () => {
  assertEquals(pickPhoto(item(), []), { url: null, otherColour: null });
  assertEquals(pickPhoto(item(), [img("BC25379", "Cream", 0, "a.webp")]), { url: null, otherColour: null });
});

Deno.test("pickPhoto: only mockups webp gets _600", () => {
  assertEquals(pickPhoto(item({ productId: "BC1", color: "Black" }), [img("BC1", "Black", 0, "BC1/black_0_x.webp")]).url, BASE + "BC1/black_0_x_600.webp");
  const jpg = img("BC1", "Black", 0, "BC1/a.jpg");
  assertEquals(pickPhoto(item({ productId: "BC1", color: "Black" }), [jpg]).url, jpg.imageurl);
});

Deno.test("pickPhoto: photo outside the public mockups bucket → label-only tile, no other-colour note", () => {
  const bad = [
    "https://drive.google.com/a.webp",
    "http://x.supabase.co/storage/v1/object/public/mockups/a.webp",
    "https://x.supabase.co/storage/v1/object/public/other/a.webp",
    "https://evil.com#.supabase.co/storage/v1/object/public/mockups/a.webp",
    "https://evil.com@x.supabase.co/storage/v1/object/public/mockups/a.webp",
    "https://x.supabase.co:8443/storage/v1/object/public/mockups/a.webp",
    "https://x.supabase.co/storage/v1/object/public/mockups/../other/a.webp",
    "not a url",
  ];
  for (const imageurl of bad) {
    const i = { productid: "BC1", productcolor: "Black", displayorder: 0, imageurl };
    assertEquals(pickPhoto(item({ productId: "BC1", color: "Black" }), [i]), { url: null, otherColour: null }, imageurl);
  }
});

Deno.test("pickPhoto: a valid photo of another colour beats an unusable exact-colour one", () => {
  const r = pickPhoto(item(), [
    { productid: "BC26191", productcolor: "Cream", displayorder: 0, imageurl: "https://drive.google.com/c.webp" },
    img("BC26191", "Off White", 1, "BC26191/ow.webp"),
  ]);
  assertEquals(r, { url: BASE + "BC26191/ow_600.webp", otherColour: "Off White" });
});

Deno.test("formatSize", () => {
  assertEquals(formatSize("XL|42"), "XL (42)");
  assertEquals(formatSize("Free"), "Free");
  assertEquals(formatSize(null), "");
});

Deno.test("tileLabels: line1 and line2", () => {
  const l = tileLabels(1, item(), "Off White");
  assertEquals(l.line1, "1) BC26191  Cream  XL (42)  x1");
  // The other-colour note comes first so it survives any cut at the tile edge.
  assertEquals(l.line2, "Photo is Off White · Malai Silk 3 Piece Jodhpuri Suit");
  assertEquals(tileLabels(1, item(), null).line2, "Malai Silk 3 Piece Jodhpuri Suit");
});

Deno.test("tileLabels: out-of-stock units marked first in line2", () => {
  assertEquals(
    tileLabels(1, item({ unavailableQty: 1 }), "Off White").line2,
    "OUT OF STOCK · Photo is Off White · Malai Silk 3 Piece Jodhpuri…",
  );
  assertEquals(
    tileLabels(1, item({ qty: 3, unavailableQty: 2 }), null).line2,
    "2 of 3 OUT OF STOCK · Malai Silk 3 Piece Jodhpuri Suit",
  );
  assert(tileLabels(1, item({ unavailableQty: 1 }), null).line1.endsWith("x1"));
});

Deno.test("tileLabels: a long line2 keeps its notes and cuts the name", () => {
  const l = tileLabels(1, item({ unavailableQty: 1, productName: "Very Long Product Name ".repeat(4) }), "Bright Turquoise Blue");
  assert(l.line2.startsWith("OUT OF STOCK · Photo is Bright Turquoise Blue · Very"));
  assert([...l.line2].length <= 64);
  assert(l.line2.endsWith("…"));
});

Deno.test("tileLabels: caps lengths, no double spaces for empty fields", () => {
  const l = tileLabels(12, item({ color: "Very Long Colour Name Here Again", size: "XXL|46", qty: 10 }), "Off White");
  assert(l.line1.includes("x10"));
  assert(l.line1.includes("BC26191"));
  assert(l.line1.includes("XXL (46)"));
  assert(l.line1.includes("…"));
  assert([...l.line1].length <= 44);
  assertEquals(tileLabels(12, item({ color: "Mustard Yellow", size: "XXL|46" }), null).line1, "12) BC26191  Mustard Yellow  XXL (46)  x1");
  assert([...l.line2].length <= 64);
  assertEquals(tileLabels(2, item({ color: null, size: null }), null).line1, "2) BC26191  x1");
  const long = tileLabels(1, item({ productName: "Averyveryverylongwordwithoutanyspaces ".repeat(3) }), null);
  assert([...long.line2].length <= 45);
});

Deno.test("tileLabels: when size must go, keep the letter size and drop only the bust", () => {
  const l = tileLabels(12, item({ productId: "BC26191-A-VERY-LONG-CODE-X", color: "Mustard Yellow", size: "XXL|46", qty: 10 }), null).line1;
  assertEquals(l, "12) BC26191-A-VERY-LONG-CODE-X  XXL  x10");
  const n = tileLabels(12, item({ productId: "BC26191-A-VERY-VERY-LONG-CODE-XYZ", color: "Red", size: "Free Size Fits All|44", qty: 10 }), null).line1;
  assertEquals(n, "12) BC26191-A-VERY-VERY-LONG-CODE-XYZ  x10");
});

Deno.test("templateParams: normal", () => {
  assertEquals(
    templateParams({
      orderRef: "WEB-000013",
      gatewayAmount: 5195,
      remitText: "1 working day",
      items: [item(), item({ productId: "BC25379", color: "Black", size: "L|40" })],
    }),
    ["WEB-000013", "5,195", "1 working day", "2", "BC26191 Cream XL (42) x1; BC25379 Black L (40) x1"],
  );
});

Deno.test("templateParams: zero gateway says no remittance whatever the remit text", () => {
  const p = templateParams({ orderRef: "WEB-000013", gatewayAmount: 0, remitText: "1 working day", items: [item()] });
  assertEquals(p[1], "0");
  assertEquals(p[2], "no remittance (paid by store credit)");
});

Deno.test("templateParams: out-of-stock units marked in the item line", () => {
  const p = templateParams({
    orderRef: "W",
    gatewayAmount: 1,
    remitText: "r",
    items: [item({ unavailableQty: 1 }), item({ productId: "BC2", qty: 3, unavailableQty: 2 }), item({ productId: "BC3" })],
  });
  assertEquals(p[4], "BC26191 Cream XL (42) x1 (out of stock); BC2 Cream XL (42) x3 (2 out of stock); BC3 Cream XL (42) x1");
});

Deno.test("templateParams: 13 items, +N more", () => {
  const items = Array.from({ length: 13 }, (_, i) => item({ productId: `BC${i}` }));
  const p = templateParams({ orderRef: "W", gatewayAmount: 1, remitText: "r", items });
  assertEquals(p[3], "13");
  assert(p[4].endsWith("; +1 more items, see Admin"));
  assertEquals(p[4].split("; ").length, 13);
});

Deno.test("templateParams: long item line cut to 900 with …", () => {
  const items = Array.from({ length: 12 }, (_, i) => item({ color: "C", size: "L|40", productId: "B".repeat(80) + i }));
  const p = templateParams({ orderRef: "W", gatewayAmount: 1, remitText: "r", items });
  assert([...p[4]].length <= 900);
  assert(p[4].endsWith("…"));
});

Deno.test("templateParams: empty colour/size no double spaces", () => {
  const p = templateParams({ orderRef: "W", gatewayAmount: 1, remitText: "r", items: [item({ color: null, size: null })] });
  assertEquals(p[4], "BC26191 x1");
});

Deno.test("cleanParam", () => {
  assertEquals(cleanParam("a\nb\t c     d"), "a b c d");
  assertEquals(cleanParam("  x  "), "x");
});

Deno.test("templateParams: suffix survives the 900 cut; colour capped at 20", () => {
  const items = Array.from({ length: 13 }, (_, i) => item({ productId: `BC${i}`, color: "C".repeat(100) }));
  const p = templateParams({ orderRef: "W", gatewayAmount: 1, remitText: "r", items });
  assert([...p[4]].length <= 900);
  assert(p[4].endsWith("; +1 more items, see Admin"));
  assert(!p[4].includes("C".repeat(21)));
});

Deno.test("templateParams: paise shown only when present", () => {
  const f = (n: number) => templateParams({ orderRef: "W", gatewayAmount: n, remitText: "r", items: [item()] })[1];
  assertEquals(f(1499.5), "1,499.50");
  assertEquals(f(5195), "5,195");
});

Deno.test("pickPhoto: colour match collapses inner whitespace; null displayorder last", () => {
  const r = pickPhoto(item({ color: "Off  White" }), [img("BC26191", "off white", null, "a_n.webp"), img("BC26191", "Off White", 3, "a_3.webp")]);
  assert(r.url!.endsWith("a_3_600.webp"));
  assertEquals(r.otherColour, null);
  const n = pickPhoto(item(), [img("BC26191", "X", null, "n.webp"), img("BC26191", "Y", null, "m.webp")]);
  assert(n.url !== null);
});
