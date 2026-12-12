// Microsoft Clarity (heatmaps and session replays). A complete no-op unless
// REACT_APP_CLARITY_ID is set AND this is a production build, like GA4 in
// analytics.js. Create the project at clarity.microsoft.com and put its id in
// REACT_APP_CLARITY_ID (Vercel project env vars); empty means never loaded.
//
// Only analytics.js decides when Clarity may run: it applies the same private
// address rule as GA4 (order pages carry an access token in the address, and
// Clarity records addresses). The storefront layout is the only caller, so
// /admin never loads it; loadClarity refuses /admin as well in case a link
// ever reaches it through the storefront.
const CLARITY_ID = process.env.REACT_APP_CLARITY_ID;
const ENABLED = !!CLARITY_ID && process.env.NODE_ENV === "production";

// Load after the page settles so the tag never competes with first paint.
const IDLE_TIMEOUT_MS = 3000;

// idle → scheduled → loaded; any state → stopped. Stopped is final for this
// page load: once a private address or admin page has been reached, Clarity
// stays off until the next full load, so a late idle callback can never start it.
let state = "idle";

function whenIdle(fn) {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(fn, { timeout: IDLE_TIMEOUT_MS });
  } else {
    window.setTimeout(fn, 1);
  }
}

// A magic-link sign-in lands on /account with the session tokens in the
// address (#access_token=…) until Supabase clears them. Never start then.
function addressHoldsAuthSecret() {
  const { hash, search } = window.location;
  return /(access|refresh)_token=/.test(hash) || new URLSearchParams(search).has("code");
}

function inject(id) {
  // Microsoft's install snippet: a queueing stub, then the async tag.
  window.clarity =
    window.clarity ||
    function clarity() {
      // eslint-disable-next-line prefer-rest-params
      (window.clarity.q = window.clarity.q || []).push(arguments);
    };
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.clarity.ms/tag/${encodeURIComponent(id)}`;
  document.head.appendChild(script);
}

// Exported for tests; the app calls initClarity.
export function loadClarity(id, pathname) {
  if (!id || state !== "idle") return false;
  if (/^\/admin(\/|$)/.test(pathname)) return false;
  state = "scheduled";
  whenIdle(() => {
    if (state !== "scheduled") return;
    if (addressHoldsAuthSecret()) {
      state = "idle"; // try again on the next page
      return;
    }
    state = "loaded";
    inject(id);
  });
  return true;
}

export function initClarity(pathname) {
  if (!ENABLED) return;
  loadClarity(CLARITY_ID, pathname);
}

export function stopClarity() {
  const wasLoaded = state === "loaded";
  state = "stopped";
  if (wasLoaded && typeof window.clarity === "function") window.clarity("stop");
}

// Calls the Clarity API only while the tag is loaded: never before the idle
// load, never once stopped (private address, admin), never in tests or dev.
export function clarityCall(...args) {
  if (state !== "loaded" || typeof window.clarity !== "function") return;
  window.clarity(...args);
}

// Tests only: forget the state so each test starts from a fresh page load.
export function resetClarityForTests() {
  state = "idle";
}
