import { renderHook, act } from "@testing-library/react";
import useHeaderCollapse, {
  headerScrollStep,
  COLLAPSE_AFTER_PX,
  DIRECTION_DELTA_PX,
} from "../hooks/useHeaderCollapse";

const FULL = { collapsed: false, anchorY: 0 };
const below = COLLAPSE_AFTER_PX + 200;

function run(ys, state = FULL) {
  return ys.reduce(headerScrollStep, state);
}

describe("headerScrollStep", () => {
  it("stays full near the top, even when scrolling down", () => {
    expect(run([20, 60, COLLAPSE_AFTER_PX]).collapsed).toBe(false);
  });

  it("collapses once scrolling down past the top", () => {
    expect(run([60, COLLAPSE_AFTER_PX + DIRECTION_DELTA_PX + 1]).collapsed).toBe(true);
  });

  it("returns on scroll up", () => {
    const down = run([below]);
    expect(down.collapsed).toBe(true);
    expect(run([below - DIRECTION_DELTA_PX - 1], down).collapsed).toBe(false);
  });

  it("ignores jitter smaller than the direction delta", () => {
    const down = run([below]);
    expect(run([below - 3, below + 2, below - DIRECTION_DELTA_PX], down).collapsed).toBe(true);
    const up = run([below - 50], down);
    expect(run([below - 46, below - 50 + DIRECTION_DELTA_PX], up).collapsed).toBe(false);
  });

  it("adds up slow scrolling until it passes the delta", () => {
    const up = { collapsed: false, anchorY: below };
    const ys = Array.from({ length: DIRECTION_DELTA_PX + 1 }, (_, i) => below + i + 1);
    expect(run(ys, up).collapsed).toBe(true);
  });

  it("goes full when bounced back to the top while collapsed", () => {
    const down = run([below]);
    expect(run([-20], down).collapsed).toBe(false);
  });
});

describe("useHeaderCollapse", () => {
  let rafSpy;
  beforeEach(() => {
    // Runs the frame at once; id 0 so the hook sees no frame pending after it.
    rafSpy = jest.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb();
      return 0;
    });
    window.scrollY = 0;
  });
  afterEach(() => {
    rafSpy.mockRestore();
    window.scrollY = 0;
  });

  function scrollTo(y) {
    act(() => {
      window.scrollY = y;
      window.dispatchEvent(new Event("scroll"));
    });
  }

  it("collapses on scroll down and returns on scroll up", () => {
    const { result } = renderHook(() => useHeaderCollapse());
    expect(result.current).toBe(false);
    scrollTo(below);
    expect(result.current).toBe(true);
    scrollTo(below - 100);
    expect(result.current).toBe(false);
  });

  it("stays full while disabled (menu open)", () => {
    const { result, rerender } = renderHook(({ disabled }) => useHeaderCollapse(disabled), {
      initialProps: { disabled: true },
    });
    scrollTo(below);
    expect(result.current).toBe(false);
    rerender({ disabled: false });
    expect(result.current).toBe(true);
  });
});
