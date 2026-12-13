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

// The last live counts, kept in the browser so a returning visitor sees them at once instead of
// the fallback changing to the live numbers a moment after the page paints.
const STORE_KEY = "bc_trust_stats_v1";
const STORE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function readStored() {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const { at, stats } = JSON.parse(raw);
    if (!(Date.now() - at < STORE_MAX_AGE_MS)) return null;
    return { ...mergeTrustStats(stats), ready: true };
  } catch (error) {
    // Storage blocked (private mode) or a malformed entry: the page waits for the RPC instead.
    return null;
  }
}

function writeStored(stats) {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify({ at: Date.now(), stats }));
  } catch (error) {
    // Storage full or blocked: only the next visit's first paint is affected.
  }
}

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
        const stats = mergeTrustStats(data);
        writeStored(stats);
        return { ...stats, ready: true };
      })
      .catch((error) => {
        console.warn("get_trust_stats failed; showing fallback counts", { error });
        return { ...TRUST_FALLBACK, ready: true };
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

// `ready` is false only on a first visit before the RPC answers: badges keep their space but hide
// the numbers, so a fallback figure never flashes and then changes.
export function useTrustStats() {
  const [stats, setStats] = useState(() => cached ?? readStored() ?? { ...TRUST_FALLBACK, ready: false });
  useEffect(() => {
    let active = true;
    loadTrustStats().then((s) => active && setStats(s));
    return () => {
      active = false;
    };
  }, []);
  return stats;
}
