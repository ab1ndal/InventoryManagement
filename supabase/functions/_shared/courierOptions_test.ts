import { assertEquals, assertThrows } from "@std/assert";
import {
  chargeableKg,
  phoneLooksValid,
  porterEligible,
  priceDrifted,
  recommendOption,
  validatePackage,
} from "./courierOptions.ts";
import type { CourierOption } from "./shiprocket.ts";

const opt = (id: number, rate: number, over: Partial<CourierOption> = {}): CourierOption => ({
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
