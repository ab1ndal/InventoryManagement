import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import BillingForm from "../BillingForm";
import { clearBillingLookups } from "../billingLookups";

// Opening a saved bill and saving it again must not change what the customer owes: the offer is
// already inside each stored line discount, and a spent voucher is recorded only on the voucher.

const mockToasts = [];
const mockWarnings = [];
// Drawn from the saved bill in a real browser; not what this file checks.
jest.mock("../useBillPdf", () => ({ useBillPdf: () => ({ generate: async () => "bill.pdf", offscreen: null }) }));
jest.mock("sonner", () => ({
  toast: { error: (title) => mockToasts.push(title), success: () => {}, warning: (title) => mockWarnings.push(title) },
}));

Object.defineProperty(global, "crypto", {
  configurable: true,
  value: { randomUUID: () => "00000000-0000-4000-8000-000000000001" },
});


let mockBill;
let mockVoucher;
let mockVoucherBill;
let mockUpdates;
let mockExchanges;
const mockFail = {}; // { [table]: how many .single() reads fail first }
let mockDiscounts;
let mockDiscountsGate;
let mockEditReply;
const mockEdits = [];
const CUSTOMERS = {
  8: { first_name: "Bela", last_name: "", phone: "888", store_credit: 0, discount_usage: [], exchanges: [] },
  7: { first_name: "Asha", last_name: "", phone: "999", store_credit: 0, discount_usage: [], exchanges: [] },
};

const mockChain = (table) => {
  let customerId = null;
  const chain = {
    select: () => chain,
    eq: (col, v) => {
      if (col === "customerid") customerId = v;
      if (col === "redeemed_billid") mockVoucherBill = v;
      return chain;
    },
    in: () => chain,
    is: () => chain,
    not: () => chain,
    order: () => chain,
    limit: () => chain,
    insert: () => chain,
    delete: () => chain,
    update: (row) => {
      mockUpdates.push({ table, row });
      return chain;
    },
    single: () =>
      mockFail[table]-- > 0 ? Promise.resolve({ data: null, error: { message: "offline" } }) :
      Promise.resolve({
        data: table === "bills" ? mockBill : table === "customers" ? CUSTOMERS[customerId] : null,
        error: null,
      }),
    maybeSingle: () => Promise.resolve({ data: table === "vouchers" ? mockVoucher : null, error: null }),
    then: (res, rej) => (table === "discounts" ? mockDiscountsGate : Promise.resolve())
      .then(() => ({ data: table === "discounts" ? mockDiscounts : table === "exchanges" ? mockExchanges : [], error: null })).then(res, rej),
  };
  return chain;
};

jest.mock("../CustomerSelector", () => ({ setSelectedCustomerId }) => (
  <button type="button" onClick={() => setSelectedCustomerId(8)}>Stub other customer</button>
));

jest.mock("../../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => mockChain(table),
    rpc: (name, args) => {
      if (name === "bill_edit") mockEdits.push(args);
      return Promise.resolve(name === "bill_edit" ? mockEditReply : { data: null, error: null });
    },
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));

const savedBill = (over) => ({
  orderdate: "2026-09-30T00:00:00", customerid: 7, customers: CUSTOMERS[7], paymentstatus: "finalized", finalized: true,
  payment_amount: 2200, net_amount: 2200, salesmethodid: 1, store_credit_used: 0, applied_codes: [], document_type: "bos",
  bill_payments: [], bill_salespersons: [], linked_exchanges: [],
  // MRP 1000 + 2000, 300 off the second line, then 500 off the bill shared 185.19 / 314.81.
  bill_items: [
    { bill_item_id: 11, product_name: "Kurti", quantity: 1, mrp: 1000, discount_total: 185.19, total: 814.81, stitch_type: "unstitched" },
    { bill_item_id: 12, product_name: "Saree", quantity: 1, mrp: 2000, discount_total: 614.81, total: 1385.19, stitch_type: "unstitched" },
  ],
  ...over,
});

const saveChanges = () => screen.getByRole("button", { name: /^Save (Changes|Draft)$/ });

