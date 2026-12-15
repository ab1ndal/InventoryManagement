import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import MobileSearchPage from "../MobileSearchPage";
import { searchProducts } from "../mobileData";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../mobileData", () => ({
  ...jest.requireActual("../mobileData"),
  searchProducts: jest.fn(),
  // Plain function: CRA resetMocks would wipe a jest.fn implementation between tests.
  loadSearchLookups: () => Promise.resolve({ categories: [], colors: [] }),
}));

function renderPage() {
  render(
    <MemoryRouter>
      <MobileSearchPage />
    </MemoryRouter>
  );
  return screen.getByRole("searchbox", { name: "Search products" });
}

test("typing searches and lists matches that open their edit page", async () => {
  searchProducts.mockResolvedValue([
    { productid: "BC26001", categoryid: "SA", category_name: "Saree", producturl: "u" },
  ]);
  fireEvent.change(renderPage(), { target: { value: "pink saree" } });
  const link = await screen.findByRole("link", { name: /BC26001/ });
  expect(link).toHaveAttribute("href", "/admin/m/item/BC26001");
  expect(link).toHaveTextContent("Saree · Photos in Drive");
  expect(searchProducts).toHaveBeenCalledTimes(1);
  expect(searchProducts.mock.calls[0][1]).toBe("pink saree");
});

test("no match and failures say so", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  searchProducts.mockResolvedValueOnce([]);
  const box = renderPage();
  fireEvent.change(box, { target: { value: "zzz" } });
  expect(await screen.findByText("Nothing matches “zzz”.")).toBeInTheDocument();

  searchProducts.mockRejectedValueOnce(new Error("offline"));
  fireEvent.change(box, { target: { value: "yyy" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not search.");
});
