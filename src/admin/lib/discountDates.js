import { todayIST } from "../../utility/dateFormat";

/**
 * Where today falls in a discount's dates, both days included, as on the website
 * (_promo_usable_online). The database returns "2026-12-25T00:00:00", so only the day is
 * compared: against a plain date the whole string sorts later, which hid offers on their first day.
 */
export function discountPeriod(d, today = todayIST()) {
  if (d.end_date && d.end_date.slice(0, 10) < today) return "expired";
  if (d.start_date && d.start_date.slice(0, 10) > today) return "not_started";
  return "running";
}
