/**
 * Shiprocket API v2 client.
 * Facts: docs/superpowers/specs/2026-10-23-api-notes-shiprocket.md.
 * Plan: Task 3, R17 (billing_email fallback), R18 (rate selection),
 * R19 (manifest/label success needs more than HTTP 200).
 *
 * Token: cached in `tokenStore` (DB-backed `integration_tokens` in prod).
 * A token is valid 10 days; we log in again when < 24 h is left, and once
 * more on a 401 (retry that request once).
 *
 * Lookups used at checkout (postcodeDetails, rate) never throw: any failure
 * is null, and the caller applies its fallback (R16 pincode rule, ₹150 flat).
 * Every other method throws ShiprocketError, so Process can stop and retry.
 */

import { type Delay, type FetchFn, fetchWithTimeout, realDelay } from "./timeout.ts";

export const SHIPROCKET_BASE_URL = "https://apiv2.shiprocket.in/v1/external";
export const PICKUP_LOCATION = "Shop";
export const PICKUP_PINCODE = "201001";
export const TOKEN_TTL_MS = 10 * 24 * 60 * 60 * 1000;
export const TOKEN_REFRESH_MARGIN_MS = 24 * 60 * 60 * 1000;
/** Checkout lookups (rate, postcode): spec §7 "no rate within 5 s → flat fee" (₹150 since 2026-10-26). */
export const LOOKUP_TIMEOUT_MS = 5_000;
export const CALL_TIMEOUT_MS = 20_000;
/**
 * A "good-rated" courier: Shiprocket rating and RTO performance both at least this (out of 5).
 * Used by selectCourier (checkout) and courierOptions.ts recommendOption (Choose shipper); here
 * because courierOptions.ts imports this file.
 */
export const RECOMMEND_MIN_RATING = 4;
export const RECOMMEND_MIN_RTO = 4;
const BILLING_CITY_MAX = 30;

export class ShiprocketError extends Error {
  constructor(
    /** HTTP status; 0 = no response (timeout/network); 200 = HTTP OK but the body reports failure. */
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ShiprocketError";
  }
}

export type TokenStore = {
  get(): Promise<{ token: string; expiresAt: Date } | null>;
  set(token: string, expiresAt: Date): Promise<void>;
};

/** Shiprocket's `postcode_details` (state + city), used for the UP check and checkout autofill. */
export type PostcodeDetails = { state: string; city: string | null };

export type RateQuote = { rate: number; courierId: number; courierName: string; etdDays: number | null };

/** Both checkout speeds from one serviceability call; express is null when not offered. */
export type ShippingRates = { standard: RateQuote | null; express: RateQuote | null };

/** Express is offered only when it arrives at least this many days before standard (owner 2026-12-06). */
export const EXPRESS_MIN_DAYS_FASTER = 2;
/**
 * Standard swaps the surface median for a good-rated air courier that costs at most this much more
 * and arrives at least STANDARD_AIR_MIN_DAYS_FASTER days sooner (owner 2026-12-06).
 */
export const STANDARD_AIR_MAX_EXTRA_RUPEES = 50;
export const STANDARD_AIR_MIN_DAYS_FASTER = 2;

export type SrOrderInput = {
  /** Our ref (WEB-000001), sent as Shiprocket `order_id`. */
  orderRef: string;
  orderDate: Date;
  billing: {
    name: string;
    lastName?: string;
    address: string;
    address2?: string;
    city: string;
    pincode: string;
    state: string;
    phone: string;
    /** Shopper email; may be empty (R17). */
    email: string | null;
  };
  items: { name: string; sku: string; units: number; sellingPrice: number }[];
  /** Sum of list price × units, before totalDiscount. */
  subTotal: number;
  /** Promo off the list prices; sent as total_discount when > 0. */
  totalDiscount?: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
  weightKg: number;
  shippingCharges?: number;
};

