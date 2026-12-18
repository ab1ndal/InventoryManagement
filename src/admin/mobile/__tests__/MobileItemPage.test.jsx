import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MobileItemPage from "../MobileItemPage";
import { forgetDrivePhotos, prefetchDrivePhotos } from "../drivePhotos";
import { getProductForPhotos, listColorCodes, listSizeCodes, listVariantStock } from "../mobileData";
import { addVariantStock, correctVariantStock, removeVariant } from "../../lib/variants";
import { listDrivePhotos, movePhoto, trashPhoto, uploadPhoto } from "../uploadClient";
import { prepareImage } from "../imagePrep";

jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../mobileData");
jest.mock("../../lib/variants");
jest.mock("../uploadClient");
jest.mock("../imagePrep");

const product = { productid: "BC26380", name: "Kurta Pajama", unit_type: "piece", categoryid: "KP", category_name: "Kurta Pajama", producturl: null };
const coffee = { variantid: "v-c", color: "Coffee", size: "S|36", stock: 1 };
const green = { variantid: "v-g", color: "Mehendi Green", size: "S|36", stock: 2 };

beforeEach(() => {
  forgetDrivePhotos();
  global.URL.createObjectURL = jest.fn((f) => `blob:${f.name}`);
  global.URL.revokeObjectURL = jest.fn();
  window.confirm = jest.fn(() => true);
  listColorCodes.mockResolvedValue(["Coffee", "Green", "Mehendi Green", "Red"]);
  listSizeCodes.mockResolvedValue(["S|36", "M|38", "L|40"]);
  getProductForPhotos.mockImplementation(async (_c, id) => (id === "BC26380" ? product : null));
  listVariantStock.mockResolvedValue([coffee, green]);
  listDrivePhotos.mockResolvedValue({
    photos: [
      { fileId: "p1", color: null, thumbnail: null },
      { fileId: "p2", color: null, thumbnail: null },
    ],
    truncated: false,
  });
  prepareImage.mockImplementation(async (file) => ({ base64: "x", contentType: "image/jpeg", fileName: file.name }));
  uploadPhoto.mockResolvedValue({ fileId: "f" });
  addVariantStock.mockImplementation(async (_c, { quantity }) => ({ variantid: "v-new", created: true, stock: quantity }));
  correctVariantStock.mockImplementation(async (_c, { variant, to }) => ({ variantid: variant.variantid, stock: to }));
  removeVariant.mockResolvedValue(undefined);
  movePhoto.mockImplementation(async ({ fileId, color }) => ({ fileId, color }));
  trashPhoto.mockImplementation(async ({ fileId }) => ({ fileId }));
  jest.spyOn(console, "error").mockImplementation(() => {});
});

const renderAt = (path, state) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <Routes>
        <Route path="/admin/m/item/:productId" element={<MobileItemPage />} />
      </Routes>
    </MemoryRouter>,
  );

