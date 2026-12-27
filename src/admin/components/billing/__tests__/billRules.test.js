// Rules that must hold for any bill, tried on thousands of random ones. A failure names its seed:
// randomBill(seed) rebuilds that bill. The database's half (stock, credit, payments across a bill's
// whole life) is schema/test_harness/bill_random_walk.sh.
import { randomBill } from "../testSupport/randomBills";
import { computeBalanceAdjustedTotals, computeBillTotals, round2, separateSavedOffer } from "../billUtils";
import { backCalcDiscountPct, buildBillItemsPayload, computeStockDelta, describeStockShortfalls } from "../stockHelpers";
import { calcItemCredit, computeCreditsApplied, computeExchangeBalance } from "../exchangeHelpers";
import { editExcess, paymentStatusAfterEdit, tallyPayment } from "../paymentHelpers";

const BILLS = 4000;
const PAISE_PER_LINE = 0.02; // each stored line is rounded to paise on its own
const sum = (list, key) => list.reduce((s, x) => s + Number(x[key]), 0);

/** Runs `check` on every random bill; it returns null, or what went wrong. */
function everyBill(check) {
  const broken = [];
  for (let seed = 1; seed <= BILLS; seed += 1) {
    const bill = randomBill(seed);
    const problem = check(bill, seed);
    if (problem) broken.push(`seed ${seed}: ${problem}`);
  }
  expect(broken.slice(0, 5)).toEqual([]);
}

const totalsOf = ({ items, codes, offers, docType }, extra = 0, voucher = 0) =>
  computeBillTotals(items, codes, offers, extra, voucher, docType);
const altered = (items) => items.some((it) => it.alteration_charge > 0);
const offerFits = (t) => t.overallDiscount <= t.preOverallTaxable;

test("a bill's total is a real amount, never below zero", () => {
  everyBill((b) => {
    const { grandTotal, taxableTotal } = totalsOf(b, 0, b.voucher);
    return Number.isFinite(grandTotal) && grandTotal >= 0 && taxableTotal >= 0 ? null : `total ${grandTotal}`;
  });
});

test("the lines of a Bill of Supply add up to its total", () => {
  everyBill((b) => {
    const t = totalsOf(b);
    // Not covered: see the two known gaps below.
    if (b.docType !== "bos" || altered(b.items) || !offerFits(t)) return null;
    const off = sum(buildBillItemsPayload(null, b.items, 0, t.overallDiscount, "bos"), "total") - t.grandTotal;
    return Math.abs(off) <= PAISE_PER_LINE * (b.items.length + 1) ? null : `off by ${off}`;
  });
});

// Known gaps, pinned as they are: each turns red when it is fixed, so it can become a rule.
test("known gap: altered items on a discounted bill add up to more than its total", () => {
  const items = [{ _id: "1", mrp: 1000, quantity: 1, alteration_charge: 210, stitchType: "stitched" }];
  const offers = [{ code: "HALF", type: "percentage", value: 50 }];
  const t = computeBillTotals(items, ["HALF"], offers, 0, 0, "bos");
  expect(sum(buildBillItemsPayload(null, items, 0, t.overallDiscount, "bos"), "total") - t.grandTotal).toBeCloseTo(100, 1);
});

test("known gap: an offer larger than the bill leaves a line below zero", () => {
  const items = [{ _id: "1", mrp: 500, quantity: 1, stitchType: "unstitched" }];
  const t = computeBillTotals(items, ["BIG"], [{ code: "BIG", type: "flat", value: 800 }], 0, 0, "bos");
  expect(buildBillItemsPayload(null, items, 0, t.overallDiscount, "bos")[0].total).toBe(-300);
});

test("store credit, exchange credit and what is left to pay make up the total", () => {
  everyBill((b) => {
    const { grandTotal } = totalsOf(b);
    const store = b.r.pick([0, b.r.int(1, 5000)]);
    const exchange = b.r.pick([0, b.r.int(1, 5000)]);
    const c = computeCreditsApplied(grandTotal, store, exchange);
    if (c.storeCreditUsed > store || c.exchangeCreditUsed > exchange || c.effectiveTotal < 0) return "used too much credit";
    if (Math.abs(c.storeCreditUsed + c.exchangeCreditUsed + c.effectiveTotal - grandTotal) > 0.005) return "parts miss the total";
    const unused = computeExchangeBalance(grandTotal, store, exchange);
    return Math.abs(unused + c.exchangeCreditUsed - exchange) <= 0.006 ? null : "exchange credit lost";
  });
});

