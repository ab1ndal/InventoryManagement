/**
 * Weekly GA4 funnel digest for the storefront, written as Markdown.
 *
 * Compares the last 7 complete days (India time) with the 7 days before:
 * sessions by device and by source/medium, the shopping funnel by device,
 * top viewed and added-to-cart items, and landing pages. Read-only.
 *
 * Run:
 *   node scripts/ga4-digest.mjs                  # writes ~/dev/BindalsCreation/audits/digests/<today>.md
 *   node scripts/ga4-digest.mjs --out /path/x.md # write elsewhere
 *   node scripts/ga4-digest.mjs --end 2026-12-05 # last day of the "this week" window
 *
 * Auth: `gcloud` must be signed in as someone allowed to impersonate the
 * search-console-reader service account (a Viewer on the GA4 property).
 *
 * The report holds real traffic figures, so its default home is OUTSIDE this
 * public repo. Never point --out inside the repo or commit its output.
 *
 * Every query keeps country = India and drops city = Los Angeles (the owner's
 * own visits). view_item events exist only from 2026-12-06; earlier weeks show 0.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PROPERTY = "properties/562448623";
const SERVICE_ACCOUNT = "search-console-reader@bindalscreation.iam.gserviceaccount.com";
const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const TIME_ZONE = "Asia/Kolkata";
const OWNER_CITY = "Los Angeles";

const FUNNEL = [
  "view_item_list",
  "view_item",
  "add_to_cart",
  "begin_checkout",
  "add_shipping_info",
  "add_payment_info",
  "purchase",
];
const TOP_N = 15;

// ---------- args and dates ----------

function parseArgs(argv) {
  const args = { out: null, end: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--out" || flag === "--end") {
      const value = argv[++i];
      if (!value) throw new Error(`${flag} needs a value`);
      args[flag.slice(2)] = value;
    } else {
      throw new Error(`Unknown argument: ${flag}. Usage: node scripts/ga4-digest.mjs [--out file.md] [--end YYYY-MM-DD]`);
    }
  }
  if (args.end && !/^\d{4}-\d{2}-\d{2}$/.test(args.end)) throw new Error(`--end must be YYYY-MM-DD, got ${args.end}`);
  return args;
}

function todayInIndia() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function windows(end) {
  return {
    current: { name: "current", startDate: addDays(end, -6), endDate: end },
    previous: { name: "previous", startDate: addDays(end, -13), endDate: addDays(end, -7) },
  };
}

// ---------- GA4 API ----------

function accessToken() {
  return execFileSync(
    "gcloud",
    ["auth", "print-access-token", `--impersonate-service-account=${SERVICE_ACCOUNT}`, `--scopes=${SCOPE}`],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  ).trim();
}

const audienceFilter = [
  { filter: { fieldName: "country", stringFilter: { matchType: "EXACT", value: "India" } } },
  { notExpression: { filter: { fieldName: "city", stringFilter: { matchType: "EXACT", value: OWNER_CITY } } } },
];

function withAudience(extra = []) {
  return { andGroup: { expressions: [...audienceFilter, ...extra] } };
}

async function runReport(token, label, body) {
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/${PROPERTY}:runReport`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`GA4 runReport "${label}" failed: HTTP ${res.status} ${text.slice(0, 500)}`);
  const json = JSON.parse(text);
  const dims = (json.dimensionHeaders || []).map((h) => h.name);
  const mets = (json.metricHeaders || []).map((h) => h.name);
  return (json.rows || []).map((row) => {
    const out = {};
    dims.forEach((d, i) => { out[d] = row.dimensionValues[i].value; });
    mets.forEach((m, i) => { out[m] = Number(row.metricValues[i].value); });
    return out;
  });
}

// Each report runs over both weeks at once; GA4 adds a `dateRange` dimension
// carrying the range name ("current" / "previous").
function report(token, label, win, { dimensions, metrics, extraFilter, orderBy }) {
  return runReport(token, label, {
    dateRanges: [win.current, win.previous],
    dimensions: dimensions.map((name) => ({ name })),
    metrics: metrics.map((name) => ({ name })),
    dimensionFilter: withAudience(extraFilter ? [extraFilter] : []),
    ...(orderBy ? { orderBys: [{ metric: { metricName: orderBy }, desc: true }] } : {}),
    limit: 1000,
  });
}

// ---------- shaping (pure) ----------

// rows → Map(key → { current: {metric: n}, previous: {metric: n} })
function pivot(rows, keyOf, metrics) {
  const map = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!map.has(key)) {
      map.set(key, {
        current: Object.fromEntries(metrics.map((m) => [m, 0])),
        previous: Object.fromEntries(metrics.map((m) => [m, 0])),
      });
    }
    const slot = map.get(key)[row.dateRange];
    for (const m of metrics) slot[m] += row[m];
  }
  return map;
}

function sortedByCurrent(map, metric, limit = Infinity) {
  return [...map.entries()]
    .sort((a, b) => b[1].current[metric] - a[1].current[metric] || b[1].previous[metric] - a[1].previous[metric])
    .slice(0, limit);
}

const fmtInt = (n) => Math.round(n).toLocaleString("en-IN");
const fmtPct = (n) => `${(n * 100).toFixed(1)}%`;
const fmtSecs = (n) => `${Math.round(n)}s`;

function change(cur, prev) {
  if (prev === 0) return cur === 0 ? "–" : "new";
  const pct = ((cur - prev) / prev) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(0)}%`;
}

function table(headers, rows) {
  if (rows.length === 0) return "_No data._\n";
  const esc = (v) => String(v).replace(/\|/g, "\\|");
  return [
    `| ${headers.map(esc).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`),
    "",
  ].join("\n");
}

function sessionsTable(map, label) {
  const rows = sortedByCurrent(map, "sessions", TOP_N).map(([key, v]) => [
    key,
    fmtInt(v.current.sessions),
    fmtInt(v.previous.sessions),
    change(v.current.sessions, v.previous.sessions),
    fmtInt(v.current.engagedSessions),
    fmtInt(v.previous.engagedSessions),
    change(v.current.engagedSessions, v.previous.engagedSessions),
  ]);
  return table([label, "Sessions", "Prev", "Δ", "Engaged", "Prev", "Δ"], rows);
}

function totals(map) {
  const t = { current: {}, previous: {} };
  for (const v of map.values()) {
    for (const week of ["current", "previous"]) {
      for (const [m, n] of Object.entries(v[week])) t[week][m] = (t[week][m] || 0) + n;
    }
  }
  return t;
}

function funnelSection(funnelRows) {
  const metrics = ["totalUsers", "eventCount"];
  const byDeviceStep = pivot(funnelRows, (r) => `${r.deviceCategory}|${r.eventName}`, metrics);
  const byStep = pivot(funnelRows, (r) => r.eventName, metrics);
  const devices = [...new Set(funnelRows.map((r) => r.deviceCategory))].sort();
  const empty = { current: { totalUsers: 0, eventCount: 0 }, previous: { totalUsers: 0, eventCount: 0 } };
  const get = (map, key) => map.get(key) || empty;

  const parts = [];
  for (const device of devices) {
    const rows = FUNNEL.map((step) => {
      const v = get(byDeviceStep, `${device}|${step}`);
      return [
        step,
        fmtInt(v.current.totalUsers),
        fmtInt(v.previous.totalUsers),
        change(v.current.totalUsers, v.previous.totalUsers),
        fmtInt(v.current.eventCount),
        fmtInt(v.previous.eventCount),
      ];
    });
    parts.push(`### ${device}\n\n${table(["Step", "Users", "Prev", "Δ", "Events", "Prev"], rows)}`);
  }

  // Users per step summed over devices: a user on two devices counts twice,
  // which is fine for spotting week-on-week moves.
  const lines = FUNNEL.map((step, i) => {
    const v = get(byStep, step);
    const cur = v.current.totalUsers;
    const prev = v.previous.totalUsers;
    let line = `- **${step}**: ${fmtInt(cur)} users (prev ${fmtInt(prev)}, ${change(cur, prev)})`;
    if (i > 0) {
      const before = get(byStep, FUNNEL[i - 1]);
      const rate = (num, den) => (den > 0 ? fmtPct(num / den) : "n/a");
      line += `; from ${FUNNEL[i - 1]}: ${rate(cur, before.current.totalUsers)} (prev ${rate(prev, before.previous.totalUsers)})`;
    }
    return line;
  });
  return { byDevice: parts.join("\n"), whatChanged: lines.join("\n") };
}

function itemsTable(map, metric) {
  const rows = sortedByCurrent(map, metric, TOP_N)
    .filter(([, v]) => v.current[metric] > 0 || v.previous[metric] > 0)
    .map(([name, v]) => [name, fmtInt(v.current[metric]), fmtInt(v.previous[metric]), change(v.current[metric], v.previous[metric])]);
  return table(["Item", "This week", "Prev", "Δ"], rows);
}

function landingTable(map) {
  const rows = sortedByCurrent(map, "sessions", TOP_N).map(([page, v]) => {
    const c = v.current;
    const p = v.previous;
    const rate = (w) => (w.sessions > 0 ? fmtPct(w.engagedSessions / w.sessions) : "n/a");
    const avg = (w) => (w.sessions > 0 ? fmtSecs(w.userEngagementDuration / w.sessions) : "n/a");
    return [page, fmtInt(c.sessions), fmtInt(p.sessions), rate(c), rate(p), avg(c), avg(p)];
  });
  return table(["Landing page", "Sessions", "Prev", "Engaged", "Prev", "Avg engaged time / session", "Prev"], rows);
}

function buildMarkdown({ win, generatedOn, device, source, funnelRows, items, landing }) {
  const t = totals(device);
  const funnel = funnelSection(funnelRows);
  return `# Storefront GA4 digest, ${win.current.startDate} to ${win.current.endDate}

Generated ${generatedOn}. This week = ${win.current.startDate} to ${win.current.endDate}; previous = ${win.previous.startDate} to ${win.previous.endDate} (India dates).
Filters: country = India, city ≠ ${OWNER_CITY}. view_item data starts 2026-12-06, so earlier weeks read 0 for it.

## Headline

- Sessions: ${fmtInt(t.current.sessions || 0)} (prev ${fmtInt(t.previous.sessions || 0)}, ${change(t.current.sessions || 0, t.previous.sessions || 0)})
- Engaged sessions: ${fmtInt(t.current.engagedSessions || 0)} (prev ${fmtInt(t.previous.engagedSessions || 0)}, ${change(t.current.engagedSessions || 0, t.previous.engagedSessions || 0)})

## What changed in the funnel

${funnel.whatChanged}

## Sessions by device

${sessionsTable(device, "Device")}
## Sessions by source / medium (top ${TOP_N})

${sessionsTable(source, "Source / medium")}
## Funnel by device

${funnel.byDevice}
## Top viewed items (view_item)

${itemsTable(items, "itemsViewed")}
## Top items added to cart

${itemsTable(items, "itemsAddedToCart")}
## Landing pages (top ${TOP_N})

${landingTable(landing)}`;
}

// ---------- main ----------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const today = todayInIndia();
  const end = args.end || addDays(today, -1);
  const win = windows(end);
  const out = path.resolve(args.out || path.join(os.homedir(), "dev/BindalsCreation/audits/digests", `${today}.md`));

  const token = accessToken();
  const sessionMetrics = ["sessions", "engagedSessions"];
  const funnelFilter = { filter: { fieldName: "eventName", inListFilter: { values: FUNNEL } } };

  const [deviceRows, sourceRows, funnelRows, itemRows, landingRows] = await Promise.all([
    report(token, "sessions by device", win, { dimensions: ["deviceCategory"], metrics: sessionMetrics }),
    report(token, "sessions by source", win, { dimensions: ["sessionSourceMedium"], metrics: sessionMetrics, orderBy: "sessions" }),
    report(token, "funnel", win, { dimensions: ["deviceCategory", "eventName"], metrics: ["totalUsers", "eventCount"], extraFilter: funnelFilter }),
    report(token, "items", win, { dimensions: ["itemName"], metrics: ["itemsViewed", "itemsAddedToCart"], orderBy: "itemsViewed" }),
    report(token, "landing pages", win, {
      dimensions: ["landingPage"],
      metrics: ["sessions", "engagedSessions", "userEngagementDuration"],
      orderBy: "sessions",
    }),
  ]);

  const markdown = buildMarkdown({
    win,
    generatedOn: today,
    device: pivot(deviceRows, (r) => r.deviceCategory, sessionMetrics),
    source: pivot(sourceRows, (r) => r.sessionSourceMedium, sessionMetrics),
    funnelRows,
    items: pivot(itemRows, (r) => r.itemName, ["itemsViewed", "itemsAddedToCart"]),
    landing: pivot(landingRows, (r) => r.landingPage, ["sessions", "engagedSessions", "userEngagementDuration"]),
  });

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, markdown);
  console.log(`GA4 digest for ${win.current.startDate}..${win.current.endDate} written to ${out}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
