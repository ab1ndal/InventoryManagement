import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MobileHomePage from "../MobileHomePage";
import { getProductForPhotos, listNewestProducts, loadCategories } from "../mobileData";
import { prefetchDrivePhotos } from "../drivePhotos";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../mobileData");
jest.mock("../drivePhotos");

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

const row = (productid, producturl) => ({ productid, categoryid: "KP", category_name: "Kurta", producturl });

test("home starts loading Drive photos for the newest items that have some, at most five", async () => {
  listNewestProducts.mockResolvedValue([
    row("BC26387", null),
    ...["BC26386", "BC26385", "BC26384", "BC26383", "BC26382", "BC26381"].map((id) => row(id, `https://drive.google.com/drive/folders/${id}`)),
  ]);
  render(
    <MemoryRouter>
      <MobileHomePage />
    </MemoryRouter>
  );
  await waitFor(() => expect(prefetchDrivePhotos).toHaveBeenCalledTimes(1));
  expect(prefetchDrivePhotos).toHaveBeenCalledWith(["BC26386", "BC26385", "BC26384", "BC26383", "BC26382"]);
});

test("edit product starts loading the typed code's photos while the code is checked", async () => {
  getProductForPhotos.mockReturnValue(new Promise(() => {})); // check still running
  render(
    <MemoryRouter>
      <MobileHomePage />
    </MemoryRouter>
  );
  expect(await screen.findByText("No items yet.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit product" }));
  fireEvent.change(screen.getByLabelText("BC code on the tag"), { target: { value: "bc26380" } });
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(prefetchDrivePhotos).toHaveBeenCalledWith(["BC26380"]);
  expect(await screen.findByRole("button", { name: "Checking…" })).toBeInTheDocument();
});