beforeEach(() => {
  mockToasts.length = 0;
  mockWarnings.length = 0;
  mockEdits.length = 0;
  mockVoucher = null;
  mockVoucherBill = null;
  mockUpdates = [];
  mockExchanges = [];
  mockDiscounts = [{ id: 1, code: "FLAT500", type: "flat", value: 500, active: true }];
  mockDiscountsGate = Promise.resolve();
  mockEditReply = { data: { billid: 330, excess: null }, error: null };
  clearBillingLookups();
});

const openAndSave = async () => {
  const onSubmit = jest.fn();
  render(<BillingForm billId={330} open onOpenChange={() => {}} onSubmit={onSubmit} />);
  await waitFor(() => expect(saveChanges()).toBeEnabled());
  fireEvent.click(saveChanges());
  await waitFor(() => expect(onSubmit).toHaveBeenCalled());
  return mockEdits[0].p_payload;
};

test.each([["finalized", true], ["draft", false]])("saving a reopened %s bill again takes its offer off once", async (paymentstatus, finalized) => {
  mockBill = savedBill({ applied_codes: ["FLAT500"], paymentstatus, finalized });
  const saved = await openAndSave();
  expect(saved.bill).toMatchObject({ totalamount: 2200, net_amount: 2200, discount_total: 800, applied_codes: ["FLAT500"] });
  expect(saved.items.map((i) => i.discount_total)).toEqual([185.19, 614.81]);
});

