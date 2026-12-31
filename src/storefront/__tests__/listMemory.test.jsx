import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, Link, Outlet, useNavigate } from "react-router-dom";
import { ListMemoryProvider } from "../context/ListMemoryContext";
import useShopFilters from "../hooks/useShopFilters";
import CollectionPage from "../pages/CollectionPage";
import { clearFilterOptionsCache } from "../hooks/filterOptionsCache";

jest.mock("lib/supabaseClient", () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));
jest.mock("../pages/ShopPage", () => ({
  __esModule: true,
  default: ({ scopeProductIds }) => <p>{scopeProductIds.join(" ")}</p>,
  ShopPageLoading: () => <p>loading</p>,
}));

const { supabase } = require("lib/supabaseClient");

let requests;
// While true, product requests never answer: what is on screen came from memory.
let hold;

beforeEach(() => {
  requests = 0;
  hold = false;
  clearFilterOptionsCache();
  supabase.rpc.mockResolvedValue({ data: null, error: null });
  supabase.from.mockImplementation(() => {
    let from = 0;
    const builder = {
      select: () => builder,
      or: () => builder,
      order: () => builder,
      limit: () => builder,
      range: (start) => {
        from = start;
        return builder;
      },
      then: (resolve) => {
        requests += 1;
        if (hold) return;
        const data = Array.from({ length: 24 }, (_, i) => ({ productid: `P${from + i}`, categoryid: "NHJ" }));
        resolve({ data, count: 100, error: null });
      },
    };
    return builder;
  });
});

function List() {
  const { products, loading, fetchNextPage, setSortBy } = useShopFilters();
  return (
    <>
      <p>{loading ? "loading" : `${products.length} cards`}</p>
      <button type="button" onClick={fetchNextPage}>more</button>
      <button type="button" onClick={() => setSortBy("price_asc")}>by price</button>
    </>
  );
}

function Shell() {
  const navigate = useNavigate();
  return (
    <>
      <Link to="/product">product</Link>
      <Link to="/shop">shop</Link>
      <button type="button" onClick={() => navigate(-1)}>back</button>
      <ListMemoryProvider>
        <Outlet />
      </ListMemoryProvider>
    </>
  );
}

function renderAt(url) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<Shell />}>
          <Route path="/shop" element={<List />} />
          <Route path="/collections/:slug" element={<CollectionPage />} />
          <Route path="/product" element={<p>a product</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
const follow = (name) => fireEvent.click(screen.getByRole("link", { name }));

test("Back shows every page the shopper had loaded, at once and without asking again", async () => {
  renderAt("/shop");
  await screen.findByText("24 cards");
  press("more");
  await screen.findByText("48 cards");
  follow("product");
  hold = true;
  const before = requests;
  press("back");
  expect(screen.getByText("48 cards")).toBeInTheDocument();
  expect(requests).toBe(before);
});

test("the list keeps loading from where it was after Back", async () => {
  renderAt("/shop");
  await screen.findByText("24 cards");
  follow("product");
  press("back");
  press("more");
  expect(await screen.findByText("48 cards")).toBeInTheDocument();
});

test("a sort changed after Back loads a fresh list", async () => {
  renderAt("/shop");
  await screen.findByText("24 cards");
  press("more");
  await screen.findByText("48 cards");
  follow("product");
  press("back");
  press("by price");
  expect(await screen.findByText("24 cards")).toBeInTheDocument();
});

test("a list left before its new sort arrived is not remembered with the old products", async () => {
  renderAt("/shop");
  await screen.findByText("24 cards");
  hold = true;
  press("by price");
  await screen.findByText("loading");
  follow("product");
  press("back");
  expect(screen.getByText("loading")).toBeInTheDocument();
});

test("a link to the same list opens it fresh", async () => {
  renderAt("/shop");
  await screen.findByText("24 cards");
  press("more");
  await screen.findByText("48 cards");
  follow("product");
  hold = true;
  follow("shop");
  expect(screen.getByText("loading")).toBeInTheDocument();
});

test("a collection that looks up its products first has them at once on Back", async () => {
  renderAt("/collections/winter");
  await screen.findByText(/P0/);
  follow("product");
  hold = true;
  press("back");
  expect(screen.getByText(/P0/)).toBeInTheDocument();
});
