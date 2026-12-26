import { fetchLineSizeColors } from "../lineSizeColors";

const client = (tables) => ({
  from: jest.fn((table) => ({ select: () => ({ in: async () => tables[table] }) })),
});
const lines = [
  { variantid: "v1", product_code: "BC25001" },
  { variantid: null, product_code: "BCX1" },
  { variantid: null, product_code: null },
];

test("a stock line reads its variant and a manual line its manual item", async () => {
  const sizeColorOf = await fetchLineSizeColors(
    client({
      productsizecolors: { data: [{ variantid: "v1", size: "L", color: "Red" }], error: null },
      manual_items: { data: [{ manual_item_id: "BCX1", size: "M", color: null }], error: null },
    }),
    lines,
  );
  expect(lines.map(sizeColorOf)).toEqual([
    { size: "L", color: "Red" },
    { size: "M", color: null },
    { size: null, color: null },
  ]);
});

test("a table no line needs is not read", async () => {
  const c = client({});
  await fetchLineSizeColors(c, [{ variantid: null, product_code: null }]);
  expect(c.from).not.toHaveBeenCalled();
});

test("a failed read throws instead of leaving sizes blank", async () => {
  const c = client({
    productsizecolors: { data: null, error: { message: "network" } },
    manual_items: { data: [], error: null },
  });
  await expect(fetchLineSizeColors(c, lines)).rejects.toEqual({ message: "network" });
});
