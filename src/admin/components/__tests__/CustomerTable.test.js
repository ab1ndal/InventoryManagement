import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import CustomerTable from "../CustomerTable";

const mockCustomers = [
  { customerid: 1, customer_ulid: "u1", first_name: "Asha", phone: "+911111111111", community_status: "not_added", created_at: "2026-01-02" },
  { customerid: 2, customer_ulid: "u2", first_name: "Bina", phone: "+912222222222", community_status: "member", created_at: "2026-01-01" },
];
// Plain functions: CRA resetMocks wipes jest.fn implementations between tests.
let mockUpdates = [];
let mockStartedReads = [];
let mockSpend = { data: [], error: null };
let mockHeldCustomerReads = null;

const mockChain = (table) => {
  let op = "select";
  let payload;
  let ids;
  const chain = {
    select: () => chain,
    eq: () => chain,
    neq: () => chain,
    or: () => chain,
    order: () => chain,
    range: () => chain,
    update: (p) => { op = "update"; payload = p; return chain; },
    in: (_col, v) => { ids = v; return chain; },
    then: (resolve) => {
      if (op === "update") {
        mockUpdates.push({ table, payload, ids });
        return resolve({ data: ids.map((id) => ({ customerid: id })), error: null });
      }
      mockStartedReads.push(table);
      const result = { data: table === "customers" ? mockCustomers : [], error: null };
      if (table === "customers" && mockHeldCustomerReads) {
        mockHeldCustomerReads.push(() => resolve(result));
        return undefined;
      }
      return resolve(result);
    },
  };
  return chain;
};

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: {
    from: (t) => mockChain(t),
    rpc: (fn) => {
      mockStartedReads.push(fn);
      return Promise.resolve(mockSpend);
    },
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));
jest.mock("sonner", () => ({ toast: { success: () => {}, error: () => {}, warning: () => {} } }));


beforeEach(() => {
  mockUpdates = [];
  mockStartedReads = [];
  mockSpend = { data: [], error: null };
  mockHeldCustomerReads = null;
});

test("loads spend alongside customers instead of after them", async () => {
  mockHeldCustomerReads = [];
  render(<CustomerTable />);
  await waitFor(() => expect(mockStartedReads).toContain("customer_spend"));
  expect(screen.queryByText("Asha")).not.toBeInTheDocument();
  mockHeldCustomerReads.forEach((release) => release());
  expect(await screen.findByText("Asha")).toBeInTheDocument();
});

test("shows community status with human labels", async () => {
  render(<CustomerTable />);
  expect(await screen.findByText("Asha")).toBeInTheDocument();
  const rowA = screen.getByRole("row", { name: /Asha/ });
  const rowB = screen.getByRole("row", { name: /Bina/ });
  expect(within(rowA).getByText("Not added")).toBeInTheDocument();
  expect(within(rowB).getByText("Member")).toBeInTheDocument();
});

test("filters to customers not yet added to the community", async () => {
  render(<CustomerTable />);
  expect(await screen.findByText("Bina")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Community"), {
    target: { value: "not_added" },
  });
  await waitFor(() => expect(screen.queryByText("Bina")).not.toBeInTheDocument());
  expect(screen.getByText("Asha")).toBeInTheDocument();
});

test("select all on page then bulk-mark as member in one update", async () => {
  render(<CustomerTable />);
  expect(await screen.findByText("Asha")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select all on page" }));
  expect(screen.getByText(/2 selected/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Member" }));
  await waitFor(() => expect(mockUpdates).toHaveLength(1));
  expect(mockUpdates[0].table).toBe("customers");
  expect(mockUpdates[0].ids).toEqual([1, 2]);
  expect(mockUpdates[0].payload.community_status).toBe("member");
  await waitFor(() => expect(screen.queryByText(/selected/)).not.toBeInTheDocument());
});

test("Clear filters empties a typed filter and is off when nothing is filtered", async () => {
  render(<CustomerTable />);
  expect(await screen.findByText("Asha")).toBeInTheDocument();
  const clear = screen.getByRole("button", { name: "Clear filters" });
  expect(clear).toBeDisabled();
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Bina" } });
  expect(screen.getByText("1 filter on")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText("Asha")).not.toBeInTheDocument());
  fireEvent.click(clear);
  expect(screen.getByLabelText("First name")).toHaveValue("");
  expect(clear).toBeDisabled();
  expect(await screen.findByText("Asha")).toBeInTheDocument();
});

test("shows what each customer spent", async () => {
  mockSpend = { data: [{ customerid: 1, total_spend: 4500.5, last_purchased_at: "2026-10-01T00:00:00" }], error: null };
  render(<CustomerTable />);
  expect(await screen.findByText("₹4,500.50")).toBeInTheDocument();
  expect(within(screen.getByRole("row", { name: /Bina/ })).queryByText("Did not load")).not.toBeInTheDocument();
});

test("says spend did not load instead of showing zero", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockSpend = { data: null, error: { message: "network" } };
  render(<CustomerTable />);
  expect(await screen.findAllByText("Did not load")).toHaveLength(2);
});
