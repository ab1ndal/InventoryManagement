import { sizeGuideGroup, showsSizeGuide } from "../lib/sizeGuide";

describe("sizeGuideGroup", () => {
  it("gives men's wear the men's guide, including the 3-piece coat-pant suits off the Men page", () => {
    ["SJ-2P", "SW", "KP", "BLZ", "SHT", "S2P", "FRMP", "S3P", "SJ-3P"].forEach((id) =>
      expect(sizeGuideGroup(id)).toBe("men")
    );
  });

  it("gives every child category the kids' guide", () => {
    ["C-KP", "C-SW", "C-IW", "C-S3P", "C-S5P"].forEach((id) => expect(sizeGuideGroup(id)).toBe("kids"));
  });

  it("defaults to the women's guide", () => {
    ["ST", "RMS", "KUR", "GWN", "LE", "SA", undefined, null].forEach((id) =>
      expect(sizeGuideGroup(id)).toBe("women")
    );
  });
});

describe("showsSizeGuide", () => {
  it("hides the guide when every size is free size, unstitched or semi-stitched", () => {
    expect(showsSizeGuide(["FREE-SIZE"])).toBe(false);
    expect(showsSizeGuide(["UNSTITCHED", "SEMI-STITCHED", "FREE-SIZE"])).toBe(false);
  });

  it("shows it when any size is fitted, or when sizes are unknown", () => {
    expect(showsSizeGuide(["FREE-SIZE", "M|38"])).toBe(true);
    expect(showsSizeGuide(["10|30"])).toBe(true);
    expect(showsSizeGuide(["32"])).toBe(true);
    expect(showsSizeGuide([])).toBe(true);
    expect(showsSizeGuide()).toBe(true);
  });
});
