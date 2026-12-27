// Shared pricing utilities for billing components

export function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

/** Quantities of fabric, which are sold in metres to three decimals. */
export function round3(n) {
  return Math.round(n * 1000) / 1000;
}

export function money(n) {
  return "₹" + Math.round(Number(n || 0)).toLocaleString("en-IN");
}

export function normalizeItem(it) {
  const alterGross = Number(it.alteration_charge || 0);
  const alterPreTax = alterGross / 1.05; // alteration is always 5% GST-inclusive
  return {
    qty: Number(it.quantity || 1),
    mrp: Number(it.mrp || 0),
    quickDiscountPct: Number(it.quickDiscountPct || 0),
    alteration: alterPreTax,                    // pre-tax alteration
    alterGst: round2(alterGross - alterPreTax), // 5% GST on alteration
    gstRate: Number(it.gstRate ?? 18),
    stitchType: it.stitchType || 'unstitched',
  };
}

export function priceItem(it) {
  const { qty, mrp, quickDiscountPct, alteration, alterGst, gstRate, stitchType } =
    normalizeItem(it);
  const base = mrp * qty;
  const itemDisc = round2((base * quickDiscountPct) / 100);
  const afterDisc = base - itemDisc;
  const withCharges = afterDisc + alteration;         // total pre-tax (item + alter pre-tax)

  let effectiveGstRate = gstRate;
  if (stitchType === 'unstitched') {
    effectiveGstRate = 5;
  } else {
    const pricePerUnit = qty > 0 ? afterDisc / qty : 0;
    if (pricePerUnit > 0) {
      effectiveGstRate = pricePerUnit > 2500 ? 18 : 5;
    }
  }

  const itemGst = round2((afterDisc * effectiveGstRate) / 100);
  const gstAmt = round2(itemGst + alterGst);
  const total = round2(withCharges + gstAmt);
  return {
    base,
    alteration,
    alterGst,
    itemDisc,
    afterDisc,
    withCharges,
    subtotal: withCharges,
    gst_amount: gstAmt,
    gstRate: effectiveGstRate,
    total,
  };
}

export function computePreTaxBalanceDiscount(computed, targetGrandTotal, items = null, selectedCodes = null, allDiscounts = null, voucherPreTax = 0, docType = 'invoice') {
  if (targetGrandTotal >= computed.grandTotal || computed.taxableTotal <= 0) return 0;
  const reduction = computed.grandTotal - targetGrandTotal;

  if (!items) {
    // Closed-form fallback (exact only when no GST slab transitions)
    const weightedGstRate = computed.gstTotal / computed.taxableTotal;
    return round2(Math.max(0, reduction / (1 + weightedGstRate)));
  }

  // Binary search to handle 18%→5% slab transitions (stitched items crossing ₹2500/unit).
  // Invariant: grandTotal(lo) > target, grandTotal(hi) <= target.
  // Result is hi — the smallest D_pretax that brings grandTotal to target.
  let lo = 0;
  let hi = computed.taxableTotal;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const trial = computeBillTotals(items, selectedCodes, allDiscounts, mid, voucherPreTax, docType);
    if (trial.grandTotal > targetGrandTotal) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return round2(Math.max(0, hi));
}

// When payment is less than the effective total, compute a pre-tax balance discount
// so the final bill total exactly matches what the customer paid. Nothing else ever
// adjusts the total: the honest `computed` figure stands unless staff explicitly enter
// a finalAmount or a short paymentAmount. `effectiveGrandTotal` is computed.grandTotal
// after store/exchange credit (exchangeHelpers.computeCreditsApplied); the caller passes
// it in so this file stays import-free and loadable from the admin CLI.
// With credit applied and nothing paid, the bill is trimmed to exactly the credit when what is
// left is under `paidInFullTolerance` (paise a 2-decimal line discount % cannot reach; callers
// pass paymentHelpers' PAID_IN_FULL_TOLERANCE), or for any amount with `trimToCredit` (a
// straight swap at the shop's cost: the new bill equals the credit, past the ₹100 partial rule).
export function computeBalanceAdjustedTotals(computed, {
  finalAmount,
  paymentAmount,
  effectiveGrandTotal,
  items,
  selectedCodes,
  allDiscounts,
  voucherPreTax = 0,
  docType = 'invoice',
  trimToCredit = false,
  paidInFullTolerance = 0,
}) {
  const hasFinalAmount = Number(finalAmount) > 0;
  const targetAmt = hasFinalAmount ? Number(finalAmount) : Number(paymentAmount);
  const creditApplied = effectiveGrandTotal < computed.grandTotal;
  const trimsToCredit =
    !hasFinalAmount &&
    !(Number(paymentAmount) > 0) &&
    creditApplied &&
    effectiveGrandTotal > 0 &&
    (trimToCredit || effectiveGrandTotal < paidInFullTolerance);
  if (trimsToCredit) return trimBy(computed, effectiveGrandTotal, { items, selectedCodes, allDiscounts, voucherPreTax, docType });
  if (!targetAmt || targetAmt <= 0 || computed.grandTotal <= 0) return computed;
  if (targetAmt >= effectiveGrandTotal) return computed;
  // In partial scenario (shortfall > ₹100) without explicit finalAmount, don't auto-discount
  if (!hasFinalAmount && effectiveGrandTotal - targetAmt > 100) return computed;
  return trimBy(computed, effectiveGrandTotal - targetAmt, { items, selectedCodes, allDiscounts, voucherPreTax, docType });
}

