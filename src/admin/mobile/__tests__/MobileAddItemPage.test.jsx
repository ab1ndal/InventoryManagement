import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import MobileAddItemPage from "../MobileAddItemPage";
import { createDraftProduct, listCategories } from "../../lib/products";
import { listColorCodes, listSizeCodes } from "../mobileData";
import { addVariantStock } from "../../lib/variants";
import { uploadPhoto } from "../uploadClient";
import { prepareImage } from "../imagePrep";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../../lib/products", () => ({
  ...jest.requireActual("../../lib/products"),
  createDraftProduct: jest.fn(),
  listCategories: jest.fn(),
}));
jest.mock("../mobileData");
jest.mock("../../lib/variants");
jest.mock("../uploadClient");
jest.mock("../imagePrep");

const photo = (name) => new File([name], name, { type: "image/jpeg" });

beforeEach(() => {
  // CRA resets mocks between tests, so implementations are set here.
  global.URL.createObjectURL = jest.fn((f) => `blob:${f.name}`);
  global.URL.revokeObjectURL = jest.fn();
  listCategories.mockResolvedValue([
    { categoryid: "KU", name: "Kurti" },
    { categoryid: "SA", name: "Saree" },
  ]);
  listColorCodes.mockResolvedValue(["Pink", "Red"]);
  listSizeCodes.mockResolvedValue(["FREE-SIZE", "M", "L"]);
  addVariantStock.mockImplementation(async (_c, { quantity }) => ({ variantid: "v", created: true, stock: quantity }));
  createDraftProduct.mockResolvedValue("BC26042");
  prepareImage.mockImplementation(async (file) => ({
    base64: `b64-${file.name}`,
    contentType: "image/jpeg",
    fileName: file.name,
  }));
  uploadPhoto.mockResolvedValue({ fileId: "f", folderUrl: "u", producturlKept: false });
  jest.spyOn(console, "error").mockImplementation(() => {});
});

function renderPage() {
  return render(
    <MemoryRouter>
      <MobileAddItemPage />
    </MemoryRouter>,
  );
}

async function pickSareeWithPhotos() {
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "Saree" }));
  fireEvent.change(screen.getByLabelText("Take photo for group 1"), { target: { files: [photo("a.jpg")] } });
  fireEvent.click(screen.getByRole("button", { name: /Add another colour/ }));
  // Colour is a searchable list: open it, type, pick.
  fireEvent.click(screen.getByRole("button", { name: "Colour for group 2" }));
  fireEvent.change(screen.getByPlaceholderText("Search…"), { target: { value: "red" } });
  fireEvent.click(await screen.findByRole("option", { name: "Red" }));
  fireEvent.change(screen.getByLabelText("From gallery for group 2"), {
    target: { files: [photo("b.jpg"), photo("c.jpg")] },
  });
}

test("creates the product, shows its code, and uploads each photo in order with its colour", async () => {
  await pickSareeWithPhotos();
  fireEvent.click(screen.getByRole("button", { name: /Save \(3 photos\)/ }));

  expect(await screen.findByTestId("new-code")).toHaveTextContent("BC26042");
  expect(screen.getByText("Write this on the tag")).toBeInTheDocument();
  expect(createDraftProduct).toHaveBeenCalledWith(expect.anything(), { categoryid: "SA" });

  await screen.findByRole("button", { name: "Add another product" });
  expect(uploadPhoto.mock.calls.map(([body]) => body)).toEqual([
    { productId: "BC26042", color: null, fileName: "a.jpg", contentType: "image/jpeg", dataBase64: "b64-a.jpg" },
    { productId: "BC26042", color: "Red", fileName: "b.jpg", contentType: "image/jpeg", dataBase64: "b64-b.jpg" },
    { productId: "BC26042", color: "Red", fileName: "c.jpg", contentType: "image/jpeg", dataBase64: "b64-c.jpg" },
  ]);
  expect(screen.getAllByTestId("upload-row").map((r) => r.dataset.status)).toEqual(["done", "done", "done"]);

  fireEvent.click(screen.getByRole("button", { name: "Add another product" }));
  expect(await screen.findByRole("button", { name: "Saree" })).toBeInTheDocument();
});

test("a failed photo shows Retry, and retrying uploads it again", async () => {
  uploadPhoto
    .mockResolvedValueOnce({ fileId: "f1" })
    .mockRejectedValueOnce(new Error("Google Drive had a problem saving this photo. Try again."))
    .mockResolvedValue({ fileId: "f3" });
  await pickSareeWithPhotos();
  fireEvent.click(screen.getByRole("button", { name: /Save/ }));

  const failedRow = await waitFor(() => {
    const row = screen.getAllByTestId("upload-row")[1];
    expect(row.dataset.status).toBe("failed");
    return row;
  });
  expect(within(failedRow).getByText(/Google Drive had a problem/)).toBeInTheDocument();
  await waitFor(() => expect(screen.getAllByTestId("upload-row")[2].dataset.status).toBe("done"));

  fireEvent.click(within(failedRow).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.getAllByTestId("upload-row")[1].dataset.status).toBe("done"));
  expect(uploadPhoto).toHaveBeenCalledTimes(4);
  expect(uploadPhoto.mock.calls[3][0]).toMatchObject({ productId: "BC26042", color: "Red", fileName: "b.jpg" });
  expect(createDraftProduct).toHaveBeenCalledTimes(1);
});

