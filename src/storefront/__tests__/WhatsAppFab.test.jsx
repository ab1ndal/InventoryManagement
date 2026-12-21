import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import WhatsAppFab, { showsWhatsAppFab } from "../components/WhatsAppFab";

const mockUseCart = jest.fn();
jest.mock("../context/CartContext", () => ({ useCart: () => mockUseCart() }));

function renderAt(path, isOpen = false) {
  mockUseCart.mockReturnValue({ isOpen });
  render(
    <MemoryRouter initialEntries={[path]}>
      <WhatsAppFab />
    </MemoryRouter>
  );
}

const fab = () => screen.queryByRole("link", { name: /chat on whatsapp/i });

describe("showsWhatsAppFab", () => {
  it.each(["/", "/collections/sarees", "/product/red-silk-saree", "/cartoons", "/checkout-help"])(
    "shows on %s",
    (path) => expect(showsWhatsAppFab(path, false)).toBe(true)
  );

  it.each(["/cart", "/cart/", "/checkout", "/checkout/"])("hides on the buying path %s", (path) => {
    expect(showsWhatsAppFab(path, false)).toBe(false);
  });

  it("hides while the cart drawer is open, on any page", () => {
    expect(showsWhatsAppFab("/collections/sarees", true)).toBe(false);
  });
});

describe("WhatsAppFab", () => {
  it("renders on a browsing page, with the charcoal text", () => {
    renderAt("/collections/sarees");
    expect(fab()).toHaveClass("text-storefront-charcoal");
  });

  it("is absent on cart and checkout, where it covered the Checkout and Pay buttons", () => {
    renderAt("/checkout");
    expect(fab()).not.toBeInTheDocument();
  });

  it("hides below lg while the home shop counts sit in its corner", () => {
    renderAt("/");
    expect(fab()).toHaveClass("[@media(max-width:1023px)]:[[data-trust-counts]_&]:hidden");
  });

  it("is absent while the cart drawer is open", () => {
    renderAt("/collections/sarees", true);
    expect(fab()).not.toBeInTheDocument();
  });
});
