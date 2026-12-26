// A PDF drawn from a failed read replaces the bill's good PDF, so every read must stop it.
import { loadBillPdfData, saveBillPdf } from "../billPdf";

const mockState = { tables: {}, storage: [], uploadError: null };
jest.mock("../../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => {
      const result = () => Promise.resolve(mockState.tables[table] ?? { data: null, error: null });
      const query = { then: (ok, fail) => result().then(ok, fail) };
      for (const m of ["select", "eq", "in", "order", "single", "maybeSingle", "update"]) query[m] = () => query;
      return query;
    },
    storage: {
      from: () => ({
        upload: async () => {
          mockState.storage.push("upload");
          return { error: mockState.uploadError };
        },
        remove: async () => {
          mockState.storage.push("remove");
          return { error: null };
        },
      }),
    },
  },
}));

const bill = {
  applied_codes: ["DIWALI"], payment_amount: 100, net_amount: 100, paymentstatus: "finalized", salesmethodid: 1,
  orderdate: "2026-12-01T00:00:00+05:30", customerid: 5, bill_number: "FY26-1", document_type: "bos",
  totalamount: 100, gst_total: 0, discount_total: 0, taxable_total: 100, store_credit_used: 0, exchange_credit_used: 0,
};
const goodTables = () => ({
  bills: { data: bill, error: null },
  bill_items: {
    data: [
      { bill_item_id: 1, variantid: "v1", product_code: "BC25001", product_name: "Saree", quantity: 1, mrp: 100, total: 100, discount_total: 0 },
      { bill_item_id: 2, variantid: null, product_code: "BCX1", product_name: "Dupatta", quantity: 1, mrp: 0, total: 0, discount_total: 0 },
    ],
    error: null,
  },
  productsizecolors: { data: [{ variantid: "v1", size: "Free", color: "Red" }], error: null },
  manual_items: { data: [], error: null },
  discounts: { data: [], error: null },
  customers: { data: { first_name: "Asha", last_name: null }, error: null },
  bill_salespersons: { data: [{ salesperson_id: 3 }], error: null },
  salespersons: { data: [{ name: "Ravi" }], error: null },
  salesmethods: { data: { methodname: "Cash" }, error: null },
});

beforeEach(() => {
  mockState.tables = goodTables();
  mockState.storage = [];
  mockState.uploadError = null;
});

test("a bill whose reads all succeed is drawn with its lines", async () => {
  const { view } = await loadBillPdfData(1);
  expect(view.items.map((i) => [i.product_name, i.size, i.color])).toEqual([["Saree", "Free", "Red"], ["Dupatta", null, null]]);
  expect(view).toMatchObject({ customerName: "Asha", salespersonNames: ["Ravi"], paymentMethod: "Cash" });
});

test.each([
  "bills", "bill_items", "productsizecolors", "manual_items", "discounts", "customers", "orders",
  "bill_salespersons", "salespersons", "salesmethods", "vouchers", "bill_payments",
])("a failed %s read stops the PDF", async (table) => {
  mockState.tables[table] = { data: null, error: new Error(`${table} failed`) };
  await expect(loadBillPdfData(1)).rejects.toThrow(`${table} failed`);
});

test("older PDFs are removed only once the new one is saved", async () => {
  await saveBillPdf({ billId: 1, billNumber: "FY26-1", previousPdfUrl: null, blob: {} });
  expect(mockState.storage).toEqual(["upload", "remove"]);

  mockState.storage = [];
  mockState.uploadError = new Error("upload failed");
  await expect(saveBillPdf({ billId: 1, billNumber: "FY26-1", previousPdfUrl: null, blob: {} })).rejects.toThrow("upload failed");
  expect(mockState.storage).toEqual(["upload"]);
});
