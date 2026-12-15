import { photoGroupColors } from "../PhotoStep";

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
