import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ProductEditDialog from "../ProductEditDialog";

// Browsers have crypto.randomUUID (used for new variant rows); this jsdom does not.
if (!global.crypto) global.crypto = require("crypto").webcrypto;

const chain = () => {
  const c = {
    select: () => c,
    order: () => c,
    eq: () => c,
    then: (resolve) => resolve({ data: [], error: null }),
  };
  return c;
};
jest.mock("../../../lib/supabaseClient", () => ({
  supabase: { from: () => chain() },
}));

const product = {
  productid: "BC26001",
  name: "Silk - Saree",
  categoryid: "SA",
  fabric: "SILK",
  purchaseprice: 1000,
  retailprice: 2000,
  description: "",
  producturl: "",
  unit_type: "piece",
};
const categories = [{ categoryid: "SA", name: "Saree" }];
const variants = [{ variantid: "v1", size: "FREE-SIZE", color: "Red", stock: 2 }];

function renderDialog(onSave, prefillColors) {
  render(
    <ProductEditDialog
      open
      onClose={() => {}}
      product={product}
      variants={variants}
      categories={categories}
      onSave={onSave}
      prefillColors={prefillColors}
    />
  );
}

const save = () => fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

test("each photographed colour without a variant starts as a new row with stock 1", async () => {
  const onSave = jest.fn().mockResolvedValue();
  renderDialog(onSave, ["Red", "Green", "Green", ""]);
  save();
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  const [updated, deleted] = onSave.mock.calls[0];
  const rows = updated.variants.map(({ size, color, stock }) => ({ size, color, stock }));
  // Red already has a variant; Green is added once; the blank colour is skipped.
  expect(rows).toEqual([
    { size: "FREE-SIZE", color: "Red", stock: 2 },
    { size: "FREE-SIZE", color: "Green", stock: 1 },
  ]);
  expect(updated.variants[0].variantid).toBe("v1");
  expect(deleted).toEqual([]);
});

test("removing a prefilled row deletes nothing that was stored", async () => {
  const onSave = jest.fn().mockResolvedValue();
  renderDialog(onSave, ["Green"]);
  fireEvent.click(screen.getAllByRole("button", { name: "Delete variant" })[1]);
  save();
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  const [updated, deleted] = onSave.mock.calls[0];
  expect(updated.variants.map((v) => v.variantid)).toEqual(["v1"]);
  expect(deleted).toEqual([]);
});
