import { useEffect, useState } from "react";
import { supabase } from "lib/supabaseClient";

// Shown before get_trust_stats answers and whenever it fails, so a badge never reads 0.
export const TRUST_FALLBACK = { orders: 500, customers: 450, designs: 850, since_year: 2017 };

let cached = null;
let pending = null;

// Each count from the RPC, or the fallback where it is missing or not positive.
export function mergeTrustStats(data) {
  return Object.fromEntries(
    Object.entries(TRUST_FALLBACK).map(([key, fallback]) => {
      const value = Number(data?.[key]);
      return [key, Number.isFinite(value) && value > 0 ? value : fallback];
    })
  );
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
