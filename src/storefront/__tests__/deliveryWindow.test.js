import { formatDeliveryDate, formatDeliveryWindow } from "../lib/deliveryWindow";

describe("formatDeliveryDate", () => {
  it("gives weekday, day and month", () => {
    expect(formatDeliveryDate("2026-12-13")).toBe("Sun 13 Dec");
    expect(formatDeliveryDate("2027-01-02")).toBe("Sat 2 Jan");
  });
  it("is null for anything but a YYYY-MM-DD date", () => {
    expect(formatDeliveryDate(null)).toBeNull();
    expect(formatDeliveryDate("")).toBeNull();
    expect(formatDeliveryDate("Dec 13, 2026")).toBeNull();
    expect(formatDeliveryDate("2026-13-01")).toBeNull();
    expect(formatDeliveryDate("2026-02-30")).toBeNull();
  });
});

describe("formatDeliveryWindow", () => {
  it("names the month once when both dates share it", () => {
    expect(formatDeliveryWindow({ earliest: "2026-12-11", latest: "2026-12-13" })).toBe("Fri 11 – Sun 13 Dec");
  });
  it("names both months when they differ", () => {
    expect(formatDeliveryWindow({ earliest: "2026-12-31", latest: "2027-01-02" })).toBe("Thu 31 Dec – Sat 2 Jan");
  });
  it("gives one date when earliest and latest are the same day", () => {
    expect(formatDeliveryWindow({ earliest: "2026-12-11", latest: "2026-12-11" })).toBe("Fri 11 Dec");
  });
  it("is null when either date is missing or malformed", () => {
    expect(formatDeliveryWindow(null)).toBeNull();
    expect(formatDeliveryWindow({ earliest: "2026-12-11", latest: null })).toBeNull();
    expect(formatDeliveryWindow({ earliest: "bad", latest: "2026-12-13" })).toBeNull();
  });
});
