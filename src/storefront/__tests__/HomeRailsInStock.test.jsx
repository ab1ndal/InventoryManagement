import { renderHook, waitFor } from "@testing-library/react";
import { supabase } from "lib/supabaseClient";
import useHomeRails from "../hooks/useHomeRails";
import { RAIL_PRODUCT_COLUMNS } from "../components/home/ProductRail";
import { IN_STOCK_EMBED, POOL_COLUMNS, POOL_PAGE } from "../lib/homeRails";

jest.mock("lib/supabaseClient", () => ({ supabase: { from: jest.fn() } }));

// A chainable query whose every filter is a spy; awaiting it resolves to `result`.
function query(result) {
  const q = {};
  ["select", "in", "gt", "order", "range"].forEach((m) => {
    q[m] = jest.fn(() => q);
  });
  q.then = (resolve) => resolve(result);
  return q;
}

const pool = [
  { productid: "BC25001", categoryid: "SA", retailprice: 1500 },
  { productid: "BC26001", categoryid: "KP", retailprice: 1200 },
];

describe("home rails show only in-stock pieces", () => {
  it("select an inner variant embed that the stock filter applies to", () => {
    expect(RAIL_PRODUCT_COLUMNS).toContain("productsizecolors(stock, color)");
    expect(RAIL_PRODUCT_COLUMNS).toContain(IN_STOCK_EMBED);
    expect(POOL_COLUMNS).toContain(IN_STOCK_EMBED);
    expect(IN_STOCK_EMBED).toBe("in_stock:productsizecolors!inner(productid)");
  });

  it("read the in-stock pool, then the cards for the planned ids, both filtered to stock > 0", async () => {
    const poolQuery = query({ data: pool });
    const cardsQuery = query({ data: pool.map(({ productid }) => ({ productid })) });
    supabase.from.mockReturnValueOnce(poolQuery).mockReturnValueOnce(cardsQuery);

    const { result } = renderHook(() => useHomeRails());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(poolQuery.select).toHaveBeenCalledWith(POOL_COLUMNS);
    expect(poolQuery.gt).toHaveBeenCalledWith("in_stock.stock", 0);
    expect(poolQuery.range).toHaveBeenCalledWith(0, POOL_PAGE - 1);
    expect(cardsQuery.gt).toHaveBeenCalledWith("in_stock.stock", 0);
    expect(cardsQuery.in).toHaveBeenCalledWith("productid", expect.arrayContaining(["BC25001", "BC26001"]));
    expect(result.current.newArrivals.map((p) => p.productid)).toEqual(["BC26001", "BC25001"]);
  });

  it("reads the next pool page when a page comes back full", async () => {
    const full = Array.from({ length: POOL_PAGE }, (_, i) => ({ productid: `BC25${i}`, categoryid: "TOP", retailprice: 1 }));
    const page1 = query({ data: full });
    const page2 = query({ data: [] });
    supabase.from.mockReturnValueOnce(page1).mockReturnValueOnce(page2).mockReturnValueOnce(query({ data: [] }));

    const { result } = renderHook(() => useHomeRails());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(page2.range).toHaveBeenCalledWith(POOL_PAGE, 2 * POOL_PAGE - 1);
  });

  it("logs a failed read and leaves the rails empty", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    supabase.from.mockReturnValueOnce(query({ data: null, error: { message: "boom" } }));

    const { result } = renderHook(() => useHomeRails());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.newArrivals).toEqual([]);
    expect(spy).toHaveBeenCalledWith("useHomeRails: home rails failed to load", expect.anything());
    spy.mockRestore();
  });
});
