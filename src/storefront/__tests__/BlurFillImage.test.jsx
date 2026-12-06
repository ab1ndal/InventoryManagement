import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import BlurFillImage from "../components/BlurFillImage";

const PATH = "https://example.supabase.co/storage/v1/object/public/mockups/BC1/a.webp";

// The blur layer is a decorative, aria-hidden <img>; no accessible query can
// reach it, so these tests select it directly.
/* eslint-disable testing-library/no-container, testing-library/no-node-access */
describe("BlurFillImage", () => {
  it("defaults to the whole image over a blurred fill", () => {
    const { container } = render(<BlurFillImage path={PATH} alt="Saree" />);
    expect(screen.getByAltText("Saree")).toHaveClass("object-contain");
    expect(container.querySelector('img[aria-hidden="true"]')).not.toBeNull();
  });

  it("serves the sized variant in front and the smallest one as the blur", () => {
    const { container } = render(<BlurFillImage path={PATH} alt="Saree" />);
    expect(screen.getByAltText("Saree")).toHaveAttribute(
      "src",
      "https://www.bindalscreations.com/images/BC1/a_600.webp"
    );
    expect(container.querySelector('img[aria-hidden="true"]')).toHaveAttribute(
      "src",
      "https://www.bindalscreations.com/images/BC1/a_150.webp"
    );
  });

  it("asks for high priority only when told to", () => {
    const { rerender } = render(<BlurFillImage path={PATH} alt="Saree" />);
    expect(screen.getByAltText("Saree")).not.toHaveAttribute("fetchpriority");
    rerender(<BlurFillImage path={PATH} alt="Saree" eager priority />);
    expect(screen.getByAltText("Saree")).toHaveAttribute("fetchpriority", "high");
    expect(screen.getByAltText("Saree")).toHaveAttribute("loading", "eager");
  });

  // jsdom does no layout: give the photo its file size and its frame a size,
  // then fire the load event the browser would.
  function loadAs(img, naturalWidth, naturalHeight, boxWidth = 358, boxHeight = 477) {
    Object.defineProperty(img, "naturalWidth", { value: naturalWidth });
    Object.defineProperty(img, "naturalHeight", { value: naturalHeight });
    Object.defineProperty(img, "clientWidth", { value: boxWidth });
    Object.defineProperty(img, "clientHeight", { value: boxHeight });
    fireEvent.load(img);
  }

  it("fit=auto renders hidden as a top-anchored cover with no blur until it loads", () => {
    const { container } = render(<BlurFillImage path={PATH} alt="Saree" fit="auto" />);
    const img = screen.getByAltText("Saree");
    expect(img).toHaveClass("object-cover", "object-top", "opacity-0");
    expect(container.querySelector('img[aria-hidden="true"]')).toBeNull();
  });

  it("fit=auto keeps a square photo as a top-anchored cover with no blur", () => {
    const { container } = render(<BlurFillImage path={PATH} alt="Saree" fit="auto" />);
    const img = screen.getByAltText("Saree");
    loadAs(img, 1200, 1200);
    expect(img).toHaveClass("object-cover", "object-top", "opacity-100");
    expect(img).not.toHaveClass("object-contain");
    expect(container.querySelector('img[aria-hidden="true"]')).toBeNull();
  });

  it("fit=auto shows a photo taller than the frame whole over the blur", () => {
    const { container } = render(<BlurFillImage path={PATH} alt="Lehenga" fit="auto" />);
    const img = screen.getByAltText("Lehenga");
    loadAs(img, 768, 1344);
    expect(img).toHaveClass("object-contain", "opacity-100");
    expect(img).not.toHaveClass("object-cover");
    expect(container.querySelector('img[aria-hidden="true"]')).toHaveAttribute(
      "src",
      "https://www.bindalscreations.com/images/BC1/a_150.webp"
    );
  });
});
/* eslint-enable testing-library/no-container, testing-library/no-node-access */
