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
  projected: (n) => [`On track for ${count(n)} orders`, "this year"],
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
    orders: { icon: PackageCheck, label: ordersLabel, sub: ordersSub },
    customers: { icon: Users, label: customersLabel, sub: customersSub },
    designs: { icon: Shirt, label: `${count(stats.designs)} designs`, sub: "in stock now" },
    store: { icon: MapPin, label: "Real store", sub: "Sihani Gate, Ghaziabad" },
    secure: { icon: ShieldCheck, label: "Secure payments", sub: "via Cashfree" },
    returns: { icon: RotateCcw, label: "7-day returns", sub: "on unused pieces" },
    damaged: { icon: HeartHandshake, label: "Wrong or damaged?", sub: "Free pickup, full refund" },
    ships: { icon: Truck, label: "Ships in 2 working days", sub: "across India" },
    exchange: { icon: RefreshCw, label: "Easy exchange", sub: "in store within 7 days" },
  };
}

const HOME_PROOF = ["since", "orders", "customers", "designs", "store", "secure"];
const HOME_PROMISE = ["returns", "damaged", "ships", "exchange"];
export const COMPACT_SETS = {
  product: ["returns", "secure", "since", "orders"],
  checkout: ["secure", "returns", "store"],
};

function HomeBand({ badges }) {
  return (
    <section aria-labelledby="trust-band-heading" className="border-t-2 border-storefront-gold bg-storefront-charcoal px-4 py-9 text-storefront-cream sm:px-6 sm:py-12 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <h2 id="trust-band-heading" className="sr-only">
          About Bindal's Creation
        </h2>
        <ul aria-label="About our shop" className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-6 lg:gap-x-6">
          {HOME_PROOF.map((id) => {
            const { icon: Icon, label, sub } = badges[id];
            return (
              <li key={id} className="flex flex-col gap-2.5">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-storefront-gold">
                  <Icon size={22} strokeWidth={1.75} className="text-white" aria-hidden="true" />
                </span>
                <span>
                  <span className="block font-display text-xl font-semibold leading-tight sm:text-2xl lg:text-xl xl:text-[1.375rem]">{label}</span>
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
