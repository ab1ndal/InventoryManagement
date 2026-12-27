// A supplier document's file is removed only after its record is gone, because a removed file cannot
// come back. A file that could not be removed is reported.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import SupplierTransactionDialog from "../SupplierTransactionDialog";
import SupplierTransactionsTab from "../SupplierTransactionsTab";

let mockFail; // the step that errors
const mockSteps = [];
const mockToasts = [];
const mockBill = {
  transaction_id: 5, supplier_id: 1, type: "bill", amount: 100, transaction_date: "2026-12-01", invoice_number: "A1",
  suppliers: { name: "Test Textiles" }, line_items: [], bills: [{ bill_id: 9, storage_path: "a.pdf" }],
};

jest.mock("sonner", () => ({
  toast: { success: (t) => mockToasts.push(t), error: (t) => mockToasts.push(t) },
}));
jest.mock("../../../lib/activityLog", () => ({ logActivity: () => {} }));
jest.mock("../../../lib/supabaseClient", () => {
  const step = (name) => {
    mockSteps.push(name);
    return { data: null, error: mockFail === name ? { message: "network down" } : null };
  };
  const from = (table) => {
    const rows = { supplier_transactions: [mockBill], supplier_bills: mockBill.bills, suppliers: [{ supplierid: 1, name: "Test Textiles" }] };
    let deleting = false;
    const q = {
      select: () => q, order: () => q, eq: () => q, in: () => q,
      delete: () => { deleting = true; return q; },
      then: (res, rej) => Promise.resolve(deleting ? step(`delete ${table}`) : { data: rows[table] || [], error: null }).then(res, rej),
    };
    return q;
  };
  return { supabase: { from, storage: { from: () => ({ remove: async (paths) => step(`remove ${paths}`) }) } } };
});

beforeEach(() => {
  mockFail = null;
  mockSteps.length = 0;
  mockToasts.length = 0;
  jest.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => window.confirm.mockRestore());

async function deleteWholeBill() {
  render(<SupplierTransactionsTab />);
  await screen.findByRole("cell", { name: "Test Textiles" });
  fireEvent.click(screen.getByRole("button", { name: /^delete/i }));
  await waitFor(() => expect(mockToasts.length).toBeGreaterThan(0));
}
async function deleteOneDocument() {
  render(<SupplierTransactionDialog open onOpenChange={() => {}} supplier={{ supplierid: 1, name: "Test Textiles" }} mode="edit" transaction={mockBill} />);
  fireEvent.click(screen.getByRole("button", { name: /^delete/i }));
  await waitFor(() => expect(mockToasts.length).toBeGreaterThan(0));
}

test("deleting a bill removes its file last", async () => {
  await deleteWholeBill();
  expect(mockSteps).toEqual(["delete supplier_transactions", "delete supplier_bills", "remove a.pdf"]);
  expect(mockToasts).toEqual(["Bill deleted"]);
});

test("a bill that could not be deleted keeps its documents", async () => {
  mockFail = "delete supplier_transactions";
  await deleteWholeBill();
  expect(mockSteps).toEqual(["delete supplier_transactions"]);
  expect(mockToasts).toEqual(["Error deleting transaction"]);
});

test.each(["delete supplier_bills", "remove a.pdf"])("a deleted bill says when its documents stay behind (%s)", async (fail) => {
  mockFail = fail;
  await deleteWholeBill();
  expect(mockSteps[mockSteps.length - 1]).toBe(fail);
  expect(mockToasts).toEqual(["Bill deleted", "Its documents could not be removed from storage"]);
});

test("deleting one document removes its file last", async () => {
  await deleteOneDocument();
  expect(mockSteps).toEqual(["delete supplier_bills", "remove a.pdf"]);
});

test("a document that could not be deleted keeps its file", async () => {
  mockFail = "delete supplier_bills";
  await deleteOneDocument();
  expect(mockSteps).toEqual(["delete supplier_bills"]);
  expect(mockToasts).toEqual(["Error deleting bill document"]);
});

test("a document whose file stays behind says so", async () => {
  mockFail = "remove a.pdf";
  await deleteOneDocument();
  await waitFor(() => expect(mockToasts).toEqual(["Bill document deleted", "Its file could not be removed from storage"]));
});
