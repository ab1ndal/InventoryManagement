// Thin GA4 wrapper. Everything here is a complete no-op unless both
// REACT_APP_GA4_ID is set AND we're running a production build — so dev
// and test runs never inject a script or call window.gtag.
//
// This file is also the one privacy gate for Microsoft Clarity (clarity.js):
// Clarity runs only where GA4 may, and stops wherever GA4 pauses.
import { initClarity, stopClarity, clarityCall } from "./clarity.js";

const GA4_ID = process.env.REACT_APP_GA4_ID;
const ENABLED = !!GA4_ID && process.env.NODE_ENV === "production";

// GA4 reports the full address by default, and its automatic hits ignore a
// page_location we set. Order pages carry an access token in `t`, and refund
// choice pages carry one in the path (/refund-choice/<token>). Tokens must never
// reach a third party, so analytics does not run on those pages at all.
//
// The one exception: the order page of an order THIS tab checked out, once the
// token has been moved out of the address (see resumeAnalyticsOnCleanAddress).
let cleanOrderRef = null;

export function isPrivateAddress(pathname, search = "") {
  if (new URLSearchParams(search).has("t")) return true;
  if (cleanOrderRef && pathname === `/order/${cleanOrderRef}`) return false;
  return /^\/(order|refund-choice)(\/|$)/.test(pathname);
}

function setPaused(paused) {
  if (GA4_ID) window[`ga-disable-${GA4_ID}`] = paused;
}

// Call before moving within the app to an address that carries a token.
export function pauseAnalytics() {
  setPaused(true);
  stopClarity();
}

// Allows analytics on `/order/<ref>`, but only when the address bar really is
// that bare address right now (no token, nothing else): the check reads the
// browser's address, not router state, so the tag can never load while a token
// is still in it. Returns whether analytics is now running.
export function resumeAnalyticsOnCleanAddress(orderRef) {
  const { pathname, search, hash } = window.location;
  if (pathname !== `/order/${orderRef}` || search || hash) return false;
  cleanOrderRef = orderRef;
  setPaused(false);
  initAnalytics();
  return true;
}

// Order page closed: its address is private again.
export function endOrderAnalytics() {
  cleanOrderRef = null;
}

export function safePageLocation(href) {
  const url = new URL(href);
  url.searchParams.delete("t");
  return url.toString();
}

let initialized = false;
// Google counts the page the tag loads on by itself, so we report only later moves.
let loadViewCounted = false;

export function initAnalytics() {
  if (!ENABLED || initialized) return;
  if (isPrivateAddress(window.location.pathname, window.location.search)) {
    setPaused(true);
    return;
  }
  initialized = true;

  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer.push(arguments);
  };
  window.gtag("js", new Date());
  // send_page_view:false — page views are sent manually via trackPageView on
  // route change, so the config call must not also auto-fire one (double-count).
  window.gtag("set", { page_location: safePageLocation(window.location.href) });
  window.gtag("config", GA4_ID, { send_page_view: false });

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${GA4_ID}`;
  document.head.appendChild(script);
}

export function trackPageView(path) {
  const isPrivate = isPrivateAddress(window.location.pathname, window.location.search);
  if (isPrivate) stopClarity();
  else initClarity(window.location.pathname);
  if (!ENABLED) return;
  setPaused(isPrivate);
  if (isPrivate) return;
  initAnalytics();
  const pageLocation = safePageLocation(window.location.href);
  window.gtag("set", { page_location: pageLocation });
  if (!loadViewCounted) {
    loadViewCounted = true;
    return;
  }
  window.gtag("event", "page_view", { page_path: path, page_location: pageLocation });
}

// Clarity session tags marking how far a shopper got, so replays can be
// filtered by the step they stopped at. Value is always "true".
const MILESTONE_TAGS = {
  view_item: "reached_pdp",
  add_to_cart: "tapped_add_to_cart",
  add_to_cart_no_size: "tapped_add_to_cart",
  add_to_cart_failed: "tapped_add_to_cart",
  view_cart: "reached_cart",
  begin_checkout: "reached_checkout",
  add_payment_info: "payment_started",
  purchase: "purchased",
};

// Events meaning the shopper was stopped. Each sets the blocked_reason tag
// (the latest one wins), e.g. "create_order_error:payment_in_progress".
const BLOCKED_EVENTS = new Set([
  "add_to_cart_failed",
  "pincode_unserviceable",
  "shipping_quote_failed",
  "checkout_field_error",
  "checkout_blocked",
  "create_order_error",
  "payment_sdk_error",
]);

// Tag values are our own codes; anything else (free text, odd server codes)
// is dropped so nothing a shopper typed can reach Clarity.
const TAG_CODE = /^[a-z0-9_]{1,40}$/;

function blockedReason(name, params = {}) {
  const detail = params.reason ?? params.error_code ?? params.field;
  return TAG_CODE.test(detail ?? "") ? `${name}:${detail}` : name;
}

// Only the event name goes to Clarity, never its params.
function sendToClarity(name, params) {
  clarityCall("event", name);
  if (MILESTONE_TAGS[name]) clarityCall("set", MILESTONE_TAGS[name], "true");
  if (BLOCKED_EVENTS.has(name)) clarityCall("set", "blocked_reason", blockedReason(name, params));
}

export function trackEvent(name, params) {
  sendToClarity(name, params);
  if (!ENABLED || typeof window.gtag !== "function") return;
  window.gtag("event", name, params);
}
