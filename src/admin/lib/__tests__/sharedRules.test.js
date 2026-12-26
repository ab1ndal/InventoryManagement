// Rules the browser and the server each hold, because the browser bundle cannot import from
// supabase/functions. Changing one side only fails here.
import fs from "fs";
import path from "path";
import { valueOfDiscount } from "../../components/billing/billUtils";
import { billedWeightKg, outsideReturnWindow, parsePackage } from "../../components/onlineOrders/orderHelpers";
import { FREE_SHIPPING_THRESHOLD } from "../../../storefront/lib/freeShipping";
import { shippingFee } from "../../../storefront/lib/checkout";
import cases from "../../../../supabase/functions/_shared/discount_cases.json";

const read = (file) => fs.readFileSync(path.join(process.cwd(), file), "utf8");
const constant = (source, name) => Number(source.match(new RegExp(`const ${name} = ([\\d.]+);`))[1]);

// The same cases run against promoDiscount (discount_cases_test.ts) and the database's
// _promo_value (scripts/check-discount-rules.sh). The shop's total is capped where it is used.
test.each(cases.map((c) => [c.name, c]))("shop discount: %s", (_name, { discount, subtotal, expected }) => {
  const item = { mrp: subtotal, quantity: 1, alteration_charge: 0, quickDiscountPct: 0 };
  expect(Math.min(valueOfDiscount(discount, [item]), subtotal)).toBe(expected);
});

test("free shipping starts at the same amount, and costs the same below it", () => {
  const pricing = read("supabase/functions/_shared/pricing.ts");
  const from = constant(pricing, "FREE_SHIPPING_THRESHOLD");
  expect(FREE_SHIPPING_THRESHOLD).toBe(from);
  expect(shippingFee(from)).toBe(0);
  expect(shippingFee(from - 1)).toBe(constant(pricing, "FLAT_SHIPPING"));
});

test("the packing dialog accepts exactly the parcels the server accepts", () => {
  const server = read("supabase/functions/_shared/courierOptions.ts");
  const limit = (name) => constant(server, name);
  const accepted = (weight, side) => !parsePackage({ weightKg: String(weight), lengthCm: String(side), breadthCm: "10", heightCm: "10" }).error;
  expect(accepted(limit("WEIGHT_MIN_KG"), limit("DIM_MIN_CM"))).toBe(true);
  expect(accepted(limit("WEIGHT_MAX_KG"), limit("DIM_MAX_CM"))).toBe(true);
  expect(accepted(limit("WEIGHT_MAX_KG") + 1, 10)).toBe(false);
  expect(accepted(1, limit("DIM_MAX_CM") + 1)).toBe(false);
  expect(billedWeightKg({ weightKg: 0.1, lengthCm: 50, breadthCm: 50, heightCm: 50 })).toBe(125000 / limit("VOLUMETRIC_DIVISOR"));
});

test("the return window is the one the database enforces", () => {
  // schema/migration_online_returns.sql sets it; an applied migration is never edited, so this pins the rule.
  expect(read("schema/migration_online_returns.sql")).toMatch(/when 'damaged_wrong' then interval '48 hours' else interval '7 days'/);
  const at = (hours) => new Date(Date.UTC(2026, 0, 1, hours)).toISOString();
  expect([outsideReturnWindow("damaged_wrong", at(0), at(48)), outsideReturnWindow("damaged_wrong", at(0), at(49))]).toEqual([false, true]);
  expect([outsideReturnWindow("change_of_mind", at(0), at(168)), outsideReturnWindow("change_of_mind", at(0), at(169))]).toEqual([false, true]);
});