export type SrOrderIds = { srOrderId: number; shipmentId: number };
export type AwbResult = { awb: string; courierId: number; courierName: string };
export type PickupResult = { scheduledDate: string | null; tokenNumber: string | null };
export type TrackResult = {
  /** false = no scans yet; keep the current state. */
  hasData: boolean;
  /** SHIPMENT scheme id, for mapShipmentStatus. */
  shipmentStatusId: number | null;
  currentStatus: string | null;
  trackUrl: string | null;
  etd: string | null;
};

export type CourierOption = {
  courierId: number;
  courierName: string;
  rate: number;
  air: boolean;
  etd: string | null;
  etdHours: number | null;
  etdDays: number | null;
  pickupToday: boolean;
  nextPickup: string | null;
  cutoff: string | null;
  rating: number | null;
  rtoPerformance: number | null;
  deliveryPerformance: number | null;
  pickupPerformance: number | null;
  rtoCharge: number | null;
};

export type PackageInput = { weightKg: number; lengthCm: number; breadthCm: number; heightCm: number };

export type ShiprocketClient = {
  token(): Promise<string>;
  postcodeDetails(pincode: string): Promise<PostcodeDetails | null>;
  /** Standard speed only: rates(...).standard. */
  rate(input: { deliveryPincode: string; weightKg: number; declaredValue: number }): Promise<RateQuote | null>;
  /** Standard and express from one lookup; never throws (both null on any failure). */
  rates(input: { deliveryPincode: string; weightKg: number; declaredValue: number }): Promise<ShippingRates>;
  /** Every usable courier for a measured package. Throws ShiprocketError on HTTP/body failure; [] when no courier serves the pincode. */
  courierOptions(input: { deliveryPincode: string; pkg: PackageInput; declaredValue: number }): Promise<CourierOption[]>;
  /** Wallet balance in rupees; null on any failure. */
  walletBalance(): Promise<number | null>;
  createOrder(input: SrOrderInput, fallbackEmail: string): Promise<SrOrderIds>;
  updateOrder(input: SrOrderInput, fallbackEmail: string): Promise<SrOrderIds>;
  assignAwb(shipmentId: number, courierId?: number): Promise<AwbResult>;
  pickup(shipmentId: number): Promise<PickupResult>;
  manifest(shipmentId: number, srOrderId: number): Promise<string>;
  label(shipmentId: number): Promise<string>;
  cancel(srOrderIds: number[]): Promise<void>;
  cancelAwbs(awbs: string[]): Promise<void>;
  track(awb: string): Promise<TrackResult>;
};

export type ShiprocketConfig = {
  email: string;
  password: string;
  fetch: FetchFn;
  tokenStore: TokenStore;
  now?: () => Date;
  delay?: Delay;
};

type Json = Record<string, unknown>;

function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v);
  return NaN;
}

/** "yyyy-mm-dd HH:MM" in IST, the format create/adhoc documents. */
export function srOrderDate(d: Date): string {
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 16).replace("T", " ");
}

/** Couriers worth offering: not blocked (flag or blocked list), finite rate > 0. Shared by selectCourier and parseCourierOptions. */
function usableCouriers(data: Json): Json[] {
  const list = Array.isArray(data.available_courier_companies) ? data.available_courier_companies as Json[] : [];
  const blockedIds = new Set(
    (Array.isArray(data.blocked_courier_companies) ? data.blocked_courier_companies as Json[] : [])
      .map((c) => num(c.courier_company_id)),
  );
  return list.filter((c) => {
    const id = num(c.courier_company_id);
    const rate = num(c.rate);
    return Number.isFinite(id) && Number.isFinite(rate) && rate > 0 && num(c.blocked) !== 1 && !blockedIds.has(id);
  });
}

