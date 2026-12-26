import { useState } from "react";
import { Input } from "../../../components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "../../../components/ui/select";
import { Button } from "../../../components/ui/button";
import { Pencil, Trash2 } from "lucide-react";
import { priceItem, money, round2 } from "./billUtils";
import { EXCHANGED_QTY_UP } from "./stockHelpers";
import AmountInput from "./AmountInput";

// The % is kept exact (a ₹ discount turns into e.g. 25.7884…%) so the line lands on the
// rupee amount typed; only its display is rounded.
const pctLabel = (pct) => round2(pct);

/** Same 50% ceiling as the discount box. */
const MAX_LINE_DISCOUNT_PCT = 50;

/**
 * The discount % that makes a Bill of Supply line total `target` rupees: the alteration
 * charge stays on top, the rest comes off MRP × qty. { error } when no allowed discount does it.
 */
export function pctForLineTotal({ base, alteration, target }) {
  const discount = base - (target - alteration);
  if (discount < -0.005) return { error: `More than MRP ${money(base)}${alteration > 0 ? " + alteration" : ""}` };
  if (discount > (base * MAX_LINE_DISCOUNT_PCT) / 100 + 0.005) {
    return { error: `Below half of MRP: the most a line can take off is ${MAX_LINE_DISCOUNT_PCT}%` };
  }
  return { pct: base > 0 ? (Math.max(0, discount) / base) * 100 : 0 };
}

