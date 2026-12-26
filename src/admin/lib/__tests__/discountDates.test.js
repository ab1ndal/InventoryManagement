import { discountPeriod } from "../discountDates";

const offer = { start_date: "2026-12-25T00:00:00", end_date: "2026-12-31T00:00:00" };

test.each([
  ["2026-12-24", "not_started"],
  ["2026-12-25", "running"],
  ["2026-12-31", "running"],
  ["2027-01-01", "expired"],
])("on %s the offer is %s", (today, period) => expect(discountPeriod(offer, today)).toBe(period));

test("an offer without dates always runs", () => {
  expect(discountPeriod({ start_date: null, end_date: null }, "2026-12-25")).toBe("running");
});
