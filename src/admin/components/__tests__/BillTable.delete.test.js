import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import BillTable from "../BillTable";

const mockDb = { rows: [], rpcCalls: [], rpcErrors: [] };

const mockChain = (table) => {
  const reply = () => (table === "bills" ? { data: mockDb.rows, error: null } : { data: [], error: null });
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    not: () => chain,
    order: () => chain,
    range: () => chain,
    then: (res, rej) => Promise.resolve(reply()).then(res, rej),
  };
  return chain;
};

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => mockChain(table),
    rpc: (name, args) => {
      mockDb.rpcCalls.push({ name, args });
      const error = mockDb.rpcErrors.shift() || null;
      return Promise.resolve({ data: error ? null : { billid: args.p_billid, stock: [] }, error });
    },
  },
}));

const mockToasts = [];
// One toast function for every render, as the real hook keeps it stable.
const mockToast = (t) => mockToasts.push(t);
jest.mock("sonner", () => ({
  toast: {
    success: (title, options) => mockToast({ title, ...options }),
    error: (title, options) => mockToast({ title, ...options, variant: "destructive" }),
  },
}));
const toastTitles = () => mockToasts.map((t) => t.title);

const bill = (overrides) => ({
  billid: 1,
  bill_number: "FY26-000217",
  document_type: "bos",
  customers: { first_name: "Asha", last_name: "" },
  orderdate: "2026-07-13",
  totalamount: 1105,
  paymentstatus: "draft",
  finalized: false,
  pdf_url: null,
  ...overrides,
});

beforeEach(() => {
  mockDb.rows = [bill()];
  mockDb.rpcCalls = [];
  mockDb.rpcErrors = [];
  mockToasts.length = 0;
  window.confirm = jest.fn(() => true);
});

test.each([
  ["finalized", { paymentstatus: "finalized", finalized: true }],
  ["pending payment", { paymentstatus: "partial", finalized: true }],
])("a %s bill offers Cancel and no Delete", async (_label, overrides) => {
  mockDb.rows = [bill(overrides)];
  render(<BillTable onEdit={() => {}} />);
  await screen.findByText("FY26-000217");
  expect(screen.getByLabelText("Cancel bill")).toBeInTheDocument();
  expect(screen.queryByLabelText("Delete draft")).not.toBeInTheDocument();
});

test("a cancelled draft offers no Delete, because its stock was already put back", async () => {
  mockDb.rows = [bill({ paymentstatus: "cancelled" })];
  render(<BillTable onEdit={() => {}} />);
  await screen.findByText("FY26-000217");
  expect(screen.queryByLabelText("Delete draft")).not.toBeInTheDocument();
});

test("the draft Delete confirm names the bill and the customer", async () => {
  window.confirm = jest.fn(() => false);
  render(<BillTable onEdit={() => {}} />);
  fireEvent.click(await screen.findByLabelText("Delete draft"));
  expect(window.confirm.mock.calls[0][0]).toContain("FY26-000217");
  expect(window.confirm.mock.calls[0][0]).toContain("Asha");
  expect(mockDb.rpcCalls).toHaveLength(0);
});

test("Delete removes the draft in one bill_delete_draft call", async () => {
  render(<BillTable onEdit={() => {}} />);

  fireEvent.click(await screen.findByLabelText("Delete draft"));

  await waitFor(() => expect(toastTitles()).toEqual(["Bill #1 deleted"]));
  expect(mockDb.rpcCalls).toEqual([{ name: "bill_delete_draft", args: { p_billid: 1 } }]);
  expect(screen.queryByText("FY26-000217")).not.toBeInTheDocument();
});

test("a bill finalized since the list loaded comes back with a readable reason", async () => {
  mockDb.rpcErrors = [{ message: "BILL_NOT_DRAFT" }];
  render(<BillTable onEdit={() => {}} />);

  fireEvent.click(await screen.findByLabelText("Delete draft"));

  expect(await screen.findByLabelText("Delete draft")).toBeInTheDocument();
  expect(mockToasts).toEqual([expect.objectContaining({
    title: "Delete failed",
    description: "This bill is no longer a draft. Refresh the page to see it.",
  })]);
});

test("any other failure puts the draft back and shows the error", async () => {
  mockDb.rpcErrors = [{ message: "canceling statement due to lock timeout" }];
  render(<BillTable onEdit={() => {}} />);

  fireEvent.click(await screen.findByLabelText("Delete draft"));

  expect(await screen.findByText("FY26-000217")).toBeInTheDocument();
  expect(mockToasts).toEqual([expect.objectContaining({
    title: "Delete failed",
    description: "canceling statement due to lock timeout",
  })]);
});

test("a draft already gone stays off the list", async () => {
  mockDb.rpcErrors = [{ message: "BILL_NOT_FOUND" }];
  render(<BillTable onEdit={() => {}} />);

  fireEvent.click(await screen.findByLabelText("Delete draft"));

  await waitFor(() => expect(toastTitles()).toEqual(["Bill #1 was already deleted"]));
  expect(screen.queryByText("FY26-000217")).not.toBeInTheDocument();
});

// A cancelled bill keeps finalized, and its PDF has no cancelled mark.
test.each([
  ["finalized", { paymentstatus: "finalized", finalized: true }, true],
  ["cancelled", { paymentstatus: "cancelled", finalized: true }, false],
])("Regenerate PDF offered on a %s bill only while it is a live sale", async (_label, overrides, offered) => {
  mockDb.rows = [bill(overrides)];
  render(<BillTable onEdit={() => {}} />);
  await screen.findByText("FY26-000217");
  expect(screen.queryAllByRole("button", { name: "Regenerate PDF" }).length > 0).toBe(offered);
});
