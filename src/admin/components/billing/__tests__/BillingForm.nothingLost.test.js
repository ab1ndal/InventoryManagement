// A save never silently drops something typed, owed or credited, and the PDF follows the bill.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import BillingForm from "../BillingForm";
import { clearBillingLookups } from "../billingLookups";

const mockToasts = [];
const mockCalls = [];
const mockPdfs = [];
let mockPdfFails;
let mockBill;
let mockOffers;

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
    c.then = (res, rej) => Promise.resolve({ data: table === "discounts" ? mockOffers : [], error: null }).then(res, rej);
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
  Object.defineProperty(window, "crypto", { configurable: true, value: { randomUUID: () => "00000000-0000-4000-8000-000000000001" } });
  for (const list of [mockToasts, mockCalls, mockPdfs]) list.length = 0;
  mockPdfFails = false;
  mockOffers = [];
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

test("a bill already below its exchange credit can still be saved unchanged", async () => {
  const onSubmit = await open({ ...paidBill, exchange_credit_used: 900, payment_amount: 0 });
  fireEvent.click(saveChanges());
  await waitFor(() => expect(onSubmit).toHaveBeenCalled());
});

test("a bill that reopens above its saved total can still be saved unchanged", async () => {
  const onSubmit = await open({ ...paidBill, totalamount: 700, payment_amount: 700 });
  fireEvent.click(saveChanges());
  await waitFor(() => expect(onSubmit).toHaveBeenCalled());
});

test("a bill with an agreed final amount is not told to collect the extra at Finalize", async () => {
  await open({ ...paidBill, final_amount: 800 });
  setQty("2");
  fireEvent.click(saveChanges());
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Put any new items on a separate bill");
  expect(alert).not.toHaveTextContent("press Finalize");
});

test("Finalize also refuses a total below the exchange credit", async () => {
  await open({ ...paidBill, exchange_credit_used: 600, payment_amount: 200 });
  fireEvent.click(screen.getByRole("button", { name: "Remove Dupatta" }));
  fireEvent.click(screen.getByRole("button", { name: "Finalize" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Total is below the credit used");
});

test("a voucher typed but not applied stops a draft being finished", async () => {
  mockBill = { ...paidBill, paymentstatus: "draft", finalized: false, draft_credits: null };
  render(<BillingForm billId={330} open onOpenChange={() => {}} />);
  const finalize = await screen.findByRole("button", { name: "Finalize" });
  await waitFor(() => expect(finalize).toBeEnabled());
  if (!screen.queryByPlaceholderText(/voucher/i)) fireEvent.click(screen.getByRole("button", { name: /discount/i }));
  fireEvent.change(screen.getByPlaceholderText(/voucher/i), { target: { value: "GIFT1" } });
  fireEvent.click(finalize);
  expect(await screen.findByRole("alert")).toHaveTextContent("Voucher not applied");
});

describe("a bill with an offer, whose lines are split from it once the offers load", () => {
  const offerBill = {
    ...paidBill, totalamount: 800, discount_total: 200, applied_codes: ["FLAT200"], payment_amount: 0,
    bill_items: [
      { ...line(11, "Kurti", 500), discount_total: 100, total: 400 },
      { ...line(12, "Dupatta", 500), discount_total: 100, total: 400 },
    ],
  };
  beforeEach(() => {
    mockOffers = [{ id: 1, code: "FLAT200", type: "flat", value: 200, active: true, start_date: "2026-01-01", end_date: null, rules: {} }];
  });

  test("cannot be cut below its exchange credit", async () => {
    await open({ ...offerBill, exchange_credit_used: 800 });
    fireEvent.click(screen.getByRole("button", { name: "Remove Dupatta" }));
    fireEvent.click(saveChanges());
    expect(await screen.findByRole("alert")).toHaveTextContent("Total is below the credit used");
    expect(edits()).toHaveLength(0);
  });

  test("can be saved unchanged when it was already short", async () => {
    const onSubmit = await open({ ...offerBill, payment_amount: 500 });
    fireEvent.click(saveChanges());
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(edits()[0][1].p_payload.bill.totalamount).toBe(800);
  });
});

test("taking the store credit off a finished bill asks for the money it paid", async () => {
  await open({
    ...paidBill, customerid: 7, customers: { first_name: "Asha", last_name: "", phone: "", store_credit: 0 },
    store_credit_used: 300, payment_amount: 500,
  });
  fireEvent.click(screen.getByRole("button", { name: /remove store credit/i }));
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
  // eslint-disable-next-line testing-library/no-node-access -- the amount box has no label of its own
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
