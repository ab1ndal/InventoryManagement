import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog";
import { action, newOpKey } from "./onlineOrdersApi";
import TrackingFields, { EMPTY_TRACKING } from "./TrackingFields";
import { BUSY_MESSAGE, RISK_FLAG_TEXT, billedWeightKg, formatPrice, parsePackage } from "./orderHelpers";

const PRICES_CHANGED = "Prices changed — check and choose again";
// admin-order-action fareField: null or 0 to 100000 rupees.
const FARE_MAX = 100000;
const EMPTY_PACKAGE = { weightKg: "", lengthCm: "", breadthCm: "", heightCm: "" };
const PACKAGE_FIELDS = [
  ["weightKg", "Weight (kg)", "0.1"],
  ["lengthCm", "Length (cm)", "1"],
  ["breadthCm", "Breadth (cm)", "1"],
  ["heightCm", "Height (cm)", "1"],
];

// Selection keys: "sr:<courierId>" for a Shiprocket courier, "porter", "self".
const srKey = (courierId) => `sr:${courierId}`;

function toInput(pkg) {
  return {
    weightKg: String(pkg.weightKg),
    lengthCm: String(pkg.lengthCm),
    breadthCm: String(pkg.breadthCm),
    heightCm: String(pkg.heightCm),
  };
}

function samePackage(a, b) {
  return PACKAGE_FIELDS.every(([key]) => a[key] === b[key]);
}

// Blank = no fare (it is optional); otherwise rupees from 0 to FARE_MAX, or invalid.
function parseFare(text) {
  if (text.trim() === "") return { value: null, ok: true };
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 && n <= FARE_MAX ? { value: n, ok: true } : { value: null, ok: false };
}

const score = (v) => (v === null || v === undefined ? "—" : String(v));

function deliveryText(o) {
  const days = o.etdDays === null || o.etdDays === undefined ? null : `${o.etdDays} day${o.etdDays === 1 ? "" : "s"}`;
  if (o.etd) return days ? `Delivery by ${o.etd} (${days})` : `Delivery by ${o.etd}`;
  return days ? `Delivery in ${days}` : "Delivery date unknown";
}

function pickupText(o) {
  if (o.pickupToday) return `Pickup today${o.cutoff ? ` (by ${o.cutoff})` : ""}`;
  return o.nextPickup ? `Pickup ${o.nextPickup}` : "Pickup date unknown";
}

function ShipperRow({ value, label, checked, onSelect, testId, children }) {
  return (
    <label
      data-testid={testId}
      className={`flex cursor-pointer gap-3 rounded-md border p-2 ${checked ? "border-primary bg-blue-50" : ""}`}
    >
      <input type="radio" name="shipper" className="mt-1" aria-label={label} checked={checked} onChange={() => onSelect(value)} />
      <div className="min-w-0 flex-1 space-y-0.5">{children}</div>
    </label>
  );
}

/**
 * Choose shipper for a processed Shiprocket order (stock confirmed, no courier yet): the parcel size,
 * live courier prices for it, Porter for local pincodes and own delivery. Mounted per open, so each
 * open starts fresh. onDone: the order changed (chosen, or changed elsewhere) — close and reload.
 * onCourierError: the booking failed at the courier; the order screen shows it with Retry.
 */
