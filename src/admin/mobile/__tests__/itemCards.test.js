import { buildCards, cardProblem, newExtra, newPhotos, stockChanges } from "../itemCards";

const v = (variantid, color, size, stock) => ({ variantid, color, size, stock });
const drive = (fileId, color) => ({ fileId, color, thumbnail: null });

describe("buildCards", () => {
  test("one card per colour from stock, then Drive, then this screen; no-colour photos apart", () => {
    const extra = { ...newExtra("Green"), photos: [{ id: "p1", file: {} }] };
    const pendingExtra = newExtra();
    const { unsorted, cards, pending } = buildCards({
      variants: [v("a", "Coffee", "S|36", 1), v("b", "Mehendi Green", "S|36", 2)],
      drivePhotos: [drive("x", null), drive("y", "Red"), drive("z", "Coffee")],
      extras: [extra, pendingExtra],
    });
    expect(unsorted.map((p) => p.fileId)).toEqual(["x"]);
    expect(cards.map((c) => [c.color, c.stock.length, c.drive.length, c.photos.length])).toEqual([
      ["Coffee", 1, 1, 0],
      ["Mehendi Green", 1, 0, 0],
      ["Red", 0, 1, 0],
      ["Green", 0, 0, 1],
    ]);
    expect(cards[3].extraId).toBe(extra.id);
    expect(pending).toEqual([pendingExtra]);
  });
});

describe("cardProblem", () => {
  const card = (over) => ({ color: "Red", drive: [], stock: [], photos: [], sizes: [], ...over });

  test("a colour with photos needs a size", () => {
    expect(cardProblem(card({ drive: [drive("y", "Red")] }), {})).toMatch(/at least one size/);
    expect(cardProblem(card({ photos: [{ id: "p" }] }), {})).toMatch(/at least one size/);
    expect(cardProblem(card({ drive: [drive("y", "Red")], stock: [v("a", "Red", "M", 0)] }), {})).toBeNull();
  });

  test.each([
    ["no size", "", "1"],
    ["zero", "M", "0"],
    ["part of a piece", "M", "1.5"],
  ])("a new size with %s is refused", (_name, size, quantity) => {
    expect(cardProblem(card({ sizes: [{ id: "s", size, quantity }] }), {})).toMatch(/at least 1 piece/);
  });

  test("a corrected count may be 0 but not negative or blank", () => {
    const c = card({ stock: [v("a", "Red", "M", 2)] });
    expect(cardProblem(c, { a: "0" })).toBeNull();
    expect(cardProblem(c, { a: "-1" })).toMatch(/0 or more/);
    expect(cardProblem(c, { a: "" })).toMatch(/0 or more/);
    expect(cardProblem(c, { a: "1.5" }, "meter")).toBeNull();
  });
});

test("stock changes: corrections that changed, then new sizes added up per colour and size", () => {
  const red = v("a", "Red", "M", 2);
  const cards = [
    { color: "Red", stock: [red, v("b", "Red", "L", 1)], sizes: [{ size: "XL", quantity: "1" }, { size: "XL", quantity: "2" }] },
    { color: "Blue", stock: [], sizes: [{ size: "", quantity: "1" }] },
  ];
  expect(stockChanges(cards, { a: "1", b: "1" })).toEqual([
    { color: "Red", size: "M", variant: red, from: 2, to: 1 },
    { color: "Red", size: "XL", quantity: 3 },
  ]);
});

test("new photos carry their card's colour", () => {
  const file = {};
  expect(newPhotos([{ color: "Red", photos: [{ id: "p", file }] }])).toEqual([{ id: "p", file, color: "Red" }]);
});
