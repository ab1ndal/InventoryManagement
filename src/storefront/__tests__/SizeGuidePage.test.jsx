import React from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import SizeGuidePage from "../pages/SizeGuidePage";

// Radix tabs switch on mousedown, not click.
function openTab(name) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });
}

describe("SizeGuidePage", () => {
  it("renders the heading and a measurement table with size columns", () => {
    render(<SizeGuidePage />);
    expect(screen.getByRole("heading", { name: /size guide/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /fits bust/i })).toBeInTheDocument();
  });

  it("uses the store's sizing: XL fits a 42-inch bust, up to 6XL", () => {
    render(<SizeGuidePage />);
    expect(screen.getByRole("row", { name: "XL 42" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "6XL 52" })).toBeInTheDocument();
    // The size table goes by bust only; waist appears only in the how-to-measure list.
    expect(screen.queryByRole("columnheader", { name: /waist/i })).not.toBeInTheDocument();
  });

  it("has Women, Men and Kids tabs, opening on Women", () => {
    render(<SizeGuidePage />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Women", "Men", "Kids"]);
    expect(screen.getByRole("tab", { name: "Women" })).toHaveAttribute("aria-selected", "true");
  });

  it("speaks of the chest, not the bust, on the Men tab", () => {
    render(<SizeGuidePage />);
    openTab("Men");
    expect(screen.getByRole("columnheader", { name: /fits chest/i })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "XL 42" })).toBeInTheDocument();
    expect(screen.getByText(/measure your chest/i)).toBeInTheDocument();
    expect(within(screen.getByRole("tabpanel")).queryByText(/bust/i)).not.toBeInTheDocument();
  });

  it("goes by age on the Kids tab", () => {
    render(<SizeGuidePage />);
    openTab("Kids");
    expect(screen.getByRole("columnheader", { name: /fits age/i })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "S 0–3 months" })).toBeInTheDocument();
    expect(within(screen.getByRole("tabpanel")).queryByText(/bust/i)).not.toBeInTheDocument();
  });

  it("shows the how-to-measure diagram with the tailor's measurements, not a placeholder", () => {
    render(<SizeGuidePage />);
    expect(screen.getByRole("img", { name: /where to measure/i })).toBeInTheDocument();
    ["Bust / Chest", "Waist", "Hip", "Shoulder", "Sleeve length", "Armhole", "Length"].forEach((name) =>
      expect(screen.getByText(`${name}:`)).toBeInTheDocument()
    );
    expect(document.body.textContent).not.toMatch(/\[measurement diagram\]/i);
  });
});
