// What a draft remembers about its voucher, store credit and exchange (bills.draft_credits).
// These are choices, not spending: bill_save spends them when the draft is finished.

/** True when something names a customer other than the one on the bill. Naming none, it fits anyone. */
export const belongsToOther = (ownerId, customerId) =>
  ownerId != null && customerId != null && String(ownerId) !== String(customerId);

/** Why this voucher cannot be used on this customer's bill, or null when it can. */
export function voucherProblem(voucher, customerId, today) {
  if (!voucher || voucher.redeemed) return "Voucher code not found or already redeemed.";
  if (voucher.held_order_id != null) return "This voucher is reserved for an online order";
  if (voucher.expiry_date && voucher.expiry_date < today) return "This voucher has expired.";
  if (belongsToOther(voucher.customerid, customerId)) {
    return "This voucher is assigned to a different customer.";
  }
  return null;
}

/** The draft_credits value for the form as it stands, or null when there is nothing to remember. */
export function buildDraftCredits({
  voucherId, voucherCode, customerId, storeCredit, storeCreditBalance, exchangeCredit, straightSwap, leftoverMode,
}) {
  const saved = {};
  const typed = (voucherCode || "").trim();
  if (voucherId) saved.voucher_id = voucherId;
  else if (typed) saved.voucher_code = typed;
  // The full balance is what an opened draft offers anyway, so only a changed amount is a choice.
  if (customerId && Number(storeCredit) !== Number(storeCreditBalance)) saved.store_credit = Number(storeCredit);
  if (exchangeCredit?.exchangeIds?.length) {
    saved.exchange_ids = exchangeCredit.exchangeIds;
    if (straightSwap) saved.straight_swap = true;
    if (leftoverMode) saved.leftover_mode = leftoverMode;
  }
  return Object.keys(saved).length ? saved : null;
}

/** The exchange credit the form shows for these unspent exchanges rows, or null for none. */
export function exchangeCreditFrom(exchanges) {
  if (!exchanges?.length) return null;
  const bills = [...new Set(exchanges.map((e) => e.bill_items?.bills?.bill_number).filter(Boolean))];
  return {
    customerId: exchanges.find((e) => e.customerid != null)?.customerid ?? null,
    amount: exchanges.reduce((s, e) => s + Number(e.credit_amount || 0), 0),
    exchangeIds: exchanges.map((e) => e.exchangeid),
    sourceBillNumber: bills.join(", #") || null,
    label: `Exchange Credit${bills.length ? ` — Bill${bills.length > 1 ? "s" : ""} #${bills.join(", #")}` : ""}`,
    items: exchanges.map((e) => ({
      product_name: e.bill_items?.product_name || e.product_name || "Unknown",
      returnQty: Number(e.quantity || 0),
      creditAmount: Number(e.credit_amount || 0),
    })),
  };
}

/**
 * What an opened draft can still use of what it remembered, read fresh from the database.
 * `changed` says in plain words what it cannot. Throws when the database cannot be read, so the
 * draft does not open looking as if nothing had been chosen.
 */
export async function loadDraftCredits(client, saved, { customerId, storeCreditBalance, today }) {
  const changed = [];
  const [voucherRes, exchangeRes] = await Promise.all([
    saved.voucher_id
      ? client
          .from("vouchers")
          .select("voucher_id, customerid, expiry_date, value, redeemed, held_order_id")
          .eq("voucher_id", saved.voucher_id)
          .maybeSingle()
      : { data: null, error: null },
    saved.exchange_ids?.length
      ? client
          .from("exchanges")
          .select("exchangeid, customerid, credit_amount, quantity, product_name, bill_items(product_name, bills(bill_number))")
          .in("exchangeid", saved.exchange_ids)
          .is("new_billid", null)
      : { data: [], error: null },
  ]);
  if (voucherRes.error) throw voucherRes.error;
  if (exchangeRes.error) throw exchangeRes.error;

  let voucher = null;
  if (saved.voucher_id) {
    const problem = voucherProblem(voucherRes.data, customerId, today);
    if (problem) changed.push(`Voucher #${saved.voucher_id} was taken off. ${problem}`);
    else voucher = { voucher_id: voucherRes.data.voucher_id, customerid: voucherRes.data.customerid, value: Number(voucherRes.data.value ?? 0) };
  }

  const exchangeCredit = exchangeCreditFrom(exchangeRes.data.filter((e) => !belongsToOther(e.customerid, customerId)));
  const missing = (saved.exchange_ids?.length || 0) - (exchangeCredit?.exchangeIds.length || 0);
  if (missing > 0) {
    changed.push(
      exchangeCredit
        ? "Part of the exchange credit can no longer be used on this bill."
        : "The exchange credit can no longer be used on this bill.",
    );
  }

  let storeCredit = null;
  if (saved.store_credit != null) {
    storeCredit = Math.min(Number(saved.store_credit), Number(storeCreditBalance || 0));
    if (storeCredit < Number(saved.store_credit)) changed.push("The customer now has less store credit than this draft was going to use.");
  }

  return {
    voucher,
    voucherCode: saved.voucher_code || "",
    exchangeCredit,
    straightSwap: Boolean(exchangeCredit && saved.straight_swap),
    leftoverMode: exchangeCredit ? saved.leftover_mode || null : null,
    storeCredit, // null: staff never changed it, so the form offers the full balance as usual
    changed,
  };
}
