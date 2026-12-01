/**
 * Pure helpers for the admin's courier choice: ranking, Porter/phone checks,
 * price-drift test and package validation. No I/O.
 * Package ranges mirror the CHECK constraints on orders.package_* (numeric(5,1) kg, int cm).
 */

import { cheaperFirst, type CourierOption, type PackageInput } from "./shiprocket.ts";

export const RECOMMEND_MIN_RATING = 4;
export const RECOMMEND_MIN_RTO = 4;
/** A re-quote that differs from the price the admin saw by more than this needs a fresh confirmation. */
export const PRICE_DRIFT_RUPEES = 10;
export const PORTER_PIN_PREFIXES = ["110", "121", "122", "201"];

// The admin dialog mirrors these limits and chargeableKg in src/admin/components/onlineOrders/orderHelpers.js
// (parsePackage, billedWeightKg): it runs in the browser bundle, so it cannot import this file. Change both.
const VOLUMETRIC_DIVISOR = 5000;
const WEIGHT_MIN_KG = 0.1;
const WEIGHT_MAX_KG = 30;
const DIM_MIN_CM = 1;
const DIM_MAX_CM = 150;

export type RiskFlag = "address_mismatch" | "bad_phone" | "earlier_rto";

/** Cheapest option meeting the rating and RTO thresholds, else cheapest overall; ties go to the lower etdHours. */
export function recommendOption(opts: CourierOption[]): number | null {
  if (opts.length === 0) return null;
  const cheapest = (list: CourierOption[]) => [...list].sort(cheaperFirst)[0];
  const passing = opts.filter((o) =>
    o.rating !== null && o.rating >= RECOMMEND_MIN_RATING &&
    o.rtoPerformance !== null && o.rtoPerformance >= RECOMMEND_MIN_RTO
  );
  return cheapest(passing.length > 0 ? passing : opts).courierId;
}

export function porterEligible(pincode: string): boolean {
  return PORTER_PIN_PREFIXES.some((p) => pincode.startsWith(p));
}

export function priceDrifted(shown: number, now: number): boolean {
  return Math.abs(now - shown) > PRICE_DRIFT_RUPEES;
}

export function phoneLooksValid(phone: string): boolean {
  return /^\+91[6-9]\d{9}$/.test(phone);
}

function intInRange(v: unknown, name: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < DIM_MIN_CM || v > DIM_MAX_CM) {
    throw new RangeError(`${name} must be a whole number of cm from ${DIM_MIN_CM} to ${DIM_MAX_CM}, got ${JSON.stringify(v)}`);
  }
  return v;
}

export function validatePackage(raw: unknown): PackageInput {
  if (typeof raw !== "object" || raw === null) throw new RangeError("package must be an object");
  const r = raw as Record<string, unknown>;
  const w = r.weightKg;
  // numeric(5,1): a second decimal would round silently in the database, so refuse it here.
  if (
    typeof w !== "number" || !Number.isFinite(w) || w < WEIGHT_MIN_KG || w > WEIGHT_MAX_KG ||
    Math.abs(w * 10 - Math.round(w * 10)) > 1e-9
  ) {
    throw new RangeError(
      `weightKg must be from ${WEIGHT_MIN_KG} to ${WEIGHT_MAX_KG} with at most 1 decimal, got ${JSON.stringify(w)}`,
    );
  }
  return {
    weightKg: w,
    lengthCm: intInRange(r.lengthCm, "lengthCm"),
    breadthCm: intInRange(r.breadthCm, "breadthCm"),
    heightCm: intInRange(r.heightCm, "heightCm"),
  };
}

/** Billed weight: the larger of actual and volumetric, rounded to 2 decimals. */
export function chargeableKg(pkg: PackageInput): number {
  const volumetric = (pkg.lengthCm * pkg.breadthCm * pkg.heightCm) / VOLUMETRIC_DIVISOR;
  return Math.round(Math.max(pkg.weightKg, volumetric) * 100) / 100;
}
