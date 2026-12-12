import React from "react";
import { render, screen, within } from "@testing-library/react";
import TrustBadges from "../components/TrustBadges";

const mockStats = { orders: 1050, customers: 450, designs: 850, since_year: 2017 };
jest.mock("../hooks/useTrustStats", () => ({ useTrustStats: () => mockStats }));

const itemLabels = (list) =>
  within(list).getAllByRole("listitem").map((li) => li.querySelector("span.font-semibold").textContent);

describe("TrustBadges", () => {
  it("home: shows the shop proof with live counts and the four promises", () => {
    render(<TrustBadges variant="home" />);
    expect(itemLabels(screen.getByRole("list", { name: "About our shop" }))).toEqual([
      "Since 2017",
      "1,050+ orders",
      "450+ customers",
      "850+ designs",
      "Real store",
      "Secure payments",
    ]);
    expect(screen.getByText("fulfilled in the past year")).toBeInTheDocument();
    expect(screen.getByText("served in the past year")).toBeInTheDocument();
    expect(screen.getByText("Sihani Gate, Ghaziabad")).toBeInTheDocument();
    expect(screen.getByText("via Cashfree")).toBeInTheDocument();
    expect(itemLabels(screen.getByRole("list", { name: "Our promise" }))).toEqual([
      "7-day returns",
      "Wrong or damaged?",
      "Ships in 2 working days",
      "Easy exchange",
    ]);
  });

  it("product: favours returns, payments, years and orders", () => {
    render(<TrustBadges variant="product" />);
    expect(itemLabels(screen.getByRole("list"))).toEqual(["7-day returns", "Secure payments", "Since 2017", "1,050+ orders"]);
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