// The bill re-priced with the pre-tax balance discount that takes `shortfall` off its total.
function trimBy(computed, shortfall, { items, selectedCodes, allDiscounts, voucherPreTax, docType }) {
  const preDisc = computePreTaxBalanceDiscount(
    computed,
    computed.grandTotal - shortfall,
    items,
    selectedCodes,
    allDiscounts,
    voucherPreTax,
    docType,
  );
  if (preDisc <= 0) return computed;
  return computeBillTotals(items, selectedCodes, allDiscounts, preDisc, voucherPreTax, docType);
}

export function computeBillTotals(items, selectedCodes, allDiscounts, extraPreTaxDiscount = 0, voucherPreTax = 0, docType = 'invoice') {
  const pricedItems = items.map(priceItem);

  // Face value: MRP total + quoted alteration charges (both as entered by user)
  const itemsSubtotal = round2(items.reduce((s, it) => {
    return s + Number(it.mrp || 0) * Number(it.quantity || 1)
             + Number(it.alteration_charge || 0);
  }, 0));

  const itemLevelDiscountTotal = round2(pricedItems.reduce((s, p) => s + p.itemDisc, 0));
  const preOverallTaxable = round2(pricedItems.reduce((s, p) => s + p.withCharges, 0));

  const codes = selectedCodes || [];
  const discounts = allDiscounts || [];
  // An offer cannot take off more than the bill comes to, or its lines would go below zero.
  const overallDiscount = Math.min(preOverallTaxable, round2(applyOverallDiscounts(items, codes, discounts)));
  const taxableTotal = Math.max(0, round2(preOverallTaxable - overallDiscount - extraPreTaxDiscount - voucherPreTax));

  const itemTaxables = pricedItems.map(p => p.withCharges);
  const totalTaxableBefore = preOverallTaxable || 1;

  const rawGst = round2(
    pricedItems.reduce((sum, p, idx) => {
      const it = items[idx];
      const share = itemTaxables[idx] / totalTaxableBefore;
      const reducedTaxable = taxableTotal * share;
      const qty = Number(it.quantity || 1);
      const stitchType = it.stitchType || 'unstitched';

      // Split reducedTaxable into item and alteration pre-tax portions
      const alterProp = p.withCharges > 0 ? p.alteration / p.withCharges : 0;
      const reducedAlterTaxable = reducedTaxable * alterProp;
      const reducedItemTaxable = reducedTaxable - reducedAlterTaxable;

      // GST rate: unstitched always 5%; stitched re-evaluates slab post-discount
      let rate = Number(it.gstRate ?? 18);
      if (stitchType === 'unstitched') {
        rate = 5;
      } else {
        const effectivePricePerUnit = qty > 0 ? reducedItemTaxable / qty : 0;
        if (effectivePricePerUnit > 0) {
          rate = effectivePricePerUnit > 2500 ? 18 : 5;
        }
      }

      return sum + round2((reducedItemTaxable * rate) / 100) + round2(reducedAlterTaxable * 0.05);
    }, 0)
  );

  const alterGstTotal = round2(pricedItems.reduce((s, p) => s + p.alterGst, 0));

  // Bill of Supply: no GST on goods, but alteration is charged at its full
  // (entered) amount. grandTotal = goods-after-discount pre-tax + full alteration.
  const gstTotal = docType === 'bos' ? 0 : rawGst;
  const grandTotal = docType === 'bos'
    ? round2(taxableTotal + alterGstTotal)
    : round2(taxableTotal + rawGst);

  return {
    itemsSubtotal,
    itemLevelDiscountTotal,
    preOverallTaxable,
    overallDiscount,
    taxableTotal,
    gstTotal,
    grandTotal,
    gstOffSavings: 0,
    balanceDiscount: round2(extraPreTaxDiscount),
    voucherPreTax: round2(voucherPreTax),
  };
}

