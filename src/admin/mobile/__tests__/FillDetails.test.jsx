import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import FillDetails from "../FillDetails";
import { getProductForEdit } from "../mobileData";
import { saveProductEdit } from "../../lib/productEdit";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../mobileData");
jest.mock("../../lib/productEdit");

// Plain function: CRA resetMocks wipes jest.fn implementations between tests.
let mockEdit = null;
// The form itself is the desktop one, tested on its own; this stub hands an edit to onSave
// and, like the real dialog, stays open when the save rejects.
jest.mock("../../components/ProductEditDialog", () => (props) =>
  props.open ? (
    <div role="dialog">
      <p>{props.product.productid} superadmin={String(props.isSuperAdmin)}</p>
      <p>prefill={(props.prefillColors ?? []).join(",")}</p>
      <button
        onClick={() => {
          const [updated, deleted] = mockEdit(props);
          props.onSave(updated, deleted).then(props.onClose, () => {});
        }}
      >
        save
      </button>
    </div>
  ) : null,
);

const product = { productid: "BC26001", name: "Silk - Saree", categoryid: "SA", retailprice: 0 };
const variants = [{ variantid: "v1", productid: "BC26001", size: "FREE", color: "RED", stock: 2 }];
const categories = [{ categoryid: "SA", name: "Saree" }];

beforeEach(() => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  getProductForEdit.mockResolvedValue({ product, variants, categories, isSuperAdmin: false });
  mockEdit = ({ product: p, variants: vs }) => [
    { ...p, retailprice: 4500, variants: vs.map((v) => ({ ...v, stock: 5 })) },
    [],
  ];
});

test("opens the product form with the stored product and saves through the shared save", async () => {
  saveProductEdit.mockResolvedValue({});
  render(<FillDetails productId="BC26001" />);
  fireEvent.click(screen.getByRole("button", { name: "Fill details (price, sizes, stock)" }));

  expect(await screen.findByRole("dialog")).toHaveTextContent("BC26001 superadmin=false");
  fireEvent.click(screen.getByRole("button", { name: "save" }));

  expect(await screen.findByRole("status")).toHaveTextContent("Details saved for BC26001.");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(saveProductEdit).toHaveBeenCalledTimes(1);
  const [, args] = saveProductEdit.mock.calls[0];
  expect(args.updatedProduct.retailprice).toBe(4500);
  expect(args.oldProduct).toBe(product);
  expect(args.loadedVariants).toEqual(variants);
  expect(args.categories).toBe(categories);
});

test("a failed save keeps the form open, and the retry diffs against stock already applied", async () => {
  saveProductEdit.mockImplementationOnce(async (_client, { onStockApplied }) => {
    onStockApplied("v1", 3);
    throw new Error("network down");
  });
  saveProductEdit.mockResolvedValueOnce({});
  render(<FillDetails productId="BC26001" />);
  fireEvent.click(screen.getByRole("button", { name: "Fill details (price, sizes, stock)" }));
  fireEvent.click(await screen.findByRole("button", { name: "save" }));

  await waitFor(() => expect(saveProductEdit).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "save" }));
  await screen.findByRole("status");
  expect(saveProductEdit.mock.calls[1][1].loadedVariants).toEqual([{ ...variants[0], stock: 5 }]);
});

test("a load failure says so and opens nothing", async () => {
  getProductForEdit.mockRejectedValue(new Error("offline"));
  render(<FillDetails productId="BC26001" />);
  fireEvent.click(screen.getByRole("button", { name: "Fill details (price, sizes, stock)" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load BC26001");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("passes the photographed colours on to the form", async () => {
  render(<FillDetails productId="BC26001" prefillColors={["Green", "Pink"]} />);
  fireEvent.click(screen.getByRole("button", { name: "Fill details (price, sizes, stock)" }));
  expect(await screen.findByRole("dialog")).toHaveTextContent("prefill=Green,Pink");
});
