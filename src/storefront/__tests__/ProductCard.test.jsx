import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ProductCard from "../components/ProductCard";
import { productPath } from "../lib/productPath";

const mockImagePaths = jest.fn();
const mockImageColours = { "green.png": "Green", "yellow.png": "Yellow" };
jest.mock("../lib/productImage", () => ({
  knownProductImagePaths: () => null,
  getProductImagePaths: (...args) => mockImagePaths(...args),
  imageColor: (url) => mockImageColours[url] ?? null,
}));
jest.mock("../components/BlurFillImage", () => ({ alt }) => <img alt={alt} />);
jest.mock("../context/WishlistContext", () => ({
  useWishlist: () => ({ has: () => false, toggle: jest.fn() }),
}));
const mockTrack = jest.fn();
jest.mock("../lib/analytics", () => ({ trackEvent: (...a) => mockTrack(...a) }));


const base = {
  productid: "BC25001",
  public_id: "k7x2m",
  name: "Silk-Saree",
  retailprice: 2499,
  fabric: "Silk",
  categories: { name: "Saree" },
};

function renderCard(product, photoColors) {
  return render(
    <MemoryRouter>
      <ProductCard product={product} photoColors={photoColors} />
    </MemoryRouter>
  );
}

describe("ProductCard", () => {
  beforeEach(() => {
    mockImagePaths.mockReset();
    mockImagePaths.mockResolvedValue([]);
  });

  it("sends select_item with its list and position when clicked from a list", () => {
    mockTrack.mockReset();
    render(
      <MemoryRouter>
        <ProductCard product={base} list={{ id: "shop", name: "Shop" }} position={5} />
      </MemoryRouter>
    );
    screen.getByRole("link").click();
    expect(mockTrack).toHaveBeenCalledWith("select_item", {
      item_list_id: "shop",
      item_list_name: "Shop",
      items: [
        { item_id: "BC25001", item_name: "Silk-Saree", item_category: "Saree", price: 2499, item_list_id: "shop", item_list_name: "Shop", index: 5 },
      ],
    });
  });

  it("sends nothing on click outside a tracked list", () => {
    mockTrack.mockReset();
    renderCard(base);
    screen.getByRole("link").click();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it("shows price and fabric, with no visible title or category tag", () => {
    renderCard(base);
    expect(screen.getByText("₹2,499")).toBeInTheDocument();
    expect(screen.getByText("Silk")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.queryByText("Saree")).not.toBeInTheDocument();
  });

  it("names the card link via sr-only text when there is no photo", () => {
    renderCard(base);
    expect(screen.getByText("Silk Saree")).toHaveClass("sr-only");
    expect(screen.getByRole("link", { name: /silk saree/i })).toHaveAttribute(
      "href",
      productPath(base)
    );
    expect(productPath(base)).toBe("/product/silk-saree-k7x2m");
  });

  it("carries the de-hyphenated name in image alt text, not as sr-only text", async () => {
    mockImagePaths.mockResolvedValue(["a.png", "b.png"]);
    renderCard(base);
    expect(await screen.findByAltText("Silk Saree, view 1")).toBeInTheDocument();
    fireEvent.pointerEnter(screen.getAllByRole("img")[0]);
    expect(screen.getByAltText("Silk Saree, view 2")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Silk Saree")).not.toBeInTheDocument());
    expect(screen.getByRole("link", { name: /silk saree/i })).toBeInTheDocument();
  });

  it("leads with a photo in the filtered colour, else keeps the first photo", async () => {
    mockImagePaths.mockResolvedValue(["green.png", "yellow.png"]);
    const { unmount } = renderCard(base, ["Yellow", "Haldi Orange"]);
    expect(await screen.findByAltText("Silk Saree in Yellow, view 1")).toBeInTheDocument();
    fireEvent.pointerEnter(screen.getAllByRole("img")[0]);
    expect(screen.getByAltText("Silk Saree in Green, view 2")).toBeInTheDocument();
    unmount();

    renderCard(base, ["Pink"]);
    expect(await screen.findByAltText("Silk Saree in Green, view 1")).toBeInTheDocument();
  });

  it("keeps the photo order with no colour filter", async () => {
    mockImagePaths.mockResolvedValue(["green.png", "yellow.png"]);
    renderCard(base);
    expect(await screen.findByAltText("Silk Saree in Green, view 1")).toBeInTheDocument();
  });

  it("loads only the first photo until the shopper touches the card", async () => {
    mockImagePaths.mockResolvedValue(["green.png", "yellow.png"]);
    const { container } = renderCard(base);
    await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(1));
    fireEvent.touchStart(container.querySelector("img"), { touches: [{ clientX: 0 }] });
    expect(container.querySelectorAll("img")).toHaveLength(2);
  });

  it("uses the de-hyphenated name in the wishlist button label", () => {
    renderCard(base);
    expect(screen.getByRole("button", { name: "Add Silk Saree to wishlist" })).toBeInTheDocument();
  });

  it("shows Sold out when total stock across variants is 0", () => {
    renderCard({ ...base, productsizecolors: [{ stock: 0 }, { stock: 0 }] });
    expect(screen.getByText(/sold out/i)).toBeInTheDocument();
    expect(screen.queryByText(/left/i)).not.toBeInTheDocument();
  });

  it("hides the price when every variant is sold out", () => {
    renderCard({ ...base, productsizecolors: [{ stock: 0 }, { stock: 0 }] });
    expect(screen.queryByText("₹2,499")).not.toBeInTheDocument();
  });

  it("keeps the price when only some variants are sold out", () => {
    renderCard({ ...base, productsizecolors: [{ stock: 0 }, { stock: 1 }] });
    expect(screen.getByText("₹2,499")).toBeInTheDocument();
    expect(screen.queryByText(/sold out/i)).not.toBeInTheDocument();
  });

  it("keeps the price when stock data is absent", () => {
    renderCard(base);
    expect(screen.getByText("₹2,499")).toBeInTheDocument();
  });

  it("shows no low-stock badge even when only one piece is left", () => {
    // Most items are single pieces (stock 1-3), so a low-stock badge would sit
    // on ~80% of cards: noise that reads as false scarcity.
    renderCard({ ...base, productsizecolors: [{ stock: 1 }] });
    expect(screen.queryByText(/left/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/sold out/i)).not.toBeInTheDocument();
  });

  it("shows no stock badge when stock is ample", () => {
    renderCard({ ...base, productsizecolors: [{ stock: 2 }, { stock: 2 }] });
    expect(screen.queryByText(/sold out/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/left/i)).not.toBeInTheDocument();
  });

  it("shows no stock badge when stock data is absent", () => {
    renderCard(base);
    expect(screen.queryByText(/sold out/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/left/i)).not.toBeInTheDocument();
  });

  it("does not treat a product with no variants as sold out", () => {
    renderCard({ ...base, productsizecolors: [] });
    expect(screen.queryByText(/sold out/i)).not.toBeInTheDocument();
  });
});
