import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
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
import { ExpressBadge } from "./OrderList";
import { BUSY_MESSAGE, RISK_FLAG_TEXT, billedWeightKg, formatPrice, parsePackage } from "./orderHelpers";
import { formatDeliveryDate } from "../../../storefront/lib/deliveryWindow";

const PRICES_CHANGED = "Prices changed — check and choose again";
// Shiprocket usually prices in 2–5 s; past this the dialog says so and offers Try again.
const SLOW_PRICES_MS = 10000;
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

// A grey placeholder in the shape of a courier row while Shiprocket prices load.
function PriceSkeleton() {
  const bar = "rounded bg-gray-200 motion-safe:animate-pulse";
  return (
    <div data-testid="price-skeleton" aria-hidden="true" className="space-y-2 rounded-md border p-2">
      <div className="flex justify-between gap-2">
        <div className={`h-4 w-2/5 ${bar}`} />
        <div className={`h-4 w-12 ${bar}`} />
      </div>
      <div className={`h-3 w-3/5 ${bar}`} />
      <div className={`h-3 w-4/5 ${bar}`} />
    </div>
  );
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
 * open starts fresh. On open, package_guess (database only) fills the size, Porter and own delivery
 * at once while courier_options (Shiprocket, a few seconds) brings the prices.
 * onDone: the order changed (chosen, or changed elsewhere) — close and reload.
 * onCourierError: the booking failed at the courier; the order screen shows it with Retry.
 */
export default function ChooseShipperDialog({ order, open, onClose, onDone, onCourierError }) {
  const [input, setInput] = useState(EMPTY_PACKAGE);
  const [guess, setGuess] = useState(null);
  const [quote, setQuote] = useState(null);
  // Shiprocket prices: "loading", then "slow" past SLOW_PRICES_MS, then "ready" or "failed".
  const [prices, setPrices] = useState("loading");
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
  // The size fields are filled once, by whichever opening answer comes first, and only the fields
  // staff have not typed in; after that nothing overwrites them.
  const prefilled = useRef(false);
  const editedFields = useRef(new Set());
  // Only the newest courier_options request may change the list: Try again leaves the slow one
  // running, and its late answer must not replace newer state.
  const priceRequest = useRef(0);
  const slowTimer = useRef(null);
  const changeReported = useRef(false);
  // Requests outlive a closed dialog; their answers must not toast or reload for it.
  const mounted = useRef(false);

  // The order moved on elsewhere (bad_state): nothing to choose here any more. Both opening calls
  // can say so; report and close once.
  const orderChanged = (err) => {
    if (!mounted.current || changeReported.current) return;
    changeReported.current = true;
    toast.error("This order has changed", { description: err.message });
    onDone();
  };

  const prefill = (pkg) => {
    if (prefilled.current) return;
    prefilled.current = true;
    const filled = toInput(pkg);
    setInput((v) => {
      const next = { ...v };
      for (const [key] of PACKAGE_FIELDS) if (!editedFields.current.has(key)) next[key] = filled[key];
      return next;
    });
  };

  const loadGuess = async () => {
    try {
      const g = await action({ action: "package_guess", orderId: order.id });
      setGuess(g);
      prefill(g.package);
    } catch (err) {
      if (err.code === "bad_state") orderChanged(err);
      // Any other failure: courier_options brings the same package, Porter and shipping paid.
    }
  };

  const fetchOptions = async (pkg) => {
    const id = ++priceRequest.current;
    clearTimeout(slowTimer.current);
    slowTimer.current = setTimeout(() => setPrices("slow"), SLOW_PRICES_MS);
    setPrices("loading");
    setLoadError(null);
    setNotice(null);
    try {
      const q = await action(
        pkg ? { action: "courier_options", orderId: order.id, package: pkg } : { action: "courier_options", orderId: order.id }
      );
      if (id !== priceRequest.current) return;
      setQuote(q);
      prefill(q.package);
      // Porter is never pre-selected (owner 2026-12-01), but a manual pick survives a re-price.
      setSelected((s) =>
        s === "self" || (s === "porter" && q.porter) ? s : q.recommendedId === null ? null : srKey(q.recommendedId)
      );
      setPrices("ready");
    } catch (err) {
      if (id !== priceRequest.current) return;
      if (err.code === "bad_state") {
        orderChanged(err);
        return;
      }
      setLoadError(err.message);
      setPrices("failed");
    } finally {
      if (id === priceRequest.current) clearTimeout(slowTimer.current);
    }
  };

  // Once per open: the parent mounts this dialog only while it is open.
  useEffect(() => {
    mounted.current = true;
    loadGuess();
    fetchOptions(null);
    return () => {
      mounted.current = false;
      // Any answer still in flight is now stale.
      priceRequest.current += 1;
      clearTimeout(slowTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  // Porter and shipping paid: from the prices once they are in, else from the guess.
  const basics = quote ?? guess;
  const pricesLoading = prices === "loading" || prices === "slow";
  const parsed = parsePackage(input);
  const priced = Boolean(quote && parsed.pkg && samePackage(parsed.pkg, quote.package));
  // The size changed after the last prices: the old rows stay visible, faded.
  const stale = Boolean(quote && !pricesLoading && !priced);
  // The latest date checkout showed the customer; absent on older answers and orders with no promise.
  const promisedBy = formatDeliveryDate(quote?.promisedBy);
  const chosen = pricesLoading ? null : (quote?.options.find((o) => srKey(o.courierId) === selected) ?? null);
  const fare = parseFare(fareText);
  const manualChosen = selected === "porter" || selected === "self";
  const cost = chosen ? chosen.rate : selected === "porter" ? fare.value : null;
  const shippingPaid = basics?.shippingPaid ?? 0;
  const overBy = cost !== null && shippingPaid > 0 && cost > shippingPaid ? Math.round((cost - shippingPaid) * 100) / 100 : 0;
  const canChoose = !pending && (chosen ? priced : selected === "porter" ? fare.ok : selected === "self");
  const tryAgainButton = (
    <Button variant="outline" size="sm" disabled={pending} onClick={() => fetchOptions(parsed.pkg)}>
      Try again
    </Button>
  );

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
                    onChange={(e) => {
                      editedFields.current.add(key);
                      setInput((v) => ({ ...v, [key]: e.target.value }));
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {parsed.pkg ? (
                <span data-testid="billed-weight">Billed weight: {billedWeightKg(parsed.pkg).toFixed(2)} kg</span>
              ) : (
                (basics || loadError) && <span className="text-red-700">{parsed.error}</span>
              )}
              <Button
                variant={stale && parsed.pkg ? "default" : "outline"}
                size="sm"
                disabled={!parsed.pkg || pricesLoading || pending}
                onClick={() => fetchOptions(parsed.pkg)}
              >
                {pricesLoading ? "Getting prices…" : "Get prices"}
              </Button>
            </div>
          </section>

          {basics && (
            <p className="text-muted-foreground">
              {shippingPaid > 0 ? `Customer paid ${formatPrice(shippingPaid)} for shipping` : "Customer paid no shipping"}
              {quote && (
                <>
                  {" · "}Shiprocket wallet: {quote.walletBalance === null ? "unknown" : formatPrice(quote.walletBalance)}
                </>
              )}
            </p>
          )}

          {notice && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">{notice}</p>}

          {order.shipping_speed === "express" && (
            <p data-testid="express-order">
              <ExpressBadge speed="express" /> Customer paid for express: the fastest air courier is recommended
            </p>
          )}
          {promisedBy && <p data-testid="promised-by">Promised to arrive by {promisedBy}</p>}

          <div data-testid="courier-list" role="radiogroup" aria-label="Shipper" className="space-y-2">
            {/* Always mounted, so screen readers announce the status text when it changes. */}
            <div className={pricesLoading ? "flex flex-wrap items-center gap-2 text-muted-foreground" : "sr-only"}>
              {pricesLoading && <Loader2 aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />}
              <span data-testid="prices-status" aria-live="polite">
                {prices === "slow"
                  ? "Still waiting on Shiprocket…"
                  : prices === "loading"
                    ? "Getting live prices from Shiprocket… usually a few seconds"
                    : ""}
              </span>
              {prices === "slow" && tryAgainButton}
            </div>
            {pricesLoading ? (
              <div data-testid="prices-loading" className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <PriceSkeleton key={i} />
                ))}
              </div>
            ) : (
              <>
                {loadError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-red-800">
                    <span>Could not load prices: {loadError}</span>
                    {tryAgainButton}
                  </div>
                )}
                {quote?.optionsError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-red-800">
                    <span>Courier prices could not be loaded: {quote.optionsError}</span>
                    {tryAgainButton}
                  </div>
                )}
                {quote && !quote.optionsError && quote.options.length === 0 && (
                  <p className="text-muted-foreground">No courier delivers this parcel to this pincode.</p>
                )}
                {stale && <p className="font-medium text-amber-800">Prices are for the old size — press Get prices</p>}
                <div data-testid="courier-rows" className={`space-y-2 ${stale ? "opacity-50" : ""}`}>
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
                        {/* Only a tag: a cheaper late courier may still be the right call. */}
                        {o.late && <span className="ml-2 rounded bg-amber-100 px-1.5 font-medium text-amber-900">Late</span>}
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
                </div>
              </>
            )}
            {basics?.porter && (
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
          {pricesLoading && !manualChosen && (
            <span className="self-center text-xs text-muted-foreground sm:mr-auto">Waiting for prices</span>
          )}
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
