import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { supabase } from "lib/supabaseClient";
import NewArrivals from "../components/home/NewArrivals";
import DiwaliRail from "../components/home/DiwaliRail";
import { RAIL_PRODUCT_COLUMNS } from "../components/home/ProductRail";
import { getCollection } from "../lib/collections";
import { IN_STOCK_EMBED, RAIL_SIZE } from "../lib/homeRails";

jest.mock("lib/supabaseClient", () => ({ supabase: { from: jest.fn() } }));
jest.mock("../components/ProductCard", () => (props) => (
  <div data-testid="product-card">{props.product.productid}</div>
));

// A chainable query whose every filter is a spy; awaiting it resolves to `rows`.
function mockQuery(rows = []) {
  const q = {};
  ["select", "in", "gt", "order", "limit"].forEach((m) => {
    q[m] = jest.fn(() => q);
  });
  q.then = (resolve) => resolve({ data: rows });
  supabase.from.mockReturnValue(q);
  return q;
}

describe("home rails show only in-stock pieces", () => {
  it("select an inner variant embed that the stock filter applies to", () => {
    expect(RAIL_PRODUCT_COLUMNS).toContain("productsizecolors(stock)");
    expect(RAIL_PRODUCT_COLUMNS).toContain(IN_STOCK_EMBED);
    expect(IN_STOCK_EMBED).toBe("in_stock:productsizecolors!inner(productid)");
  });

  it("New Arrivals filters to stock > 0 in the query", async () => {
    const q = mockQuery();
    render(<MemoryRouter><NewArrivals /></MemoryRouter>);
    await waitFor(() => expect(q.limit).toHaveBeenCalledWith(RAIL_SIZE));
    expect(q.gt).toHaveBeenCalledWith("in_stock.stock", 0);
  });

  it("the curated rail looks past sold-out picks to fill up, in curated order", async () => {
    const ids = getCollection("diwali").productIds;
    // The first pick is sold out (the query leaves it out); the rest come back in database order.
    const q = mockQuery(ids.slice(1).reverse().map((productid) => ({ productid })));
    render(<MemoryRouter><DiwaliRail /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByTestId("product-card")).toHaveLength(RAIL_SIZE));
    expect(q.gt).toHaveBeenCalledWith("in_stock.stock", 0);
    expect(q.in).toHaveBeenCalledWith("productid", ids);
    expect(screen.getAllByTestId("product-card").map((c) => c.textContent)).toEqual(ids.slice(1, RAIL_SIZE + 1));
  });
});
