import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import CollectionPage from "../pages/CollectionPage";
import { getCollection } from "../lib/collections";

const mockShopPage = (props) => (
  <div data-testid="shop-page">
    {props.title}|{(props.scopeCategoryIds || []).join(",")}|{(props.scopeProductIds || []).join(",")}|
    {(props.scopeSizes || []).join(",")}|{(props.scopeColors || []).join(",")}
    {props.featuredSort ? "|featured" : ""}
  </div>
);
jest.mock("../pages/ShopPage", () => ({
  ...jest.requireActual("../pages/ShopPage"),
  __esModule: true,
  default: (props) => mockShopPage(props),
}));

jest.mock("lib/supabaseClient", () => ({ supabase: { from: jest.fn() } }));
const { supabase } = require("lib/supabaseClient");

// Segment pages resolve their product list with one query; `result` is its response.
function mockSegmentQuery(result) {
  const calls = [];
  const builder = {
    select: (...a) => {
      calls.push(["select", ...a]);
      return builder;
    },
    or: () => builder,
    order: (...a) => {
      calls.push(["order", ...a]);
      return builder;
    },
    limit: (...a) => {
      calls.push(["limit", ...a]);
      return Promise.resolve(result);
    },
  };
  supabase.from.mockReturnValue(builder);
  return calls;
}

// A collection with no membership yet (none is configured today).
jest.mock("../lib/collections", () => {
  const actual = jest.requireActual("../lib/collections");
  return {
    ...actual,
    getCollection: (slug) =>
      slug === "kids" ? { slug: "kids", title: "Kids", description: "Kids wear", categoryIds: [] } : actual.getCollection(slug),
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

    mockSegmentQuery({ data: [{ productid: "BC9", categoryid: "LE" }], error: null });
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByTestId("shop-page")).toHaveTextContent("Dhoom Dhaam Shaadi||BC9|");
  });

  it("holds a segment page's place with its title and card placeholders while its list loads", async () => {
    mockSegmentQuery(new Promise(() => {}));
    renderAt("shaadi");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Dhoom Dhaam Shaadi");
    expect(screen.getAllByTestId("product-placeholder")).toHaveLength(8);
    expect(screen.getByTestId("filters-placeholder")).toBeInTheDocument();
  });

  it("passes a segment page's products in the wedding Featured order", async () => {
    const calls = mockSegmentQuery({
      data: [
        { productid: "BC25900", categoryid: "S3P" },
        { productid: "BC251000", categoryid: "S2P" },
        { productid: "BC25500", categoryid: "LE" },
        { productid: "BC25400", categoryid: "SHR" },
        { productid: "BC25300", categoryid: "SA" },
      ],
      error: null,
    });
    renderAt("shaadi");
    expect(await screen.findByTestId("shop-page")).toHaveTextContent(
      "Dhoom Dhaam Shaadi||BC25500,BC251000,BC25400,BC25300,BC25900|"
    );
    expect(calls).toContainEqual(["select", "productid, categoryid"]);
    expect(calls).toContainEqual(["limit", 1000]);
    expect(calls.some(([m]) => m === "order")).toBe(false);
  });

  it("keeps a segment page's list within the scoped-list cap", async () => {
    const data = Array.from({ length: 250 }, (_, i) => ({ productid: `BC25${100 + i}`, categoryid: "LE" }));
    mockSegmentQuery({ data, error: null });
    renderAt("shaadi");
    const ids = (await screen.findByTestId("shop-page")).textContent.split("|")[2].split(",");
    expect(ids).toHaveLength(200);
    expect(ids[0]).toBe("BC25349");
  });

  it("logs when a segment query returns a full, possibly cut, response", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    const data = Array.from({ length: 1000 }, (_, i) => ({ productid: `BC25${1000 + i}`, categoryid: "LE" }));
    mockSegmentQuery({ data, error: null });
    renderAt("shaadi");
    await screen.findByTestId("shop-page");
    expect(console.error).toHaveBeenCalledWith(
      "CollectionPage: segment products may be truncated",
      expect.objectContaining({ slug: "shaadi", rows: 1000 })
    );
    console.error.mockRestore();
  });

  it("gives category wedding pages the wedding Featured sort", () => {
    ["sangeet", "haldi", "nayi-dulhan"].forEach((slug) => {
      const { unmount } = renderAt(slug);
      expect(screen.getByTestId("shop-page")).toHaveTextContent(/\|featured$/);
      unmount();
    });
  });

  it("keeps Shaadi Shimmer on its curated order, off the wedding Featured sort", () => {
    renderAt("diwali");
    expect(screen.getByTestId("shop-page")).not.toHaveTextContent("featured");
  });

  it("keeps ordinary category collections off the wedding Featured sort", () => {
    renderAt("suits");
    expect(screen.getByTestId("shop-page")).not.toHaveTextContent("featured");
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
