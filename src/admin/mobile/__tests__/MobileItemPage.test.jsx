import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MobileItemPage, { forgetDrivePhotos } from "../MobileItemPage";
import { getProductForPhotos, listColorCodes, listSizeCodes } from "../mobileData";
import { addVariantStock } from "../../lib/variants";
import { listDrivePhotos, uploadPhoto } from "../uploadClient";
import { prepareImage } from "../imagePrep";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../mobileData");
jest.mock("../../lib/variants");
jest.mock("../uploadClient");
jest.mock("../imagePrep");

beforeEach(() => {
  forgetDrivePhotos();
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
  listDrivePhotos.mockResolvedValue({ photos: [], truncated: false });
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

test("photos already in Drive come back as colour cards, ready for sizes", async () => {
  listDrivePhotos.mockResolvedValue({
    photos: [
      { fileId: "r1", color: "Red", thumbnail: "data:image/jpeg;base64,cjE=" },
      { fileId: "p0", color: null, thumbnail: null },
      { fileId: "r2", color: "Red", thumbnail: "data:image/jpeg;base64,cjI=" },
    ],
    truncated: false,
  });
  addVariantStock.mockResolvedValue({ variantid: "v", created: true, stock: 2 });
  renderAt("/admin/m/item/BC25999");

  await waitFor(() => expect(screen.getAllByTestId("photo-group")).toHaveLength(2));
  expect(listDrivePhotos).toHaveBeenCalledWith("BC25999");
  const [noColour, red] = screen.getAllByTestId("photo-group");
  expect(within(noColour).getByTestId("drive-colour")).toHaveTextContent("No colour");
  expect(within(noColour).getByText("No preview yet")).toBeInTheDocument();
  expect(within(red).getByTestId("drive-colour")).toHaveTextContent("Red");
  expect(within(red).getAllByRole("img").map((i) => i.getAttribute("src"))).toEqual([
    "data:image/jpeg;base64,cjE=",
    "data:image/jpeg;base64,cjI=",
  ]);
  // A Drive card keeps its colour: no picker, no Remove.
  expect(within(red).queryByRole("button", { name: /Colour for group/ })).not.toBeInTheDocument();
  expect(within(red).queryByRole("button", { name: "Remove colour" })).not.toBeInTheDocument();

  fireEvent.click(within(red).getByRole("button", { name: "Add size" }));
  fireEvent.click(within(red).getByRole("button", { name: "Size 1 for group 2" }));
  fireEvent.click(await screen.findByRole("option", { name: "M" }));
  fireEvent.change(within(red).getByLabelText("Pieces of size 1 for group 2"), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Add 2 pieces to stock" }));

  await waitFor(() => expect(screen.getByTestId("stock-row").dataset.status).toBe("done"));
  expect(addVariantStock.mock.calls[0][1]).toMatchObject({ size: "M", color: "Red", quantity: 2 });
  expect(uploadPhoto).not.toHaveBeenCalled();

  // Starting again reloads the cards from Drive.
  fireEvent.click(screen.getByRole("button", { name: "Add more photos" }));
  await waitFor(() => expect(listDrivePhotos).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getAllByTestId("photo-group")).toHaveLength(2));
});

test("when Drive photos cannot load, the page says so and still saves new ones", async () => {
  listDrivePhotos.mockRejectedValue(new Error("down"));
  renderAt("/admin/m/item/BC25999");
  expect(await screen.findByText(/Could not load the photos already in Drive/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Take photo for group 1"), {
    target: { files: [new File(["a"], "a.jpg", { type: "image/jpeg" })] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload 1 photo" }));
  await waitFor(() => expect(uploadPhoto).toHaveBeenCalledTimes(1));
});

test("a slow Drive answer does not wipe a card already started", async () => {
  let answer;
  listDrivePhotos.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  renderAt("/admin/m/item/BC25999");
  await screen.findByTestId("item-code");
  fireEvent.change(screen.getByLabelText("Take photo for group 1"), {
    target: { files: [new File(["a"], "a.jpg", { type: "image/jpeg" })] },
  });
  answer({ photos: [{ fileId: "r1", color: "Red", thumbnail: null }], truncated: false });
  await waitFor(() => expect(screen.queryByText(/Loading the photos in Drive/)).not.toBeInTheDocument());
  expect(screen.getAllByTestId("photo-group")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Upload 1 photo" })).toBeEnabled();
});

test("a revisit shows the Drive photos at once, then the fresh list", async () => {
  listDrivePhotos.mockResolvedValueOnce({ photos: [{ fileId: "r1", color: "Red", thumbnail: null }], truncated: false });
  const first = renderAt("/admin/m/item/BC25999");
  await waitFor(() => expect(screen.getAllByTestId("drive-photo")).toHaveLength(1));
  first.unmount();

  let answer;
  listDrivePhotos.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  renderAt("/admin/m/item/BC25999");
  await screen.findByTestId("item-code");
  // Before Drive answers: the earlier list, no loading line.
  expect(screen.getAllByTestId("drive-photo")).toHaveLength(1);
  expect(screen.queryByText(/Loading the photos in Drive/)).not.toBeInTheDocument();

  answer({
    photos: [
      { fileId: "r1", color: "Red", thumbnail: null },
      { fileId: "r2", color: "Red", thumbnail: null },
    ],
    truncated: false,
  });
  await waitFor(() => expect(screen.getAllByTestId("drive-photo")).toHaveLength(2));
});