export function computeAlterationDeposit(items) {
  return round2(
    items
      .filter((it) => Number(it.alteration_charge || 0) > 0)
      .reduce((s, it) => s + priceItem(it).total, 0)
  );
}

function applyOverallDiscounts(items, codes, allDiscounts) {
  if (!codes || codes.length === 0) return 0;
  const active = allDiscounts.filter((d) => codes.includes(d.code));
  if (active.length === 0) return 0;
  const exclusive = active.filter((d) => d.exclusive);
  if (exclusive.length > 0) {
    return Math.max(...exclusive.map((d) => valueOfDiscount(d, items)));
  }
  return active.reduce((sum, d) => sum + valueOfDiscount(d, items), 0);
}

/**
 * Splits the offer back out of a reopened bill's line discounts.
 *
 * bill_items stores one discount per line: the line's own discount plus its share of the offer.
 * Reading all of it back as the line's own and then applying the offer again takes the offer off
 * twice. The offer's amount is not stored, so this finds the pre-offer line amounts for which the
 * offer brings the bill back to what was saved. The offer was shared in proportion to the lines,
 * so scaling every saved line by the same factor undoes it.
 *
 * @param {Array} items - reopened lines, quickDiscountPct holding the whole stored discount
 * @param {Object} savedDiscounts - stored discount_total by line _id
 * @returns {{ items: Array, drift: number }} drift is how far the bill still lands from its saved
 *   amount, which happens when the offer's terms changed after it was saved
 */
export function separateSavedOffer(items, savedDiscounts, codes, allDiscounts) {
  const lines = items.map((it) => {
    const { base, alteration, itemDisc } = priceItem(it);
    const full = base + alteration;
    return { base, full, net: full - Number(savedDiscounts[it._id] ?? itemDisc) };
  });
  const sum = (list) => list.reduce((s, n) => s + n, 0);
  const net = sum(lines.map((l) => l.net));
  const full = sum(lines.map((l) => l.full));

  const withPreOffer = (amounts) => items.map((it, i) => ({
    ...it,
    quickDiscountPct: lines[i].base > 0
      ? (Math.max(0, round2(lines[i].full - amounts[i])) / lines[i].base) * 100
      : it.quickDiscountPct,
  }));
  // Line amounts adding up to `total`; none may pass its undiscounted amount, so what does not fit
  // goes to the lines that still have room.
  const spread = (total) => {
    const scale = net > 0 ? total / net : 0;
    const amounts = lines.map((l) => Math.min(l.full, l.net * scale));
    const missing = total - sum(amounts);
    const room = full - sum(amounts);
    return room > 0 ? amounts.map((a, i) => a + ((lines[i].full - a) * missing) / room) : amounts;
  };

  // Only an answer that brings the bill back to its saved amount is right. An offer can have more
  // than one: a minimum total met before the line discounts may not be met after them, in which case
  // the bill was saved without the offer and its lines are already correct.
  let best = null;
  const consider = (candidate) => {
    const offer = applyOverallDiscounts(candidate, codes, allDiscounts);
    const drift = sum(candidate.map((it) => priceItem(it).withCharges)) - offer - net;
    if (!best || Math.abs(drift) < Math.abs(best.drift) - 0.02) best = { items: candidate, drift };
    return offer;
  };
  const undiscounted = withPreOffer(lines.map((l) => l.full));
  const largestOffer = applyOverallDiscounts(undiscounted, codes, allDiscounts);
  if (largestOffer <= 0) return { items, drift: 0 };
  // Down from the largest offer, then up from none.
  for (const start of [largestOffer, 0]) {
    let offer = start;
    for (let i = 0; i < 200; i += 1) {
      const next = consider(withPreOffer(spread(Math.min(full, net + offer))));
      if (Math.abs(next - offer) < 0.005) break;
      offer = next;
    }
  }
  consider(items);
  return best;
}

/**
 * Identifies which item units are "free" in a buy_x_get_y discount.
 * Returns array of { itemIndex, unitPrice } for the cheapest eligible units.
 * Used by both valueOfDiscount (for amount) and InvoiceView (for FREE labels).
 */
