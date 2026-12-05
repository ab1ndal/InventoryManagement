import { render, screen } from "@testing-library/react";
import KpiCards from "../KpiCards";

const current = {
  bills: [{ billid: 1, net_amount: 1500 }, { billid: 2, net_amount: 500 }],
  items: [{ billid: 1, total: 2000, cost_price: 500, quantity: 1, discount_total: 100 }],
};
const prior = {
  bills: [{ billid: 9, net_amount: 1000 }],
  items: [{ billid: 9, total: 1000, cost_price: 400, quantity: 1, discount_total: 50 }],
};

test("renders six KPI cards with revenue figure", () => {
  render(<KpiCards current={current} prior={prior} loading={false} />);
  expect(screen.getByText("Revenue")).toBeInTheDocument();
  expect(screen.getByText("Gross Margin %")).toBeInTheDocument();
  expect(screen.getByText("Profit")).toBeInTheDocument();
  // revenue 2000 -> ₹2,000 (en-IN grouping)
  expect(screen.getByText("₹2,000")).toBeInTheDocument();
});

test("shows skeleton text while loading", () => {
  render(<KpiCards current={current} prior={prior} loading={true} />);
  expect(screen.getByText(/loading/i)).toBeInTheDocument();
});

test("with the comparison off there is no bare 'vs prior FY' and no change badge", () => {
  render(<KpiCards current={current} prior={prior} loading={false} showComparison={false} />);
  expect(screen.queryByText("vs prior FY")).not.toBeInTheDocument();
  expect(screen.queryByText("—")).not.toBeInTheDocument();
});

test("with the comparison on each card shows its change against the prior FY", () => {
  render(<KpiCards current={current} prior={prior} loading={false} showComparison />);
  expect(screen.getAllByText("vs prior FY")).toHaveLength(3);
  expect(screen.getByTestId("kpi-Revenue")).toHaveTextContent("↑ 100%"); // 2000 vs 1000
});

const withMargin = (cost) => ({
  bills: [{ billid: 1, net_amount: 1000 }],
  items: [{ billid: 1, total: 1000, cost_price: cost, quantity: 1, discount_total: 0 }],
});

test.each([
  [400, "bg-white"], // 60%: within target
  [600, "bg-amber-50"], // 40%: below target
  [1200, "bg-red-50"], // -20%: a loss
])("gross margin card with cost %i is %s", (cost, tone) => {
  render(<KpiCards current={withMargin(cost)} prior={prior} loading={false} showComparison={false} />);
  expect(screen.getByTestId("kpi-Gross Margin %")).toHaveClass(tone);
});