function numOrNull(v: unknown): number | null {
  const n = num(v);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

/** Shiprocket marks air couriers with mode 1; older bodies only carry is_surface. */
function isAirCourier(c: Json): boolean {
  const mode = num(c.mode);
  return Number.isFinite(mode) ? mode === 1 : c.is_surface === false;
}

/** All usable couriers from a serviceability body, one per courier_company_id (first wins). [] for any failure body. */
export function parseCourierOptions(body: unknown): CourierOption[] {
  const b = body as Json | null;
  if (!b || num(b.status) !== 200 || typeof b.data !== "object" || b.data === null) return [];
  const seen = new Set<number>();
  const out: CourierOption[] = [];
  for (const c of usableCouriers(b.data as Json)) {
    const courierId = num(c.courier_company_id);
    if (seen.has(courierId)) continue;
    seen.add(courierId);
    const secondsLeft = num(c.seconds_left_for_pickup);
    const pickupToday = Number.isFinite(secondsLeft) && secondsLeft > 0;
    out.push({
      courierId,
      courierName: String(c.courier_name ?? ""),
      rate: num(c.rate),
      air: isAirCourier(c),
      etd: strOrNull(c.etd),
      etdHours: numOrNull(c.etd_hours),
      etdDays: numOrNull(c.estimated_delivery_days),
      pickupToday,
      nextPickup: pickupToday ? null : strOrNull(c.suppress_date),
      cutoff: strOrNull(c.cutoff_time),
      rating: numOrNull(c.rating),
      rtoPerformance: numOrNull(c.rto_performance),
      deliveryPerformance: numOrNull(c.delivery_performance),
      pickupPerformance: numOrNull(c.pickup_performance),
      rtoCharge: numOrNull(c.rto_charges),
    });
  }
  return out;
}

/**
 * Sort order of R18: lower rate first, ties to the lower etdHours (missing or not a number sorts
 * last). Shared by selectCourier and courierOptions.ts recommendOption.
 */
export function cheaperFirst(
  a: { rate: number; etdHours: number | null },
  b: { rate: number; etdHours: number | null },
): number {
  const etd = (h: number | null) => (h !== null && Number.isFinite(h) ? h : Infinity);
  return a.rate - b.rate || etd(a.etdHours) - etd(b.etdHours);
}

/**
 * R18 (owner 2026-12-05, replacing "cheapest" of 2026-10-26): the median good-rated surface
 * courier (air only when no surface courier serves),
 * whose rate is the checkout shipping charge and whose days set the promised delivery date.
 * Air swap (owner 2026-12-06): when a good-rated air courier costs at most
 * STANDARD_AIR_MAX_EXTRA_RUPEES more than that median and arrives STANDARD_AIR_MIN_DAYS_FASTER or
 * more whole courier days sooner, the cheapest such air courier (cheaperFirst) is standard instead.
 * The admin may still book a cheaper courier that arrives in time (Choose shipper). Good-rated = rating and rto_performance ≥ 4; when none is, every usable
 * courier counts. Sorted by cheaperFirst (rate, ties to the lower etd_hours, missing last),
 * then the middle one, the lower middle for an even count. Shiprocket's recommended courier is
 * ignored. Usable = not blocked, finite rate > 0. Numbers may arrive as strings.
 */
export function selectCourier(body: unknown): RateQuote | null {
  const b = body as Json | null;
  // HTTP 200 with body status 404 is a documented failure.
  if (!b || num(b.status) !== 200 || typeof b.data !== "object" || b.data === null) return null;
  const usable = usableCouriers(b.data as Json).map((c) => ({
    courierId: num(c.courier_company_id),
    courierName: String(c.courier_name ?? ""),
    rate: num(c.rate),
    etdHours: num(c.etd_hours),
    etdDays: num(c.estimated_delivery_days),
    goodRated: num(c.rating) >= RECOMMEND_MIN_RATING && num(c.rto_performance) >= RECOMMEND_MIN_RTO,
    air: isAirCourier(c),
  }));
  if (usable.length === 0) return null;

  // Standard shipping is surface: air couriers are dearer and would pull the median up
  // (owner 2026-12-06: local ₹400 quote). Air only counts when no surface courier serves.
  const surface = usable.filter((c) => !c.air);
  const pool = surface.length > 0 ? surface : usable;
  const good = pool.filter((c) => c.goodRated);
  const ranked = [...(good.length > 0 ? good : pool)].sort(cheaperFirst);
  const median = ranked[Math.floor((ranked.length - 1) / 2)];
  const airSwap = median.air || !Number.isFinite(median.etdDays) ? [] : usable
    .filter((c) =>
      c.air && c.goodRated && Number.isFinite(c.etdDays) &&
      c.rate <= median.rate + STANDARD_AIR_MAX_EXTRA_RUPEES &&
      Math.ceil(c.etdDays) + STANDARD_AIR_MIN_DAYS_FASTER <= Math.ceil(median.etdDays)
    )
    .sort(cheaperFirst);
  const pick = airSwap[0] ?? median;
  return {
    rate: pick.rate,
    courierId: pick.courierId,
    courierName: pick.courierName,
    etdDays: Number.isFinite(pick.etdDays) ? pick.etdDays : null,
  };
}

/**
 * The express courier (owner 2026-12-06): the fastest good-rated air courier, by courier days, then
 * etd_hours, then rate. Unlike selectCourier there is no fallback to poorly rated couriers.
 * Null when no good-rated air courier has courier days. Shared with courierOptions.ts
 * recommendOption, so Choose shipper suggests the courier checkout charged for.
 */
export function fastestGoodAir(opts: CourierOption[]): CourierOption | null {
  const etd = (h: number | null) => (h !== null && Number.isFinite(h) ? h : Infinity);
  const ranked = opts
    .filter((o): o is CourierOption & { etdDays: number } =>
      o.air && o.etdDays !== null &&
      o.rating !== null && o.rating >= RECOMMEND_MIN_RATING &&
      o.rtoPerformance !== null && o.rtoPerformance >= RECOMMEND_MIN_RTO
    )
    .sort((a, b) => a.etdDays - b.etdDays || etd(a.etdHours) - etd(b.etdHours) || a.rate - b.rate);
  return ranked[0] ?? null;
}

/**
 * Express is offered only when fastestGoodAir arrives EXPRESS_MIN_DAYS_FASTER or more days before
 * `standard`. Compared on whole courier days (part of a day counts as a day, as in delivery.ts),
 * which is the same as comparing the promised dates: both speeds get the same shop days.
 * Null when either side has no courier days.
 */
export function selectExpress(body: unknown, standard: RateQuote | null): RateQuote | null {
  if (standard === null || standard.etdDays === null) return null;
  const pick = fastestGoodAir(parseCourierOptions(body));
  if (pick === null || pick.etdDays === null || Math.ceil(pick.etdDays) + EXPRESS_MIN_DAYS_FASTER > Math.ceil(standard.etdDays)) return null;
  return { rate: pick.rate, courierId: pick.courierId, courierName: pick.courierName, etdDays: pick.etdDays };
}

export function createShiprocket(config: ShiprocketConfig): ShiprocketClient {
  const now = config.now ?? (() => new Date());
  const delay = config.delay ?? realDelay;
  let loginInFlight: Promise<string> | null = null;

  async function send(
    method: string,
    path: string,
    init: { body?: unknown; token?: string; timeoutMs: number },
  ): Promise<{ status: number; data: unknown }> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    let res: Response;
    try {
      res = await fetchWithTimeout(
        config.fetch,
        SHIPROCKET_BASE_URL + path,
        { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) },
        init.timeoutMs,
        delay,
      );
    } catch (err) {
      throw new ShiprocketError(0, `${method} ${path}: ${(err as Error).message}`);
    }
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: res.status, data };
  }

  function login(): Promise<string> {
    if (loginInFlight) return loginInFlight;
    loginInFlight = (async () => {
      if (!config.email || !config.password) {
        throw new ShiprocketError(0, "Shiprocket is not configured (API email/password missing)");
      }
      const { status, data } = await send("POST", "/auth/login", {
        body: { email: config.email, password: config.password },
        timeoutMs: CALL_TIMEOUT_MS,
      });
      // UNVERIFIED: login response carries the JWT in `token`.
      const token = (data as Json | null)?.token;
      if (status !== 200 || typeof token !== "string" || !token) {
        throw new ShiprocketError(status, `login failed: HTTP ${status}`);
      }
      // Our own clock, not the JWT's exp: the docs promise 10 days.
      await config.tokenStore.set(token, new Date(now().getTime() + TOKEN_TTL_MS));
      return token;
    })().finally(() => {
      loginInFlight = null;
    });
    return loginInFlight;
  }

  async function token(): Promise<string> {
    const cached = await config.tokenStore.get();
    if (cached && cached.expiresAt.getTime() - now().getTime() >= TOKEN_REFRESH_MARGIN_MS) {
      return cached.token;
    }
    return login();
  }

  /** Authenticated call; on 401 logs in again and retries once. */
  async function api(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = CALL_TIMEOUT_MS,
  ): Promise<{ status: number; data: unknown }> {
    let res = await send(method, path, { body, token: await token(), timeoutMs });
    if (res.status === 401) {
      res = await send(method, path, { body, token: await login(), timeoutMs });
    }
    return res;
  }

  function fail(path: string, status: number, data: unknown): never {
    const d = data as Json | null;
    const msg = typeof d?.message === "string" ? d.message : `HTTP ${status}`;
    // The bare message ("Oops! Invalid Data.") doesn't say which field; errors does.
    const errors = d?.errors;
    const detail = errors && typeof errors === "object" && Object.keys(errors).length > 0
      ? ` ${JSON.stringify(errors)}`
      : "";
    throw new ShiprocketError(status, `${path}: ${msg}${detail}`);
  }

  /** Throws unless HTTP 2xx; returns the parsed body. */
  async function ok(method: string, path: string, body?: unknown): Promise<Json> {
    const { status, data } = await api(method, path, body);
    if (status < 200 || status >= 300) fail(path, status, data);
    return (data ?? {}) as Json;
  }

  function orderBody(input: SrOrderInput, fallbackEmail: string): Json {
    const b = input.billing;
    // R17: billing_email is required; shopper email if present, else the shop's.
    const email = b.email?.trim() || fallbackEmail.trim();
    if (!email) throw new RangeError("billing email: shopper email and fallback are both empty");
    const body: Json = {
      // UNVERIFIED: docs advise digits and dashes; effect of letters (WEB-) on other calls unknown.
      order_id: input.orderRef,
      order_date: srOrderDate(input.orderDate),
      pickup_location: PICKUP_LOCATION,
      billing_customer_name: b.name,
      // create/adhoc refuses the order unless the key is present ("validation.present", WEB-000006);
      // empty is accepted, and the full name already rides in billing_customer_name.
      billing_last_name: b.lastName ?? "",
      billing_address: b.address,
      billing_city: b.city.slice(0, BILLING_CITY_MAX),
      billing_pincode: b.pincode,
      billing_state: b.state,
      billing_country: "India",
      billing_email: email,
      billing_phone: b.phone,
      shipping_is_billing: true,
      order_items: input.items.map((i) => ({
        name: i.name,
        sku: i.sku,
        units: i.units,
        selling_price: i.sellingPrice,
      })),
      payment_method: "Prepaid",
      sub_total: input.subTotal,
      length: input.lengthCm,
      breadth: input.breadthCm,
      height: input.heightCm,
      weight: input.weightKg,
    };
    if (b.address2) body.billing_address_2 = b.address2;
    if (input.shippingCharges !== undefined) body.shipping_charges = input.shippingCharges;
    if (input.totalDiscount) body.total_discount = input.totalDiscount;
    return body;
  }

  function orderIds(path: string, d: Json): SrOrderIds {
    const srOrderId = num(d.order_id);
    const shipmentId = num(d.shipment_id);
    if (!Number.isFinite(srOrderId) || !Number.isFinite(shipmentId)) fail(path, 200, d);
    return { srOrderId, shipmentId };
  }

  async function rates(
    { deliveryPincode, weightKg, declaredValue }: { deliveryPincode: string; weightKg: number; declaredValue: number },
  ): Promise<ShippingRates> {
    const none: ShippingRates = { standard: null, express: null };
    try {
      const q = new URLSearchParams({
        pickup_postcode: PICKUP_PINCODE,
        delivery_postcode: deliveryPincode,
        cod: "0",
        weight: String(weightKg),
        declared_value: String(declaredValue),
      });
      const { status, data } = await api("GET", `/courier/serviceability/?${q}`, undefined, LOOKUP_TIMEOUT_MS);
      if (status !== 200) return none;
      // UNVERIFIED: unserviceable-pincode body shape; empty list/missing data/blocked → null.
      const standard = selectCourier(data);
      return { standard, express: selectExpress(data, standard) };
    } catch {
      // Timeout or network: caller charges the flat ₹150.
      return none;
    }
  }

  return {
    token,

    async postcodeDetails(pincode) {
      try {
        const path = `/open/postcode/details?postcode=${encodeURIComponent(pincode)}`;
        // UNVERIFIED: whether /open/ needs the token; we always send it.
        const { status, data } = await api("GET", path, undefined, LOOKUP_TIMEOUT_MS);
        const d = data as Json | null;
        const details = d?.postcode_details as Json | undefined;
        const state = details?.state;
        if (status !== 200 || d?.success !== true || typeof state !== "string" || !state.trim()) return null;
        const city = typeof details?.city === "string" && details.city.trim() ? details.city.trim() : null;
        return { state: state.trim(), city };
      } catch {
        // Checkout must not fail on a lookup; null routes the caller to its R16 fallback.
        return null;
      }
    },

    async rate(input) {
      return (await rates(input)).standard;
    },

    rates,

    async courierOptions({ deliveryPincode, pkg, declaredValue }) {
      const q = new URLSearchParams({
        pickup_postcode: PICKUP_PINCODE,
        delivery_postcode: deliveryPincode,
        cod: "0",
        weight: String(pkg.weightKg),
        length: String(pkg.lengthCm),
        breadth: String(pkg.breadthCm),
        height: String(pkg.heightCm),
        declared_value: String(declaredValue),
      });
      const path = `/courier/serviceability/?${q}`;
      const { status, data } = await api("GET", path, undefined, CALL_TIMEOUT_MS);
      if (status < 200 || status >= 300) fail("/courier/serviceability/", status, data);
      const d = data as Json | null;
      // HTTP 200 with body status 404 = "No courier service available" (verified 2026-10-26): not an error.
      if (d && num(d.status) === 404) return [];
      // Any other non-200 body status (401/422 inside HTTP 200) is a refusal, not "no courier".
      if (!d || num(d.status) !== 200) fail("/courier/serviceability/", status, data);
      return parseCourierOptions(data);
    },

    async walletBalance() {
      try {
        const { status, data } = await api("GET", "/account/details/wallet-balance", undefined, LOOKUP_TIMEOUT_MS);
        if (status !== 200) return null;
        return numOrNull(((data as Json | null)?.data as Json | undefined)?.balance_amount);
      } catch {
        // Wallet is advisory; the caller shows "unknown".
        return null;
      }
    },

    async createOrder(input, fallbackEmail) {
      const path = "/orders/create/adhoc";
      // UNVERIFIED: duplicate order_id response; callers check stored sr_order_id first.
      return orderIds(path, await ok("POST", path, orderBody(input, fallbackEmail)));
    },

    async updateOrder(input, fallbackEmail) {
      const path = "/orders/update/adhoc";
      // Dimensions and weight update verified 2026-12-01.
      return orderIds(path, await ok("POST", path, orderBody(input, fallbackEmail)));
    },

    async assignAwb(shipmentId, courierId) {
      const path = "/courier/assign/awb";
      const body: Json = { shipment_id: shipmentId };
      if (courierId !== undefined) body.courier_id = courierId;
      const d = await ok("POST", path, body);
      const data = ((d.response as Json | undefined)?.data ?? {}) as Json;
      // UNVERIFIED: failure body shape; anything but awb_assign_status 1 + an AWB is failure.
      if (num(d.awb_assign_status) !== 1 || typeof data.awb_code !== "string" || !data.awb_code) {
        fail(path, 200, d);
      }
      return {
        awb: data.awb_code,
        courierId: num(data.courier_company_id),
        courierName: String(data.courier_name ?? ""),
      };
    },

    async pickup(shipmentId) {
      const path = "/courier/generate/pickup";
      const { status, data } = await api("POST", path, { shipment_id: [shipmentId] });
      const d = (data ?? {}) as Json;
      // Shiprocket can queue the pickup itself when the AWB is assigned (WEB-000006: the first
      // call, 2 s after the AWB, got this). The pickup is requested, so Process carries on.
      if (typeof d.message === "string" && /already in pickup queue/i.test(d.message)) {
        return { scheduledDate: null, tokenNumber: null };
      }
      if (status < 200 || status >= 300 || num(d.pickup_status) !== 1) fail(path, status, d);
      const r = (d.response ?? {}) as Json;
      return {
        scheduledDate: typeof r.pickup_scheduled_date === "string" ? r.pickup_scheduled_date : null,
        tokenNumber: r.pickup_token_number == null ? null : String(r.pickup_token_number),
      };
    },

    async manifest(shipmentId, srOrderId) {
      const path = "/manifests/generate";
      const { status, data } = await api("POST", path, { shipment_id: [shipmentId] });
      const d = (data ?? {}) as Json;
      if (status === 200) {
        // R19: a bad id also returns 200 with manifest_url "".
        if (num(d.status) === 1 && typeof d.manifest_url === "string" && d.manifest_url) return d.manifest_url;
        fail(path, 200, d);
      }
      const already = Array.isArray(d.already_manifested_shipment_ids)
        ? (d.already_manifested_shipment_ids as unknown[]).map(num)
        : [];
      if (status !== 400 || !already.includes(shipmentId)) fail(path, status, d);
      // Already manifested (a retry): reprint to get the URL.
      // UNVERIFIED: print body `{ order_ids: [sr_order_id] }` and response `{ manifest_url }`.
      const printPath = "/manifests/print";
      const p = await ok("POST", printPath, { order_ids: [srOrderId] });
      if (typeof p.manifest_url !== "string" || !p.manifest_url) fail(printPath, 200, p);
      return p.manifest_url;
    },

    async label(shipmentId) {
      const path = "/courier/generate/label";
      const d = await ok("POST", path, { shipment_id: [shipmentId] });
      // R19: check label_created, not the HTTP status.
      if (!d.label_created || num(d.label_created) === 0 || typeof d.label_url !== "string" || !d.label_url) {
        fail(path, 200, typeof d.response === "string" ? { message: d.response } : d);
      }
      return d.label_url;
    },

    async cancel(srOrderIds) {
      if (srOrderIds.length === 0) return;
      // Success is 204 with no body.
      await ok("POST", "/orders/cancel", { ids: srOrderIds });
    },

    async cancelAwbs(awbs) {
      if (awbs.length === 0) return;
      // UNVERIFIED: success body (docs: 204 "Bulk Shipment cancellation is in progress"); any 2xx counts, body ignored.
      await ok("POST", "/orders/cancel/shipment/awbs", { awbs });
    },

    async track(awb) {
      const path = `/courier/track/awb/${encodeURIComponent(awb)}`;
      const d = await ok("GET", path);
      // UNVERIFIED: some accounts nest the payload under the AWB key.
      const td = (d.tracking_data ?? (d[awb] as Json | undefined)?.tracking_data) as Json | undefined;
      if (!td) fail(path, 200, d);
      const hasData = num(td.track_status) === 1;
      const statusId = num(td.shipment_status);
      const first = Array.isArray(td.shipment_track) ? (td.shipment_track[0] as Json | undefined) : undefined;
      return {
        hasData,
        shipmentStatusId: hasData && Number.isFinite(statusId) ? statusId : null,
        currentStatus: typeof first?.current_status === "string" ? first.current_status : null,
        trackUrl: typeof td.track_url === "string" && td.track_url ? td.track_url : null,
        etd: typeof td.etd === "string" && td.etd ? td.etd : null,
      };
    },
  };
}
