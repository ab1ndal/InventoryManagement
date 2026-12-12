import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import FreeShippingNudge from "./FreeShippingNudge";
import CheckoutSummary, { isToPayKnown } from "./CheckoutSummary";
import ShippingSpeedChoice from "./ShippingSpeedChoice";
import TrustBadges from "./TrustBadges";
import { useStorefrontAuth } from "../context/StorefrontAuthContext";
import { formatSize } from "../lib/sizes";
import {
  quote,
  createOrder,
  createOrderMessage,
  fetchMyCustomer,
  formatRupees,
  loadCashfree,
  newAttemptKey,
} from "../lib/ordersApi";
import { rememberPendingOrder } from "../lib/pendingOrder";
import { guestHolderKey } from "../lib/holder";
import { pauseAnalytics, trackEvent } from "../lib/analytics";
import { cartPayload } from "../lib/ecommerceEvents";
import { errorCode, pincodePrefix } from "../lib/behaviourEvents";
import { INDIAN_STATES } from "../lib/checkout";

const QUOTE_DEBOUNCE_MS = 300;
const PINCODE = /^\d{6}$/;

// DOM order of the form's inputs, so the first invalid one is found top-down.
const FIELD_ORDER = ["name", "phone", "email", "pincode", "city", "state", "line1", "line2", "landmark"];

const CODE_MESSAGES = {
  ok: "Code applied",
  invalid: "That code isn't valid",
  rate_limited: "Too many attempts, try later",
};

function toAddress(values) {
  const address = { name: values.name.trim(), phone: values.phone.trim() };
  if (values.email?.trim()) address.email = values.email.trim();
  if (values.fulfilment === "pickup") return address;
  address.line1 = values.line1.trim();
  address.city = values.city.trim();
  address.state = values.state;
  address.pincode = values.pincode.trim();
  if (values.line2?.trim()) address.line2 = values.line2.trim();
  if (values.landmark?.trim()) address.landmark = values.landmark.trim();
  return address;
}

// Fills City and State from the quote's pincode lookup (Shiprocket, server
// side) once per pincode. A field is filled only while empty or still holding
// the previous autofill, so whatever the shopper typed is never overwritten.
// Returns the looked-up place (state mapped to our list, else null).
function autofillFromPincode(pincode, lookup, last, getValues, setValue) {
  // The State select only takes our listed names; an unknown spelling is left for the shopper.
  const stateName = typeof lookup.state === "string" ? lookup.state.trim().toLowerCase() : "";
  const place = { pincode, city: lookup.city || null, state: INDIAN_STATES.find((s) => s.toLowerCase() === stateName) || null };
  if (last.pincode === pincode) return place;
  last.pincode = pincode;
  const fill = (field, value) => {
    if (!value) return;
    const current = getValues(field) || "";
    if (current && current !== last[field]) return;
    last[field] = value;
    if (current !== value) setValue(field, value, { shouldValidate: true });
  };
  fill("city", place.city);
  fill("state", place.state);
  return place;
}

function unavailableText(entry, items) {
  const item = items.find((i) => i.variant_id === entry.variantId);
  const label = item ? `${item.name} (${formatSize(item.size)}/${item.color})` : "An item";
  return entry.available > 0
    ? `Only ${entry.available} left of ${label}. Please reduce the quantity in your cart.`
    : `${label} isn't available right now (sold out, or in someone else's cart). Remove it, or try again in a few minutes.`;
}

// Until shipping is known the summary shows no total, so the button shows no amount either.
function payLabel(q, hasPincode, calculating) {
  if (!q || q.gatewayAmount <= 0) return "Place order";
  return isToPayKnown(q, hasPincode, calculating) ? `Pay ₹${formatRupees(q.gatewayAmount)}` : "Pay";
}

