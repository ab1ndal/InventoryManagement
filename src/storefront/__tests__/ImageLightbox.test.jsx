import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import ImageLightbox from "../components/product/ImageLightbox";

const PATHS = ["BC1/red_0_a.webp", "BC1/red_1_b.webp"];
const setup = (props = {}) => {
  const onIndexChange = jest.fn();
  const view = (extra = {}) => (
    <ImageLightbox open onOpenChange={() => {}} paths={PATHS} index={0} onIndexChange={onIndexChange} name="Suit" {...props} {...extra} />
  );
  const { rerender } = render(view());
  return { onIndexChange, show: (extra) => rerender(view(extra)) };
};
const swipe = (fromX, toX, toY = 100) => {
  const photo = screen.getByRole("button", { name: /zoom/i });
  const start = [{ clientX: fromX, clientY: 100 }];
  fireEvent.touchStart(photo, { touches: start, changedTouches: start });
  fireEvent.touchEnd(photo, { changedTouches: [{ clientX: toX, clientY: toY }] });
};

describe("ImageLightbox", () => {
  it("zooms in on a tap and out on the next", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
  });

  it("starts the next photo unzoomed", () => {
    const { show } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    show({ index: 1 });
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
  });

  it("changes photo on a sideways swipe", () => {
    const { onIndexChange } = setup();
    swipe(300, 200);
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
    swipe(200, 300);
    expect(onIndexChange).toHaveBeenCalledTimes(2);
  });

  it("ignores small and mostly vertical moves", () => {
    const { onIndexChange } = setup();
    swipe(300, 280);
    swipe(300, 240, 300);
    expect(onIndexChange).not.toHaveBeenCalled();
  });

  it("does not change photo while zoomed, where dragging moves around it", () => {
    const { onIndexChange } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    swipe(300, 100);
    expect(onIndexChange).not.toHaveBeenCalled();
  });

  it("does not swipe a single photo", () => {
    const { onIndexChange } = setup({ paths: PATHS.slice(0, 1) });
    swipe(300, 100);
    expect(onIndexChange).not.toHaveBeenCalled();
  });
});
