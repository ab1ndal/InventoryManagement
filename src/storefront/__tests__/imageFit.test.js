import { chooseFit } from "../lib/imageFit";

// A 3:4 frame as product cards render it on a phone.
const W = 358;
const H = 477;

describe("chooseFit", () => {
  it("covers square photos (only side backdrop is trimmed)", () => {
    expect(chooseFit(1200, 1200, W, H)).toBe("cover");
  });

  it("covers 3:4 photos, which fit the 3:4 frame exactly", () => {
    expect(chooseFit(900, 1200, W, H)).toBe("cover");
  });

  it("covers photos wider than the frame", () => {
    expect(chooseFit(1600, 900, W, H)).toBe("cover");
  });

  it("shows 9:16 photos whole", () => {
    expect(chooseFit(768, 1344, W, H)).toBe("contain");
  });

  it("covers photos only slightly taller than the frame (within 2%)", () => {
    // 1.35 vs the frame's ~1.332: about 1.3% taller
    expect(chooseFit(1000, 1350, W, H)).toBe("cover");
  });

  it("shows photos more than 2% taller than the frame whole", () => {
    expect(chooseFit(1000, 1380, W, H)).toBe("contain");
  });

  it("compares against the frame it is given, not a fixed 3:4", () => {
    // 9:16 photo in a 9:16 frame fits; 3:4 photo in a square frame is taller.
    expect(chooseFit(768, 1344, 90, 160)).toBe("cover");
    expect(chooseFit(900, 1200, 100, 100)).toBe("contain");
  });

  it("keeps the cover look when a size is unknown", () => {
    expect(chooseFit(0, 0, W, H)).toBe("cover");
    expect(chooseFit(768, 1344, 0, 0)).toBe("cover");
    expect(chooseFit(undefined, 1344, W, H)).toBe("cover");
  });
});
