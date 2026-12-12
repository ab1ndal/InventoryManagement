import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ExchangePage, { buildExchangeRecordArgs } from "../ExchangePage";
import { todayIST } from "../../../utility/dateFormat";

const mockNavigate = jest.fn();
let mockSearch = "";
jest.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ search: mockSearch }),
}));
jest.mock("sonner", () => ({
  toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn(), info: jest.fn() },
}));
jest.mock("../../components/billing/generateInvoicePdf", () => ({
  generateInvoicePdf: jest.fn(async () => new Blob(["pdf"])),
}));
jest.mock("../../../lib/supabaseClient", () => ({
  supabase: { from: jest.fn(), rpc: jest.fn() },
}));
const mockActivity = [];
jest.mock("../../../lib/activityLog", () => ({ logActivity: (entry) => mockActivity.push(entry) }));

const { supabase } = require("../../../lib/supabaseClient");
const { toast } = require("sonner");

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString();
}

let mockBill;
let mockOrder; // orders row linked to the bill, or null for an in-store bill
let mockTables;

// Chainable PostgREST-style builder: every filter returns itself; awaiting it,
// .single() or .maybeSingle() resolves to the table's canned result.
function builder(table) {
  const b = {};
  for (const m of ["select", "eq", "in", "ilike", "or", "order", "limit", "range", "update", "insert"]) {
    b[m] = jest.fn(() => b);
  }
  const result = () => mockTables[table] || { data: [], error: null };
  b.single = () => Promise.resolve(result());
  b.maybeSingle = () => Promise.resolve(result());
  b.then = (res, rej) => Promise.resolve(result()).then(res, rej);
  return b;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockActivity.length = 0;
  window.open = jest.fn();
  URL.createObjectURL = jest.fn(() => "blob:x");
  mockBill = {
    billid: 501, bill_number: "FY26-000501", orderdate: daysAgo(1), customerid: 7, totalamount: 1000,
    customers: { first_name: "Asha", last_name: "K" },
  };
  mockOrder = null;
  mockSearch = "";
  mockTables = {
    bills: { data: [mockBill], error: null },
    exchanges: { data: [], error: null, count: 0 },
    bill_items: {
      data: [{
        bill_item_id: 9001, billid: 501, product_name: "Silk Kurta", product_code: "BC25001",
        category: "Kurti", quantity: 1, mrp: 1000, discount_total: 0, alteration_charge: 0,
        stitch_type: "unstitched", total: 1000, variantid: "v-1",
      }],
      error: null,
    },
    productsizecolors: { data: [{ variantid: "v-1", size: "M", color: "Red" }], error: null },
  };
  supabase.from.mockImplementation((table) => {
    if (table === "orders") mockTables.orders = { data: mockOrder, error: null };
    return builder(table);
  });
  supabase.rpc.mockResolvedValue({ data: [77], error: null });
});

