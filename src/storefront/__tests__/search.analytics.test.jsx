import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SearchOverlay from "../components/SearchOverlay";
import SearchResultsPage from "../pages/SearchResultsPage";

const mockUseProductSearch = jest.fn();
jest.mock("../hooks/useProductSearch", () => ({
  SEARCH_PAGE_SIZE: 20,
  useProductSearch: (query, limit) => mockUseProductSearch(query, limit),
}));
const mockCardProps = jest.fn();
jest.mock("../components/ProductCard", () => (props) => {
  mockCardProps(props);
  return <div data-testid="product-card">{props.product.name}</div>;
});
const mockTrack = jest.fn();
jest.mock("../lib/analytics", () => ({ trackEvent: (...a) => mockTrack(...a) }));

const results = (n) =>
  Array.from({ length: n }, (_, i) => ({ productid: `BC${i}`, public_id: `p${i}`, name: `Saree ${i}`, retailprice: 1000 }));
const named = (name) => mockTrack.mock.calls.filter(([n]) => n === name).map(([, p]) => p);

beforeEach(() => {
  mockTrack.mockReset();
  mockCardProps.mockReset();
});

function renderResults(q) {
  return render(
    <MemoryRouter initialEntries={[`/search?q=${q}`]}>
      <SearchResultsPage />
    </MemoryRouter>
  );
}

describe("SearchResultsPage — search events", () => {
  it("waits for the results, then sends search once with the total as results_count", () => {
    mockUseProductSearch.mockReturnValue({ results: [], total: 0, loading: true, searchedFor: "" });
    const view = renderResults("saree");
    expect(named("search")).toEqual([]);

    mockUseProductSearch.mockReturnValue({ results: results(20), total: 89, loading: false, searchedFor: "saree" });
    view.rerender(
      <MemoryRouter initialEntries={["/search?q=saree"]}>
        <SearchResultsPage />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(named("search")).toEqual([{ search_term: "saree", results_count: 89 }]);
    expect(named("search_no_results")).toEqual([]);
  });

  it("sends search_no_results when the search finds nothing", () => {
    mockUseProductSearch.mockReturnValue({ results: [], total: 0, loading: false, searchedFor: "zzz" });
    renderResults("zzz");
    expect(named("search")).toEqual([{ search_term: "zzz", results_count: 0 }]);
    expect(named("search_no_results")).toEqual([{ search_term: "zzz" }]);
  });

  it("does not count an empty result that has not been searched yet", () => {
    mockUseProductSearch.mockReturnValue({ results: [], total: 0, loading: false, searchedFor: "" });
    renderResults("saree");
    expect(named("search")).toEqual([]);
    expect(named("search_no_results")).toEqual([]);
  });

  it("gives the cards the search term for select_item", () => {
    mockUseProductSearch.mockReturnValue({ results: results(1), total: 1, loading: false, searchedFor: "saree" });
    renderResults("saree");
    expect(mockCardProps).toHaveBeenLastCalledWith(expect.objectContaining({ list: expect.objectContaining({ searchTerm: "saree" }) }));
  });

  it("never sends a phone number typed as a search", () => {
    mockUseProductSearch.mockReturnValue({ results: [], total: 0, loading: false, searchedFor: "9810000000" });
    renderResults("9810000000");
    expect(mockTrack).not.toHaveBeenCalled();
  });
});

describe("SearchOverlay — search events", () => {
  function renderOverlay(isOpen = true) {
    return render(
      <MemoryRouter>
        <SearchOverlay open={isOpen} onClose={() => {}} />
      </MemoryRouter>
    );
  }

  it("adds results_count to search and the term to select_item on a pick", () => {
    mockUseProductSearch.mockReturnValue({ results: results(3), total: 3, loading: false, searchedFor: "saree" });
    renderOverlay();
    fireEvent.change(screen.getByPlaceholderText(/search sarees/i), { target: { value: "saree" } });
    fireEvent.click(screen.getByRole("button", { name: /saree 1/i }));
    expect(named("search")).toEqual([{ search_term: "saree", results_count: 3 }]);
    expect(named("select_item")[0]).toMatchObject({ search_term: "saree", items: [expect.objectContaining({ item_id: "BC1", index: 1 })] });
  });

  it("sends search_no_results once when closed on an empty search", () => {
    mockUseProductSearch.mockReturnValue({ results: [], total: 0, loading: false, searchedFor: "zzz" });
    const view = renderOverlay();
    fireEvent.change(screen.getByPlaceholderText(/search sarees/i), { target: { value: "zzz" } });
    view.rerender(
      <MemoryRouter>
        <SearchOverlay open={false} onClose={() => {}} />
      </MemoryRouter>
    );
    expect(named("search_no_results")).toEqual([{ search_term: "zzz" }]);
  });

  it("sends nothing on close when the search had results", () => {
    mockUseProductSearch.mockReturnValue({ results: results(2), total: 2, loading: false, searchedFor: "saree" });
    const view = renderOverlay();
    fireEvent.change(screen.getByPlaceholderText(/search sarees/i), { target: { value: "saree" } });
    view.rerender(
      <MemoryRouter>
        <SearchOverlay open={false} onClose={() => {}} />
      </MemoryRouter>
    );
    expect(named("search_no_results")).toEqual([]);
  });
});
