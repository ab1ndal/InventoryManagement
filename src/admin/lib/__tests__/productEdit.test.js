import { saveProductEdit } from "../productEdit";
import { fakeSupabase } from "../testing/fakeSupabase";

const oldProduct = { productid: "BC26380", name: "Kurta Pajama", categoryid: "KP", retailprice: 1395, producturl: null, description: null };
const loadedVariants = [
  { variantid: "s", size: "S|36", color: "Mehendi Green", stock: 2 },
  { variantid: "c", size: "S|36", color: "Coffee", stock: 1 },
];
const photos = [
  { fileId: "g1", color: "Mehendi Green" },
  { fileId: "c1", color: "Coffee" },
];

function setup(invoke = async ({ action }) => ({ data: action === "list" ? { photos } : {}, error: null })) {
  const bodies = [];
  const client = {
    ...fakeSupabase({}),
    functions: { invoke: (_fn, { body }) => { bodies.push(body); return invoke(body); } },
  };
  const save = (product, variants) =>
    saveProductEdit(client, { updatedProduct: { ...oldProduct, ...product, variants }, oldProduct, loadedVariants });
  const writes = (table, op) => client.calls.filter((c) => c.table === table && c.op === op).map((c) => c.row);
  return { save, writes, bodies };
}

test("writes only the fields that changed, so an old form cannot clear the phone's Drive link", async () => {
  const t = setup();
  await t.save({ retailprice: 1495, producturl: "" }, loadedVariants);
  expect(t.writes("products", "update")).toEqual([{ retailprice: 1495 }]);
  expect(t.writes("productsizecolors", "upsert")).toEqual([]);
  expect(t.bodies).toEqual([]);
});

test("nothing changed on the product: it is not written", async () => {
  const t = setup();
  await t.save({}, loadedVariants);
  expect(t.writes("products", "update")).toEqual([]);
});

test("renaming a colour moves its Drive photos, and only those", async () => {
  const t = setup();
  const renamed = [{ ...loadedVariants[0], color: "Olive" }, loadedVariants[1]];
  const { photoError } = await t.save({}, renamed);
  expect(photoError).toBeNull();
  expect(t.writes("productsizecolors", "upsert")).toEqual([
    [{ variantid: "s", productid: "BC26380", size: "S|36", color: "Olive" }],
  ]);
  expect(t.bodies).toEqual([
    { productId: "BC26380", action: "list" },
    { productId: "BC26380", action: "move", fileId: "g1", color: "Olive" },
  ]);
});

test("a colour the product still has keeps its photos", async () => {
  const t = setup();
  const extra = { variantid: "n", size: "M|38", color: "Mehendi Green", stock: 1 };
  await t.save({}, [{ ...loadedVariants[0], color: "Olive" }, loadedVariants[1], extra]);
  expect(t.bodies).toEqual([]);
});

test("the save stands when the photos cannot move, and says what to do", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  const t = setup(async () => ({ data: null, error: new Error("offline") }));
  const { photoError } = await t.save({}, [{ ...loadedVariants[0], color: "Olive" }, loadedVariants[1]]);
  expect(photoError).toMatch(/still filed under Mehendi Green/);
});
