import { similarColors } from "../similarColors";

const codes = [
  "Black", "Blue", "Cream", "Green", "Grey", "Lavender", "Light Green Mehendi", "Maroon",
  "Mehendi Green", "Navy Blue", "Off White", "Pink", "Pink Golden", "Red", "Yellow Red",
];

test.each([
  ["Mehandi Green", "Mehendi Green"],
  ["Mehndi Green", "Mehendi Green"],
  ["Mehndi", "Mehendi Green"],
  ["Craem", "Cream"],
  ["Mahroon", "Maroon"],
  ["Levender", "Lavender"],
  ["Yellow-Red", "Yellow Red"],
  ["Yellow and Red", "Yellow Red"],
  ["Green Mehendi Light", "Light Green Mehendi"],
  ["Offwhite", "Off White"],
  ["Navy", "Navy Blue"],
])("%s suggests %s first", (typed, expected) => {
  expect(similarColors(typed, codes)[0]).toBe(expected);
});

test.each(["Copper", "Dark Teal", "Rose Gold", "Cream and Black", "", "  - "])(
  "%p is a new colour: nothing to suggest",
  (typed) => {
    expect(similarColors(typed, codes)).toEqual([]);
  }
);

test.each(["Red Yellow", "Golden Pink"])(
  "%s is not its reverse: the first colour is the main one",
  (typed) => {
    expect(similarColors(typed, codes)).toEqual([]);
  }
);

test("short words must match exactly, so Rod is not Red", () => {
  expect(similarColors("Rod", codes)).toEqual([]);
});

test("at most three suggestions", () => {
  expect(similarColors("Pink", ["Pink Red", "Pink Blue", "Pink Grey", "Pink Green"])).toHaveLength(3);
});
