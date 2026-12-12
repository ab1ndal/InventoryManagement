import React from "react";
import {
  CalendarCheck,
  MapPin,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Shirt,
  Truck,
  Users,
  HeartHandshake,
} from "lucide-react";
import { useTrustStats } from "../hooks/useTrustStats";

const count = (n) => `${n.toLocaleString("en-IN")}+`;

// Label and sub for each mode get_trust_stats returns. The year is the Indian financial year,
// 1 April to 31 March; "projected" is this year's orders so far scaled to the full year.
const ORDERS_COPY = {
  projected: (n) => [`${count(n)} orders`, "on track this year"],
  last_year: (n) => [`${count(n)} orders`, "fulfilled last year"],
  past_year: (n) => [`${count(n)} orders`, "fulfilled in the past year"],
};
const CUSTOMERS_COPY = {
  this_year: (n) => [`${count(n)} customers`, "served this year"],
  last_year: (n) => [`${count(n)} customers`, "served last year"],
  past_year: (n) => [`${count(n)} customers`, "served in the past year"],
};

// All trust copy lives here. Promises must match the live policy in
// pages/policies/policyContent.js: change-of-mind returns are for unused pieces within
// 7 days, damaged or wrong items reported within 48 hours get a pickup at our cost and
// a refund, dispatch is within 2 working days, exchanges are in store within 7 days.
export function trustBadges(stats) {
  const [ordersLabel, ordersSub] = (ORDERS_COPY[stats.orders_mode] ?? ORDERS_COPY.past_year)(stats.orders);
  const [customersLabel, customersSub] = (CUSTOMERS_COPY[stats.customers_mode] ?? CUSTOMERS_COPY.past_year)(stats.customers);
  return {
    since: { icon: CalendarCheck, label: `Since ${stats.since_year}`, sub: "Family-run shop" },
    orders: { icon: PackageCheck, label: ordersLabel, sub: ordersSub, value: count(stats.orders), noun: "orders" },
    customers: { icon: Users, label: customersLabel, sub: customersSub, value: count(stats.customers), noun: "customers" },
    designs: { icon: Shirt, label: `${count(stats.designs)} designs`, sub: "in stock now", value: count(stats.designs), noun: "designs" },
    store: { icon: MapPin, label: "Real store", sub: "Sihani Gate, Ghaziabad" },
    secure: { icon: ShieldCheck, label: "Secure payments", sub: "via Cashfree" },
    returns: { icon: RotateCcw, label: "7-day returns", sub: "on unused pieces" },
    damaged: { icon: HeartHandshake, label: "Wrong or damaged?", sub: "Free pickup, full refund" },
    ships: { icon: Truck, label: "Ships in 2 working days", sub: "across India" },
    exchange: { icon: RefreshCw, label: "Easy exchange", sub: "in store within 7 days" },
  };
}

// One-line form of the orders count for the announcement bar and the product page chips.
const ORDERS_SHORT = {
  projected: "this year",
  last_year: "last year",
  past_year: "in 12 months",
};

export function trustHighlights(stats) {
  const when = ORDERS_SHORT[stats.orders_mode] ?? ORDERS_SHORT.past_year;
  return [
    { id: "since", icon: CalendarCheck, label: `Since ${stats.since_year}` },
    { id: "orders", icon: PackageCheck, label: `${count(stats.orders)} orders ${when}` },
    { id: "returns", icon: RotateCcw, label: "7-day returns" },
  ];
}

// No pill boxes or letter spacing below sm: the three facts must fit a 360px phone in one line.
const HIGHLIGHT_STYLES = {
  // Dark announcement bar in the header.
  bar: {
    list: "flex items-center gap-3 sm:gap-4 lg:gap-5 tracking-normal sm:tracking-wider",
    item: "flex items-center gap-1.5 whitespace-nowrap",
  },
  // Single row above the product name.
  chips: {
    list: "flex h-5 flex-nowrap items-center gap-3 sm:gap-4 font-sans text-[11px] lg:text-xs font-medium text-storefront-charcoal",
    item: "flex items-center gap-1.5 whitespace-nowrap",
  },
};

// Three short facts that fit one line: the announcement bar and above the product name.
export function TrustHighlights({ variant, className = "" }) {
  const items = trustHighlights(useTrustStats());
  const style = HIGHLIGHT_STYLES[variant];
  return (
    <ul aria-label="Shop facts" className={`${style.list} ${className}`}>
      {items.map(({ id, icon: Icon, label }) => (
        <li key={id} className={style.item}>
          <Icon size={13} strokeWidth={2} className="flex-shrink-0 text-storefront-gold" aria-hidden="true" />
          {label}
        </li>
      ))}
    </ul>
  );
}

