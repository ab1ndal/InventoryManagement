import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import BrowseOptions from "../components/BrowseOptions";
import { CATEGORY_LINKS } from "../lib/siteConfig";

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

function renderAt(onNavigate) {
  return render(
    <MemoryRouter initialEntries={["/cart"]}>
      <Routes>
        <Route path="*" element={<><BrowseOptions onNavigate={onNavigate} /><Where /></>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("BrowseOptions", () => {
  it("offers every header category and Shop all as links", () => {
    renderAt();
    for (const { to, label } of CATEGORY_LINKS) {
      expect(screen.getByRole("link", { name: label })).toHaveAttribute("href", to);
    }
    expect(screen.getByRole("link", { name: "Shop all" })).toHaveAttribute("href", "/shop");
  });

  it("has a search form that is a plain GET to /search", () => {
    renderAt();
    const form = screen.getByRole("search");
    expect(form).toHaveAttribute("action", "/search");
    expect(form).toHaveAttribute("method", "get");
    expect(screen.getByRole("searchbox", { name: "Search products" })).toHaveAttribute("name", "q");
  });

  it("leaves search to the header's own bar on phones", () => {
    renderAt();
    expect(screen.getByRole("search")).toHaveClass("hidden", "md:flex");
  });

  it("searching opens the search page in the app and tells the caller", () => {
    const onNavigate = jest.fn();
    renderAt(onNavigate);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "  red saree " } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/search?q=red%20saree");
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("an empty search goes nowhere", () => {
    const onNavigate = jest.fn();
    renderAt(onNavigate);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/cart");
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("following a category tells the caller", () => {
    const onNavigate = jest.fn();
    renderAt(onNavigate);
    fireEvent.click(screen.getByRole("link", { name: CATEGORY_LINKS[0].label }));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("where")).toHaveTextContent(CATEGORY_LINKS[0].to);
  });
});
