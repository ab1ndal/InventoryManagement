import React from "react";
import { render, screen, within } from "@testing-library/react";
import TrustBadges, { TrustHighlights, trustHighlights } from "../components/TrustBadges";

const PAST_YEAR = { orders: 1050, orders_mode: "past_year", customers: 450, customers_mode: "past_year", designs: 850, since_year: 2017 };
let mockStats = PAST_YEAR;
jest.mock("../hooks/useTrustStats", () => ({ useTrustStats: () => mockStats }));

beforeEach(() => {
  mockStats = PAST_YEAR;
});

const itemLabels = (list) =>
  within(list).getAllByRole("listitem").map((li) => li.querySelector("span.font-semibold").textContent);

describe("TrustBadges", () => {
  it("home: leads with the live counts, then the four promises of an online order", () => {
    render(<TrustBadges variant="home" />);
    const counts = screen.getByRole("list", { name: "Our shop in numbers" });
    expect(within(counts).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "1,050+ ordersorders fulfilled in the past year",
      "450+ customerscustomers served in the past year",
      "850+ designsdesigns in our shop",
    ]);
    expect(screen.getByText("fulfilled in the past year")).toBeInTheDocument();
    expect(screen.getByText("served in the past year")).toBeInTheDocument();
    const promises = screen.getByRole("list", { name: "Our promise" });
    expect(itemLabels(promises)).toEqual(["7-day returns", "Wrong or damaged?", "Ships in 2 days", "Free shipping"]);
    expect(screen.getByText("on ₹5,000 and above")).toBeInTheDocument();
    // Words only: the shop, its year and payments are told elsewhere on the page.
    expect(promises.querySelector("svg")).toBeNull();
    expect(screen.queryByText("Real store")).toBeNull();
  });

  it("product: favours returns, payments, years and orders", () => {
    render(<TrustBadges variant="product" />);
    expect(itemLabels(screen.getByRole("list"))).toEqual(["7-day returns", "Secure payments", "Since 2017", "1,050+ orders"]);
  });

  it("projected: orders on track for this year, customers served this year, on home and product", () => {
    mockStats = { ...PAST_YEAR, orders: 1200, orders_mode: "projected", customers: 680, customers_mode: "this_year" };
    const { unmount } = render(<TrustBadges variant="home" />);
    const counts = screen.getByRole("list", { name: "Our shop in numbers" });
    expect(counts).toHaveTextContent("1,200+ orders");
    expect(counts).toHaveTextContent("680+ customers");
    expect(screen.getByText("on track this year")).toBeInTheDocument();
    expect(screen.getByText("served this year")).toBeInTheDocument();
    unmount();

    render(<TrustBadges variant="product" />);
    expect(itemLabels(screen.getByRole("list"))[3]).toBe("1,200+ orders");
    expect(screen.getByText("on track this year")).toBeInTheDocument();
  });

  it("last year: fulfilled and served last year", () => {
    mockStats = { ...PAST_YEAR, orders_mode: "last_year", customers_mode: "last_year" };
    render(<TrustBadges variant="home" />);
    expect(screen.getByRole("list", { name: "Our shop in numbers" })).toHaveTextContent("1,050+ orders");
    expect(screen.getByText(/fulfilled last year/)).toBeInTheDocument();
    expect(screen.getByText(/served last year/)).toBeInTheDocument();
  });

  it("an unknown mode reads as the past year", () => {
    mockStats = { ...PAST_YEAR, orders_mode: "someday", customers_mode: undefined };
    render(<TrustBadges variant="home" />);
    expect(screen.getByRole("list", { name: "Our shop in numbers" })).toHaveTextContent("1,050+ orders");
    expect(screen.getByText("fulfilled in the past year")).toBeInTheDocument();
    expect(screen.getByText("served in the past year")).toBeInTheDocument();
  });

  it("checkout: payments, returns and the real store", () => {
    render(<TrustBadges variant="checkout" />);
    expect(itemLabels(screen.getByRole("list"))).toEqual(["Secure payments", "7-day returns", "Real store"]);
  });

  it.each(["home", "product", "checkout"])("%s: no links, buttons, ratings or blanket guarantees", (variant) => {
    const { container } = render(<TrustBadges variant={variant} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).not.toMatch(/★|rating|review|100%|guarantee|real photo/i);
  });

  it("uses readable bold labels, not fine print", () => {
    render(<TrustBadges variant="product" />);
    expect(screen.getByText("7-day returns")).toHaveClass("text-sm", "font-semibold");
  });
});

describe("home counts and the WhatsApp button", () => {
  let observed;
  beforeEach(() => {
    observed = null;
    global.IntersectionObserver = jest.fn((callback, options) => ({
      observe: (el) => (observed = { el, callback, options }),
      disconnect: jest.fn(),
    }));
  });
  afterEach(() => {
    delete global.IntersectionObserver;
  });

  it("flags the body while the counts sit in the bottom quarter, so the button steps aside", () => {
    const { unmount } = render(<TrustBadges variant="home" />);
    expect(observed.el).toBe(screen.getByRole("list", { name: "Our shop in numbers" }));
    expect(observed.options.rootMargin).toBe("-75% 0px 0px 0px");

    observed.callback([{ isIntersecting: true }]);
    expect(document.body.dataset.trustCounts).toBe("");
    observed.callback([{ isIntersecting: false }]);
    expect(document.body.dataset.trustCounts).toBeUndefined();

    observed.callback([{ isIntersecting: true }]);
    unmount();
    expect(document.body.dataset.trustCounts).toBeUndefined();
  });

  it("product badges never flag the body", () => {
    render(<TrustBadges variant="product" />);
    expect(observed).toBeNull();
  });
});

describe("trust highlights (announcement bar and product page line)", () => {
  const labels = (stats) => trustHighlights(stats).map((h) => h.label);

  it.each([
    ["projected", "1,050+ orders this year"],
    ["last_year", "1,050+ orders last year"],
    ["past_year", "1,050+ orders in 12 months"],
    ["someday", "1,050+ orders in 12 months"],
  ])("%s: years, a one-line orders count and returns", (orders_mode, orders) => {
    expect(labels({ ...PAST_YEAR, orders_mode })).toEqual(["Since 2017", orders, "7-day returns"]);
  });

  it.each(["bar", "chips"])("%s: one list of three facts, no links", (variant) => {
    render(<TrustHighlights variant={variant} />);
    expect(within(screen.getByRole("list", { name: "Shop facts" })).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
