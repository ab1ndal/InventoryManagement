const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The server sends India calendar dates as "YYYY-MM-DD". Read them as plain
// calendar days in UTC: new Date("2026-12-11") read with local getters is the
// day before for a shopper (or the owner) in a US time zone.
function parseDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const d = new Date(Date.UTC(year, month, day));
  // Rejects 2026-02-30 and the like, which Date.UTC rolls into the next month.
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month || d.getUTCDate() !== day) return null;
  return { weekday: WEEKDAYS[d.getUTCDay()], day, month: MONTHS[month], key: iso };
}

const dayText = (p) => `${p.weekday} ${p.day}`;

// "Sun 13 Dec", or null when the date is missing or malformed.
export function formatDeliveryDate(iso) {
  const p = parseDay(iso);
  return p ? `${dayText(p)} ${p.month}` : null;
}

// "Fri 11 – Sun 13 Dec", "Thu 31 Dec – Sat 2 Jan" or "Fri 11 Dec"; null when
// there is no usable window, so the caller shows nothing.
export function formatDeliveryWindow(window) {
  const from = parseDay(window?.earliest);
  const to = parseDay(window?.latest);
  if (!from || !to) return null;
  if (from.key === to.key) return formatDeliveryDate(window.earliest);
  if (from.month === to.month) return `${dayText(from)} – ${dayText(to)} ${to.month}`;
  return `${dayText(from)} ${from.month} – ${dayText(to)} ${to.month}`;
}
