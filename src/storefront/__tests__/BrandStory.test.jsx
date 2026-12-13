import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import BrandStory from "../components/home/BrandStory";

function renderStory() {
  return render(
    <MemoryRouter>
      <BrandStory />
    </MemoryRouter>
  );
}

describe("BrandStory", () => {
  it("renders a story blurb and a link to the About page", () => {
    renderStory();
    expect(screen.getByRole("link", { name: /our story/i })).toHaveAttribute("href", "/about");
  });

  it("carries the shop facts the home page tells once: plus sizes, in-store exchange, address", () => {
    const { container } = renderStory();
    expect(screen.getByRole("link", { name: /plus sizes up to 6xl/i })).toHaveAttribute("href", "/collections/plus-size");
    expect(screen.getByRole("link", { name: /address and timings/i })).toHaveAttribute("href", "/contact");
    expect(container.textContent).toMatch(/exchange it here, at the shop, within 7 days of delivery/i);
    expect(container.textContent).toMatch(/Sihani Gate, Ghaziabad, since 2017/);
  });

  it("says handpicked, never crafted", () => {
    const { container } = renderStory();
    expect(container.textContent).toMatch(/handpicked/i);
    expect(container.textContent).not.toMatch(/crafted/i);
  });

  it("shows the real store photo", () => {
    renderStory();
    expect(screen.getByRole("img", { name: /inside the bindal's creation store/i })).toHaveAttribute(
      "src",
      "/store/store-sarees.webp"
    );
  });
});
