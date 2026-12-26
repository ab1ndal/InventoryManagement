import { assertEquals } from "@std/assert";
import cases from "./discount_cases.json" with { type: "json" };
import { type Promo, promoDiscount } from "./pricing.ts";

// The shop (src/admin/lib/__tests__/sharedRules.test.js) and the database
// (scripts/check-discount-rules.sh) run the same cases.
for (const c of cases) {
  Deno.test(`online discount: ${c.name}`, () => {
    assertEquals(promoDiscount(c.discount as unknown as Promo, c.subtotal), c.expected);
  });
}
