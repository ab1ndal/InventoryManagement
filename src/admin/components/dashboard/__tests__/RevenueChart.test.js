import { render, screen } from "@testing-library/react";
import RevenueChart from "../RevenueChart";

// Mock the Plotly factory so we don't render a real chart in jsdom.
jest.mock("react-plotly.js/factory", () => () => (props) => (
  <div
    data-testid="plot"
    data-traces={props.data.length}
    data-margin={JSON.stringify(props.data[props.data.length - 1].y)}
    data-months={JSON.stringify(props.data[props.data.length - 1].x)}
  />
));
jest.mock("plotly.js-basic-dist-min", () => ({}));


const period = (rev) => ({
  bills: [{ billid: 1, orderdate: "2026-04-10T00:00:00Z", net_amount: rev }],
  items: [{ billid: 1, total: rev, cost_price: rev * 0.4, quantity: 1 }],
});

test("renders three traces: prior bars, current bars, margin line", () => {
  render(
    <RevenueChart
      current={period(1000)}
      prior={period(800)}
      range={{ startYear: 2026, fromIdx: 0, toIdx: 11 }}
      loading={false}
      showComparison
    />
  );
  expect(screen.getByTestId("plot").getAttribute("data-traces")).toBe("3");
});

test("drops the prior-year bars when showComparison is off", () => {
  render(
    <RevenueChart
      current={period(1000)}
      prior={period(800)}
      range={{ startYear: 2026, fromIdx: 0, toIdx: 11 }}
      loading={false}
    />
  );
  expect(screen.getByTestId("plot").getAttribute("data-traces")).toBe("2");
});

test("renders loading state when loading=true", () => {
  render(
    <RevenueChart
      current={period(1000)}
      prior={period(800)}
      range={{ startYear: 2026, fromIdx: 0, toIdx: 11 }}
      loading={true}
    />
  );
  expect(screen.getByText(/loading/i)).toBeInTheDocument();
});

test("margin line stops at the current month and that month is marked partial", () => {
  render(
    <RevenueChart
      current={period(1000)}
      range={{ startYear: 2026, fromIdx: 0, toIdx: 11 }}
      loading={false}
      today={new Date(2026, 5, 15)}
    />
  );
  const plot = screen.getByTestId("plot");
  const margin = JSON.parse(plot.getAttribute("data-margin"));
  expect(margin[0]).toBe(60); // Apr: 1000 revenue, 400 cost
  expect(margin[2]).toBe(0); // Jun, in progress, no sales yet
  expect(margin.slice(3)).toEqual(Array(9).fill(null)); // Jul..Mar not reached
  expect(JSON.parse(plot.getAttribute("data-months"))[2]).toBe("Jun*");
  expect(screen.getByText(/Jun is in progress/)).toBeInTheDocument();
});

test("a past FY shows every month's margin and no partial note", () => {
  render(
    <RevenueChart
      current={period(1000)}
      range={{ startYear: 2025, fromIdx: 0, toIdx: 11 }}
      loading={false}
      today={new Date(2026, 5, 15)}
    />
  );
  const margin = JSON.parse(screen.getByTestId("plot").getAttribute("data-margin"));
  expect(margin.every((m) => m !== null)).toBe(true);
  expect(screen.queryByText(/in progress/)).not.toBeInTheDocument();
});