async function loadBill() {
  render(<ExchangePage />);
  fireEvent.change(screen.getByPlaceholderText(/Bill number/), { target: { value: "FY26-000501" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /#FY26-000501/ }));
}

test("nine-day-old online bill delivered three days ago loads", async () => {
  mockBill.orderdate = daysAgo(9);
  mockOrder = { delivered_at: daysAgo(3) };
  await loadBill();
  expect(await screen.findByText(/Return items from Bill #FY26-000501/)).toBeInTheDocument();
  expect(toast.error).not.toHaveBeenCalled();
});

test("old in-store bill stays closed until the admin actively allows it", async () => {
  mockBill.orderdate = daysAgo(400);
  await loadBill();

  expect(await screen.findByText(/is 400 days old/)).toBeInTheDocument();
  expect(screen.queryByText(/Return items from Bill/)).not.toBeInTheDocument();
  expect(supabase.from).not.toHaveBeenCalledWith("bill_items");
  expect(mockActivity).toEqual([]);

  fireEvent.click(screen.getByRole("button", { name: "Allow Exchange" }));

  expect(await screen.findByText(/Return items from Bill #FY26-000501/)).toBeInTheDocument();
  expect(mockActivity).toHaveLength(1);
  expect(mockActivity[0].summary).toMatch(/FY26-000501.*400 days old/);
});

test("cancelling the warning leaves the bill unloaded and logs nothing", async () => {
  mockBill.orderdate = daysAgo(9);
  await loadBill();

  fireEvent.click(await screen.findByRole("button", { name: "Keep Closed" }));

  await waitFor(() => expect(screen.queryByRole("button", { name: "Allow Exchange" })).not.toBeInTheDocument());
  expect(screen.queryByText(/Return items from Bill/)).not.toBeInTheDocument();
  expect(supabase.from).not.toHaveBeenCalledWith("bill_items");
  expect(mockActivity).toEqual([]);
});

test("bill exactly at the window limit loads without a warning", async () => {
  mockBill.orderdate = daysAgo(7);
  await loadBill();
  expect(await screen.findByText(/Return items from Bill #FY26-000501/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Allow Exchange" })).not.toBeInTheDocument();
});

test("online bill not yet delivered is refused with no way to allow it", async () => {
  mockOrder = { delivered_at: null };
  await loadBill();
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Exchange window closed", {
    description: "This online order hasn't been delivered yet.",
  }));
  expect(screen.queryByRole("button", { name: "Allow Exchange" })).not.toBeInTheDocument();
  expect(screen.queryByText(/Return items from Bill/)).not.toBeInTheDocument();
  expect(supabase.rpc).not.toHaveBeenCalled();
});

test("delivered online bill past the window can be allowed, counted from delivery", async () => {
  mockBill.orderdate = daysAgo(20);
  mockOrder = { delivered_at: daysAgo(10) };
  await loadBill();
  expect(await screen.findByText(/was delivered 10 days ago/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Allow Exchange" }));
  expect(await screen.findByText(/Return items from Bill #FY26-000501/)).toBeInTheDocument();
});

async function confirmExchange() {
  await loadBill();
  await screen.findByText(/Return items from Bill #FY26-000501/);
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1" } });
  fireEvent.click(screen.getByRole("radio", { name: "No, add it back" }));
  fireEvent.click(screen.getByRole("button", { name: "Review & Confirm" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm Exchange" }));
}

test("a completed exchange is logged with the bill number, item count and credit, and no customer details", async () => {
  await confirmExchange();
  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());

  expect(mockActivity).toHaveLength(1);
  expect(mockActivity[0]).toMatchObject({ action: "create", entityType: "bill", entityId: "FY26-000501" });
  expect(mockActivity[0].summary).toBe("Exchange recorded on bill #FY26-000501 — 1 item, ₹1000.00 credit");
  expect(mockActivity[0].summary).not.toMatch(/Asha/);
});

test("a failed exchange is not logged", async () => {
  supabase.rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
  await confirmExchange();
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Exchange failed", expect.anything()));
  expect(mockActivity).toEqual([]);
  expect(mockNavigate).not.toHaveBeenCalled();
});

test("a past-window exchange that is allowed and completed gets one entry for each step", async () => {
  mockBill.orderdate = daysAgo(400);
  await loadBill();
  fireEvent.click(await screen.findByRole("button", { name: "Allow Exchange" }));
  await screen.findByText(/Return items from Bill #FY26-000501/);
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1" } });
  fireEvent.click(screen.getByRole("radio", { name: "No, add it back" }));
  fireEvent.click(screen.getByRole("button", { name: "Review & Confirm" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm Exchange" }));
  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());

  expect(mockActivity).toHaveLength(2);
  expect(mockActivity[0].summary).toMatch(/outside the/);
  expect(mockActivity[1].summary).toMatch(/^Exchange recorded/);
});

test("confirm calls exchange_record once and links the returned ids", async () => {
  await loadBill();
  await screen.findByText(/Return items from Bill #FY26-000501/);
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1" } });
  fireEvent.change(screen.getByPlaceholderText("e.g., size mismatch"), { target: { value: " size " } });
  fireEvent.click(screen.getByRole("radio", { name: "No, add it back" }));
  fireEvent.click(screen.getByRole("button", { name: "Review & Confirm" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm Exchange" }));

  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  expect(supabase.rpc).toHaveBeenCalledTimes(1);
  expect(supabase.rpc).toHaveBeenCalledWith("exchange_record", {
    p_billid: 501,
    p_customerid: 7,
    p_returndate: `${todayIST()}T12:00:00`,
    p_items: [{
      bill_item_id: 9001, quantity: 1, credit_amount: 1000, reason: "size",
      product_name: "Silk Kurta", product_code: "BC25001", variantid: "v-1",
    }],
  });
  expect(supabase.from).not.toHaveBeenCalledWith("manual_items");
  expect(mockNavigate.mock.calls[0][1].state.exchangeCredit.exchangeIds).toEqual([77]);
});

// Fabric sold by the metre goes back whole or not at all (schema/migration_exchange_fractional_qty.sql).
function fabricLine(quantity = 3.5) {
  mockTables.bill_items = {
    data: [{
      bill_item_id: 9002, billid: 501, product_name: "Cotton fabric", product_code: "BCX0101",
      category: "Fabric", quantity, mrp: 200, discount_total: 0, alteration_charge: 0,
      stitch_type: "unstitched", total: 200 * quantity, variantid: null, unit_type: "meter",
    }],
    error: null,
  };
  mockTables.manual_items = { data: [{ manual_item_id: "BCX0101", size: null, color: "Blue" }], error: null };
}

async function confirmWith(label) {
  await loadBill();
  await screen.findByText(/Return items from Bill #FY26-000501/);
  fireEvent.click(screen.getByRole("checkbox", { name: label }));
  fireEvent.click(screen.getByRole("radio", { name: "No, add it back" }));
  fireEvent.click(screen.getByRole("button", { name: "Review & Confirm" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm Exchange" }));
}

test("a 3.5 m fabric line offers only the whole length, and confirm sends 3.5 for the line total", async () => {
  fabricLine();
  await loadBill();
  await screen.findByText(/Return items from Bill #FY26-000501/);
  expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Return all 3.5" }));
  fireEvent.click(screen.getByRole("radio", { name: "No, add it back" }));
  fireEvent.click(screen.getByRole("button", { name: "Review & Confirm" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm Exchange" }));

  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  expect(supabase.rpc.mock.calls[0][1].p_items).toEqual([
    expect.objectContaining({ bill_item_id: 9002, quantity: 3.5, credit_amount: 700 }),
  ]);
});

test("a 2 m fabric line also goes back only whole", async () => {
  fabricLine(2);
  await loadBill();
  await screen.findByText(/Return items from Bill #FY26-000501/);
  expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Return all 2" }));
  fireEvent.click(screen.getByRole("radio", { name: "No, add it back" }));
  fireEvent.click(screen.getByRole("button", { name: "Review & Confirm" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm Exchange" }));
  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  expect(supabase.rpc.mock.calls[0][1].p_items[0]).toMatchObject({ quantity: 2, credit_amount: 400 });
});

test("a fabric line with 1 m returned earlier (before the whole-only rule) offers the 2.5 m left", async () => {
  fabricLine();
  mockTables.exchanges = { data: [{ original_bill_item_id: 9002, quantity: 1, credit_amount: 200 }], error: null, count: 0 };
  await confirmWith("Return all 2.5");
  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  expect(supabase.rpc.mock.calls[0][1].p_items[0]).toMatchObject({ quantity: 2.5, credit_amount: 500 });
});

test("unticking the whole length returns nothing", async () => {
  fabricLine();
  await loadBill();
  await screen.findByText(/Return items from Bill #FY26-000501/);
  const box = screen.getByRole("checkbox", { name: "Return all 3.5" });
  fireEvent.click(box);
  expect(box).toBeChecked();
  fireEvent.click(box);
  expect(box).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Review & Confirm" })).toBeDisabled();
});

test("a piece line takes whole numbers only", async () => {
  mockTables.bill_items.data[0] = { ...mockTables.bill_items.data[0], quantity: 3, total: 3000 };
  await loadBill();
  await screen.findByText(/Return items from Bill #FY26-000501/);
  const qty = screen.getByRole("spinbutton");
  fireEvent.change(qty, { target: { value: "1.5" } });
  expect(qty).toHaveValue(1);
  expect(screen.queryByRole("checkbox", { name: /Return all/ })).not.toBeInTheDocument();
});

test("a part-length refusal is shown in words", async () => {
  fabricLine();
  supabase.rpc.mockResolvedValue({ data: null, error: { message: "EXCHANGE_WHOLE_LINE" } });
  await confirmWith("Return all 3.5");
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Exchange failed", {
    description: expect.stringMatching(/^Fabric goes back whole/),
  }));
});

// Picks one piece on the loaded bill and answers the shelf question.
async function pickPiece(shelfAnswer = "No, add it back") {
  await screen.findByText(/Return items from Bill #FY26-000501/);
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1" } });
  if (shelfAnswer) fireEvent.click(screen.getByRole("radio", { name: shelfAnswer }));
}

async function confirmPicked() {
  fireEvent.click(screen.getByRole("button", { name: "Review & Confirm" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm Exchange" }));
}

test("?bill=<billid> loads that bill without a search, through the delivery-window check", async () => {
  mockSearch = "?bill=501";
  mockTables.bills = { data: mockBill, error: null }; // .maybeSingle() of the one bill
  mockOrder = { delivered_at: daysAgo(2) };
  render(<ExchangePage />);
  await screen.findByText(/Return items from Bill #FY26-000501/);
  expect(screen.getAllByText(/Customer:/)[0]).toHaveTextContent("Asha K");
  expect(supabase.from).toHaveBeenCalledWith("orders");
});

test("?bill= for a bill that is not fully paid says so and stays on the search", async () => {
  mockSearch = "?bill=999";
  mockTables.bills = { data: null, error: null };
  render(<ExchangePage />);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Bill not found", expect.anything()));
  expect(screen.getByPlaceholderText(/Bill number/)).toBeInTheDocument();
});

test("Review & Confirm waits for the shelf question", async () => {
  await loadBill();
  await pickPiece(null);
  expect(screen.getByRole("button", { name: "Review & Confirm" })).toBeDisabled();
  fireEvent.click(screen.getByRole("radio", { name: "Yes, already counted" }));
  expect(screen.getByRole("button", { name: "Review & Confirm" })).toBeEnabled();
});

test("a piece already on the shelf sends p_restock false and the chosen return date", async () => {
  mockBill.orderdate = daysAgo(5);
  await loadBill();
  await pickPiece("Yes, already counted");
  const yesterday = todayIST(new Date(Date.now() - 24 * 3600 * 1000));
  fireEvent.change(screen.getByLabelText("Return date"), { target: { value: yesterday } });
  await confirmPicked();
  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  expect(supabase.rpc.mock.calls[0][1]).toMatchObject({ p_returndate: `${yesterday}T12:00:00`, p_restock: false });
});

test("a return date after today or before the bill blocks confirm", async () => {
  mockBill.orderdate = daysAgo(1);
  await loadBill();
  await pickPiece();
  fireEvent.change(screen.getByLabelText("Return date"), { target: { value: "2000-01-01" } });
  expect(screen.getByRole("button", { name: "Review & Confirm" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Return date"), { target: { value: "2999-01-01" } });
  expect(screen.getByRole("button", { name: "Review & Confirm" })).toBeDisabled();
});

test("a database without p_restock names the migration and saves nothing", async () => {
  supabase.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "no function" } });
  await loadBill();
  await pickPiece("Yes, already counted");
  await confirmPicked();
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Exchange failed", {
    description: expect.stringContaining("schema/migration_exchange_record_restock.sql"),
  }));
  expect(mockNavigate).not.toHaveBeenCalled();
});

test("straight swap at our cost asks the bill screen to trim to the credit", async () => {
  await loadBill();
  await pickPiece();
  fireEvent.click(screen.getByRole("checkbox", { name: /Straight swap at our cost/ }));
  await confirmPicked();
  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  expect(mockNavigate.mock.calls[0][1].state.exchangeCredit.trimToCredit).toBe(true);
});

test("without straight swap the bill screen gets no trim", async () => {
  await loadBill();
  await pickPiece();
  await confirmPicked();
  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  expect(mockNavigate.mock.calls[0][1].state.exchangeCredit).not.toHaveProperty("trimToCredit");
  expect(supabase.rpc.mock.calls[0][1]).not.toHaveProperty("p_restock");
});

test("buildExchangeRecordArgs sends p_restock only when the piece is on the shelf", () => {
  const base = {
    bill: { billid: 1, customerid: null },
    items: [{ bill_item_id: 2, returnQty: 1, creditAmount: 10, product_name: "A", product_code: "BC1", variantid: "v" }],
    reasonMap: {},
    returnDate: "2026-12-12",
  };
  expect(buildExchangeRecordArgs({ ...base, onShelf: false })).not.toHaveProperty("p_restock");
  expect(buildExchangeRecordArgs({ ...base, onShelf: true })).toMatchObject({
    p_customerid: null, p_returndate: "2026-12-12T12:00:00", p_restock: false,
  });
});
