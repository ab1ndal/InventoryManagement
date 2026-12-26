import { buildDraftCredits, exchangeCreditFrom, loadDraftCredits, voucherProblem } from "../draftCredits";

const TODAY = "2026-12-26";
const VOUCHER = { voucher_id: "V1", customerid: 7, expiry_date: "2027-01-01", value: 50, redeemed: false, held_order_id: null };
const EXCHANGE = { exchangeid: 11, credit_amount: "300.50", quantity: 1, bill_items: { product_name: "Kurti", bills: { bill_number: "T-1" } } };

// Answers each table with its rows; records which rows were asked to be unspent.
const db = (tables) => ({
  from: (table) => {
    const answer = tables[table] ?? { data: null, error: null };
    const q = { select: () => q, eq: () => q, in: () => q, is: () => q, maybeSingle: () => Promise.resolve(answer) };
    q.then = (ok, no) => Promise.resolve(answer).then(ok, no);
    return q;
  },
});
const ctx = { customerId: 7, storeCreditBalance: 200, today: TODAY };

test.each([
  [null, /not found/],
  [{ ...VOUCHER, redeemed: true }, /already redeemed/],
  [{ ...VOUCHER, held_order_id: 3 }, /online order/],
  [{ ...VOUCHER, expiry_date: "2026-12-25" }, /expired/],
  [{ ...VOUCHER, customerid: 8 }, /different customer/],
])("voucher %# is refused", (voucher, reason) => expect(voucherProblem(voucher, 7, TODAY)).toMatch(reason));

test("a voucher expiring today, or for anyone, is fine", () => {
  expect(voucherProblem({ ...VOUCHER, expiry_date: TODAY }, 7, TODAY)).toBeNull();
  expect(voucherProblem({ ...VOUCHER, customerid: null }, 7, TODAY)).toBeNull();
});

test("remembers only what staff chose", () => {
  const untouched = { voucherId: null, voucherCode: " ", customerId: 7, storeCredit: 200, storeCreditBalance: 200, exchangeCredit: null };
  expect(buildDraftCredits(untouched)).toBeNull();
  expect(buildDraftCredits({ ...untouched, storeCredit: 0 })).toEqual({ store_credit: 0 });
  expect(buildDraftCredits({ ...untouched, voucherCode: " V9 " })).toEqual({ voucher_code: "V9" });
  expect(buildDraftCredits({
    ...untouched, voucherId: "V1", exchangeCredit: { exchangeIds: [11] }, straightSwap: true, leftoverMode: "cash_refund",
  })).toEqual({ voucher_id: "V1", exchange_ids: [11], straight_swap: true, leftover_mode: "cash_refund" });
});

test("what was saved comes back the same", async () => {
  const saved = { voucher_id: "V1", store_credit: 120, exchange_ids: [11], straight_swap: true, leftover_mode: "store_credit" };
  const client = db({ vouchers: { data: VOUCHER, error: null }, exchanges: { data: [EXCHANGE], error: null } });
  const kept = await loadDraftCredits(client, saved, ctx);
  expect(kept.changed).toEqual([]);
  expect(kept.exchangeCredit).toMatchObject({ amount: 300.5, exchangeIds: [11], sourceBillNumber: "T-1" });
  expect(buildDraftCredits({
    voucherId: kept.voucher.voucher_id, voucherCode: kept.voucherCode, customerId: 7, storeCredit: kept.storeCredit,
    storeCreditBalance: 200, exchangeCredit: kept.exchangeCredit, straightSwap: kept.straightSwap, leftoverMode: kept.leftoverMode,
  })).toEqual(saved);
});

test("store credit staff switched off stays off", async () => {
  expect((await loadDraftCredits(db({}), { store_credit: 0 }, ctx)).storeCredit).toBe(0);
  expect((await loadDraftCredits(db({}), { voucher_code: "V9" }, ctx)).storeCredit).toBeNull();
});

test("says what can no longer be used", async () => {
  const client = db({ vouchers: { data: { ...VOUCHER, redeemed: true }, error: null }, exchanges: { data: [], error: null } });
  const kept = await loadDraftCredits(client, { voucher_id: "V1", store_credit: 500, exchange_ids: [11], straight_swap: true }, ctx);
  expect(kept).toMatchObject({ voucher: null, exchangeCredit: null, straightSwap: false, storeCredit: 200 });
  expect(kept.changed).toHaveLength(3);
});

test("part of an exchange used elsewhere keeps the rest", async () => {
  const kept = await loadDraftCredits(db({ exchanges: { data: [EXCHANGE], error: null } }), { exchange_ids: [11, 12] }, ctx);
  expect(kept.exchangeCredit.exchangeIds).toEqual([11]);
  expect(kept.changed[0]).toMatch(/Part of the exchange/);
});

test("a failed read stops the draft from opening half-remembered", async () => {
  await expect(loadDraftCredits(db({ vouchers: { data: null, error: new Error("offline") } }), { voucher_id: "V1" }, ctx)).rejects.toThrow("offline");
});

test("credit from two bills names both", () => {
  const other = { ...EXCHANGE, exchangeid: 12, bill_items: { product_name: "Saree", bills: { bill_number: "T-2" } } };
  expect(exchangeCreditFrom([EXCHANGE, other])).toMatchObject({ amount: 601, sourceBillNumber: "T-1, #T-2", label: "Exchange Credit — Bills #T-1, #T-2" });
  expect(exchangeCreditFrom([])).toBeNull();
});
