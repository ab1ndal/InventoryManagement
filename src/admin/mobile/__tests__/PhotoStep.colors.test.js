import { hasIncompleteStock, photoGroupColors, stockEntries } from "../PhotoStep";

test("lists each chosen colour once, only for groups that have photos, in screen order", () => {
  const groups = [
    { id: "a", color: "Pink", photos: [{ id: 1 }] },
    { id: "b", color: null, photos: [{ id: 2 }] },
    { id: "c", color: "Red", photos: [] },
    { id: "d", color: "Green", photos: [{ id: 3 }] },
    { id: "e", color: "Pink", photos: [{ id: 4 }] },
  ];
  expect(photoGroupColors(groups)).toEqual(["Pink", "Green"]);
});

describe("stock from size lines", () => {
  const line = (size, quantity) => ({ id: `${size}-${quantity}`, size, quantity });

  test("one entry per colour and size, in screen order, adding up repeats", () => {
    const groups = [
      { id: "a", color: "Pink", photos: [], sizes: [line("M", "2"), line("L", "1"), line("M", "1")] },
      { id: "b", color: "Red", photos: [], sizes: [line("M", "1")] },
      { id: "c", color: "Pink", photos: [], sizes: [line("L", "3")] },
    ];
    expect(stockEntries(groups)).toEqual([
      { color: "Pink", size: "M", quantity: 3 },
      { color: "Pink", size: "L", quantity: 4 },
      { color: "Red", size: "M", quantity: 1 },
    ]);
    expect(hasIncompleteStock(groups)).toBe(false);
  });

  test("lines on a card with no colour are left out and never block saving", () => {
    const groups = [{ id: "a", color: null, photos: [], sizes: [line("", "0")] }];
    expect(stockEntries(groups)).toEqual([]);
    expect(hasIncompleteStock(groups)).toBe(false);
  });

  test.each([
    ["no size", "", "1"],
    ["zero", "M", "0"],
    ["empty number", "M", ""],
    ["part of a piece", "M", "1.5"],
    ["negative", "M", "-2"],
  ])("a line with %s blocks saving and adds nothing", (_name, size, quantity) => {
    const groups = [{ id: "a", color: "Pink", photos: [], sizes: [line(size, quantity)] }];
    expect(hasIncompleteStock(groups)).toBe(true);
    expect(stockEntries(groups)).toEqual([]);
  });
});