test("a Final Amount on a Bill of Supply is what the customer pays", () => {
  everyBill((b) => {
    const t = totalsOf(b);
    if (b.docType !== "bos" || altered(b.items) || t.grandTotal < 10) return null;
    const agreed = round2(t.grandTotal * (0.3 + 0.69 * b.r.next()));
    const got = computeBalanceAdjustedTotals(t, {
      finalAmount: String(agreed), paymentAmount: "", effectiveGrandTotal: t.grandTotal,
      items: b.items, selectedCodes: b.codes, allDiscounts: b.offers, docType: "bos",
    }).grandTotal;
    return Math.abs(got - agreed) <= 0.02 ? null : `agreed ${agreed}, bill says ${got}`;
  });
});

test("reopening a saved Bill of Supply keeps its total, or warns", () => {
  everyBill((b) => {
    const t = totalsOf(b);
    if (b.docType !== "bos" || !offerFits(t)) return null;
    const saved = buildBillItemsPayload(null, b.items, 0, t.overallDiscount, "bos");
    const loaded = b.items.map((it, i) => ({ ...it, quickDiscountPct: backCalcDiscountPct(saved[i].discount_total, it.mrp, it.quantity) }));
    const byId = Object.fromEntries(b.items.map((it, i) => [it._id, saved[i].discount_total]));
    const { items, drift } = separateSavedOffer(loaded, byId, b.codes, b.offers);
    const moved = totalsOf({ ...b, items }).grandTotal - t.grandTotal;
    return Math.abs(moved) <= 1 || Math.abs(drift) > 1 ? null : `moved by ${moved} without a warning`;
  });
});

test("returning a line bit by bit never credits more than it cost, and all but paise of it", () => {
  everyBill((b) => {
    const lines = buildBillItemsPayload(null, b.items, 0, 0, b.docType).filter((l) => l.unit_type === "piece" && l.total > 0);
    for (const line of lines) {
      let given = 0;
      let back = 0;
      while (back < line.quantity) {
        const qty = b.r.int(1, line.quantity - back);
        given = round2(given + calcItemCredit({ ...line, returnedQty: back, creditGiven: given }, qty));
        back += qty;
      }
      if (given > line.total + 0.001 || line.total - given > 0.01 * line.quantity) return `${given} back for ${line.total}`;
    }
    return null;
  });
});

test("payments up to the balance finish a bill once, and leave nothing over", () => {
  everyBill((b) => {
    const net = totalsOf(b).grandTotal;
    if (net < 1) return null;
    const payments = [];
    let status = "partial";
    for (let i = 0; i < 8 && status === "partial"; i += 1) {
      const left = net - sum(payments, "amount");
      const amount = i === 7 ? round2(left) : round2(Math.max(0.01, left * b.r.next()));
      status = tallyPayment(payments, amount, net).paymentStatus;
      payments.push({ amount });
      const due = round2(net - sum(payments, "amount"));
      if ((status === "finalized") !== (due < 1)) return `${status} with ${due} due`;
      const asEdited = paymentStatusAfterEdit({ finalized: true, paymentStatus: "partial", payments, netAmount: net });
      if (asEdited !== status) return `paying says ${status}, editing says ${asEdited}`;
      if (editExcess({ paymentStatus: status, payments, netAmount: net }) !== 0) return "money left over";
    }
    return status === "finalized" ? null : "paid in full but not finished";
  });
});

test("changing a bill's lines moves exactly the difference in stock", () => {
  everyBill((b) => {
    const after = b.items.filter(() => b.r.chance(0.7)).map((it) => ({ ...it, quantity: b.r.int(1, 9) }));
    const delta = computeStockDelta(b.items, after);
    const held = (list, id) => list.filter((it) => it.variantid === id).reduce((s, it) => s + it.quantity, 0);
    const wrong = Object.keys(delta).find((id) => Math.abs(held(b.items, id) - delta[id] - held(after, id)) > 1e-9);
    if (wrong) return `stock of ${wrong}`;
    const stock = Object.fromEntries(["v1", "v2", "v3", "v4"].map((id) => [id, { stock: b.r.int(0, 15) }]));
    const short = Object.keys(stock).some((id) => held(b.items, id) > stock[id].stock);
    return Boolean(describeStockShortfalls(b.items, stock)) === short ? null : "shortfall missed or invented";
  });
});
