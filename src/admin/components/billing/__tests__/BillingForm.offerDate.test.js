import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import BillingForm from "../BillingForm";
import { clearBillingLookups } from "../billingLookups";

const offer = (o) => ({
  id: o.code, type: "flat", value: 100, max_discount: null, category: null, once_per_customer: false,
  exclusive: false, auto_apply: false, min_total: 0, start_date: null, end_date: null, active: true, rules: null, ...o,
});
const mockDb = { discounts: [], bill: null };

const mockChain = (table) => {
  const chain = {
    then: (resolve) => resolve({ data: table === "discounts" ? mockDb.discounts : [], error: null }),
    single: () => Promise.resolve({ data: table === "bills" ? mockDb.bill : null, error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
  };
  ["select", "eq", "neq", "in", "is", "or", "gt", "order", "limit", "range", "not"].forEach((m) => { chain[m] = () => chain; });
  return chain;
};
jest.mock("../../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => mockChain(table),
    rpc: () => Promise.resolve({ data: [], error: null }),
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));

const setDate = (value) => fireEvent.change(screen.getByLabelText("Bill Date"), { target: { value } });
const openDiscounts = async () => {
  const button = await screen.findByRole("button", { name: /Discounts & Voucher/ });
  await waitFor(() => expect(button).not.toHaveTextContent("Loading"));
  if (button.getAttribute("aria-expanded") === "false") fireEvent.click(button);
  return button;
};

beforeEach(() => {
  clearBillingLookups();
  mockDb.bill = null;
  mockDb.discounts = [
    offer({ code: "DIWALI", start_date: "2025-10-01T00:00:00", end_date: "2025-10-31T00:00:00" }),
    offer({ code: "ALWAYS" }),
  ];
});

test("a bill dated inside an ended offer can use it; today's cannot", async () => {
  render(<BillingForm open onOpenChange={() => {}} />);
  await openDiscounts();
  expect(screen.getByText("ALWAYS")).toBeInTheDocument();
  expect(screen.queryByText("DIWALI")).not.toBeInTheDocument();

  setDate("2025-10-31");
  expect(screen.getByText("DIWALI")).toBeInTheDocument();
  setDate("2025-11-01");
  expect(screen.queryByText("DIWALI")).not.toBeInTheDocument();
});

test("a ticked offer outside the new date is left out, said so, and comes back with the date", async () => {
  render(<BillingForm open onOpenChange={() => {}} />);
  const button = await openDiscounts();
  setDate("2025-10-15");
  fireEvent.click(screen.getByText("DIWALI"));
  expect(button).toHaveTextContent("1 applied");

  setDate("2025-11-15");
  expect(button).toHaveTextContent("None applied");
  expect(screen.getByRole("status")).toHaveTextContent("Not applied, as it was not running on the bill date: DIWALI");
  setDate("2025-10-20");
  expect(button).toHaveTextContent("1 applied");
});

test("an automatic offer follows the bill date, and an offer staff ticked stays ticked", async () => {
  mockDb.discounts[0].auto_apply = true;
  render(<BillingForm open onOpenChange={() => {}} />);
  const button = await openDiscounts();
  fireEvent.click(screen.getByText("ALWAYS"));
  setDate("2025-10-15");
  await waitFor(() => expect(button).toHaveTextContent("2 applied"));
  setDate("2025-11-15");
  await waitFor(() => expect(button).toHaveTextContent("1 applied"));
  expect(screen.queryByText(/Not applied/)).not.toBeInTheDocument();
});

test("a saved bill keeps its discount when its date is changed", async () => {
  mockDb.bill = { orderdate: "2025-10-15T00:00:00", customerid: null, paymentstatus: "draft", applied_codes: ["DIWALI"] };
  render(<BillingForm billId={370} open onOpenChange={() => {}} />);
  await waitFor(() => expect(screen.getByLabelText("Bill Date").value).toBe("2025-10-15"));
  const button = await openDiscounts();
  await waitFor(() => expect(button).toHaveTextContent("1 applied"));
  setDate("2025-11-15");
  expect(button).toHaveTextContent("1 applied");
});
