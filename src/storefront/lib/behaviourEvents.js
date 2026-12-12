// Params for the "why did the shopper stop" events (see docs/analytics-events.md).
// Pure builders. Nothing a shopper typed goes in except search terms: no
// names, phone, email or address, and at most the first 3 pincode digits.

const CODE = /^[a-z0-9_]{1,40}$/;

// A server or SDK error code, or "unknown" when it is missing or not one of
// our short snake_case codes (a message could carry shopper input).
export function errorCode(error) {
  const code = error?.code;
  return typeof code === "string" && CODE.test(code) ? code : "unknown";
}

// First 3 digits of a 6-digit pincode: the delivery region, never the address.
export function pincodePrefix(pincode) {
  return /^\d{6}$/.test(pincode ?? "") ? pincode.slice(0, 3) : undefined;
}