export function getFreeItems(d, items) {
  if (d.type !== 'buy_x_get_y') return [];
  const r = d.rules || {};
  const buy = Number(r.buy_qty || 2);
  const get = Number(r.get_qty || 1);
  const eligible = [];
  items.forEach((it, itemIndex) => {
    if (!matchesCategories(it, d)) return;
    if (it.unit_type === "meter") return;
    const p = priceItem(it);
    const unitPrice = p.withCharges / (it.quantity || 1);
    for (let i = 0; i < (it.quantity || 1); i++) {
      eligible.push({ itemIndex, unitPrice });
    }
  });
  eligible.sort((a, b) => a.unitPrice - b.unitPrice);
  if (eligible.length < buy + get) return [];
  const group = Math.floor(eligible.length / (buy + get));
  return eligible.slice(0, group * get);
}

/**
 * Returns true if the item's category matches the discount's category filter.
 * Checks rules.categories (array) first, then rules.category / d.category (single).
 * If no category filter is set, all items match.
 */
function matchesCategories(it, d) {
  const r = d.rules || {};
  const cats = r.categories; // string[] from multi-select
  const itemCat = it.category || it.manual_category || null;
  if (cats && cats.length > 0) {
    return cats.includes(itemCat);
  }
  const single = r.category || d.category || null;
  if (single) return itemCat === single;
  return true; // no filter → all items
}

export function valueOfDiscount(d, items) {
  const total = items.reduce((s, it) => s + priceItem(it).withCharges, 0);
  if (Number(d.min_total || 0) > 0 && total < Number(d.min_total)) return 0;
  switch (d.type) {
    case "flat":
      return clampMax(Number(d.value || 0), d.max_discount);
    case "percentage": {
      const pct = Number(d.value || 0);
      return clampMax(round2((total * pct) / 100), d.max_discount);
    }
    case "buy_x_get_y": {
      const freeItems = getFreeItems(d, items);
      if (freeItems.length === 0) return 0;
      return clampMax(
        round2(freeItems.reduce((s, f) => s + f.unitPrice, 0)),
        d.max_discount
      );
    }
    case "fixed_price": {
      const r = d.rules || {};
      const fixedPerItem = Number(r.fixed_total || 0);
      const minPrice = r.min_price != null ? Number(r.min_price) : null;
      const maxPrice = r.max_price != null ? Number(r.max_price) : null;
      let totalDiscount = 0;
      items.forEach((it) => {
        if (!matchesCategories(it, d)) return;
        const mrp = Number(it.mrp || 0);
        if (minPrice !== null && mrp < minPrice) return;
        if (maxPrice !== null && mrp > maxPrice) return;
        const qty = Number(it.quantity || 1);
        const p = priceItem(it);
        const unitPrice = p.withCharges / qty;
        const disc = Math.max(0, unitPrice - fixedPerItem) * qty;
        totalDiscount += disc;
      });
      return clampMax(round2(totalDiscount), d.max_discount);
    }
    case "bundled_pricing": {
      const r = d.rules || {};
      const bundleQty = Number(r.bundle_qty || 1);
      const bundlePrice = Number(r.bundle_price || 0);
      const eligible = [];
      items.forEach((it) => {
        if (!matchesCategories(it, d)) return;
        if (it.unit_type === "meter") return;
        const p = priceItem(it);
        const unitPrice = p.withCharges / (it.quantity || 1);
        for (let i = 0; i < (it.quantity || 1); i++) {
          eligible.push(unitPrice);
        }
      });
      if (eligible.length < bundleQty) return 0;
      eligible.sort((a, b) => a - b);
      const bundleTotal = eligible.slice(0, bundleQty).reduce((s, p) => s + p, 0);
      return clampMax(round2(Math.max(0, bundleTotal - bundlePrice)), d.max_discount);
    }
    case "conditional": {
      const r = d.rules || {};
      const minTotal = Number(r.min_total || d.min_total || 0);
      const val = Number(r.value || d.value || 0);
      return total >= minTotal ? clampMax(val, d.max_discount) : 0;
    }
    case "gst_off": {
      // Discount that absorbs GST: total GST across all items
      const gstOffAmt = round2(items.reduce((s, it) => s + priceItem(it).gst_amount, 0));
      return clampMax(gstOffAmt, d.max_discount);
    }
    default:
      return 0;
  }
}

function clampMax(v, m) {
  if (!m && m !== 0) return v;
  return Math.min(v, Number(m));
}
