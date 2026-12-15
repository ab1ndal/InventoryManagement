import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MobileItemPage from "../MobileItemPage";
import { getProductForPhotos, listColorCodes } from "../mobileData";
import { uploadPhoto } from "../uploadClient";
import { prepareImage } from "../imagePrep";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../mobileData");
jest.mock("../uploadClient");
jest.mock("../imagePrep");

beforeEach(() => {
  global.URL.createObjectURL = jest.fn((f) => `blob:${f.name}`);
  global.URL.revokeObjectURL = jest.fn();
  listColorCodes.mockResolvedValue(["Green"]);
  getProductForPhotos.mockImplementation(async (_client, id) =>
    id === "BC25999" ? { productid: "BC25999", categoryid: "SA", category_name: "Saree", producturl: null } : null,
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
