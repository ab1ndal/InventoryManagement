import { useEffect, useState } from "react";
import { supabase } from "lib/supabaseClient";

// Shown before get_trust_stats answers and whenever it fails, so a badge never reads 0.
export const TRUST_FALLBACK = {
  orders: 500,
  orders_mode: "past_year",
  customers: 450,
  customers_mode: "past_year",
  designs: 3500,
  since_year: 2017,
};

let cached = null;
let pending = null;

// Modes get_trust_stats returns for each count (schema/migration_trust_stats.sql).
const MODES = {
  orders: ["projected", "last_year", "past_year"],
  customers: ["this_year", "last_year", "past_year"],
};

const positive = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

// Each count from the RPC, or the fallback where it is missing or not positive. A count keeps
// its own mode, or takes the fallback's with the fallback number, so a label never pairs a
// fallback number with a mode it is not true for. An unknown mode reads as "past_year".
export function mergeTrustStats(data) {
  const stats = { ...TRUST_FALLBACK };
  for (const key of ["orders", "customers"]) {
    const value = positive(data?.[key]);
    if (value === null) continue;
    const mode = data[`${key}_mode`];
    stats[key] = value;
    stats[`${key}_mode`] = MODES[key].includes(mode) ? mode : "past_year";
  }
  for (const key of ["designs", "since_year"]) {
    stats[key] = positive(data?.[key]) ?? TRUST_FALLBACK[key];
  }
  return stats;
}

// One RPC call per page load, shared by every badge on every page.
function loadTrustStats() {
  if (!pending) {
    pending = supabase
      .rpc("get_trust_stats")
      .then(({ data, error }) => {
        if (error) throw error;
        return mergeTrustStats(data);
      })
      .catch((error) => {
        console.warn("get_trust_stats failed; showing fallback counts", { error });
        return TRUST_FALLBACK;
      })
      .then((stats) => {
        cached = stats;
        return stats;
      });
  }
  return pending;
}

export function resetTrustStatsCache() {
  cached = null;
  pending = null;
}

export function useTrustStats() {
  const [stats, setStats] = useState(cached ?? TRUST_FALLBACK);
  useEffect(() => {
    let active = true;
    loadTrustStats().then((s) => active && setStats(s));
    return () => {
      active = false;
    };
  }, []);
  return stats;
}
