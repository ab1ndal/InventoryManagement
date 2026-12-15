import { render, screen, fireEvent } from "@testing-library/react";
import SupplierTransactionsTab from "../SupplierTransactionsTab";

const mockSuppliers = [
  { supplierid: 1, name: "Asha Textiles" },
  { supplierid: 2, name: "Bina Fabrics" },
];
const mockTransactions = [
  { transaction_id: 10, supplier_id: 1, type: "bill", amount: 100, transaction_date: "2026-12-01", suppliers: { name: "Asha Textiles" } },
  { transaction_id: 11, supplier_id: 2, type: "payment", amount: 50, transaction_date: "2026-12-02", suppliers: { name: "Bina Fabrics" } },
];

const mockChain = (table) => {
  const chain = {
    select: () => chain,
    order: () => chain,
    then: (resolve) =>
      resolve({ data: table === "suppliers" ? mockSuppliers : mockTransactions, error: null }),
  };
  return chain;
};

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: { from: (t) => mockChain(t) },
}));
jest.mock("../../../lib/activityLog", () => ({ logActivity: () => {} }));
jest.mock("sonner", () => ({ toast: { success: () => {}, error: () => {} } }));

const rowCount = () => screen.getAllByRole("row").length - 1;

test("Clear filters resets a changed filter and is disabled when nothing is filtered", async () => {
  render(<SupplierTransactionsTab />);
  expect(await screen.findByRole("cell", { name: "Bina Fabrics" })).toBeInTheDocument();
  expect(rowCount()).toBe(2);
  const clear = screen.getByRole("button", { name: /clear filters/i });
  expect(clear).toBeDisabled();

  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "bill" } });
  expect(rowCount()).toBe(1);
  expect(screen.getByText("1 filter on")).toBeInTheDocument();
  expect(clear).toBeEnabled();

  fireEvent.click(clear);
  expect(screen.getByLabelText("Type")).toHaveValue("");
  expect(rowCount()).toBe(2);
  expect(clear).toBeDisabled();
});
