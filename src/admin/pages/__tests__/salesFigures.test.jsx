import { act, fireEvent, render, screen } from "@testing-library/react";
import DashboardPage from "../DashboardPage";
import { MonthlySales } from "../AdminPage";

// A real server refuses a request listing more than about 640 ids.
const URL_LIMIT = 640;
// Supabase returns at most this many rows per request, without an error.
const ROW_CAP = 1000;
const mockVariantList = (n) => Array.from({ length: n }, (_, i) => `variant-${i}`);
const mockDb = { costLookups: [], failCosts: false, variants: mockVariantList(700), rpcCalls: [], rpcReplies: [] };
// The dashboard reads each period through the dashboard_period RPC (schema/test_dashboard_period.sql
// tests its filters and costs); rpcReplies lets a test hold a reply back.
const mockPeriod = {
  bills: [{ billid: 1, net_amount: 7000, orderdate: "2026-06-11T10:00:00", applied_codes: [] }],
  items: [{ billid: 1, product_code: "BC26001", variantid: "v1", quantity: 1, total: 7000, discount_total: 0, category: "Saree", cost_price: 1400 }],
};
const mockRpc = (fn, args) => {
  mockDb.rpcCalls.push({ fn, ...args });
  const next = mockDb.rpcReplies.shift();
  if (next) return next;
  return Promise.resolve(mockDb.failCosts ? { data: null, error: { message: "boom" } } : { data: mockPeriod, error: null });
};

// A live sale, a draft, a cancelled finalized bill and an old bill with no status. Only the
// live sale and the old bill are sales; the filters below run as PostgREST would run them.
const mockBills = [
  { billid: 1, net_amount: 7000, orderdate: "2026-06-11", finalized: true, paymentstatus: "finalized" },
  { billid: 2, net_amount: 500, orderdate: "2026-06-12", finalized: false, paymentstatus: "draft" },
  { billid: 3, net_amount: 900, orderdate: "2026-06-13", finalized: true, paymentstatus: "cancelled" },
  { billid: 4, net_amount: 60, orderdate: "2026-06-14", finalized: true, paymentstatus: null },
];
const sqlEq = (a, b) => (a == null || b == null ? null : String(a) === String(b));
const orTerm = (part) => {
  const [col, op, val] = part.split(".");
  return (row) =>
    op === "is" ? row[col] == null
    : op === "neq" ? sqlEq(row[col], val) === false
    : sqlEq(row[col], val) === true;
};

const mockChain = (table) => {
  let listed = null;
  const filters = [];
  const reply = (from = 0) => {
    if (table === "bills") {
      return { data: mockBills.filter((b) => filters.every((f) => f(b))), error: null };
    }
    if (table === "bill_items") {
      const rows = mockDb.variants.map((variantid) => ({ billid: 1, product_code: "BC26001", variantid, quantity: 1 }));
      return { data: rows.slice(from, Math.min(rangeTo + 1, from + ROW_CAP)), error: null };
    }
    if (table === "variant_costs") {
      mockDb.costLookups.push(listed.length);
      if (mockDb.failCosts || listed.length > URL_LIMIT) return { data: null, error: { message: "400 Bad Request" } };
      return { data: listed.map((variantid) => ({ variantid, purchaseprice: 2 })), error: null };
    }
    return { data: [], error: null };
  };
  let rangeFrom = 0;
  let rangeTo = Infinity;
  const chain = {
    select: () => chain,
    eq: (col, val) => {
      filters.push((row) => sqlEq(row[col], val) === true);
      return chain;
    },
    or: (expr) => {
      const terms = expr.split(",").map(orTerm);
      filters.push((row) => terms.some((t) => t(row)));
      return chain;
    },
    gte: () => chain,
    lt: () => chain,
    order: () => chain,
    limit: () => chain,
    in: (_col, values) => {
      listed = values;
      return chain;
    },
    range: (from, to) => {
      rangeFrom = from;
      rangeTo = to;
      return chain;
    },
    then: (res, rej) => Promise.resolve(reply(rangeFrom)).then(res, rej),
  };
  return chain;
};

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: { from: (table) => mockChain(table), rpc: (fn, args) => mockRpc(fn, args) },
}));

