import { priceItem, normalizeItem, computeBillTotals, computeAlterationDeposit, computePreTaxBalanceDiscount, computeBalanceAdjustedTotals, round2 } from "../billUtils";
import { backCalcDiscountPct } from "../stockHelpers";

describe("normalizeItem", () => {
  it("applies defaults for missing fields", () => {
    const result = normalizeItem({});
    expect(result.qty).toBe(1);
    expect(result.mrp).toBe(0);
    expect(result.quickDiscountPct).toBe(0);
    expect(result.alteration).toBe(0);
    expect(result.gstRate).toBe(18);
  });

  it("uses provided values when present", () => {
    const result = normalizeItem({
      quantity: 3,
      mrp: 200,
      quickDiscountPct: 15,
      alteration_charge: 100,
      gstRate: 18,
    });
    expect(result.qty).toBe(3);
    expect(result.mrp).toBe(200);
    expect(result.quickDiscountPct).toBe(15);
    // alteration_charge is GST-inclusive; normalizeItem strips GST (÷1.05) to get pre-tax
    expect(result.alteration).toBeCloseTo(100 / 1.05, 2);
    expect(result.gstRate).toBe(18);
  });
});

describe("priceItem", () => {
  it("Item A: no discount, 18% GST (stitched >2500/unit), with alteration", () => {
    // qty=1, mrp=3000, disc=0%, alt=105 (gross; pre-tax=100), stitched
    // pricePerUnit=3000 > 2500 → 18% slab
    // base=3000, itemDisc=0, withCharges=3100, itemGst=540, alterGst=5, total=3645
    const item = {
      quantity: 1,
      mrp: 3000,
      quickDiscountPct: 0,
      alteration_charge: 105,
      gstRate: 18,
      stitchType: "stitched",
    };
    const result = priceItem(item);
    expect(result.base).toBeCloseTo(3000, 2);
    expect(result.itemDisc).toBeCloseTo(0, 2);
    expect(result.withCharges).toBeCloseTo(3100, 2);
    expect(result.subtotal).toBeCloseTo(3100, 2);
    expect(result.gst_amount).toBeCloseTo(545, 2);
    expect(result.total).toBeCloseTo(3645, 2);
  });

  it("Item B: 10% discount, 5% GST (stitched ≤2500/unit), no alteration", () => {
    // qty=1, mrp=1000, disc=10%, alt=0, stitched
    // pricePerUnit=900 < 2500 → 5% slab (GST only supports 5% and 18%)
    // base=1000, itemDisc=100, withCharges=900, gst=45, total=945
    const item = {
      quantity: 1,
      mrp: 1000,
      quickDiscountPct: 10,
      alteration_charge: 0,
      gstRate: 18,
      stitchType: "stitched",
    };
    const result = priceItem(item);
    expect(result.base).toBeCloseTo(1000, 2);
    expect(result.itemDisc).toBeCloseTo(100, 2);
    expect(result.withCharges).toBeCloseTo(900, 2);
    expect(result.subtotal).toBeCloseTo(900, 2);
    expect(result.gst_amount).toBeCloseTo(45, 2);
    expect(result.total).toBeCloseTo(945, 2);
  });

  it("treats 0 quantity as 1 (normalizeItem floor): base = mrp * 1", () => {
    // normalizeItem uses `Number(it.quantity || 1)`, so qty=0 → qty=1
    // qty=1, mrp=3000, disc=10%, alt=105 (gross; pre-tax=100), stitched
    // afterDisc=2700 > 2500 → 18%; withCharges=2800, itemGst=486, alterGst=5, total=3291
    const item = { quantity: 0, mrp: 3000, quickDiscountPct: 10, alteration_charge: 105, gstRate: 18, stitchType: "stitched" };
    const result = priceItem(item);
    expect(result.base).toBeCloseTo(3000, 2);
    expect(result.itemDisc).toBeCloseTo(300, 2);
    expect(result.withCharges).toBeCloseTo(2800, 2); // 2700 + 100
    expect(result.subtotal).toBeCloseTo(2800, 2);
    expect(result.gst_amount).toBeCloseTo(491, 2); // 486 + 5
    expect(result.total).toBeCloseTo(3291, 2);
  });
});

