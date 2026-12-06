import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { supabase } from "lib/supabaseClient";
import CategoryBand, { pickBandEntries } from "../components/home/CategoryBand";

jest.mock("lib/supabaseClient", () => ({ supabase: { from: jest.fn() } }));
jest.mock("../lib/productImage", () => ({
  getProductImageUrl: (id) => Promise.resolve(`https://img.test/${id}.webp`),
}));


const LINKS = [
  { label: "Sarees", to: "/collections/sarees" },
  { label: "Men", to: "/collections/men" },
  { label: "Gowns", to: "/collections/gowns" },
  { label: "Shop All", to: "/shop" },
];
const COLLECTIONS = [
  { slug: "sarees", categoryIds: ["SA"] },
  { slug: "men", categoryIds: ["SW", "KP"] },
  { slug: "gowns", categoryIds: ["GWN"] },
];
// Newest first, as the loader queries them.
const PRODUCTS = [
  { productid: "BC9", categoryid: "KP" },
  { productid: "BC8", categoryid: "SA" },
  { productid: "BC7", categoryid: "SW" },
];

describe("pickBandEntries", () => {
  it("keeps nav order, maps each category link to its collection's newest product, drops empty ones", () => {
    expect(pickBandEntries(LINKS, COLLECTIONS, PRODUCTS)).toEqual([
      { label: "Sarees", to: "/collections/sarees", newestProductId: "BC8" },
      { label: "Men", to: "/collections/men", newestProductId: "BC9" },
    ]);
  });
});

// Answers each collection's newest-product query from this list (newest first), the way PostgREST
// would: rows in the requested categories, first `limit` of them.
function mockProducts(rows) {
  supabase.from.mockImplementation(() => {
    let ids = [];
    const query = {
      select: () => query,
      in: (_col, values) => {
        ids = values;
        return query;
      },
      order: () => query,
      limit: (n) => Promise.resolve({ data: rows.filter((r) => ids.includes(r.categoryid)).slice(0, n), error: null }),
    };
    return query;
  });
}

describe("CategoryBand", () => {
  beforeEach(() => {
    mockProducts([
      { productid: "BC20", categoryid: "SA" },
      { productid: "BC19", categoryid: "LE" },
    ]);
  });

  it("finds a collection whose newest product is behind more than 1000 newer ones", async () => {
    // Supabase returns at most 1000 rows per response, so reading every product
    // newest first never reached the lehenga.
    const newerSarees = Array.from({ length: 1000 }, (_, i) => ({ productid: `BC${5000 - i}`, categoryid: "SA" }));
    mockProducts([...newerSarees, { productid: "BC1", categoryid: "LE" }]);
    render(
      <MemoryRouter>
        <CategoryBand />
      </MemoryRouter>
    );
    expect(await screen.findByRole("link", { name: /lehengas/i })).toHaveAttribute("href", "/collections/lehengas");
  });

  it("leads with the Shaadi Shimmer and links icons to category collections", async () => {
    render(
      <MemoryRouter>
        <CategoryBand />
      </MemoryRouter>
    );
    expect(await screen.findByRole("link", { name: /sarees/i })).toHaveAttribute(
      "href",
      "/collections/sarees"
    );
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveAttribute("href", "/collections/diwali");
    expect(links[0]).toHaveTextContent(/shaadi shimmer/i);
    expect(screen.getByRole("link", { name: /lehengas/i })).toHaveAttribute("href", "/collections/lehengas");
    // No products in these categories in the mock, so no icon.
    expect(screen.queryByRole("link", { name: /^men$/i })).toBeNull();
  });
});
