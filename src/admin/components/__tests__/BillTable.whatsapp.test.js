import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import BillTable from "../BillTable";
import { GOOGLE_REVIEW_URL } from "../../../storefront/lib/siteConfig";

// The WhatsApp button opens a click-to-chat link with the bill pre-filled; staff tap send.
// CRA's jest config sets resetMocks: true, so mocks are set up in beforeEach.

const bill = {
  billid: 1,
  bill_number: "FY26-000301",
  customerid: 7,
  customers: { first_name: "Asha", last_name: "" },
  orderdate: "2026-07-13",
  totalamount: 1000,
  net_amount: 1000,
  paymentstatus: "finalized",
  finalized: true,
  pdf_url: "bills/FY26-000301.pdf",
};

const mockChain = (table) => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    not: () => chain,
    order: () => chain,
    range: () => chain,
    single: () => Promise.resolve({ data: { phone: "9800000000" }, error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    then: (res, rej) => Promise.resolve({ data: table === "bills" ? [bill] : [], error: null }).then(res, rej),
  };
  return chain;
};

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => mockChain(table),
    rpc: () => Promise.resolve({ data: null, error: null }),
    storage: {
      from: () => ({
        createSignedUrl: () => Promise.resolve({ data: { signedUrl: "https://example.test/signed" } }),
      }),
    },
  },
}));
jest.mock("../../../lib/activityLog", () => ({ logActivity: () => {} }));
jest.mock("../../../components/hooks/use-toast", () => ({
  useToast: () => ({ toast: () => {} }),
}));

let waWindow;
beforeEach(() => {
  waWindow = { location: {}, close: jest.fn() };
  window.open = jest.fn(() => waWindow);
  global.fetch = jest.fn(() => Promise.reject(new Error("offline")));
});

test("bill message ends with the Google review request on its own paragraph", async () => {
  render(<BillTable onEdit={() => {}} />);
  await screen.findByText("FY26-000301");
  fireEvent.click(screen.getByLabelText("Send bill on WhatsApp"));

  await waitFor(() => expect(waWindow.location.href).toMatch(/^https:\/\/wa\.me\/919800000000\?text=/));
  const text = decodeURIComponent(waWindow.location.href.split("?text=")[1]);
  expect(text).toBe(
    "Hi Asha, here is your bill #FY26-000301 from Bindals Creation.\n" +
      "Amount: ₹1000\n" +
      "View bill: https://example.test/signed\n\n" +
      `Thank you for shopping with us. If you liked your experience, please leave us a Google review: ${GOOGLE_REVIEW_URL}`
  );
});
