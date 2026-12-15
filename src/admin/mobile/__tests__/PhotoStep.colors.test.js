import { groupsFromDrivePhotos, hasIncompleteStock, photoGroupColors, stockEntries, untouchedGroups } from "../PhotoStep";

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

describe("cards from Drive", () => {
  test("one card per colour, no-colour photos first, each holding its photos", () => {
    const groups = groupsFromDrivePhotos([
      { fileId: "r1", color: "Red", thumbnail: "t1" },
      { fileId: "p", color: null, thumbnail: null },
      { fileId: "g1", color: "Green", thumbnail: "t2" },
      { fileId: "r2", color: "Red", thumbnail: "t3" },
    ]);
    expect(groups.map((g) => [g.color, g.existing.map((e) => e.fileId), g.photos.length, g.sizes.length])).toEqual([
      [null, ["p"], 0, 0],
      ["Red", ["r1", "r2"], 0, 0],
      ["Green", ["g1"], 0, 0],
    ]);
    expect(new Set(groups.map((g) => g.id)).size).toBe(3);
  });

  test("no Drive photos gives one empty card", () => {
    const groups = groupsFromDrivePhotos([]);
    expect(groups).toHaveLength(1);
    expect(untouchedGroups(groups)).toBe(true);
  });

  test("a colour with only Drive photos counts as photographed", () => {
    const groups = groupsFromDrivePhotos([{ fileId: "r1", color: "Red", thumbnail: null }]);
    expect(photoGroupColors(groups)).toEqual(["Red"]);
    expect(untouchedGroups(groups)).toBe(false);
  });
});
