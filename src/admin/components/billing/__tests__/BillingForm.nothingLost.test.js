// A save never silently drops something typed, owed or credited, and the PDF follows the bill.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import BillingForm from "../BillingForm";
import { clearBillingLookups } from "../billingLookups";

const mockToasts = [];
const mockCalls = [];
const mockPdfs = [];
let mockPdfFails;
let mockBill;

jest.mock("sonner", () => ({
  toast: Object.assign(() => {}, { success: () => {}, info: () => {}, warning: () => {}, error: (title) => mockToasts.push(title) }),
}));
jest.mock("../useBillPdf", () => ({
  useBillPdf: () => ({
    offscreen: null,
    generate: async (id) => {
      mockPdfs.push(id);
      if (mockPdfFails) throw new Error("no canvas");
    },
  }),
}));
jest.mock("../../../../lib/supabaseClient", () => {
  const chain = (table) => {
    const c = {};
    for (const m of ["select", "eq", "in", "is", "not", "order", "limit", "insert"]) c[m] = () => c;
    c.single = async () => ({ data: table === "bills" ? mockBill : null, error: null });
    c.maybeSingle = async () => ({ data: null, error: null });
    c.then = (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej);
    return c;
  };
  return {
    supabase: {
      from: chain,
      rpc: async (name, args) => {
        mockCalls.push([name, args]);
        return { data: { excess: null }, error: null };
      },
      auth: { getSession: async () => ({ data: { session: null } }) },
    },
  };
});

const line = (id, name, total) => ({ bill_item_id: id, product_name: name, quantity: 1, mrp: total, discount_total: 0, total, stitch_type: "unstitched" });
const paidBill = {
  orderdate: "2026-09-30T00:00:00", customerid: null, customers: null, paymentstatus: "finalized", finalized: true,
  stock_reduced: false, totalamount: 800, net_amount: null, payment_amount: 800, applied_codes: [], bill_payments: [],
  bill_salespersons: [], linked_exchanges: [], document_type: "bos", bill_items: [line(11, "Kurti", 300), line(12, "Dupatta", 500)],
};
const partBill = {
  ...paidBill, paymentstatus: "partial", net_amount: 800, payment_amount: 300,
  bill_payments: [{ payment_id: 1, amount: 300, recorded_at: "2026-09-30T12:00:00" }],
};

beforeEach(() => {
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { randomUUID: () => "00000000-0000-4000-8000-000000000001" } });
  for (const list of [mockToasts, mockCalls, mockPdfs]) list.length = 0;
  mockPdfFails = false;
  clearBillingLookups();
});

const saveChanges = () => screen.getByRole("button", { name: "Save Changes" });
const edits = () => mockCalls.filter(([name]) => name === "bill_edit");
async function open(bill) {
  mockBill = bill;
  const onSubmit = jest.fn();
  render(<BillingForm billId={330} open onOpenChange={() => {}} onSubmit={onSubmit} />);
  await waitFor(() => expect(saveChanges()).toBeEnabled());
  return onSubmit;
}
const setQty = (value) => {
  const box = screen.getAllByRole("spinbutton")[0];
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
};

test("saving a finished bill remakes its PDF before the form closes", async () => {
  const onSubmit = await open(paidBill);
  fireEvent.click(saveChanges());
  await waitFor(() => expect(onSubmit).toHaveBeenCalled());
  expect(mockPdfs).toEqual([330]);
});

test("a PDF that could not be remade is reported, and the saved bill still closes", async () => {
  mockPdfFails = true;
  const onSubmit = await open(paidBill);
  fireEvent.click(saveChanges());
  await waitFor(() => expect(onSubmit).toHaveBeenCalled());
  expect(mockToasts).toEqual(["Bill saved, but its PDF is still the old one"]);
});

test("a bill cannot be cut below the exchange credit that paid for it", async () => {
  await open({ ...paidBill, exchange_credit_used: 600, payment_amount: 200 });
  fireEvent.click(screen.getByRole("button", { name: "Remove Dupatta" }));
  fireEvent.click(saveChanges());
  expect(await screen.findByRole("alert")).toHaveTextContent("Total is below the credit used");
  expect(edits()).toHaveLength(0);
});

test("a bill paid in one go cannot grow without the extra being collected", async () => {
  await open(paidBill);
  setQty("2");
  fireEvent.click(saveChanges());
  expect(await screen.findByRole("alert")).toHaveTextContent("More to collect");
  expect(edits()).toHaveLength(0);
});

test("a bill that was already short can still be saved", async () => {
  const onSubmit = await open({ ...paidBill, payment_amount: 500 });
  fireEvent.click(saveChanges());
  await waitFor(() => expect(onSubmit).toHaveBeenCalled());
});

test("a part-paid bill may grow: its balance is collected later", async () => {
  await open(partBill);
  setQty("2");
  fireEvent.click(saveChanges());
  await waitFor(() => expect(edits()).toHaveLength(1));
});

test("a payment typed but not recorded stops the save", async () => {
  await open(partBill);
  const box = screen.getByRole("button", { name: "Record" }).parentElement.querySelector("input:not([type=date])");
  fireEvent.change(box, { target: { value: "200" } });
  fireEvent.click(saveChanges());
  expect(await screen.findByRole("alert")).toHaveTextContent("Payment not recorded");
  expect(edits()).toHaveLength(0);
});

test("unsaved notes stop a payment, which would close the form without them", async () => {
  await open(partBill);
  fireEvent.change(screen.getAllByRole("textbox").find((el) => el.tagName === "TEXTAREA"), { target: { value: "Call first" } });
  fireEvent.click(screen.getByRole("button", { name: "Record" }));
  expect(mockToasts).toEqual(["Unsaved changes"]);
});

test("refreshing asks first only when something is unsaved", async () => {
  await open(partBill);
  const refresh = () => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  expect(refresh()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Remove Dupatta" }));
  expect(refresh()).toBe(true);
});
