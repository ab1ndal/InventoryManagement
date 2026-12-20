import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ManualItemForm from "../ManualItemForm";

// CRA's jest config sets resetMocks: true, so state lives in a plain object reset in beforeEach.
const mockDb = { inserts: [], updates: [] };
const mockLists = {
  categories: [{ categoryid: "FAB-COT", name: "Cotton fabric" }, { categoryid: "ACC", name: "Accessory" }],
  sizes: [{ code: "S|36", label: "S / 36" }, { code: "FREE-SIZE", label: "Free Size" }],
  colors: [{ code: "Coffee" }, { code: "Mehendi Green" }],
};

jest.mock("../../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => ({
      select: () => ({
        order: () =>
          Promise.resolve({ data: mockLists[table], error: null }),
      }),
      update: (row) => ({
        eq: () => {
          mockDb.updates.push({ table, row });
          return Promise.resolve({ error: null });
        },
      }),
      insert: (row) => {
        mockDb.inserts.push({ table, row });
        return Promise.resolve({ error: null });
      },
    }),
    rpc: () => Promise.resolve({ data: 26004, error: null }),
  },
}));
jest.mock("../../../../components/hooks/use-toast", () => ({ useToast: () => ({ toast: () => {} }) }));

beforeEach(() => {
  mockDb.inserts = [];
  mockDb.updates = [];
});

async function pick(field, option) {
  fireEvent.click(screen.getByRole("button", { name: field }));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

async function fillAndAdd({ category, qty, size, color }) {
  const onAdd = jest.fn();
  render(<ManualItemForm onAdd={onAdd} />);
  await screen.findByRole("option", { name: "Cotton fabric" });
  fireEvent.change(screen.getByPlaceholderText("Item name"), { target: { value: "Cotton" } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: category } });
  fireEvent.change(screen.getByPlaceholderText("e.g. ZABCD"), { target: { value: "ZEZ" } });
  // Qty is the first number field.
  fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: String(qty) } });
  if (size) await pick("Size", size);
  if (color) await pick("Color", color);
  fireEvent.click(screen.getByRole("button", { name: "Add Item" }));
  await waitFor(() => expect(onAdd).toHaveBeenCalled());
  return onAdd.mock.calls[0][0];
}

// schema/migration_manual_item_stock.sql: the item is made for this line, so it starts with the
// line's quantity and the sale brings it to 0.
test("a new fabric item starts with the metres on its line", async () => {
  const line = await fillAndAdd({ category: "FAB-COT", qty: 3.5 });
  expect(mockDb.inserts).toEqual([
    { table: "manual_items", row: expect.objectContaining({ manual_item_id: "BCX26005", stock: 3.5 }) },
  ]);
  expect(line).toMatchObject({ productid: "BCX26005", quantity: 3.5, unit_type: "meter" });
});

test("a new piece item starts with its line's pieces", async () => {
  await fillAndAdd({ category: "ACC", qty: 2 });
  expect(mockDb.inserts[0].row).toMatchObject({ stock: 2 });
});

test("size and colour are picked from the inventory's lists and saved as their codes", async () => {
  const line = await fillAndAdd({ category: "ACC", qty: 1, size: "S / 36", color: "Mehendi Green" });
  expect(mockDb.inserts[0].row).toMatchObject({ size: "S|36", color: "Mehendi Green" });
  expect(line).toMatchObject({ size: "S|36", color: "Mehendi Green" });
});

test("size and colour can be left out", async () => {
  await fillAndAdd({ category: "ACC", qty: 1 });
  expect(mockDb.inserts[0].row).toMatchObject({ size: null, color: null });
});

test("editing an older item keeps its typed size and colour", async () => {
  const onAdd = jest.fn();
  render(
    <ManualItemForm
      onAdd={onAdd}
      initialVal={{ productid: "BCX26001", product_name: "Belt", categoryid: "ACC", cost_price: 100, mrp: 200, size: "XL", color: "Blue, Black" }}
    />
  );
  await screen.findByRole("option", { name: "Cotton fabric" });
  expect(screen.getByRole("button", { name: "Size" })).toHaveTextContent("XL");
  expect(screen.getByRole("button", { name: "Color" })).toHaveTextContent("Blue, Black");
  fireEvent.click(screen.getByRole("button", { name: "Add Item" }));
  await waitFor(() => expect(onAdd).toHaveBeenCalled());
  expect(mockDb.updates[0].row).toMatchObject({ size: "XL", color: "Blue, Black" });
});

test("fabric by the metre has no size box", async () => {
  render(<ManualItemForm onAdd={() => {}} />);
  await screen.findByRole("option", { name: "Cotton fabric" });
  expect(screen.getByRole("button", { name: "Size" })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "FAB-COT" } });
  expect(screen.queryByRole("button", { name: "Size" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Color" })).toBeInTheDocument();
});

test("a size picked before switching to Meter is not saved", async () => {
  const onAdd = jest.fn();
  render(<ManualItemForm onAdd={onAdd} />);
  await screen.findByRole("option", { name: "Cotton fabric" });
  fireEvent.change(screen.getByPlaceholderText("Item name"), { target: { value: "Kurta Fabric" } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "ACC" } });
  fireEvent.change(screen.getByPlaceholderText("e.g. ZABCD"), { target: { value: "ZEZ" } });
  await pick("Size", "S / 36");
  fireEvent.click(screen.getByRole("button", { name: "Meter" }));
  fireEvent.click(screen.getByRole("button", { name: "Add Item" }));
  await waitFor(() => expect(onAdd).toHaveBeenCalled());
  expect(mockDb.inserts[0].row).toMatchObject({ size: null });
  expect(onAdd.mock.calls[0][0]).toMatchObject({ size: null, unit_type: "meter" });
});
