import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import MobileAddItemPage from "../MobileAddItemPage";
import { createDraftProduct, listCategories } from "../../lib/products";
import { resetCategories } from "../mobileData";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../../lib/products", () => ({
  ...jest.requireActual("../../lib/products"),
  createDraftProduct: jest.fn(),
  listCategories: jest.fn(),
}));

function ItemStub() {
  const { pathname, state } = useLocation();
  return <p data-testid="opened">{`${pathname} ${state?.created ? "new" : ""}`}</p>;
}

beforeEach(() => {
  resetCategories();
  listCategories.mockResolvedValue([
    { categoryid: "KU", name: "Kurti" },
    { categoryid: "SA", name: "Saree" },
  ]);
  jest.spyOn(console, "error").mockImplementation(() => {});
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/admin/m/add"]}>
      <Routes>
        <Route path="/admin/m/add" element={<MobileAddItemPage />} />
        <Route path="/admin/m/item/:productId" element={<ItemStub />} />
      </Routes>
    </MemoryRouter>,
  );

test("picking a category creates the item at once and opens it, marked new", async () => {
  createDraftProduct.mockResolvedValue("BC26042");
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "Saree" }));
  expect(await screen.findByTestId("opened")).toHaveTextContent("/admin/m/item/BC26042 new");
  expect(createDraftProduct).toHaveBeenCalledWith({}, { categoryid: "SA" });
});

test("a failed create says so and retries the same category", async () => {
  createDraftProduct.mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce("BC26043");
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "Kurti" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not create the item: network down");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByTestId("opened")).toHaveTextContent("/admin/m/item/BC26043 new");
  expect(createDraftProduct).toHaveBeenLastCalledWith({}, { categoryid: "KU" });
});

test("the category list filters as you type", async () => {
  renderPage();
  fireEvent.change(await screen.findByLabelText("Find a category"), { target: { value: "sar" } });
  expect(screen.getByRole("button", { name: "Saree" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Kurti" })).not.toBeInTheDocument();
});

test("categories load once per app session", async () => {
  const first = renderPage();
  await screen.findByRole("button", { name: "Saree" });
  first.unmount();
  renderPage();
  expect(await screen.findByRole("button", { name: "Saree" })).toBeInTheDocument();
  expect(listCategories).toHaveBeenCalledTimes(1);
});