export default function ChooseShipperDialog({ order, open, onClose, onDone, onCourierError }) {
  const [input, setInput] = useState(EMPTY_PACKAGE);
  const [quote, setQuote] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [fareText, setFareText] = useState("");
  const [tracking, setTracking] = useState(EMPTY_TRACKING);
  const [notice, setNotice] = useState(null);
  const [pending, setPending] = useState(false);
  // One op key per Shiprocket choice {courierId, rate, package}: reused only when that same choice is
  // retried. The server resumes a claimed key with the choice it first saved, so a different row or
  // size under an old key would book the earlier courier.
  const opKey = useRef(null); // {choice, key}

  // The order moved on elsewhere (bad_state): nothing to choose here any more.
  const orderChanged = (err) => {
    toast.error("This order has changed", { description: err.message });
    onDone();
  };

  const fetchOptions = async (pkg) => {
    setLoading(true);
    setLoadError(null);
    setNotice(null);
    try {
      const q = await action(
        pkg ? { action: "courier_options", orderId: order.id, package: pkg } : { action: "courier_options", orderId: order.id }
      );
      setQuote(q);
      setInput(toInput(q.package));
      // Porter is never pre-selected (owner 2026-12-01), but a manual pick survives a re-price.
      setSelected((s) =>
        s === "self" || (s === "porter" && q.porter) ? s : q.recommendedId === null ? null : srKey(q.recommendedId)
      );
    } catch (err) {
      if (err.code === "bad_state") {
        orderChanged(err);
        return;
      }
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Once per open: the parent mounts this dialog only while it is open.
  useEffect(() => {
    fetchOptions(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  const parsed = parsePackage(input);
  const priced = Boolean(quote && parsed.pkg && samePackage(parsed.pkg, quote.package));
  const chosen = quote?.options.find((o) => srKey(o.courierId) === selected) ?? null;
  const fare = parseFare(fareText);
  const manualChosen = selected === "porter" || selected === "self";
  const cost = chosen ? chosen.rate : selected === "porter" ? fare.value : null;
  const shippingPaid = quote?.shippingPaid ?? 0;
  const overBy = cost !== null && shippingPaid > 0 && cost > shippingPaid ? Math.round((cost - shippingPaid) * 100) / 100 : 0;
  const canChoose =
    !pending && !loading && (chosen ? priced : selected === "porter" ? fare.ok : selected === "self");

  const choose = async () => {
    setPending(true);
    setNotice(null);
    try {
      if (chosen) {
        const choice = JSON.stringify([chosen.courierId, chosen.rate, quote.package]);
        if (opKey.current?.choice !== choice) opKey.current = { choice, key: newOpKey() };
        await action({
          action: "choose_shipper",
          orderId: order.id,
          opKey: opKey.current.key,
          package: quote.package,
          courierId: chosen.courierId,
          rate: chosen.rate,
        });
        toast.success("Courier booked, order packed");
      } else {
        const typed = { carrier: tracking.carrier.trim(), trackingNumber: tracking.trackingNumber.trim() };
        await action({
          action: "choose_manual",
          orderId: order.id,
          courier: selected,
          ...(selected === "porter" ? { fare: fare.value } : {}),
          ...(typed.carrier || typed.trackingNumber ? typed : {}),
        });
        toast.success("Order packed");
      }
      onDone();
    } catch (err) {
      if (err.code === "price_changed") {
        // Back at processed with nothing booked: a fresh choice gets a fresh key.
        opKey.current = null;
        setQuote((q) => ({ ...q, options: err.options ?? [], recommendedId: null }));
        setSelected(null);
        setNotice(PRICES_CHANGED);
      } else if (err.code === "busy") {
        toast.error(BUSY_MESSAGE);
      } else if (err.code === "courier_error") {
        toast.error("Courier error", { description: err.message });
        onCourierError(err.message);
      } else if (err.code === "bad_state") {
        orderChanged(err);
      } else {
        toast.error("Action failed", { description: err.message });
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto bg-white">
        <DialogHeader>
          <DialogTitle>Choose shipper for {order.order_ref}</DialogTitle>
          <DialogDescription>Weigh and measure the packed parcel, get prices, then choose how it goes.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          {quote?.flags.length > 0 && (
            <ul data-testid="risk-flags" className="list-disc space-y-0.5 rounded-md border border-amber-200 bg-amber-50 py-2 pl-6 pr-3 text-amber-900">
              {quote.flags.map((f) => (
                <li key={f}>{RISK_FLAG_TEXT[f] ?? f}</li>
              ))}
            </ul>
          )}

          <section className="space-y-2">
            <h4 className="font-medium">Parcel</h4>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PACKAGE_FIELDS.map(([key, label, step]) => (
                <label key={key} className="block">
                  <span className="mb-1 block text-xs font-medium">{label}</span>
                  <Input
                    type="number"
                    inputMode="decimal"
                    step={step}
                    className="h-9 bg-white px-2"
                    value={input[key]}
                    onChange={(e) => setInput((v) => ({ ...v, [key]: e.target.value }))}
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {parsed.pkg ? (
                <span data-testid="billed-weight">Billed weight: {billedWeightKg(parsed.pkg).toFixed(2)} kg</span>
              ) : (
                (quote || loadError) && <span className="text-red-700">{parsed.error}</span>
              )}
              <Button variant="outline" size="sm" disabled={!parsed.pkg || loading || pending} onClick={() => fetchOptions(parsed.pkg)}>
                {loading ? "Getting prices…" : "Get prices"}
              </Button>
            </div>
            {quote && parsed.pkg && !priced && (
              <p className="text-amber-800">Size changed: press Get prices to see courier prices for it.</p>
            )}
          </section>

          {quote && (
            <p className="text-muted-foreground">
              {shippingPaid > 0 ? `Customer paid ${formatPrice(shippingPaid)} for shipping` : "Customer paid no shipping"}
              {" · "}Shiprocket wallet: {quote.walletBalance === null ? "unknown" : formatPrice(quote.walletBalance)}
            </p>
          )}

          {notice && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">{notice}</p>}
          {loadError && (
            <p className="rounded-md border border-red-200 bg-red-50 p-2 text-red-800">Could not load prices: {loadError}</p>
          )}

          {loading && !quote && !loadError ? (
            <p className="text-muted-foreground">Getting prices…</p>
          ) : (
            <div data-testid="courier-list" role="radiogroup" aria-label="Shipper" className="space-y-2">
              {quote?.optionsError && (
                <p className="rounded-md border border-red-200 bg-red-50 p-2 text-red-800">
                  Courier prices could not be loaded: {quote.optionsError}
                </p>
              )}
              {quote && !quote.optionsError && quote.options.length === 0 && (
                <p className="text-muted-foreground">No courier delivers this parcel to this pincode.</p>
              )}
              {quote?.options.map((o) => (
                <ShipperRow
                  key={o.courierId}
                  testId={`option-${o.courierId}`}
                  value={srKey(o.courierId)}
                  label={o.courierName}
                  checked={selected === srKey(o.courierId)}
                  onSelect={setSelected}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-medium">{o.courierName}</span>
                    <span className="font-semibold">{formatPrice(o.rate)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span>{o.air ? "Air" : "Surface"}</span>
                    {o.courierId === quote.recommendedId && (
                      <span className="rounded bg-green-100 px-1.5 font-medium text-green-800">Suggested</span>
                    )}
                  </div>
                  <div className="text-xs">
                    {deliveryText(o)} · {pickupText(o)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Scores out of 5: overall {score(o.rating)} · delivery {score(o.deliveryPerformance)} · pickup{" "}
                    {score(o.pickupPerformance)} · returns {score(o.rtoPerformance)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    If returned: {o.rtoCharge === null || o.rtoCharge === undefined ? "—" : formatPrice(o.rtoCharge)}
                  </div>
                </ShipperRow>
              ))}
              {quote?.porter && (
                <ShipperRow value="porter" label="Porter" checked={selected === "porter"} onSelect={setSelected}>
                  <div className="font-medium">Porter</div>
                  <div className="text-xs text-muted-foreground">Local delivery, booked in the Porter app</div>
                </ShipperRow>
              )}
              <ShipperRow value="self" label="Own delivery" checked={selected === "self"} onSelect={setSelected}>
                <div className="font-medium">Own delivery</div>
                <div className="text-xs text-muted-foreground">The shop delivers it</div>
              </ShipperRow>
            </div>
          )}

          {selected === "porter" && (
            <label className="block">
              <span className="mb-1 block font-medium">Porter fare (₹, optional)</span>
              <Input
                type="number"
                inputMode="decimal"
                min="0"
                className="h-9 bg-white px-2"
                value={fareText}
                onChange={(e) => setFareText(e.target.value)}
              />
              {!fare.ok && <span className="text-red-700">Fare must be from ₹0 to {formatPrice(FARE_MAX)}</span>}
            </label>
          )}
          {manualChosen && <TrackingFields value={tracking} onChange={setTracking} />}

          {overBy > 0 && (
            <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">
              This costs {formatPrice(overBy)} more than the customer paid for shipping.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Back
          </Button>
          <Button onClick={choose} disabled={!canChoose}>
            {pending ? "Working…" : "Choose"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