// The counts lead the band as one compact row, so on phones they show at the first screen's
// bottom edge, right under the hero (HeroSlider sizes itself to leave room for this row).
const HOME_COUNTS = ["orders", "customers", "designs"];
const HOME_PROOF = ["since", "store", "secure"];
const HOME_PROMISE = ["returns", "damaged", "ships", "exchange"];
export const COMPACT_SETS = {
  product: ["returns", "secure", "since", "orders"],
  checkout: ["secure", "returns", "store"],
};

// lg:pr-24 keeps the last column clear of the fixed WhatsApp button (right-6, 56px wide) until
// 2xl, where the centred 80rem column ends well left of it.
const BAND_GUTTER = "px-4 sm:px-6 lg:pl-8 lg:pr-24 2xl:pr-8";

function HomeBand({ badges }) {
  return (
    <section aria-labelledby="trust-band-heading" className="border-t-2 border-storefront-gold bg-storefront-charcoal text-storefront-cream">
      <h2 id="trust-band-heading" className="sr-only">
        About Bindal's Creation
      </h2>
      <div className={`border-b border-white/15 ${BAND_GUTTER}`}>
        <ul data-trust-stats aria-label="Our shop in numbers" className="mx-auto grid max-w-7xl grid-cols-3 divide-x divide-white/15 py-3 sm:py-4">
          {HOME_COUNTS.map((id) => {
            const { value, noun, sub } = badges[id];
            // Phones: the number alone on top, so "450+ customers" never breaks mid-label.
            // The sub always shows: "on track" is what makes a projected count true.
            return (
              <li key={id} className="px-2 text-center">
                <span className="block font-display text-xl font-semibold leading-tight tabular-nums sm:text-2xl">
                  {value}
                  <span className="hidden sm:inline"> {noun}</span>
                </span>
                <span className="mt-0.5 block font-sans text-xs leading-snug text-storefront-cream/80 sm:text-sm">
                  <span className="sm:hidden">{noun} </span>
                  {sub}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <div className={`py-9 sm:py-12 ${BAND_GUTTER}`}>
        <div className="mx-auto max-w-7xl">
          <ul aria-label="About our shop" className="grid grid-cols-3 gap-x-3 sm:gap-x-4 lg:gap-x-6">
            {HOME_PROOF.map((id) => {
              const { icon: Icon, label, sub } = badges[id];
              return (
                <li key={id} className="flex flex-col gap-2.5">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-storefront-gold">
                    <Icon size={22} strokeWidth={1.75} className="text-white" aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block font-display text-base font-semibold leading-tight sm:text-xl lg:text-2xl">{label}</span>
                    <span className="mt-1 block font-sans text-sm leading-snug text-storefront-cream/75">{sub}</span>
                  </span>
                </li>
              );
            })}
          </ul>

          <div className="mt-9 border-t border-white/15 pt-8">
            <h3 className="font-display text-xl font-semibold text-storefront-cream sm:text-2xl">Our promise</h3>
            <ul aria-label="Our promise" className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
              {HOME_PROMISE.map((id) => {
                const { icon: Icon, label, sub } = badges[id];
                return (
                  <li key={id} className="flex flex-col gap-2 border border-white/15 bg-white/5 p-3.5 sm:flex-row sm:items-center sm:gap-3 sm:p-4">
                    <Icon size={22} strokeWidth={1.75} className="flex-shrink-0 text-storefront-cream" aria-hidden="true" />
                    <span>
                      <span className="block font-sans text-sm font-semibold leading-tight sm:text-base">{label}</span>
                      <span className="mt-0.5 block font-sans text-xs leading-snug text-storefront-cream/75 sm:text-sm">{sub}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

function CompactBadges({ ids, badges, className }) {
  const cols = ids.length === 3 ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4";
  return (
    <ul aria-label="Why shop with us" className={`grid gap-2 ${cols} ${className}`}>
      {ids.map((id) => {
        const { icon: Icon, label, sub } = badges[id];
        return (
          <li
            key={id}
            className="flex flex-col items-center gap-1.5 border border-storefront-gold/30 bg-storefront-gold/5 px-2 py-3 text-center"
          >
            <Icon size={20} strokeWidth={1.75} className="text-storefront-gold" aria-hidden="true" />
            <span className="block font-sans text-sm font-semibold leading-tight text-storefront-charcoal">{label}</span>
            <span className="block font-sans text-xs leading-snug text-storefront-warm">{sub}</span>
          </li>
        );
      })}
    </ul>
  );
}

// variant "home": full section under the hero. "product" / "checkout": compact set by the buy button.
export default function TrustBadges({ variant, className = "" }) {
  const badges = trustBadges(useTrustStats());
  if (variant === "home") return <HomeBand badges={badges} />;
  return <CompactBadges ids={COMPACT_SETS[variant]} badges={badges} className={className} />;
}
