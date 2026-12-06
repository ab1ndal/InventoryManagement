import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import WishlistPage from "../pages/WishlistPage";

const mockUseWishlist = jest.fn();
jest.mock("../context/WishlistContext", () => ({
  useWishlist: () => mockUseWishlist(),
}));
jest.mock("../components/ProductCard", () => (props) => (
  <div data-testid="product-card">{props.product.name}</div>
));


describe("WishlistPage", () => {
  it("renders a saved item via ProductCard", () => {
    mockUseWishlist.mockReturnValue({
      items: [{ productid: "BC1", public_id: "k7x2m", name: "Silk Saree", retailprice: 1000 }],
    });
    render(<MemoryRouter><WishlistPage /></MemoryRouter>);
    expect(screen.getByTestId("product-card")).toHaveTextContent("Silk Saree");
  });

  it("holds back an item until its public id is known", () => {
    mockUseWishlist.mockReturnValue({
      items: [
        { productid: "BC1", public_id: "k7x2m", name: "Silk Saree", retailprice: 1000 },
        { productid: "BC2", name: "Old Kurta", retailprice: 800 },
      ],
    });
    render(<MemoryRouter><WishlistPage /></MemoryRouter>);
    expect(screen.getAllByTestId("product-card")).toHaveLength(1);
    expect(screen.queryByText("Old Kurta")).not.toBeInTheDocument();
  });

  it("shows an empty state with a search box and the categories when there are no items", () => {
    mockUseWishlist.mockReturnValue({ items: [] });
    render(<MemoryRouter><WishlistPage /></MemoryRouter>);
    expect(screen.getByText(/no saved items yet/i)).toBeInTheDocument();
    expect(screen.getByRole("search")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Shop all" })).toHaveAttribute("href", "/shop");
    expect(screen.getByRole("link", { name: "Kids" })).toHaveAttribute("href", "/collections/kids");
  });
});