// Online checkout (checkout_live = true): every total comes from the
// checkout-quote function; create-order re-prices on the server again.
export default function LiveCheckout({ items, form, onCheckoutOff, onPincodePlace }) {
  const { user } = useStorefrontAuth();
  const navigate = useNavigate();
  const { watch, setValue, getValues, handleSubmit } = form;

  // One key per checkout visit, reused on retries, so a double click or a
  // retry after a timeout never creates two orders (plan R6).
  const [attemptKey] = useState(newAttemptKey);
  const [codeInput, setCodeInput] = useState("");
  const [appliedCode, setAppliedCode] = useState("");
  const [codeNotice, setCodeNotice] = useState(null);
  const [creditInput, setCreditInput] = useState("");
  const [speed, setSpeed] = useState("standard");
  const [response, setResponse] = useState(null);
  const [quoteError, setQuoteError] = useState(false);
  const [quoting, setQuoting] = useState(true);
  const [requoteTick, setRequoteTick] = useState(0);
  const [notice, setNotice] = useState(null);
  // The earlier order a payment_in_progress refusal is about, linked under the notice.
  const [noticeOrderUrl, setNoticeOrderUrl] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // Set at the tap, before validation finishes, so a second tap while the
  // first is still validating or in flight cannot start a second order.
  const attemptInFlight = useRef(false);
  const beginTracked = useRef(false);
  const shippingTracked = useRef(false);
  const autofilled = useRef({ pincode: "", city: "", state: "" });
  // Pincode last reported by delivery_check: once per pincode, not per re-quote.
  const checkedPincode = useRef("");

  const fulfilment = watch("fulfilment");
  const pickup = fulfilment === "pickup";
  const pincodeValue = watch("pincode") || "";
  // A pickup quote needs no pincode, so typing one must not trigger re-quotes.
  const pincode = !pickup && PINCODE.test(pincodeValue.trim()) ? pincodeValue.trim() : "";
  const lineItems = useMemo(
    () => items.map((i) => ({ variantId: i.variant_id, qty: i.quantity })),
    [items]
  );
  const creditAvailable = user ? Number(response?.creditAvailable ?? 0) : 0;
  const creditRequested = Math.min(Math.max(0, Number(creditInput) || 0), creditAvailable);

  // Prefill empty fields for a signed-in shopper from their customer record.
  useEffect(() => {
    if (!user) return;
    let active = true;
    fetchMyCustomer()
      .then((row) => {
        if (!active || !row) return;
        const fill = (field, value) => {
          if (value && !getValues(field)) setValue(field, value, { shouldValidate: true });
        };
        fill("name", [row.first_name, row.last_name].filter(Boolean).join(" "));
        fill("phone", row.phone);
        fill("email", row.email || user.email);
        fill("line1", row.address);
      })
      .catch((error) => console.warn("resolve_my_customer failed; checkout not prefilled", error));
    return () => {
      active = false;
    };
  }, [user, getValues, setValue]);

  useEffect(() => {
    let active = true;
    setQuoting(true);
    const timer = setTimeout(async () => {
      const payload = { items: lineItems, fulfilment, speed, holderKey: guestHolderKey() };
      if (pincode) payload.pincode = pincode;
      if (appliedCode) payload.code = appliedCode;
      if (creditRequested > 0) payload.creditRequested = creditRequested;
      try {
        const res = await quote(payload);
        if (!active) return;
        if (res.live === false) {
          onCheckoutOff();
          return;
        }
        setResponse(res);
        // Express is not offered here (or any more): the server priced standard, so show that choice.
        if (res.speed && res.speed !== speed) setSpeed(res.speed);
        setQuoteError(false);
        if (pincode && checkedPincode.current !== pincode) {
          checkedPincode.current = pincode;
          const deliverable = res.pincode?.ok === true;
          trackEvent("delivery_check", { pincode_prefix: pincodePrefix(pincode), deliverable, quote_shown: deliverable });
          if (!deliverable) trackEvent("pincode_unserviceable", { pincode_prefix: pincodePrefix(pincode) });
        }
        if (pincode && res.pincode?.ok) {
          onPincodePlace?.(autofillFromPincode(pincode, res.pincode, autofilled.current, getValues, setValue));
        }
        if (appliedCode) {
          const status = res.code?.status ?? "invalid";
          setCodeNotice({ ok: status === "ok", text: CODE_MESSAGES[status] ?? CODE_MESSAGES.invalid, detail: status === "ok" ? res.code?.message : null });
          // Drop a rejected code so later re-quotes don't count as more failed attempts.
          if (status !== "ok") setAppliedCode("");
        }
      } catch (error) {
        if (!active) return;
        console.warn("checkout-quote failed", { code: error.code, status: error.status, message: error.message });
        setQuoteError(true);
        trackEvent("shipping_quote_failed", { error_code: errorCode(error), fulfilment, ...(pincode && { pincode_prefix: pincodePrefix(pincode) }) });
      } finally {
        if (active) setQuoting(false);
      }
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [lineItems, fulfilment, speed, pincode, appliedCode, creditRequested, requoteTick, onCheckoutOff, onPincodePlace, getValues, setValue]);

  function applyCode() {
    const code = codeInput.trim();
    if (!code) return;
    setCodeNotice(null);
    setAppliedCode(code);
  }

  function removeCode() {
    setAppliedCode("");
    setCodeInput("");
    setCodeNotice(null);
  }

  function onCreditChange(e) {
    const raw = e.target.value;
    if (raw === "") {
      setCreditInput("");
      return;
    }
    const n = Math.max(0, Number(raw) || 0);
    setCreditInput(String(n > creditAvailable ? creditAvailable : raw));
  }

  function endAttempt() {
    attemptInFlight.current = false;
    setSubmitting(false);
  }

  // Back from Cashfree can restore this page from the browser's memory, with the
  // attempt still marked as running, which would leave Pay dead.
  useEffect(() => {
    function onPageShow(event) {
      if (event.persisted) endAttempt();
    }
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // Shows every field's error (handleSubmit has already set them) and takes
  // the shopper to the first one.
  function onInvalid(errors) {
    attemptInFlight.current = false;
    FIELD_ORDER.filter((f) => errors[f]).forEach((field) =>
      trackEvent("checkout_field_error", { field, error_type: errors[field].type })
    );
    const first = FIELD_ORDER.map((f) => (errors[f] ? document.getElementById(f) : null)).find(Boolean);
    if (!first) return;
    first.scrollIntoView?.({ block: "center" });
    first.focus({ preventScroll: true });
  }

  async function placeOrder(values) {
    if (blockReason) {
      trackEvent("checkout_blocked", { reason: quoteError || !q ? "no_quote" : unavailable.length > 0 ? "items_unavailable" : "no_delivery" });
      attemptInFlight.current = false;
      setNotice(blockReason);
      return;
    }
    setSubmitting(true);
    trackEvent("add_payment_info", cartPayload(items, { value: q.subtotal - q.promoDiscount }));
    let stage = "create_order";
    try {
      const payload = {
        attemptKey,
        items: lineItems,
        fulfilment: values.fulfilment,
        speed,
        address: toAddress(values),
        holderKey: guestHolderKey(),
      };
      if (appliedCode) payload.code = appliedCode;
      if (creditRequested > 0) payload.creditRequested = creditRequested;
      const res = await createOrder(payload);
      rememberPendingOrder(res.orderRef);
      if (res.paid) {
        pauseAnalytics();
        navigate(`/order/${res.orderRef}?t=${encodeURIComponent(res.accessToken)}`);
        return;
      }
      stage = "payment_sdk";
      const cashfree = await loadCashfree(res.cashfreeMode);
      // Redirects this tab to Cashfree; it returns to /order/:ref?t=… afterwards.
      const result = await cashfree.checkout({ paymentSessionId: res.paymentSessionId, redirectTarget: "_self" });
      if (result?.error) throw new Error(result.error.message || "Payment page could not open");
    } catch (error) {
      console.warn("create-order failed", { code: error.code, status: error.status, message: error.message });
      trackEvent(stage === "payment_sdk" ? "payment_sdk_error" : "create_order_error", { error_code: errorCode(error) });
      endAttempt();
      if (error.code === "checkout_off") {
        onCheckoutOff();
        return;
      }
      if (error.code === "price_changed" || error.code === "out_of_stock") setRequoteTick((t) => t + 1);
      if (error.code === "invalid_code") {
        setAppliedCode("");
        setCodeNotice({ ok: false, text: CODE_MESSAGES.invalid });
      }
      if (error.code === "payment_in_progress" && error.orderRef && error.accessToken) {
        setNoticeOrderUrl(`/order/${error.orderRef}?t=${encodeURIComponent(error.accessToken)}`);
      }
      setNotice(createOrderMessage(error.code));
    }
  }

  const q = response?.quote;
  const unavailable = response?.unavailable ?? [];
  // Why payment cannot start even though the form is valid, in words for the
  // shopper. Null means go ahead. Shown when Pay is tapped.
  let blockReason = null;
  if (quoteError || !q) {
    blockReason = "We couldn't load your total. Please try again.";
  } else if (unavailable.length > 0) {
    blockReason = "Some items in your cart aren't available. Please see the message above.";
  } else if (pickup ? response.shippingSource !== "pickup" : response.pincode?.ok !== true) {
    // The quote on screen must be for the chosen option: a pickup quote has no pincode.
    blockReason = pickup
      ? "We're still working out your total. Please try again in a moment."
      : "We can't work out delivery for this pincode. Please check it.";
  }
  // Pay is only greyed out while a request or the delivery quote is running.
  const busy = quoting || submitting;

  function onPay(event) {
    if (attemptInFlight.current) return undefined;
    attemptInFlight.current = true;
    setNotice(null);
    setNoticeOrderUrl(null);
    return handleSubmit(placeOrder, onInvalid)(event);
  }
  const shippingReady = Boolean(q) && (pickup ? response.shippingSource === "pickup" : response.pincode?.ok === true);
  const itemsValue = q ? q.subtotal - q.promoDiscount : null;
  useEffect(() => {
    if (beginTracked.current) return;
    beginTracked.current = true;
    trackEvent("begin_checkout", cartPayload(items));
  }, [items]);
  useEffect(() => {
    if (!shippingReady || shippingTracked.current) return;
    shippingTracked.current = true;
    trackEvent("add_shipping_info", cartPayload(items, { shipping_tier: pickup ? "pickup" : "delivery", value: itemsValue }));
  }, [shippingReady, pickup, itemsValue, items]);
  const nudgeAmount = q ? q.subtotal - q.promoDiscount : items.reduce((s, i) => s + i.price * i.quantity, 0);

  // Only after a quote for this pincode, and only when express is offered there.
  const speedOptions = !pickup && pincode && response?.pincode?.ok ? response.shippingOptions : null;

  return (
    <div>
      {speedOptions?.express && <ShippingSpeedChoice options={speedOptions} speed={speed} onChange={setSpeed} />}
      <h2 className="font-sans text-xs tracking-widest uppercase text-storefront-muted mb-4">Order summary</h2>
      {q ? (
        <CheckoutSummary response={response} hasPincode={Boolean(pincode)} calculating={quoting} />
      ) : (
        <p className="text-sm font-sans text-storefront-muted py-3">{quoteError ? "" : "Calculating your total…"}</p>
      )}
      {/* Express is charged at any order value, so a free-shipping line would contradict its charge. */}
      {!pickup && speed !== "express" && (
        <div className="pt-4">
          <FreeShippingNudge amount={nudgeAmount} cartItems={items} />
        </div>
      )}

      <div className="mt-6 space-y-2">
        <label htmlFor="checkout-code" className="block text-xs font-sans tracking-wide text-storefront-charcoal">
          Gift card / promo code
        </label>
        <div className="flex gap-2">
          <input
            id="checkout-code"
            value={codeInput}
            disabled={Boolean(appliedCode)}
            onChange={(e) => setCodeInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyCode();
              }
            }}
            className="flex-1 border border-storefront-border px-3 py-2 text-sm font-sans"
          />
          {appliedCode ? (
            <button type="button" onClick={removeCode} className="border border-storefront-charcoal px-4 text-xs font-sans tracking-widest uppercase">
              Remove
            </button>
          ) : (
            <button
              type="button"
              onClick={applyCode}
              disabled={!codeInput.trim()}
              className="border border-storefront-charcoal px-4 text-xs font-sans tracking-widest uppercase disabled:opacity-40"
            >
              Apply
            </button>
          )}
        </div>
        {codeNotice && (
          <p role="status" className={`text-xs font-sans ${codeNotice.ok ? "text-green-700" : "text-red-600"}`}>
            {codeNotice.text}
            {codeNotice.detail && <span className="block text-storefront-muted">{codeNotice.detail}</span>}
          </p>
        )}
      </div>

      {creditAvailable > 0 && (
        <div className="mt-4 space-y-2">
          <label htmlFor="checkout-credit" className="block text-xs font-sans tracking-wide text-storefront-charcoal">
            Use store credit
          </label>
          <input
            id="checkout-credit"
            type="number"
            min="0"
            max={creditAvailable}
            step="1"
            value={creditInput}
            onChange={onCreditChange}
            className="w-full border border-storefront-border px-3 py-2 text-sm font-sans"
          />
          <p className="text-xs font-sans text-storefront-muted">Available ₹{formatRupees(creditAvailable)}</p>
        </div>
      )}

      {unavailable.length > 0 && (
        <div role="alert" className="mt-4 text-sm font-sans text-red-600 space-y-1">
          {unavailable.map((u) => (
            <p key={u.variantId}>{unavailableText(u, items)}</p>
          ))}
        </div>
      )}
      {quoteError && (
        <p role="alert" className="mt-4 text-sm font-sans text-red-600">
          We couldn't load your total.{" "}
          <button type="button" className="underline" onClick={() => setRequoteTick((t) => t + 1)}>
            Try again
          </button>
        </p>
      )}
      {notice && (
        <p role="alert" className="mt-4 text-sm font-sans text-red-600">
          {notice}
          {noticeOrderUrl && (
            <>
              {" "}
              <Link to={noticeOrderUrl} className="underline underline-offset-2">
                See your earlier order
              </Link>
            </>
          )}
        </p>
      )}

      <div className="mt-8 flex flex-col gap-4">
        <button
          type="button"
          disabled={busy}
          onClick={onPay}
          className="w-full bg-storefront-charcoal text-storefront-cream font-sans text-xs tracking-widest uppercase py-4 px-8 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {payLabel(q, Boolean(pincode), quoting)}
        </button>
        <TrustBadges variant="checkout" />
        <Link to="/cart" className="text-xs font-sans text-storefront-muted hover:text-storefront-charcoal underline underline-offset-2 text-center">
          Back to cart
        </Link>
      </div>
    </div>
  );
}
