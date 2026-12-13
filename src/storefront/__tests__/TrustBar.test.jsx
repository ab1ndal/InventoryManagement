import React from "react";
import { render, screen } from "@testing-library/react";
import TrustBar from "../components/home/TrustBar";

describe("TrustBar", () => {
  it("shows the factual promises the trust band above does not repeat", () => {
    render(<TrustBar />);
    expect(screen.getByText(/handpicked with love/i)).toBeInTheDocument();
    expect(screen.queryByText("7-day returns")).not.toBeInTheDocument();
    expect(screen.getByText(/whatsapp help/i)).toBeInTheDocument();
    expect(screen.getByText(/free shipping over ₹5,000/i)).toBeInTheDocument();
  });

  it("calls out plus sizes", () => {
    render(<TrustBar />);
    expect(screen.getByText(/plus sizes up to 6xl/i)).toBeInTheDocument();
  });

  it("links WhatsApp help to a chat", () => {
    render(<TrustBar />);
    expect(screen.getByRole("link", { name: /whatsapp help/i })).toHaveAttribute(
      "href",
      expect.stringContaining("https://wa.me/")
    );
  });

  it("does not claim Secure Checkout or crafted goods", () => {
    const { container } = render(<TrustBar />);
    expect(screen.queryByText(/secure checkout/i)).toBeNull();
    expect(container.textContent).not.toMatch(/crafted/i);
  });
});
