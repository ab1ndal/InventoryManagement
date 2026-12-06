import { assertEquals, assertThrows } from "@std/assert";
import {
  chargeableKg,
  courierLate,
  markLate,
  phoneLooksValid,
  porterEligible,
  priceDrifted,
  recommendOption,
  type ShipperOption,
  validatePackage,
} from "./courierOptions.ts";

const opt = (id: number, rate: number, over: Partial<ShipperOption> = {}): ShipperOption => ({
  courierId: id,
  courierName: `C${id}`,
  rate,
  air: false,
  etd: null,
  etdHours: 48,
  etdDays: 2,
  pickupToday: true,
  nextPickup: null,
  cutoff: null,
  rating: 4.5,
  rtoPerformance: 4.5,
  deliveryPerformance: null,
  pickupPerformance: null,
  rtoCharge: null,
  late: false,
  ...over,
});

Deno.test("recommendOption picks cheapest passing thresholds", () => {
  const list = [opt(1, 50, { rating: 3.9 }), opt(2, 80), opt(3, 70, { rtoPerformance: 3 }), opt(4, 90)];
  assertEquals(recommendOption(list), 2);
});

Deno.test("recommendOption falls back to cheapest when none pass", () => {
  const list = [opt(1, 90, { rating: 3 }), opt(2, 60, { rating: null }), opt(3, 70, { rtoPerformance: 1 })];
  assertEquals(recommendOption(list), 2);
});

Deno.test("recommendOption tie goes to lower etdHours", () => {
  assertEquals(recommendOption([opt(1, 60, { etdHours: 72 }), opt(2, 60, { etdHours: 40 })]), 2);
  assertEquals(recommendOption([opt(1, 60, { etdHours: null }), opt(2, 60, { etdHours: 40 })]), 2);
});

Deno.test("recommendOption skips a late courier among the good-rated ones", () => {
  const list = [opt(1, 50, { late: true }), opt(2, 80), opt(3, 40, { rating: 3 }), opt(4, 90)];
  assertEquals(recommendOption(list), 2);
});

Deno.test("recommendOption: every good-rated courier late → cheapest good-rated", () => {
  const list = [opt(1, 70, { late: true }), opt(2, 60, { late: true }), opt(3, 40, { rating: 3 })];
  assertEquals(recommendOption(list), 2);
});

Deno.test("recommendOption: none good-rated → cheapest overall, late or not", () => {
  const list = [opt(1, 40, { rating: 3, late: true }), opt(2, 60, { rating: null })];
  assertEquals(recommendOption(list), 1);
});

Deno.test("recommendOption: express order → fastest good-rated air courier, not the cheapest", () => {
  const list = [
    opt(1, 60, { etdDays: 4 }),
    opt(2, 300, { air: true, etdDays: 2 }),
    opt(3, 260, { air: true, etdDays: 1 }),
    opt(4, 200, { air: true, etdDays: 1, rating: 3 }),
  ];
  assertEquals(recommendOption(list, true), 3);
  assertEquals(recommendOption(list), 1);
});

Deno.test("recommendOption: express order with no good-rated air courier → the standard rule", () => {
  const list = [opt(1, 60, { etdDays: 4 }), opt(2, 200, { air: true, etdDays: 1, rtoPerformance: 2 })];
  assertEquals(recommendOption(list, true), 1);
});

// 2026-12-05 is a Saturday: open Sunday, then Monday; the shop is closed on Tuesdays.
const SATURDAY = new Date("2026-12-05T06:00:00Z");
const MONDAY = new Date("2026-12-07T06:00:00Z");

Deno.test("courierLate: dispatch on the next open day plus courier days, after the promise", () => {
  // Sunday + 3 = Wednesday 9th.
  assertEquals(courierLate(3, "2026-12-09", SATURDAY), false);
  assertEquals(courierLate(3, "2026-12-08", SATURDAY), true);
  // Monday: Tuesday is closed, so dispatch Wednesday + 2 = Friday 11th.
  assertEquals(courierLate(2, "2026-12-11", MONDAY), false);
  assertEquals(courierLate(2, "2026-12-10", MONDAY), true);
});

Deno.test("courierLate: no promise or unknown courier days → not late", () => {
  assertEquals(courierLate(9, null, SATURDAY), false);
  assertEquals(courierLate(null, "2026-12-06", SATURDAY), false);
});

Deno.test("markLate: adds late to each option from its etdDays", () => {
  const { late: _, ...base } = opt(1, 50);
  const marked = markLate([{ ...base, etdDays: 3 }, { ...base, courierId: 2, etdDays: 5 }], "2026-12-09", SATURDAY);
  assertEquals(marked.map((o) => [o.courierId, o.late]), [[1, false], [2, true]]);
  assertEquals(marked[0], { ...base, etdDays: 3, late: false });
});

Deno.test("recommendOption empty → null", () => {
  assertEquals(recommendOption([]), null);
});

Deno.test("porterEligible", () => {
  assertEquals(porterEligible("122017"), true);
  assertEquals(porterEligible("110001"), true);
  assertEquals(porterEligible("226001"), false);
});

Deno.test("priceDrifted is strictly more than 10 rupees", () => {
  assertEquals(priceDrifted(100, 110), false);
  assertEquals(priceDrifted(100, 90), false);
  assertEquals(priceDrifted(100, 110.5), true);
});

Deno.test("phoneLooksValid", () => {
  assertEquals(phoneLooksValid("+919876543210"), true);
  assertEquals(phoneLooksValid("+911234567890"), false);
  assertEquals(phoneLooksValid("9876543210"), false);
  assertEquals(phoneLooksValid("+91987654321"), false);
});

Deno.test("validatePackage accepts a good package", () => {
  assertEquals(
    validatePackage({ weightKg: 0.5, lengthCm: 45, breadthCm: 35, heightCm: 12 }),
    { weightKg: 0.5, lengthCm: 45, breadthCm: 35, heightCm: 12 },
  );
});

Deno.test("validatePackage rejects 0 kg, 30.1 kg, 151 cm, 2.5 cm", () => {
  const ok = { weightKg: 1, lengthCm: 10, breadthCm: 10, heightCm: 10 };
  assertThrows(() => validatePackage({ ...ok, weightKg: 0 }), RangeError);
  assertThrows(() => validatePackage({ ...ok, weightKg: 30.1 }), RangeError);
  assertThrows(() => validatePackage({ ...ok, lengthCm: 151 }), RangeError);
  assertThrows(() => validatePackage({ ...ok, heightCm: 2.5 }), RangeError);
});

Deno.test("validatePackage rejects a weight with more than one decimal (0.85)", () => {
  assertThrows(() => validatePackage({ weightKg: 0.85, lengthCm: 10, breadthCm: 10, heightCm: 10 }), RangeError);
});

Deno.test("validatePackage rejects non-objects and non-numbers", () => {
  assertThrows(() => validatePackage(null), RangeError);
  assertThrows(() => validatePackage({ weightKg: "1", lengthCm: 10, breadthCm: 10, heightCm: 10 }), RangeError);
});

Deno.test("chargeableKg = max(weight, L*B*H/5000)", () => {
  assertEquals(chargeableKg({ weightKg: 0.5, lengthCm: 45, breadthCm: 35, heightCm: 12 }), 3.78);
  assertEquals(chargeableKg({ weightKg: 5, lengthCm: 10, breadthCm: 10, heightCm: 10 }), 5);
});
