import React from "react";
import { formatRupees } from "../lib/ordersApi";
import { formatDeliveryWindow } from "../lib/deliveryWindow";

const LABELS = { standard: "Standard", express: "Express" };

// Standard / Express radio from the quote's shippingOptions. The caller renders it only when
// express is offered: with one speed there is nothing to choose.
export default function ShippingSpeedChoice({ options, speed, onChange }) {
  return (
    <fieldset className="mb-6">
      <legend className="font-sans text-xs tracking-widest uppercase text-storefront-muted mb-3">Delivery speed</legend>
      <div className="space-y-2">
        {["standard", "express"].map((key) => {
          const option = options[key];
          const arrives = formatDeliveryWindow(option.delivery);
          return (
            <label
              key={key}
              className={`flex items-start gap-3 border px-3 py-3 text-sm font-sans text-storefront-charcoal cursor-pointer ${
                speed === key ? "border-storefront-charcoal" : "border-storefront-border"
              }`}
            >
              <input
                type="radio"
                name="shipping-speed"
                value={key}
                checked={speed === key}
                onChange={() => onChange(key)}
                className="mt-0.5"
              />
              <span className="flex-1">
                {LABELS[key]}
                {arrives && <span className="block text-xs text-storefront-muted">Arrives {arrives}</span>}
              </span>
              <span className="tabular-nums" data-testid={`speed-${key}-price`}>
                {option.shipping === 0 ? "Free" : `₹${formatRupees(option.shipping)}`}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
