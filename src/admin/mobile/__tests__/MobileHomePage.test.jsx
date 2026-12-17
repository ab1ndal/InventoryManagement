import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MobileHomePage from "../MobileHomePage";
import { listNewestProducts, loadCategories } from "../mobileData";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../mobileData");

jest.mock("../MobileAddItemPage", () => () => null);

beforeEach(() => {
  listNewestProducts.mockResolvedValue([]);
  loadCategories.mockResolvedValue([]);
});

test("home starts loading the categories, so Add product opens with them", () => {
  render(
    <MemoryRouter>
      <MobileHomePage />
    </MemoryRouter>
  );
  expect(loadCategories).toHaveBeenCalledTimes(1);
});

test("home offers Add, Edit and Search product", async () => {
  render(
    <MemoryRouter initialEntries={["/admin/m"]}>
      <Routes>
        <Route path="/admin/m" element={<MobileHomePage />} />
        <Route path="/admin/m/search" element={<p>search page</p>} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByRole("button", { name: "Add product" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit product" }));
  expect(screen.getByLabelText("BC code on the tag")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Search product" }));
  expect(await screen.findByText("search page")).toBeInTheDocument();
});
