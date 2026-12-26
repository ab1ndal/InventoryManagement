# Refactoring: what is left

Checked against the code on 2026-12-25. Copy-paste is under 1% of the source, so the remaining
work is a few large files and rules kept in two places, not general duplication.

## Needs the owner's OK first (money or database)

1. **One `bill_save` call for the app and the CLI.** `BillingForm.js` (`saveBill`) and
   `src/admin/lib/bills.js` (`insertBill`) each build the payload. Only the app turns
   `BILL_VOUCHER_REFUSED` and `BILL_CREDIT_SHORT` into readable messages. Move both to
   `src/admin/lib/billSave.js`. The save snapshots of both callers must not change.
2. **Split `BillingForm.js`** (about 2,700 lines, 60 state values, the most edited file). After 1:
   `useBillDraft` (load, dirty check), `useBillSave` (save, finalize, edit, payment), and the four
   dialogs as components. Finalize and partial finalize repeat the stock check and the PDF step.
3. **Monthly Sales and customer spend in SQL.** `AdminPage.jsx` and `CustomerTable.js` download
   every bill to add them up, so they slow down as bills grow. Needs a migration.
4. **Discount rules in two places:** `valueOfDiscount` (`billUtils.js`, shop) and `promoDiscount`
   (`supabase/functions/_shared/pricing.ts`, online). Start with one set of test cases both run.

## Safe to do any time

5. **Split `src/admin/lib/bills.js`** (about 1,400 lines) by moving code only: spec parsing,
   product and customer lookup, create, and `checkBillAgainstSpec`.
6. **Split `BillTable.js`** (about 1,100 lines): list loading, and the cancel dialogs.
7. **`CustomerTable.js` shows zero spend when its bills read fails.** Show `FiguresDidNotLoad`.
8. **`SupplierTransactionDialog.js`** builds the same 13 columns for insert and update.
9. **`ReceiveReturnDialog` and `RtoCheckDialog`** share the received/restock rows.

## Looked at and left alone

- Category and Salesperson forms are alike but small; one generic form would be harder to read.
- `seoRender` keeps its own paging and formatting: it runs outside the app.
- Edge functions keep their own rounding and rupee helpers: they cannot import from `src/`.
- A generic `useSupabaseQuery` hook or `EntityFormDialog` (the May 2026 plan): the screens differ
  in what they load and how they fail, and most of the savings it counted are gone.
