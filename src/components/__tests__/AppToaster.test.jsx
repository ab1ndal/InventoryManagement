import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AppToaster from "../AppToaster";

jest.mock("sonner", () => ({
  Toaster: ({ position }) => <div data-testid="toaster" data-position={position} />,
}));

function setViewport(phone) {
  window.matchMedia = jest.fn((query) => ({
    matches: phone && query === "(max-width: 767px)",
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  }));
}

function positionAt(path) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppToaster />
    </MemoryRouter>
  );
  return screen.getByTestId("toaster").getAttribute("data-position");
}

afterEach(() => {
  delete window.matchMedia;
});

describe("AppToaster", () => {
  it("puts storefront toasts at the top on a phone, clear of the sticky Add bar", () => {
    setViewport(true);
    expect(positionAt("/product/silk-lehenga")).toBe("top-center");
  });

  it("keeps storefront toasts bottom-right on wider screens", () => {
    setViewport(false);
    expect(positionAt("/product/silk-lehenga")).toBe("bottom-right");
  });

  it("keeps admin toasts bottom-right on a phone", () => {
    setViewport(true);
    expect(positionAt("/admin/bills")).toBe("bottom-right");
  });

  it("falls back to bottom-right without matchMedia", () => {
    expect(positionAt("/cart")).toBe("bottom-right");
  });
});
