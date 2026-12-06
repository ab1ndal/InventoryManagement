import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import CollectionPage from "../pages/CollectionPage";
import { getCollection } from "../lib/collections";

jest.mock("../pages/ShopPage", () => (props) => (
  <div data-testid="shop-page">
    {props.title}|{(props.scopeCategoryIds || []).join(",")}|{(props.scopeProductIds || []).join(",")}|
    {(props.scopeSizes || []).join(",")}|{(props.scopeColors || []).join(",")}
  </div>
));

jest.mock("lib/supabaseClient", () => ({ supabase: { from: jest.fn() } }));
const { supabase } = require("lib/supabaseClient");

// Segment pages resolve their product list with one query; `result` is its response.
function mockSegmentQuery(result) {
  const builder = {
    select: () => builder,
    or: () => builder,
    order: () => builder,
    limit: () => Promise.resolve(result),
  };
  supabase.from.mockReturnValue(builder);
}

// A collection with no membership yet (none is configured today).
jest.mock("../lib/collections", () => {
  const actual = jest.requireActual("../lib/collections");
  return {
    ...actual,
    getCollection: (slug) =>
      slug === "kids" ? { slug: "kids", title: "Kids", categoryIds: [] } : actual.getCollection(slug),
  };
});


function renderAt(slug) {
  return render(
    <MemoryRouter initialEntries={[`/collections/${slug}`]}>
      <Routes>
        <Route path="/collections/:slug" element={<CollectionPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe("CollectionPage", () => {
  it("renders the collection title", async () => {
    renderAt("kids");
    expect(await screen.findByText("Kids")).toBeInTheDocument();
  });

  it("treats a hidden collection as not found", async () => {
    renderAt("wedding");
    expect(await screen.findByText(/collection not found/i)).toBeInTheDocument();
  });

  it("shows the empty state when the collection has no membership", async () => {
    renderAt("kids");
    expect(
      await screen.findByText(/curated pieces coming soon/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /browse the full shop/i })).toHaveAttribute(
      "href",
      "/shop"
    );
  });

  it("renders a product-list collection as a filterable shop scoped to its products", () => {
    renderAt("diwali");
    const ids = getCollection("diwali").productIds;
    expect(screen.getByTestId("shop-page")).toHaveTextContent(`Shaadi Shimmer||${ids.join(",")}`);
  });

  it("renders a category collection as a filterable shop scoped to its categories", () => {
    renderAt("suits");
    expect(screen.getByTestId("shop-page")).toHaveTextContent("Suits|ST,RMS|");
  });

  it("renders a size collection as a filterable shop scoped to its sizes", () => {
    renderAt("plus-size");
    expect(screen.getByTestId("shop-page")).toHaveTextContent(
      "Plus Size|||3XL|46,4XL|48,5XL|50,6XL|52,7XL|54,8XL|56,9XL|58,10XL|60"
    );
  });

  it("limits a colour collection to its colour families", () => {
    renderAt("haldi");
    expect(screen.getByTestId("shop-page")).toHaveTextContent(
      "Genda Phool Haldi|ST,RMS,KUR,SHR,SKT-TOP,LE,SA,KP,SK,NHJ,C-KP|||Yellow,Orange"
    );
  });

  it("leads each wedding function page with the function links, current page marked", () => {
    renderAt("haldi");
    const nav = screen.getByRole("navigation", { name: /wedding functions/i });
    const links = Array.from(nav.querySelectorAll("a"));
    expect(links.map((a) => a.textContent)).toEqual([
      "Rishta Pakka",
      "Genda Phool Haldi",
      "Mehendi Masti",
      "Sangeet Sitaare",
      "Mama Ka Bhaat",
      "Dhoom Dhaam Shaadi",
      "Rangeen Raat",
      "Nayi Naveli",
    ]);
    expect(links[1]).toHaveAttribute("href", "/collections/haldi");
    expect(links[1]).toHaveAttribute("aria-current", "page");
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it("shows the function links on Shaadi Shimmer with none marked, and not on other pages", () => {
    renderAt("diwali");
    const nav = screen.getByRole("navigation", { name: /wedding functions/i });
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(0);
  });

  it("keeps the function links off ordinary collections", () => {
    renderAt("suits");
    expect(screen.queryByRole("navigation", { name: /wedding functions/i })).toBeNull();
  });

  it("shows an error, not an empty collection, when the segment query fails, and retries", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockSegmentQuery({ data: null, error: { message: "timeout" } });
    renderAt("shaadi");
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load products/i);
    expect(screen.queryByText(/coming soon/i)).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Dhoom Dhaam Shaadi");
    expect(console.error).toHaveBeenCalledWith(
      "CollectionPage: segment product query failed",
      expect.objectContaining({ slug: "shaadi" })
    );
    console.error.mockRestore();

    mockSegmentQuery({ data: [{ productid: "BC9" }], error: null });
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByTestId("shop-page")).toHaveTextContent("Dhoom Dhaam Shaadi||BC9|");
  });

  it("shows coming soon only when the segment query returns no products", async () => {
    mockSegmentQuery({ data: [], error: null });
    renderAt("shaadi");
    expect(await screen.findByText(/curated pieces coming soon/i)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a not-found state for an unknown slug", async () => {
    renderAt("nope");
    expect(await screen.findByText(/collection not found/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /browse all collections/i })).toHaveAttribute(
      "href",
      "/collections"
    );
  });
});