// exchangedQty: units of this saved line already exchanged for credit. The line then stays on the
// bill with at least that quantity and no more than exchangedSavedQty (what it was saved with),
// unswapped and at its price (the database refuses otherwise,
// migration_bill_item_exchange_lock.sql), so the row says why instead of changing it.
export default function ItemRow({ item, onUpdate, onRemove, onEdit, salespersonMap = {}, docType = 'bos', isBackdated = false, exchangedQty = 0, exchangedSavedQty }) {
  const pricing = priceItem(item);
  const isBos = docType === 'bos';
  const isMeter = item.unit_type === "meter";
  const overStock = !isBackdated && item.stock != null && Number(item.quantity) > item.stock;
  const [qtyRaw, setQtyRaw] = useState(null); // text while typing, so the field can sit empty
  const [discountRaw, setDiscountRaw] = useState(null);
  const [discountEdited, setDiscountEdited] = useState(false);
  const [totalRaw, setTotalRaw] = useState(null); // text while typing an agreed line total
  const [totalNote, setTotalNote] = useState(null);
  const [lockNote, setLockNote] = useState(null);
  const [discountUnit, setDiscountUnit] = useState("amt"); // "pct" | "amt" — defaults to ₹ at entry time, per-item toggle stays available
  const base = Number(item.mrp || 0) * Number(item.quantity || 1);

  // Bill of Supply carries no GST: subtotal is goods after discount, and total
  // adds the full (as-entered) alteration charge. Mirrors buildBillItemsPayload.
  const subtotal = isBos ? round2(pricing.afterDisc) : pricing.subtotal;
  const total = isBos
    ? round2(pricing.afterDisc + pricing.alteration + pricing.alterGst)
    : pricing.total;

  return (
    <tr className="border-t text-xs">
      <td className="px-2 py-1">
        <div className="font-medium">
          {item.productid || item.manual_code || "—"}
          {exchangedQty > 0 && (
            <span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-medium text-amber-800">
              Exchanged {exchangedQty}
            </span>
          )}
        </div>
        <div className="text-xs text-muted-foreground">
          {item.product_name || item.manual_name || item.category || "—"}
        </div>
        {(item.color || item.size) && (
          <div className="text-xs text-muted-foreground">
            {[item.color, item.size].filter(Boolean).join(" / ")}
          </div>
        )}
        {lockNote && (
          <div role="status" className="mt-0.5 whitespace-normal text-xs text-destructive">
            {lockNote}
          </div>
        )}
      </td>
      <td
        data-label="Salesperson"
        className={`px-2 py-1 text-xs text-muted-foreground ${item.salesperson_id ? "" : "phone-hide"}`}
      >
        {item.salesperson_id ? (salespersonMap[item.salesperson_id] ?? "—") : "—"}
      </td>
      <td data-label="Quantity" className="px-2 py-1 text-center">
        <div className="flex items-center justify-center gap-1">
          <Input
            type="number"
            min={isMeter ? 0.01 : 1}
            step={isMeter ? 0.01 : 1}
            value={qtyRaw ?? item.quantity}
            onChange={(e) => {
              setQtyRaw(e.target.value);
              const qty = isMeter
                ? parseFloat(e.target.value)
                : parseInt(e.target.value, 10);
              if (qty > 0 && qty < exchangedQty) {
                setLockNote(`${exchangedQty} already exchanged, so the quantity cannot go below ${exchangedQty}`);
              } else if (exchangedQty > 0 && exchangedSavedQty != null && qty > exchangedSavedQty) {
                setLockNote(EXCHANGED_QTY_UP("This item", exchangedSavedQty));
              } else if (qty > 0) {
                setLockNote(null);
                onUpdate(item._id, { quantity: qty });
              }
            }}
            onBlur={() => setQtyRaw(null)}
            className="h-7 w-20 text-center"
          />
          {isMeter && (
            <span className="text-xs text-muted-foreground">m</span>
          )}
        </div>
        {overStock && (
          <div className="mt-0.5 text-xs text-destructive">
            Only {item.stock}{isMeter ? " m" : ""} left
          </div>
        )}
      </td>
      <td data-label="MRP" className="px-2 py-1 text-s text-center tabular-nums">
        {money(item.mrp)}{item.unit_type === "meter" && <span className="text-xs text-muted-foreground">/m</span>}
      </td>
      <td data-label="Discount" className="px-2 py-1 text-center">
        <div className="flex items-center justify-center gap-1">
          <Input
            type="number"
            min={0}
            max={discountUnit === "pct" ? 50 : base * 0.5}
            value={
              discountRaw !== null
                ? discountRaw
                : discountUnit === "pct"
                  ? (item.quickDiscountPct == null ? "" : pctLabel(item.quickDiscountPct))
                  : (round2((base * Number(item.quickDiscountPct || 0)) / 100) || "")
            }
            onFocus={() => {
              if (discountUnit === "pct") {
                setDiscountRaw(
                  item.quickDiscountPct === 0
                    ? ""
                    : String(pctLabel(item.quickDiscountPct ?? "")),
                );
              } else {
                const amt = round2((base * Number(item.quickDiscountPct || 0)) / 100);
                setDiscountRaw(amt === 0 ? "" : String(amt));
              }
            }}
            onChange={(e) => {
              setDiscountRaw(e.target.value);
              setDiscountEdited(true);
            }}
            onBlur={(e) => {
              // Tabbing through leaves the exact % alone: the box shows it rounded.
              if (!discountEdited) return setDiscountRaw(null);
              setDiscountEdited(false);
              const raw = Number(e.target.value) || 0;
              let pct;
              if (discountUnit === "pct") {
                pct = Math.min(50, Math.max(0, raw));
              } else {
                const amt = Math.min(Math.max(0, raw), base * 0.5);
                pct = base > 0 ? (amt / base) * 100 : 0;
              }
              onUpdate(item._id, { quickDiscountPct: pct });
              setDiscountRaw(null);
            }}
            className="h-7 w-20 text-center"
          />
          {/* Entry-time only: show the complementary unit in brackets next to whichever
              one is being typed, so ₹-first entry still shows the % at a glance. */}
          <span className="text-xs text-muted-foreground whitespace-nowrap">
            {discountUnit === "amt"
              ? `(${pctLabel(item.quickDiscountPct ?? 0)}%)`
              : `(₹${round2((base * Number(item.quickDiscountPct || 0)) / 100)})`}
          </span>
          <button
            type="button"
            onClick={() => {
              setDiscountUnit((u) => (u === "pct" ? "amt" : "pct"));
              setDiscountRaw(null);
            }}
            className="text-xs text-muted-foreground border rounded px-1 py-0.5 hover:bg-gray-100 w-6 phone:size-11 phone:text-base"
            title="Toggle discount unit"
          >
            {discountUnit === "pct" ? "%" : "₹"}
          </button>
        </div>
      </td>
      <td
        data-label="Alteration"
        className={`px-2 py-1 text-center ${Number(item.alteration_charge) ? "" : "phone-hide"}`}
      >
        {money(item.alteration_charge) || 0}
      </td>
      {!isBos && (
        <td data-label="GST%" className="px-2 py-1 text-center">
          <Select
            value={String(pricing.gstRate ?? item.gstRate ?? 18)}
            onValueChange={(v) => onUpdate(item._id, { gstRate: Number(v) })}
          >
            <SelectTrigger className="h-7 w-16 mx-auto phone:h-11 phone:w-24 phone:mx-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[5, 18].map((r) => (
                <SelectItem key={r} value={String(r)}>
                  {r}%
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </td>
      )}
      <td data-label="Subtotal" className={`px-2 py-1 text-center tabular-nums ${isBos ? "phone-hide" : ""}`}>
        {money(subtotal)}
      </td>
      {!isBos && (
        <td data-label="GST amount" className="px-2 py-1 text-center tabular-nums">
          {money(pricing.gst_amount)}
        </td>
      )}
      <td data-label="Total" className="px-2 py-1 text-center font-medium tabular-nums">
        {isBos ? (
          <>
            <div className="relative mx-auto w-24 phone:ml-auto phone:mr-0 phone:w-32">
              <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                ₹
              </span>
              <AmountInput
                aria-label={`Final price for ${item.product_name || item.manual_name || "item"}`}
                title="Type the agreed price; the discount fills in"
                value={totalRaw ?? String(round2(total))}
                onFocus={() => setTotalRaw(String(round2(total)))}
                onChange={(v) => {
                  setTotalRaw(v);
                  setTotalNote(null);
                }}
                onBlur={() => {
                  const typed = totalRaw;
                  setTotalRaw(null);
                  if (typed === null || typed === "" || Number(typed) === round2(total)) return;
                  const res = pctForLineTotal({
                    base,
                    alteration: pricing.alteration + pricing.alterGst,
                    target: Number(typed),
                  });
                  if (res.error) return setTotalNote(res.error);
                  onUpdate(item._id, { quickDiscountPct: res.pct });
                }}
                className="h-7 pl-5 text-center font-medium"
              />
            </div>
            {totalNote && (
              <div role="status" className="mt-0.5 whitespace-normal text-xs font-normal text-destructive">
                {totalNote}
              </div>
            )}
          </>
        ) : (
          money(total)
        )}
      </td>
      <td className="px-2 py-1 text-center">
        <div className="flex justify-center gap-1 phone:justify-end">
          {onEdit && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 phone:size-11"
              aria-label={`Edit ${item.product_name || "item"}`}
              onClick={() =>
                exchangedQty > 0
                  ? setLockNote("Already exchanged, so this item cannot be swapped or repriced")
                  : onEdit(item._id)
              }
            >
              <Pencil className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 phone:size-11 text-destructive hover:text-destructive"
            aria-label={`Remove ${item.product_name || "item"}`}
            onClick={() =>
              exchangedQty > 0
                ? setLockNote("Already exchanged, so this item stays on the bill")
                : onRemove(item._id)
            }
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </td>
    </tr>
  );
}
