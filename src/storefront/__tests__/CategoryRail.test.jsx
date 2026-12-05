import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { supabase } from "lib/supabaseClient";
import CategoryRail from "../components/home/CategoryRail";

jest.mock("lib/supabaseClient", () => ({ supabase: { from: jest.fn() } }));
jest.mock("../components/home/ProductRail", () => {
  const Rail = (props) => (
    <div data-testid="rail" data-href={props.viewAllHref}>
      {props.title}
    </div>
  );
  return {
    __esModule: true,
    default: Rail,
    RAIL_PRODUCT_COLUMNS: "productid",
    RAIL_SIZE: 12,
    IN_STOCK_COLUMN: "in_stock.stock",
  };
});

// A chainable query whose every filter is a spy; awaiting it resolves to no rows.
function mockQuery() {
  const q = {};
  ["select", "in", "lte", "gt", "order", "limit"].forEach((m) => {
    q[m] = jest.fn(() => q);
  });
  q.then = (resolve) => resolve({ data: [] });
  supabase.from.mockReturnValue(q);
  return q;
}

describe("CategoryRail", () => {
  it("queries every category in the collection and links View all to it", async () => {
    const q = mockQuery();
    render(<CategoryRail slug="men" title="Men" />);
    await waitFor(() => expect(q.in).toHaveBeenCalled());
    expect(q.in).toHaveBeenCalledWith("categoryid", expect.arrayContaining(["SW", "KP"]));
    expect(screen.getByTestId("rail")).toHaveAttribute("data-href", "/collections/men");
  });

  it("caps the price when given maxPrice and opens the collection with the same filter", async () => {
    const q = mockQuery();
    render(<CategoryRail slug="sarees" title="Sarees under ₹2,000" maxPrice={1999} />);
    await waitFor(() => expect(q.lte).toHaveBeenCalledWith("retailprice", 1999));
    expect(screen.getByTestId("rail")).toHaveAttribute("data-href", "/collections/sarees?max=1999");
  });

  it("asks only for products with a variant in stock, so the rail fills with buyable pieces", async () => {
    const q = mockQuery();
    render(<CategoryRail slug="kurta-pajama" title="Kurta Pajama under ₹2,000" maxPrice={1999} />);
    await waitFor(() => expect(q.limit).toHaveBeenCalledWith(12));
    expect(q.gt).toHaveBeenCalledWith("in_stock.stock", 0);
  });
});