async function pick(trigger, option) {
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

const cardFor = (colour) => screen.getByRole("group", { name: colour });

test("shows the code, each colour's sizes and pieces, and the photos that need a colour", async () => {
  renderAt("/admin/m/item/bc26380");
  expect(await screen.findByTestId("item-code")).toHaveTextContent("BC26380");
  expect(screen.queryByText("Write this on the tag")).not.toBeInTheDocument();

  await waitFor(() => expect(screen.getAllByTestId("colour-card")).toHaveLength(2));
  expect(screen.getAllByTestId("card-colour").map((c) => c.textContent)).toEqual(["Coffee", "Mehendi Green"]);
  expect(within(cardFor("Coffee")).getByLabelText("Pieces of Coffee S|36")).toHaveValue(1);
  expect(within(cardFor("Mehendi Green")).getByLabelText("Pieces of Mehendi Green S|36")).toHaveValue(2);

  const unsorted = await screen.findByTestId("unsorted-photos");
  expect(within(unsorted).getAllByTestId("drive-photo")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Nothing to save yet" })).toBeDisabled();
});

test("a new item says to write the code on the tag", async () => {
  renderAt("/admin/m/item/BC26380", { created: true });
  expect(await screen.findByText("Write this on the tag")).toBeInTheDocument();
});

test("picking a colour for a photo moves it into that colour's card", async () => {
  renderAt("/admin/m/item/BC26380");
  const unsorted = await screen.findByTestId("unsorted-photos");
  await pick(within(unsorted).getByRole("button", { name: "Colour of photo 1 with no colour" }), "Coffee");

  await waitFor(() => expect(within(cardFor("Coffee")).getAllByTestId("drive-photo")).toHaveLength(1));
  expect(movePhoto).toHaveBeenCalledWith({ productId: "BC26380", fileId: "p1", color: "Coffee" });
  expect(within(screen.getByTestId("unsorted-photos")).getAllByTestId("drive-photo")).toHaveLength(1);
});

test("a failed move keeps the photo where it was and says why", async () => {
  movePhoto.mockRejectedValue(new Error("Google Drive had a problem"));
  renderAt("/admin/m/item/BC26380");
  const unsorted = await screen.findByTestId("unsorted-photos");
  await pick(within(unsorted).getByRole("button", { name: "Colour of photo 1 with no colour" }), "Coffee");
  expect(await within(unsorted).findByText("Google Drive had a problem")).toBeInTheDocument();
  expect(within(unsorted).getAllByTestId("drive-photo")).toHaveLength(2);
});

test("deleting a Drive photo asks first, then removes it", async () => {
  renderAt("/admin/m/item/BC26380");
  const unsorted = await screen.findByTestId("unsorted-photos");
  window.confirm.mockReturnValueOnce(false);
  fireEvent.click(within(unsorted).getByRole("button", { name: "Delete photo 1 with no colour" }));
  expect(trashPhoto).not.toHaveBeenCalled();

  fireEvent.click(within(unsorted).getByRole("button", { name: "Delete photo 1 with no colour" }));
  await waitFor(() => expect(within(screen.getByTestId("unsorted-photos")).getAllByTestId("drive-photo")).toHaveLength(1));
  expect(trashPhoto).toHaveBeenCalledWith({ productId: "BC26380", fileId: "p1" });
});

test("a new colour needs a size before its photos save", async () => {
  renderAt("/admin/m/item/BC26380");
  await waitFor(() => expect(screen.getAllByTestId("colour-card")).toHaveLength(2));
  fireEvent.click(screen.getByRole("button", { name: "Add a colour" }));
  await pick(screen.getByRole("button", { name: "Colour for the new colour" }), "Red");

  fireEvent.change(within(cardFor("Red")).getByLabelText("Take photo of Red"), {
    target: { files: [new File(["a"], "a.jpg", { type: "image/jpeg" })] },
  });
  expect(within(cardFor("Red")).getByText(/Add at least one size and how many pieces of Red/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Upload 1 photo" })).toBeDisabled();

  fireEvent.click(within(cardFor("Red")).getByRole("button", { name: "Add size" }));
  await pick(within(cardFor("Red")).getByRole("button", { name: "New size 1 of Red" }), "M|38");
  fireEvent.change(within(cardFor("Red")).getByLabelText("Pieces of new size 1 of Red"), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Save 1 photo and 1 stock change" }));

  await screen.findByRole("button", { name: "Done" });
  expect(uploadPhoto).toHaveBeenCalledWith(expect.objectContaining({ productId: "BC26380", color: "Red", fileName: "a.jpg" }));
  expect(addVariantStock.mock.calls[0][1]).toMatchObject({ size: "M|38", color: "Red", quantity: 2 });
});

test("a new size offers only sizes the colour does not have yet", async () => {
  renderAt("/admin/m/item/BC26380");
  await waitFor(() => expect(screen.getAllByTestId("colour-card")).toHaveLength(2));
  fireEvent.click(within(cardFor("Coffee")).getByRole("button", { name: "Add size" }));
  fireEvent.click(within(cardFor("Coffee")).getByRole("button", { name: "New size 1 of Coffee" }));
  expect(await screen.findByRole("option", { name: "M|38" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "S|36" })).not.toBeInTheDocument();
});

test("correcting a count saves the change, and Done loads the stock again", async () => {
  renderAt("/admin/m/item/BC26380");
  await waitFor(() => expect(screen.getAllByTestId("colour-card")).toHaveLength(2));
  fireEvent.change(within(cardFor("Coffee")).getByLabelText("Pieces of Coffee S|36"), { target: { value: "0" } });
  fireEvent.click(screen.getByRole("button", { name: "Save 1 stock change" }));

  await waitFor(() => expect(screen.getByTestId("stock-row").dataset.status).toBe("done"));
  expect(screen.getByTestId("stock-row")).toHaveTextContent("Coffee S|36 1 → 0 — Corrected, now 0 in stock");
  expect(correctVariantStock.mock.calls[0][1]).toMatchObject({ variant: coffee, from: 1, to: 0 });
  expect(addVariantStock).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(listVariantStock).toHaveBeenCalledTimes(2));
});

test("removing a size asks first; one on a bill stays and says why", async () => {
  removeVariant.mockRejectedValueOnce(new Error("Coffee / S|36 is on a bill or order, so it stays. Set its stock to 0 instead."));
  renderAt("/admin/m/item/BC26380");
  await waitFor(() => expect(screen.getAllByTestId("colour-card")).toHaveLength(2));

  fireEvent.click(within(cardFor("Coffee")).getByRole("button", { name: "Remove Coffee S|36" }));
  expect(await within(cardFor("Coffee")).findByText(/on a bill or order/)).toBeInTheDocument();
  expect(within(cardFor("Coffee")).getAllByTestId("stock-line")).toHaveLength(1);

  // A colour with no photos goes with its last size: that is how a colour is removed.
  fireEvent.click(within(cardFor("Mehendi Green")).getByRole("button", { name: "Remove Mehendi Green S|36" }));
  await waitFor(() => expect(screen.getAllByTestId("card-colour").map((c) => c.textContent)).toEqual(["Coffee"]));
  expect(removeVariant.mock.calls[1][1].variant).toEqual(green);
});

test("an unknown code says so", async () => {
  renderAt("/admin/m/item/BC11111");
  expect(await screen.findByRole("alert")).toHaveTextContent("BC11111 is not in the system");
});

test("when Drive photos cannot load, the page says so and stock still saves", async () => {
  listDrivePhotos.mockRejectedValue(new Error("down"));
  renderAt("/admin/m/item/BC26380");
  expect(await screen.findByText(/Could not load the photos already in Drive/)).toBeInTheDocument();
  await waitFor(() => expect(screen.getAllByTestId("colour-card")).toHaveLength(2));
  fireEvent.change(within(cardFor("Coffee")).getByLabelText("Pieces of Coffee S|36"), { target: { value: "3" } });
  fireEvent.click(screen.getByRole("button", { name: "Save 1 stock change" }));
  await waitFor(() => expect(correctVariantStock).toHaveBeenCalledTimes(1));
});

test("an item with photos says Drive photos are loading; one with no Drive link does not", async () => {
  listDrivePhotos.mockReturnValue(new Promise(() => {})); // Drive still answering
  getProductForPhotos.mockResolvedValue({ ...product, producturl: "https://drive.google.com/drive/folders/abc" });
  const { unmount } = renderAt("/admin/m/item/BC26380");
  expect(await screen.findByText("Loading the photos in Drive…")).toBeInTheDocument();
  unmount();

  forgetDrivePhotos();
  getProductForPhotos.mockResolvedValue(product); // producturl null: nothing uploaded yet
  renderAt("/admin/m/item/BC26380");
  expect(await screen.findByTestId("item-code")).toBeInTheDocument();
  expect(screen.queryByText("Loading the photos in Drive…")).not.toBeInTheDocument();
});

test("the item joins a photo lookup Home already started", async () => {
  prefetchDrivePhotos(["BC26380"]);
  renderAt("/admin/m/item/BC26380");
  expect(await screen.findByTestId("unsorted-photos")).toBeInTheDocument();
  expect(listDrivePhotos).toHaveBeenCalledTimes(1);
});

test("after Done the Drive photos are asked for again, not taken from an older lookup", async () => {
  renderAt("/admin/m/item/BC26380");
  await waitFor(() => expect(screen.getAllByTestId("colour-card")).toHaveLength(2));
  fireEvent.change(within(cardFor("Coffee")).getByLabelText("Pieces of Coffee S|36"), { target: { value: "0" } });
  fireEvent.click(screen.getByRole("button", { name: "Save 1 stock change" }));
  fireEvent.click(await screen.findByRole("button", { name: "Done" }));
  await waitFor(() => expect(listDrivePhotos).toHaveBeenCalledTimes(2));
});