jest.mock("sonner", () => ({ toast: { error: () => {} } }));

// Only the figures matter here, not the charts and tables that draw them.
jest.mock("../../components/dashboard/KpiCards", () => ({ current, loading }) => (
  <div>
    {!loading && `Costs ${current.items.reduce((sum, item) => sum + item.cost_price, 0)}`}
    {!loading && ` Sales ${current.bills.reduce((sum, bill) => sum + bill.net_amount, 0)}`}
  </div>
));
jest.mock("../../components/dashboard/RevenueChart", () => () => null);
jest.mock("../../components/dashboard/CategoryBreakdown", () => () => null);
jest.mock("../../components/dashboard/DiscountTable", () => () => null);
jest.mock("../../components/dashboard/HistoricalTrends", () => () => null);
jest.mock("../../components/dashboard/DashboardFilters", () => ({ onToggleComparison }) => (
  <button onClick={onToggleComparison}>Compare</button>
));
jest.mock("../CategoriesPage", () => () => null);
jest.mock("../SalespersonsPage", () => () => null);
jest.mock("../../components/attributes/AttributesTab", () => () => null);
jest.mock("../../components/AdminInvites", () => () => null);

beforeEach(() => {
  mockDb.costLookups = [];
  mockDb.failCosts = false;
  mockDb.variants = mockVariantList(700);
  mockDb.rpcCalls = [];
  mockDb.rpcReplies = [];
});

test("the dashboard loads the selected FY with one dashboard_period call", async () => {
  render(<DashboardPage />);

  expect(await screen.findByText(/Costs 1400/)).toBeInTheDocument();
  expect(mockDb.rpcCalls).toEqual([{ fn: "dashboard_period", p_start: "2026-04-01", p_end: "2027-04-01" }]);
  expect(mockDb.costLookups).toEqual([]);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("the dashboard says up to which date bills are entered", async () => {
  render(<DashboardPage />);

  expect(await screen.findByText("Bills entered up to 11/06/2026")).toBeInTheDocument();
});

test("turning the comparison on keeps the current figures while the prior FY loads", async () => {
  render(<DashboardPage />);
  expect(await screen.findByText(/Costs 1400/)).toBeInTheDocument();

  let releasePrior;
  mockDb.rpcReplies.push(new Promise((resolve) => { releasePrior = resolve; }));
  fireEvent.click(screen.getByText("Compare"));

  expect(mockDb.rpcCalls[1]).toEqual({ fn: "dashboard_period", p_start: "2025-04-01", p_end: "2026-04-01" });
  expect(screen.getByText(/Costs 1400/)).toBeInTheDocument();
  await act(async () => releasePrior({ data: mockPeriod, error: null }));
  expect(screen.getByText(/Costs 1400/)).toBeInTheDocument();
  expect(mockDb.rpcCalls).toHaveLength(2);
});

test("the dashboard hides its figures and says so when they fail to load", async () => {
  mockDb.failCosts = true;
  render(<DashboardPage />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Figures did not load");
  expect(screen.queryByText(/Costs/)).not.toBeInTheDocument();
});

test("Monthly Sales adds up costs for 700 products without one over-long request", async () => {
  render(<MonthlySales />);

  // 7060 of sales less 700 products at 2 each.
  expect(await screen.findByText(/5,660/)).toBeInTheDocument();
  expect(mockDb.costLookups).toEqual([300, 300, 100]);
});

test("Monthly Sales says so when its figures fail, instead of showing no sales", async () => {
  mockDb.failCosts = true;
  render(<MonthlySales />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Figures did not load");
  expect(screen.queryByText("No sales data found.")).not.toBeInTheDocument();
});

test("Monthly Sales counts live sales only, not drafts or cancelled bills", async () => {
  render(<MonthlySales />);

  expect(await screen.findByText(/7,060/)).toBeInTheDocument();
  expect(screen.queryByText(/8,460/)).not.toBeInTheDocument();
});

test("Monthly Sales counts the cost of every bill item past the first 1000", async () => {
  mockDb.variants = mockVariantList(1074);
  render(<MonthlySales />);

  // 7060 of sales less 1074 items at 2 each. With only the first 1000 items it showed 5,060.
  expect(await screen.findByText(/4,912/)).toBeInTheDocument();
});
