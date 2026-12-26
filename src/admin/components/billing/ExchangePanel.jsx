import { Button } from "../../../components/ui/button";
import { computeCreditsApplied, computeExchangeBalance } from "./exchangeHelpers";
import { money } from "./billUtils";

const LEFTOVER_CHOICES = [
  { mode: "store_credit", label: "Keep as store credit" },
  { mode: "cash_refund", label: "Give back in cash" },
];

function Row({ label, value, strong }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "font-semibold" : ""}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function ReturnedItems({ items }) {
  if (!items?.length) return null;
  return (
    <ul className="space-y-0.5 border-l border-purple-300 pl-2 text-xs text-purple-800">
      {items.map((it, i) => (
        <li key={i} className="flex justify-between gap-3">
          <span>{it.product_name} × {it.returnQty}</span>
          <span className="tabular-nums">{money(it.creditAmount)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Everything about returned goods paying for this bill, in one place: what came back, how much of
 * it this bill uses, and what the customer still pays or gets back. It only shows and asks; the
 * amounts come from the same helpers the save uses.
 */
export default function ExchangePanel({
  available, // { amount, label, items } not used on any bill yet
  credit, // the exchange credit on this bill, same shape
  onApply,
  onRemove,
  hasItems,
  grandTotal,
  storeCredit,
  locked, // a paid bill: its exchange no longer changes here
  straightSwap,
  onStraightSwapChange,
  leftoverMode,
  onLeftoverModeChange,
}) {
  const amount = Number(credit?.amount || 0);
  if (amount <= 0) {
    if (!available) return null;
    return (
      <section aria-label="Exchange" className="space-y-2 rounded border border-purple-300 bg-purple-50 p-3 text-sm text-purple-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">This customer has {money(available.amount)} from an exchange, not used yet</p>
          <Button type="button" size="sm" onClick={onApply}>Use on this bill</Button>
        </div>
        <ReturnedItems items={available.items} />
      </section>
    );
  }

  const { exchangeCreditUsed, effectiveTotal } = computeCreditsApplied(grandTotal, storeCredit, amount);
  const leftover = computeExchangeBalance(grandTotal, storeCredit, amount);

  return (
    <section aria-label="Exchange" className="space-y-3 rounded border border-purple-300 bg-purple-50 p-3 text-sm text-purple-900">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{credit.label || "Exchange Credit"}</h3>
        {onRemove && (
          <button type="button" className="shrink-0 text-xs underline hover:text-purple-950" onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
      <ReturnedItems items={credit.items} />

      {!hasItems ? (
        <p>{money(amount)} is ready to use. Add the new items above.</p>
      ) : (
        <>
          <dl className="space-y-1">
            <Row label="Value of returned items" value={money(amount)} />
            <Row label="Used on this bill" value={money(exchangeCreditUsed)} />
            {leftover > 0
              ? <Row strong label="Left over for the customer" value={money(leftover)} />
              : <Row strong label="Customer still pays" value={money(effectiveTotal)} />}
          </dl>

          {leftover > 0 && (
            <fieldset className="space-y-1.5 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
              <legend className="sr-only">What to do with the {money(leftover)} left over</legend>
              <p>Add more items to use the {money(leftover)}, or choose what to do with it:</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {LEFTOVER_CHOICES.map(({ mode, label }) => (
                  <label key={mode} className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="exchangeBalanceMode"
                      value={mode}
                      checked={leftoverMode === mode}
                      onChange={() => onLeftoverModeChange(mode)}
                      className="accent-amber-600"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </>
      )}

      {/* With credit left over there is nothing extra to waive. */}
      {!locked && (leftover === 0 || !hasItems || straightSwap) && (
        <label className="flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            checked={straightSwap}
            onChange={(e) => onStraightSwapChange(e.target.checked)}
            className="mt-0.5 h-4 w-4 cursor-pointer"
          />
          <span>
            Straight swap at our cost
            <span className="block text-xs text-purple-800">
              The new items cost more, but the customer pays nothing extra.
            </span>
          </span>
        </label>
      )}
    </section>
  );
}
