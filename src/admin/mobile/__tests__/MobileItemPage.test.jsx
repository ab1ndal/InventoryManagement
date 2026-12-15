import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MobileItemPage from "../MobileItemPage";
import { getProductForPhotos, listColorCodes, listSizeCodes } from "../mobileData";
import { addVariantStock } from "../../lib/variants";
import { uploadPhoto } from "../uploadClient";
import { prepareImage } from "../imagePrep";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../mobileData");
jest.mock("../../lib/variants");
jest.mock("../uploadClient");
jest.mock("../imagePrep");

beforeEach(() => {
  global.URL.createObjectURL = jest.fn((f) => `blob:${f.name}`);
  global.URL.revokeObjectURL = jest.fn();
  listColorCodes.mockResolvedValue(["Green"]);
  listSizeCodes.mockResolvedValue(["FREE-SIZE", "M", "L"]);
  getProductForPhotos.mockImplementation(async (_client, id) =>
    id === "BC25999"
      ? { productid: "BC25999", name: "Silk Saree", unit_type: "piece", categoryid: "SA", category_name: "Saree", producturl: null }
      : null,
  );
  prepareImage.mockImplementation(async (file) => ({ base64: "x", contentType: "image/jpeg", fileName: file.name }));
  uploadPhoto.mockResolvedValue({ fileId: "f" });
  jest.spyOn(console, "error").mockImplementation(() => {});
});

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/m/item/:productId" element={<MobileItemPage />} />
      </Routes>
    </MemoryRouter>,
  );

test("uploads new photos to the existing code", async () => {
  renderAt("/admin/m/item/bc25999");
  expect(await screen.findByTestId("item-code")).toHaveTextContent("BC25999");
  expect(screen.getByText("Saree")).toBeInTheDocument();

  // Colour is a searchable list: open it, type, pick.
  fireEvent.click(screen.getByRole("button", { name: "Colour for group 1" }));
  fireEvent.change(screen.getByPlaceholderText("Search…"), { target: { value: "gre" } });
  fireEvent.click(await screen.findByRole("option", { name: "Green" }));
  fireEvent.change(screen.getByLabelText("Take photo for group 1"), {
    target: { files: [new File(["a"], "a.jpg", { type: "image/jpeg" })] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload 1 photo" }));

  await screen.findByRole("button", { name: "Add more photos" });
  expect(uploadPhoto).toHaveBeenCalledWith({
    productId: "BC25999",
    color: "Green",
    fileName: "a.jpg",
    contentType: "image/jpeg",
    dataBase64: "x",
  });
  await waitFor(() => expect(screen.getByTestId("upload-row").dataset.status).toBe("done"));
});

test("an unknown code says so and uploads nothing", async () => {
  renderAt("/admin/m/item/BC11111");
  expect(await screen.findByRole("alert")).toHaveTextContent("BC11111 is not in the system");
  expect(uploadPhoto).not.toHaveBeenCalled();
});

test("an item with photos says so and links its Drive folder", async () => {
  getProductForPhotos.mockResolvedValue({
    productid: "BC25998",
    categoryid: "SA",
    category_name: "Saree",
    producturl: "https://drive.google.com/drive/folders/abc",
  });
  renderAt("/admin/m/item/BC25998");
  expect(await screen.findByText("Photos already in Drive")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open folder" })).toHaveAttribute("href", "https://drive.google.com/drive/folders/abc");
  expect(screen.getByRole("heading", { name: "Add more photos (optional)" })).toBeInTheDocument();
});

test("an item without photos says none yet", async () => {
  renderAt("/admin/m/item/BC25999");
  expect(await screen.findByText("No photos in Drive yet")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Add photos" })).toBeInTheDocument();
});

async function greenWithSize(size, pieces) {
  renderAt("/admin/m/item/BC25999");
  await screen.findByTestId("item-code");
  fireEvent.click(screen.getByRole("button", { name: "Colour for group 1" }));
  fireEvent.change(screen.getByPlaceholderText("Search…"), { target: { value: "gre" } });
  fireEvent.click(await screen.findByRole("option", { name: "Green" }));
  fireEvent.click(screen.getByRole("button", { name: "Add size" }));
  fireEvent.click(screen.getByRole("button", { name: "Size 1 for group 1" }));
  fireEvent.click(await screen.findByRole("option", { name: size }));
  fireEvent.change(screen.getByLabelText("Pieces of size 1 for group 1"), { target: { value: String(pieces) } });
}

test("stock with no photos adds to the item's colour and size", async () => {
  addVariantStock.mockResolvedValue({ variantid: "v1", created: false, stock_before: 2, stock: 5 });
  await greenWithSize("M", 3);
  fireEvent.click(screen.getByRole("button", { name: "Add 3 pieces to stock" }));

  await waitFor(() => expect(screen.getByTestId("stock-row").dataset.status).toBe("done"));
  expect(screen.getByTestId("stock-row")).toHaveTextContent("Green M +3 — Added, now 5 in stock");
  expect(addVariantStock).toHaveBeenCalledWith(
    expect.anything(),
    { product: { productid: "BC25999", name: "Silk Saree", unit_type: "piece" }, size: "M", color: "Green", quantity: 3 },
    { source: "from phone" },
  );
  expect(uploadPhoto).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Add more photos" })).toBeInTheDocument();
});

test("a failed stock line retries alone; a line that went in is not added again", async () => {
  addVariantStock
    .mockResolvedValueOnce({ variantid: "v1", created: false, stock: 4 })
    .mockRejectedValueOnce(new Error("network down"))
    .mockResolvedValueOnce({ variantid: "v2", created: true, stock: 1 });
  await greenWithSize("M", 2);
  fireEvent.click(screen.getByRole("button", { name: "Add size" }));
  fireEvent.click(screen.getByRole("button", { name: "Size 2 for group 1" }));
  fireEvent.click(await screen.findByRole("option", { name: "L" }));
  fireEvent.click(screen.getByRole("button", { name: "Add 3 pieces to stock" }));

  await waitFor(() => expect(screen.getAllByTestId("stock-row")[1].dataset.status).toBe("failed"));
  expect(within(screen.getAllByTestId("stock-row")[1]).getByText("network down")).toBeInTheDocument();
  // The details form stays away until every line is through or failed, then comes back.
  expect(screen.getByRole("button", { name: /Fill details/ })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Retry stock" }));
  await waitFor(() => expect(screen.getAllByTestId("stock-row")[1].dataset.status).toBe("done"));
  expect(addVariantStock).toHaveBeenCalledTimes(3);
  expect(addVariantStock.mock.calls.map(([, a]) => [a.size, a.quantity])).toEqual([
    ["M", 2],
    ["L", 1],
    ["L", 1],
  ]);
});