test("splitting out the offer is not an unsaved change", async () => {
  mockBill = savedBill({ applied_codes: ["FLAT500"] });
  const onOpenChange = jest.fn();
  render(<BillingForm billId={330} open onOpenChange={onOpenChange} />);
  await waitFor(() => expect(saveChanges()).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("a finalized bill still counts the voucher spent on it, which cannot be removed", async () => {
  mockBill = savedBill({ payment_amount: 2150, net_amount: 2150 });
  mockVoucher = { voucher_id: "V1", value: 50 };
  const saved = await openAndSave();
  expect(mockVoucherBill).toBe(330);
  expect(saved.bill).toMatchObject({ totalamount: 2150, net_amount: 2150 });
  expect(screen.getByText(/Voucher #V1: ₹50.00 applied/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Remove voucher" })).toBeNull();
});

test("a final price typed while the offers are loading is kept", async () => {
  let release;
  mockDiscountsGate = new Promise((resolve) => { release = resolve; });
  mockBill = savedBill({ applied_codes: ["FLAT500"] });
  render(<BillingForm billId={330} open onOpenChange={() => {}} />);
  const price = await screen.findByLabelText("Final price for Kurti");
  fireEvent.focus(price);
  fireEvent.change(price, { target: { value: "600" } });
  fireEvent.blur(price);
  release();
  await waitFor(() => expect(saveChanges()).toBeEnabled());
  expect(Number(screen.getByLabelText("Final price for Kurti").value)).toBe(600);
  // The untouched line still has the offer's share split out of its discount.
  expect(Number(screen.getByLabelText("Final price for Saree").value)).toBeCloseTo(1700, 1);
});

// From before July 2026: marked Bill of Supply, but GST is in the total.
const olderBill = (over) => savedBill({
  totalamount: 1050, gst_total: 50, payment_amount: 1050, net_amount: null,
  bill_items: [{ bill_item_id: 11, product_name: "Kurti", quantity: 1, mrp: 1295, discount_total: 295, gst_rate: 5, gst_amount: 50, total: 1050, stitch_type: "stitched" }],
  ...over,
});

test("an older bill with GST in its total keeps that total and its GST when saved again", async () => {
  mockBill = olderBill();
  const saved = await openAndSave();
  expect(saved.bill).toMatchObject({ totalamount: 1050, gst_total: 50 });
  expect(saved.bill).not.toHaveProperty("document_type");
  expect(saved.items[0]).toMatchObject({ gst_rate: 5, gst_amount: 50, total: 1050 });
  expect(screen.getAllByText("Bill of Supply").length).toBeGreaterThan(1); // the switch and the printed title
  expect(screen.queryByText("Tax Invoice", { selector: "strong" })).toBeNull();
  expect(mockWarnings).toEqual([]);
});

test("an older bill that cannot be brought back to its saved total says so", async () => {
  mockBill = olderBill({ totalamount: 1055.14 });
  render(<BillingForm billId={330} open onOpenChange={() => {}} />);
  await waitFor(() => expect(saveChanges()).toBeEnabled());
  expect(mockWarnings).toContain("This older bill does not add up to its saved total");
});

const DRAFT = { paymentstatus: "draft", finalized: false, payment_amount: null, net_amount: null };
const FREE_VOUCHER = { voucher_id: "V1", customerid: null, expiry_date: null, value: 50, redeemed: false, held_order_id: null };

test("a draft opens with the voucher and exchange it was saved with, and saving it changes nothing", async () => {
  mockVoucher = FREE_VOUCHER;
  mockExchanges = [{ exchangeid: 11, credit_amount: 300, quantity: 1, bill_items: { product_name: "Dupatta", bills: { bill_number: "T-1" } } }];
  mockBill = savedBill({ ...DRAFT, draft_credits: { voucher_id: "V1", exchange_ids: [11] } });
  const saved = await openAndSave();
  // 3000 less 800 line discounts, less the 50 voucher; 300 of it comes from the exchange.
  expect(saved.bill).toMatchObject({ totalamount: 2150, net_amount: 1850, store_credit_used: 0 });
  expect(mockUpdates).toEqual([]);
  expect(mockWarnings).toEqual([]);
});

test("a draft whose voucher was used elsewhere says so and forgets it on the next save", async () => {
  mockVoucher = { ...FREE_VOUCHER, redeemed: true };
  mockBill = savedBill({ ...DRAFT, draft_credits: { voucher_id: "V1" } });
  const saved = await openAndSave();
  expect(saved.bill.totalamount).toBe(2200);
  expect(mockWarnings).toEqual(["This draft has changed since it was saved"]);
  expect(mockUpdates).toEqual([{ table: "bills", row: { draft_credits: null } }]);
});

test("a finished bill ignores draft choices", async () => {
  mockBill = savedBill({ draft_credits: { store_credit: 0, voucher_code: "V9" } });
  await openAndSave();
  expect(mockUpdates).toEqual([]);
});

test.each([
  ["their own", 7, 2200, ["Taken off this bill"], null],
  ["anyone's", null, 2150, [], undefined],
])("a draft moved to another customer keeps %s voucher and exchange only if it may", async (_, owner, total, warnings, cleared) => {
  mockVoucher = { ...FREE_VOUCHER, customerid: owner };
  mockExchanges = [{ exchangeid: 11, customerid: owner, credit_amount: 300, quantity: 1 }];
  mockBill = savedBill({ ...DRAFT, draft_credits: { voucher_id: "V1", exchange_ids: [11] } });
  const onSubmit = jest.fn();
  render(<BillingForm billId={330} open onOpenChange={() => {}} onSubmit={onSubmit} />);
  await waitFor(() => expect(saveChanges()).toBeEnabled());
  fireEvent.click(screen.getByText("Stub other customer"));
  await waitFor(() => expect(saveChanges()).toBeEnabled());
  fireEvent.click(saveChanges());
  await waitFor(() => expect(onSubmit).toHaveBeenCalled());
  expect(mockEdits[0].p_payload.bill).toMatchObject({ customerid: 8, totalamount: total });
  expect(mockWarnings).toEqual(warnings);
  expect(mockUpdates.map((u) => u.row.draft_credits)).toEqual(cleared === null ? [null] : []);
});

test("a bill that did not load says so, cannot be saved, and opens cleanly next time", async () => {
  mockBill = savedBill();
  mockFail.bills = 1;
  const { rerender } = render(<BillingForm billId={330} open onOpenChange={() => {}} />);
  expect(await screen.findByText(/Bill did not load/)).toBeInTheDocument();
  expect(saveChanges()).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  rerender(<BillingForm billId={330} open={false} onOpenChange={() => {}} />);
  rerender(<BillingForm billId={330} open onOpenChange={() => {}} />);
  await waitFor(() => expect(saveChanges()).toBeEnabled());
});

test("a customer that did not load cannot be billed as if they had no credit", async () => {
  mockBill = savedBill({ paymentstatus: "draft", finalized: false });
  render(<BillingForm billId={330} open onOpenChange={() => {}} />);
  await waitFor(() => expect(saveChanges()).toBeEnabled());
  mockFail.customers = 1;
  fireEvent.click(screen.getByText("Stub other customer"));
  expect(await screen.findByText(/Customer did not load/)).toBeInTheDocument();
  expect(saveChanges()).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(saveChanges()).toBeEnabled());
});
