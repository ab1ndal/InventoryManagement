import React from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useProduct } from "../hooks/useProduct";
import useShopFilters from "../hooks/useShopFilters";
import { gridRead, productRead } from "../lib/earlyReads";

// The real Supabase client, so these are the requests a browser would send.
const mockFetch = jest.fn();
jest.mock("lib/supabaseClient", () => ({
  supabase: jest.requireActual("@supabase/supabase-js").createClient("https://x.supabase.co", "anon", {
    global: { fetch: (...args) => mockFetch(...args) },
  }),
}));

const wrapper = ({ children }) => <MemoryRouter>{children}</MemoryRouter>;
const productRequests = () =>
  mockFetch.mock.calls
    .filter(([url]) => url.includes("/rest/v1/products?"))
    .map(([url, init]) => ({ query: url.split("/rest/v1/")[1], headers: new Headers(init.headers) }));

async function expectSameRequest(early) {
  await waitFor(() => expect(productRequests().map((r) => r.query)).toContain(early.query));
  const sent = productRequests().find((r) => r.query === early.query);
  Object.entries(early.headers).forEach(([name, value]) => expect(sent.headers.get(name)).toBe(value));
}

describe("the read the server's HTML starts is the one the app sends", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockImplementation(() => Promise.resolve(new Response("[]", { status: 200 })));
    jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => console.error.mockRestore());

  test("product page", async () => {
    renderHook(() => useProduct("k7x2m"));
    await expectSameRequest(productRead("k7x2m"));
  });

  test("the shop page", async () => {
    renderHook(() => useShopFilters(), { wrapper });
    await expectSameRequest(gridRead());
  });

  test("a category collection", async () => {
    const scopeCategoryIds = ["S2P", "SJ-2P"];
    renderHook(() => useShopFilters({ scopeCategoryIds }), { wrapper });
    await expectSameRequest(gridRead(scopeCategoryIds));
  });
});
