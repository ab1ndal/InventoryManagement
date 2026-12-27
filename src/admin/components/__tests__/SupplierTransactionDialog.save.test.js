// Saving a supplier bill keeps product links, never leaves a bill without lines, and never invites a
// second copy of a bill that is already recorded.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import SupplierTransactionDialog from "../SupplierTransactionDialog";
import SupplierLedgerDialog from "../SupplierLedgerDialog";

let mockDb;
let mockFail; // "table:op" that errors
const mockUploads = [];
const mockToasts = [];

jest.mock("sonner", () => ({
  toast: { success: (t) => mockToasts.push(t), error: (t) => mockToasts.push(t) },
}));
jest.mock("../../../lib/activityLog", () => ({ logActivity: () => {} }));
jest.mock("../../../lib/supabaseClient", () => {
  const from = (table) => {
    let op = "select";
    let rows = [];
    const tests = [];
    const run = () => {
      if (mockFail === `${table}:${op}`) return { data: null, error: { message: "network down" } };
      const all = mockDb[table] || (mockDb[table] = []);
      const hit = (row) => tests.every((t) => t(row));
      if (op === "insert") {
        const key = { supplier_transactions: "transaction_id", supplier_bill_line_items: "line_item_id" }[table] || "bill_id";
        const made = rows.map((row, i) => ({ ...row, [key]: 100 + all.length + i }));
        all.push(...made);
        return { data: made, error: null };
      }
      if (op === "delete") mockDb[table] = all.filter((row) => !hit(row));
      return { data: all.filter(hit), error: null };
    };
    const q = {
      select: () => q,
      order: () => q,
      insert: (r) => { op = "insert"; rows = [].concat(r); return q; },
      update: () => { op = "update"; return q; },
      delete: () => { op = "delete"; return q; },
      eq: (c, v) => { tests.push((row) => row[c] === v); return q; },
      not: (c, _in, list) => { const ids = list.slice(1, -1).split(",").map(Number); tests.push((row) => !ids.includes(row[c])); return q; },
      single: async () => { const { data, error } = run(); return { data: data?.[0] ?? null, error }; },
      then: (res, rej) => Promise.resolve(run()).then(res, rej),
    };
    return q;
  };
  return {
    supabase: {
      from,
      storage: { from: () => ({ upload: async (path) => { mockUploads.push(path); return { error: mockFail === "upload" ? { message: "too big" } : null }; } }) },
    },
  };
});

const supplier = { supplierid: 1, name: "Test Textiles" };
const line = { line_item_id: 7, transaction_id: 5, description: "Silk", qty: 2, unit: "Pcs", unit_price: 50, amount: 100, product_id: "BC25001" };
const bill = { transaction_id: 5, supplier_id: 1, type: "bill", amount: 100, transaction_date: "2026-12-01", invoice_number: "A1", taxable_amount: 100, gross_amount: 100, line_items: [line], bills: [] };

beforeEach(() => {
  mockDb = { supplier_transactions: [{ transaction_id: 5, type: "bill" }], supplier_bill_line_items: [{ ...line }], supplier_bills: [] };
  mockFail = null;
  mockUploads.length = 0;
  mockToasts.length = 0;
});

const lines = () => mockDb.supplier_bill_line_items;
function edit() {
  const onSuccess = jest.fn();
  render(<SupplierTransactionDialog open onOpenChange={() => {}} supplier={supplier} mode="edit" transaction={bill} onSuccess={onSuccess} />);
  return onSuccess;
}
const save = () => fireEvent.click(screen.getByRole("button", { name: /^(Save Changes|Record Bill)$/ }));
const attach = (name) =>
  // eslint-disable-next-line testing-library/no-node-access -- the file input has no label to find it by
  fireEvent.change(document.querySelector("input[type=file]"), { target: { files: [new File(["x"], name)] } });

test("editing a bill keeps the products linked to its lines", async () => {
  const onSuccess = edit();
  save();
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(lines()).toHaveLength(1);
  expect(lines()[0]).toMatchObject({ description: "Silk", product_id: "BC25001" });
});

test("an edit whose lines fail to save keeps the old lines", async () => {
  mockFail = "supplier_bill_line_items:insert";
  const onSuccess = edit();
  save();
  await waitFor(() => expect(mockToasts).toEqual(["Error updating transaction"]));
  expect(lines()).toEqual([line]);
  expect(onSuccess).not.toHaveBeenCalled();
});

test("saving again after the old lines could not be removed leaves one set", async () => {
  mockFail = "supplier_bill_line_items:delete";
  const onSuccess = edit();
  save();
  await waitFor(() => expect(mockToasts).toEqual(["Error updating transaction"]));
  mockFail = null;
  save();
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(lines()).toHaveLength(1);
});

test("a document that fails to upload is named, and the saved bill closes instead of inviting a second save", async () => {
  mockFail = "upload";
  const onSuccess = edit();
  attach("scan.pdf");
  save();
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(mockToasts).toEqual(["Transaction updated", "Saved, but not every document was attached"]);
});

test("a second document for the same invoice does not replace the first", async () => {
  const now = jest.spyOn(Date, "now");
  for (const at of [1000, 2000]) {
    now.mockReturnValue(at);
    const onSuccess = jest.fn();
    const { unmount } = render(<SupplierTransactionDialog open onOpenChange={() => {}} supplier={supplier} mode="edit" transaction={bill} onSuccess={onSuccess} />);
    attach("scan.pdf");
    save();
    // eslint-disable-next-line no-loop-func
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    unmount();
  }
  now.mockRestore();
  expect(new Set(mockUploads).size).toBe(2);
});

test("a ledger that fails to load says so instead of looking empty", async () => {
  mockFail = "suppliers:select";
  render(<SupplierLedgerDialog open onOpenChange={() => {}} supplier={supplier} />);
  expect(await screen.findByText(/Could not load this ledger/)).toBeInTheDocument();
  expect(mockToasts).toEqual(["Could not load this supplier's ledger"]);
});

test("a new bill whose lines fail to save is taken back, so saving again records it once", async () => {
  mockDb = { supplier_transactions: [], supplier_bill_line_items: [], supplier_bills: [] };
  const onSuccess = jest.fn();
  render(<SupplierTransactionDialog open onOpenChange={() => {}} supplier={supplier} onSuccess={onSuccess} />);
  if (!screen.queryByLabelText("Description 1")) fireEvent.click(screen.getByRole("button", { name: /add/i }));
  const type = (label, value) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.blur(screen.getByLabelText(label));
  };
  type("Description 1", "Silk");
  type("Qty 1", "2");
  type("Price 1", "50");

  mockFail = "supplier_bill_line_items:insert";
  save();
  await waitFor(() => expect(mockToasts).toEqual(["Error recording transaction"]));
  expect(mockDb.supplier_transactions).toEqual([]);

  mockFail = null;
  save();
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(mockDb.supplier_transactions).toHaveLength(1);
  expect(lines()).toHaveLength(1);
});