describe("computeBillTotals", () => {
  it("single stitched item >2500/unit, no discounts: 18% GST", () => {
    // mrp=3000 > 2500 → 18% slab for stitched
    const items = [
      { quantity: 1, mrp: 3000, quickDiscountPct: 0, alteration_charge: 0, gstRate: 18, stitchType: "stitched" },
    ];
    const result = computeBillTotals(items, [], []);
    expect(result.overallDiscount).toBeCloseTo(0, 2);
    expect(result.taxableTotal).toBeCloseTo(3000, 2);
    expect(result.gstTotal).toBeCloseTo(540, 2);
    expect(result.grandTotal).toBeCloseTo(3540, 2);
  });

  it("single unstitched item: always 5% GST regardless of gstRate field", () => {
    const items = [
      { quantity: 1, mrp: 1000, quickDiscountPct: 0, alteration_charge: 0, gstRate: 18, stitchType: "unstitched" },
    ];
    const result = computeBillTotals(items, [], []);
    expect(result.taxableTotal).toBeCloseTo(1000, 2);
    expect(result.gstTotal).toBeCloseTo(50, 2);
    expect(result.grandTotal).toBeCloseTo(1050, 2);
  });

  it("empty items returns all zeros", () => {
    const result = computeBillTotals([], [], []);
    expect(result.itemsSubtotal).toBeCloseTo(0, 2);
    expect(result.itemLevelDiscountTotal).toBeCloseTo(0, 2);
    expect(result.overallDiscount).toBeCloseTo(0, 2);
    expect(result.taxableTotal).toBeCloseTo(0, 2);
    expect(result.gstTotal).toBeCloseTo(0, 2);
    expect(result.grandTotal).toBeCloseTo(0, 2);
  });
});

describe("backCalcDiscountPct", () => {
  it("computes correct percentage: backCalcDiscountPct(100, 500, 2) = 10", () => {
    // 100 / (500 * 2) * 100 = 10
    expect(backCalcDiscountPct(100, 500, 2)).toBeCloseTo(10, 2);
  });

  it("handles division by zero: backCalcDiscountPct(0, 0, 0) = 0", () => {
    expect(backCalcDiscountPct(0, 0, 0)).toBe(0);
  });

  it("keeps the exact % so the stored rupee discount comes back to the paisa", () => {
    // 10 / (30 * 1) * 100 = 33.333...; rounding to 33.33 would give back 9.999 → 10.00 here,
    // but 695 on 2695 rounded to 25.79% gives back 695.04.
    expect(backCalcDiscountPct(10, 30, 1)).toBeCloseTo(33.33333333, 6);
    expect(Math.round((2695 * backCalcDiscountPct(695, 2695, 1))) / 100).toBe(695);
  });
});

describe("computeBillTotals docType", () => {
  const items = [
    { mrp: 1000, quantity: 1, alteration_charge: 105, stitchType: "unstitched" },
  ];

  test("invoice path adds item GST on top (default)", () => {
    const r = computeBillTotals(items, [], []);
    // goods 1000 @5% = 50 GST; alteration 105 gross (100 pre-tax + 5 GST)
    expect(r.gstTotal).toBeCloseTo(55, 2);
    expect(r.grandTotal).toBeCloseTo(1155, 2);
  });

  test("bos path drops item GST, counts full alteration, zero GST", () => {
    const r = computeBillTotals(items, [], [], 0, 0, "bos");
    expect(r.gstTotal).toBe(0);
    // 1000 goods (no GST) + 105 full alteration
    expect(r.grandTotal).toBeCloseTo(1105, 2);
  });
});

