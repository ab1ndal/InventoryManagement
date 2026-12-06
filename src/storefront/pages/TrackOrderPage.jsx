import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import Seo from "../components/Seo";
import OrderDelivery from "../components/OrderDelivery";
import OrderDetails from "../components/OrderDetails";
import OrderHelp from "../components/OrderHelp";
import PackedPhotos from "../components/PackedPhotos";
import OrderTimeline from "../components/OrderTimeline";
import { WHATSAPP_URL, lookupOrder, packedPhotosFor } from "../lib/ordersApi";
import { PACKED_PHOTO_STATUSES, statusLabel } from "../lib/orderStatus";

export default function TrackOrderPage() {
  // Order emails link to /track?order=WEB-… so the guest only types a phone number.
  const [searchParams] = useSearchParams();
  const [orderRef, setOrderRef] = useState(() => searchParams.get("order")?.slice(0, 30) ?? "");
  const [phone, setPhone] = useState("");
  // idle | loading | found | not_found | error
  const [result, setResult] = useState({ kind: "idle", order: null });

  async function onSubmit(e) {
    e.preventDefault();
    setResult({ kind: "loading", order: null });
    try {
      const order = await lookupOrder(orderRef.trim(), phone.trim());
      setResult(order ? { kind: "found", order } : { kind: "not_found", order: null });
      if (order && PACKED_PHOTO_STATUSES.includes(order.status)) {
        const packedPhotos = await packedPhotosFor(orderRef.trim(), phone.trim());
        // The customer may have pressed "Track another order" while this loaded.
        setResult((current) => (current.order === order ? { kind: "found", order: { ...order, packedPhotos } } : current));
      }
    } catch (error) {
      console.warn("online_order_lookup failed", { orderRef, message: error.message });
      setResult({ kind: "error", order: null });
    }
  }

  return (
    <div className={`${result.kind === "found" ? "max-w-2xl" : "max-w-md"} mx-auto px-4 sm:px-6 py-16`} data-clarity-mask="True">
      <Seo title="Track order" noindex />
      <h1 className="font-display text-3xl font-semibold text-storefront-charcoal mb-2">
        Track your order
      </h1>

      {result.kind === "found" ? (
        <div className="space-y-6 mt-6">
          <div className="text-sm font-sans text-storefront-charcoal">
            <p className="text-xs tracking-widest uppercase text-storefront-muted">Order {result.order.orderRef}</p>
            <p className="text-lg font-semibold mt-1">{statusLabel(result.order.status, result.order.fulfilment)}</p>
          </div>
          <OrderTimeline status={result.order.status} fulfilment={result.order.fulfilment} statusTimes={result.order.statusTimes} />
          <OrderDelivery
            status={result.order.status}
            fulfilment={result.order.fulfilment}
            courierName={result.order.courierName}
            trackingNumber={result.order.trackingNumber}
            city={result.order.deliveryCity}
            pincode={result.order.deliveryPincode}
          />
          <PackedPhotos photos={result.order.packedPhotos} />
          {result.order.fulfilment !== "pickup" && result.order.trackingUrl && (
            <a href={result.order.trackingUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-sans underline">
              See detailed tracking on Shiprocket
            </a>
          )}
          <OrderHelp orderRef={result.order.orderRef} />
          <OrderDetails order={result.order} />
          <button
            type="button"
            onClick={() => setResult({ kind: "idle", order: null })}
            className="text-xs font-sans tracking-widest uppercase text-storefront-gold hover:underline"
          >
            Track another order
          </button>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label
              className="block text-xs font-sans tracking-wide text-storefront-charcoal mb-2"
              htmlFor="orderRef"
            >
              Order number
            </label>
            <input
              id="orderRef"
              type="text"
              value={orderRef}
              onChange={(e) => setOrderRef(e.target.value)}
              placeholder="WEB-000123"
              aria-describedby="orderRefHint"
              className="w-full border border-storefront-border bg-white px-3 py-3 text-sm font-sans focus:outline-none focus:border-storefront-gold"
            />
            <p id="orderRefHint" className="mt-1 text-xs font-sans text-storefront-muted">
              Find it in your confirmation email or on your order page.
            </p>
          </div>

          <div>
            <label
              className="block text-xs font-sans tracking-wide text-storefront-charcoal mb-2"
              htmlFor="phone"
            >
              Phone number used at checkout
            </label>
            <input
              id="phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="10-digit mobile number"
              className="w-full border border-storefront-border bg-white px-3 py-3 text-sm font-sans focus:outline-none focus:border-storefront-gold"
            />
          </div>

          {result.kind === "not_found" && (
            <p role="alert" className="text-sm font-sans text-red-600">
              We couldn't find that order. Check the order number and the phone number used at checkout, or{" "}
              <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="underline">WhatsApp us</a>.
            </p>
          )}
          {result.kind === "error" && (
            <p role="alert" className="text-sm font-sans text-red-600">
              We couldn't check right now. Please try again in a moment.
            </p>
          )}

          <button
            type="submit"
            disabled={result.kind === "loading"}
            className="w-full bg-storefront-charcoal text-storefront-cream font-sans text-xs tracking-widest uppercase py-4 hover:bg-storefront-warm transition-colors disabled:opacity-40"
          >
            Check Status
          </button>
        </form>
      )}
    </div>
  );
}
