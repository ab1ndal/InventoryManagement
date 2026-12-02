import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import StorefrontFooter from "../components/StorefrontFooter";
import tailwind from "../../../tailwind.config";

function renderFooter() {
  render(
    <MemoryRouter>
      <StorefrontFooter />
    </MemoryRouter>
  );
}

// WCAG 2 relative luminance and contrast ratio.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe("WhatsApp green", () => {
  const { charcoal, whatsapp } = tailwind.theme.extend.colors.storefront;

  it("passes WCAG AA with the charcoal text, as white does not", () => {
    expect(contrast(charcoal, whatsapp)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#FFFFFF", whatsapp)).toBeLessThan(4.5);
  });

  it("the floating button uses the charcoal", () => {
    renderFooter();
    expect(screen.getByRole("link", { name: /chat on whatsapp/i })).toHaveClass("text-storefront-charcoal");
  });
});

describe("StorefrontFooter", () => {
  it("links to all four policy pages", () => {
    renderFooter();
    expect(screen.getByRole("link", { name: /shipping/i })).toHaveAttribute("href", "/policies/shipping");
    expect(screen.getByRole("link", { name: /returns/i })).toHaveAttribute("href", "/policies/returns");
    expect(screen.getByRole("link", { name: /privacy/i })).toHaveAttribute("href", "/policies/privacy");
    expect(screen.getByRole("link", { name: /terms/i })).toHaveAttribute("href", "/policies/terms");
  });

  it("links to About, Contact, and Size Guide", () => {
    renderFooter();
    expect(screen.getByRole("link", { name: /about/i })).toHaveAttribute("href", "/about");
    expect(screen.getByRole("link", { name: /contact/i })).toHaveAttribute("href", "/contact");
    expect(screen.getByRole("link", { name: /size guide/i })).toHaveAttribute("href", "/size-guide");
  });

  it("uses handpicked wording, never crafted", () => {
    renderFooter();
    expect(screen.getByText(/handpicked with love/i)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/crafted/i);
  });
});

describe("StorefrontFooter — shop links", () => {
  it("lists the header categories, linking to their collection pages", () => {
    renderFooter();
    expect(screen.getByRole("link", { name: "Sarees" })).toHaveAttribute("href", "/collections/sarees");
    expect(screen.getByRole("link", { name: "Suits" })).toHaveAttribute("href", "/collections/suits");
    expect(screen.getByRole("link", { name: "Shaadi Shimmer" })).toHaveAttribute("href", "/collections/diwali");
    expect(screen.queryByRole("link", { name: /dupattas/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /salwar suits/i })).not.toBeInTheDocument();
  });

  it("lists Shop All once, under Explore rather than Help", () => {
    renderFooter();
    const shopAll = screen.getAllByRole("link", { name: "Shop All" });
    expect(shopAll).toHaveLength(1);
    // Footer columns are plain divs (heading + list); the column is the link's
    // nearest div.
    // eslint-disable-next-line testing-library/no-node-access
    expect(shopAll[0].closest("div")).toHaveTextContent(/^Explore/);
  });

  it("splits categories (Shop) from seasonal and service pages (Explore)", () => {
    renderFooter();
    // eslint-disable-next-line testing-library/no-node-access -- column = heading's div, see above
    const column = (name) => screen.getByRole("heading", { name }).closest("div");
    expect(column("Shop")).toHaveTextContent("Sarees");
    expect(column("Shop")).not.toHaveTextContent("Custom Tailoring");
    expect(column("Explore")).toHaveTextContent("Shaadi Shimmer");
    expect(column("Explore")).toHaveTextContent("Custom Tailoring");
    expect(column("Explore")).toHaveTextContent("Collections");
  });
});