describe("computeAlterationDeposit", () => {
  it("returns 0 when no items have alteration charges", () => {
    const items = [
      { quantity: 1, mrp: 500, quickDiscountPct: 0, alteration_charge: 0, gstRate: 5, stitchType: "unstitched" },
      { quantity: 2, mrp: 300, quickDiscountPct: 10, alteration_charge: 0, gstRate: 5, stitchType: "unstitched" },
    ];
    expect(computeAlterationDeposit(items)).toBe(0);
  });

  it("sums total (with GST) of items that have alteration charges", () => {
    const items = [
      { quantity: 1, mrp: 500, quickDiscountPct: 0, alteration_charge: 50, gstRate: 5, stitchType: "stitched" },
    ];
    const result = computeAlterationDeposit(items);
    expect(result).toBeCloseTo(575, 0);
  });

  it("ignores items without alteration charges", () => {
    const items = [
      { quantity: 1, mrp: 500, quickDiscountPct: 0, alteration_charge: 0, gstRate: 5, stitchType: "unstitched" },
      { quantity: 1, mrp: 400, quickDiscountPct: 0, alteration_charge: 50, gstRate: 5, stitchType: "stitched" },
    ];
    const withAltOnly = [items[1]];
    expect(computeAlterationDeposit(items)).toBeCloseTo(computeAlterationDeposit(withAltOnly), 2);
  });

  it("sums across multiple altered items", () => {
    const items = [
      { quantity: 1, mrp: 500, quickDiscountPct: 0, alteration_charge: 50, gstRate: 5, stitchType: "stitched" },
      { quantity: 1, mrp: 400, quickDiscountPct: 0, alteration_charge: 30, gstRate: 5, stitchType: "stitched" },
    ];
    const individual = items.map((it) => computeAlterationDeposit([it]));
    expect(computeAlterationDeposit(items)).toBeCloseTo(individual[0] + individual[1], 2);
  });
});

describe("computePreTaxBalanceDiscount — forcing the grand total to an agreed amount", () => {
  const items = [
    { quantity: 1, mrp: 1995, quickDiscountPct: 25, alteration_charge: 0, gstRate: 5, stitchType: "unstitched" },
    { quantity: 1, mrp: 1195, quickDiscountPct: 25, alteration_charge: 0, gstRate: 5, stitchType: "unstitched" },
    { quantity: 1, mrp: 600, quickDiscountPct: 0, alteration_charge: 0, gstRate: 5, stitchType: "unstitched" },
  ];

  it("hitting an arbitrary lower target lands the grand total exactly on it", () => {
    const base = computeBillTotals(items, [], [], 0, 0, "bos");
    const target = round2(base.grandTotal - 137.5);
    const preDisc = computePreTaxBalanceDiscount(base, target, items, [], [], 0, "bos");
    const forced = computeBillTotals(items, [], [], preDisc, 0, "bos");
    expect(forced.grandTotal).toBeCloseTo(target, 2);
  });

  it("returns 0 when the target is at or above the current grand total", () => {
    const base = computeBillTotals(items, [], [], 0, 0, "bos");
    expect(
      computePreTaxBalanceDiscount(base, base.grandTotal, items, [], [], 0, "bos"),
    ).toBe(0);
  });
});

describe("computeBalanceAdjustedTotals — total follows what the customer paid", () => {
  // Paper slip 387: saree MRP 2395 sold at 1800 → 24.84% line discount.
  const items = [{ mrp: 2395, quantity: 1, quickDiscountPct: 24.84, stitchType: "unstitched", gstRate: 5 }];
  const computed = computeBillTotals(items, [], [], 0, 0, "bos");
  const opts = (o) => ({ items, selectedCodes: [], allDiscounts: [], docType: "bos", effectiveGrandTotal: computed.grandTotal, ...o });

  it("rounds the % discount's leftover paisa down to the amount paid", () => {
    expect(computed.grandTotal).toBe(1800.08);
    const adj = computeBalanceAdjustedTotals(computed, opts({ paymentAmount: 1800 }));
    expect(adj.grandTotal).toBe(1800);
    expect(adj.balanceDiscount).toBe(0.08);
  });

  it("leaves the total alone when paid in full or more", () => {
    expect(computeBalanceAdjustedTotals(computed, opts({ paymentAmount: 1800.08 }))).toBe(computed);
    expect(computeBalanceAdjustedTotals(computed, opts({ paymentAmount: 2000 }))).toBe(computed);
  });

  it("leaves the total alone with no amount entered", () => {
    expect(computeBalanceAdjustedTotals(computed, opts({ paymentAmount: "" }))).toBe(computed);
  });

  it("treats a shortfall over ₹100 as a partial payment, not a discount", () => {
    expect(computeBalanceAdjustedTotals(computed, opts({ paymentAmount: 1600 }))).toBe(computed);
  });

  it("forces any shortfall when a final amount is entered explicitly", () => {
    const adj = computeBalanceAdjustedTotals(computed, opts({ finalAmount: 1600, paymentAmount: 1600 }));
    expect(adj.grandTotal).toBe(1600);
  });

  it("measures the shortfall against the total after store/exchange credit", () => {
    // 500 credit: customer owes 1300.08, pays 1300 → total drops by 0.08 only
    const adj = computeBalanceAdjustedTotals(computed, opts({ paymentAmount: 1300, effectiveGrandTotal: 1300.08 }));
    expect(adj.grandTotal).toBe(1800);
  });
});

