/**
 * Delivery dates promised at checkout and checked at Choose shipper. Pure, no I/O.
 * Dates are India dates (YYYY-MM-DD). IST is UTC+5:30 with no daylight saving, so the
 * offset is added by hand: the edge host's time zone is never used.
 *
 * Rule (owner 2026-12-05): the shop needs 1–2 open days to pack, then the courier's
 * transit days (calendar days) follow, and the latest date gets PROMISE_SLACK_DAYS more. The
 * shop is closed on Tuesdays, so a Tuesday is never a packing day; it can still be a transit
 * or delivery day.
 */

/** getUTCDay() of the day the shop is closed: Tuesday (owner 2026-12-05). */
export const SHOP_CLOSED_WEEKDAY = 2;
/** Calendar days added to the latest promised date: owner 2026-12-05: late pickups happen. */
export const PROMISE_SLACK_DAYS = 2;
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type DeliveryWindow = { earliest: string; latest: string };

/** The India date at `now`. */
export function istToday(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function parseIsoDate(isoDate: string): Date {
  const d = new Date(`${isoDate}T00:00:00Z`);
  // Date rolls 2026-02-30 over to March; the round trip catches that.
  if (!ISO_DATE_RE.test(isoDate) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== isoDate) {
    throw new RangeError(`expected a YYYY-MM-DD date, got ${JSON.stringify(isoDate)}`);
  }
  return d;
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

/** The n-th day after `isoDate` (n ≥ 1) on which the shop is open. */
export function addShopDays(isoDate: string, n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`n must be a whole number ≥ 1, got ${n}`);
  let d = parseIsoDate(isoDate);
  for (let left = n; left > 0;) {
    d = addDays(d, 1);
    if (d.getUTCDay() !== SHOP_CLOSED_WEEKDAY) left--;
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Earliest = 1st open day after IST today + courier days; latest = 2nd open day + courier days
 * + PROMISE_SLACK_DAYS. The slack also lets Choose shipper book a cheaper, slower courier.
 * Returns null, meaning "promise nothing", when the courier days are unknown (Shiprocket left
 * estimated_delivery_days out), not finite or negative. Part of a day counts as a whole day.
 */
export function deliveryWindow(now: Date, etdDays: number | null): DeliveryWindow | null {
  if (etdDays === null || !Number.isFinite(etdDays) || etdDays < 0) return null;
  const transit = Math.ceil(etdDays);
  const today = istToday(now);
  const arrive = (shopDays: number, extraDays: number) =>
    addDays(parseIsoDate(addShopDays(today, shopDays)), transit + extraDays).toISOString().slice(0, 10);
  return { earliest: arrive(1, 0), latest: arrive(2, PROMISE_SLACK_DAYS) };
}
