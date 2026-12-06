import { render, screen, fireEvent } from "@testing-library/react";
import CustomerForm from "../CustomerForm";

// Radix Checkbox measures itself; jsdom has no ResizeObserver.
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Supabase returns at most 1000 rows per response, so the referrer list must page.
const PAGE = 1000;
const ALL_CUSTOMERS = Array.from({ length: PAGE + 1 }, (_, i) => ({
  customerid: i + 1,
  first_name: `Customer${i + 1}`,
  last_name: null,
  phone: null,
}));

const mockChain = () => {
  let range = [0, PAGE - 1];
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    range: (from, to) => {
      range = [from, to];
      return chain;
    },
    then: (resolve) =>
      resolve({ data: ALL_CUSTOMERS.slice(range[0], Math.min(range[1] + 1, range[0] + PAGE)), error: null }),
  };
  return chain;
};

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: {
    from: () => mockChain(),
    rpc: async () => ({ data: null, error: null }),
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => ({ data: { user: { id: "admin-uuid" } }, error: null }),
    },
  },
}));
jest.mock("sonner", () => ({ toast: { success() {}, error() {}, warning() {} } }));

test("a referrer past the first 1000 customers is listed", async () => {
  render(
    <CustomerForm
      defaultValues={{ customerid: 5, customer_ulid: "u5", first_name: "Asha", referred_by: PAGE + 1 }}
      triggerLabel="Edit Customer"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit Customer" }));
  expect(await screen.findByText(`Customer${PAGE + 1} | No Phone Provided`, {}, { timeout: 5000 })).toBeTruthy();
}, 10000);