describe("computeBalanceAdjustedTotals — bill trimmed to exchange credit, nothing paid", () => {
  const line = (mrp, extra = {}) => ({ mrp, quantity: 1, quickDiscountPct: 0, stitchType: "unstitched", ...extra });
  const adjust = (items, credit, docType, extra = {}) => {
    const computed = computeBillTotals(items, [], [], 0, 0, docType);
    const effectiveGrandTotal = Math.max(0, round2(computed.grandTotal - credit));
    return computeBalanceAdjustedTotals(computed, {
      paymentAmount: 0,
      effectiveGrandTotal,
      items,
      selectedCodes: [],
      allDiscounts: [],
      docType,
      ...extra,
    });
  };

  it("straight swap: MRP 900 against credit 820.99 comes to exactly 820.99", () => {
    const adj = adjust([line(900)], 820.99, "bos", { trimToCredit: true });
    expect(adj.grandTotal).toBe(820.99);
    expect(round2(adj.grandTotal - 820.99)).toBe(0);
  });

  it("straight swap lands on the credit to the paisa on a Bill of Supply, alteration included", () => {
    for (const [items, credit] of [
      [[line(1499), line(650)], 1999.01],
      [[line(3200, { stitchType: "stitched" }), line(400, { alteration_charge: 210 })], 2701.37],
    ]) {
      expect(adjust(items, credit, "bos", { trimToCredit: true }).grandTotal).toBe(credit);
    }
  });

  // With GST a paisa of pre-tax discount can move the total by two (rounded tax), so some
  // totals cannot be hit: the trim then stops a paisa under the credit, never over it.
  it("straight swap with GST lands on the credit or a paisa under, across slabs", () => {
    for (const [items, credit] of [
      [[line(900)], 820.99],
      [[line(3200, { stitchType: "stitched", gstRate: 18 })], 3001.37],
      [[line(3200, { stitchType: "stitched", gstRate: 18 })], 2401.37],
      [[line(1499), line(650)], 1999.01],
    ]) {
      const { grandTotal } = adjust(items, credit, "invoice", { trimToCredit: true });
      expect(grandTotal).toBeLessThanOrEqual(credit);
      expect(round2(credit - grandTotal)).toBeLessThanOrEqual(0.01);
    }
  });

  it("paise left after the credit are trimmed without the opt-in", () => {
    const adj = adjust([line(821.5)], 820.99, "bos", { paidInFullTolerance: 1 });
    expect(adj.grandTotal).toBe(820.99);
  });

  it("unchanged beyond the tolerance without the opt-in, when paying, or with no credit", () => {
    const items = [line(900)];
    const computed = computeBillTotals(items, [], [], 0, 0, "bos");
    expect(adjust(items, 820.99, "bos", { paidInFullTolerance: 1 }).grandTotal).toBe(900);
    expect(adjust([line(821.5)], 820.99, "bos").grandTotal).toBe(821.5);
    expect(adjust(items, 0, "bos", { trimToCredit: true }).grandTotal).toBe(900);
    const paying = computeBalanceAdjustedTotals(computed, {
      paymentAmount: 79.01, effectiveGrandTotal: 79.01, items, selectedCodes: [], allDiscounts: [], docType: "bos", trimToCredit: true,
    });
    expect(paying.grandTotal).toBe(900);
  });
});