test("when the product cannot be created, nothing uploads and Save becomes Retry", async () => {
  createDraftProduct.mockRejectedValueOnce(new Error("permission denied")).mockResolvedValueOnce("BC26043");
  await pickSareeWithPhotos();
  fireEvent.click(screen.getByRole("button", { name: /Save/ }));

  expect(await screen.findByRole("alert")).toHaveTextContent(/permission denied.*Nothing was saved/);
  expect(uploadPhoto).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByTestId("new-code")).toHaveTextContent("BC26043");
  await waitFor(() => expect(uploadPhoto).toHaveBeenCalledTimes(3));
});

test("Save stays off until a photo is added, and a removed photo is not uploaded", async () => {
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "Kurti" }));
  expect(screen.getByRole("button", { name: /Save/ })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("From gallery for group 1"), {
    target: { files: [photo("a.jpg"), photo("b.jpg")] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
  fireEvent.click(screen.getByRole("button", { name: /Save \(1 photo\)/ }));
  await screen.findByRole("button", { name: "Add another product" });
  expect(uploadPhoto.mock.calls.map(([b]) => b.fileName)).toEqual(["b.jpg"]);
});

test("typing narrows the category tiles", async () => {
  renderPage();
  await screen.findByRole("button", { name: "Saree" });
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a category" }), { target: { value: "sar" } });
  expect(screen.getByRole("button", { name: "Saree" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Kurti" })).not.toBeInTheDocument();

  fireEvent.change(screen.getByRole("searchbox", { name: "Find a category" }), { target: { value: "zzz" } });
  expect(screen.getByText(/No category matches/)).toHaveTextContent("No category matches “zzz”.");
});

test("sizes typed on a colour card go in as stock after the code exists, with the photos", async () => {
  await pickSareeWithPhotos();
  // A card with no colour offers no sizes.
  const [noColour, red] = screen.getAllByTestId("photo-group");
  expect(within(noColour).queryByRole("button", { name: "Add size" })).not.toBeInTheDocument();
  expect(within(noColour).getByText(/Choose a colour to add sizes/)).toBeInTheDocument();

  // Saree: a new size line starts as FREE-SIZE, 1 piece.
  fireEvent.click(within(red).getByRole("button", { name: "Add size" }));
  expect(within(red).getByRole("button", { name: "Size 1 for group 2" })).toHaveTextContent("FREE-SIZE");
  fireEvent.change(within(red).getByLabelText("Pieces of size 1 for group 2"), { target: { value: "2" } });

  fireEvent.click(screen.getByRole("button", { name: "Save (3 photos, 2 pieces)" }));
  expect(await screen.findByTestId("new-code")).toHaveTextContent("BC26042");
  await screen.findByRole("button", { name: "Add another product" });

  expect(addVariantStock).toHaveBeenCalledTimes(1);
  expect(addVariantStock).toHaveBeenCalledWith(
    expect.anything(),
    { product: { productid: "BC26042", name: "Saree", unit_type: "piece" }, size: "FREE-SIZE", color: "Red", quantity: 2 },
    { source: "from phone" },
  );
  const row = screen.getByTestId("stock-row");
  expect(row.dataset.status).toBe("done");
  expect(row).toHaveTextContent("Red FREE-SIZE +2 — Added, now 2 in stock");
  expect(uploadPhoto).toHaveBeenCalledTimes(3);
});

test("a size line with no number blocks Save until fixed or removed", async () => {
  await pickSareeWithPhotos();
  const red = screen.getAllByTestId("photo-group")[1];
  fireEvent.click(within(red).getByRole("button", { name: "Add size" }));
  fireEvent.change(within(red).getByLabelText("Pieces of size 1 for group 2"), { target: { value: "" } });
  expect(screen.getByText(/Each size line needs a size/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Save/ })).toBeDisabled();

  fireEvent.click(within(red).getByRole("button", { name: "Remove size 1 for group 2" }));
  expect(screen.getByRole("button", { name: "Save (3 photos)" })).toBeEnabled();
});

test("photos with no sizes save as before and add no stock", async () => {
  await pickSareeWithPhotos();
  fireEvent.click(screen.getByRole("button", { name: "Save (3 photos)" }));
  await screen.findByRole("button", { name: "Add another product" });
  expect(addVariantStock).not.toHaveBeenCalled();
  expect(screen.queryByTestId("stock-row")).not.toBeInTheDocument();
});
