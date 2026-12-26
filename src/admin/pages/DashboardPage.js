// src/admin/pages/DashboardPage.js
import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { toast } from "sonner";
import { formatDate } from "../../utility/dateFormat";
import {
  buildFyList,
  getFinancialYearStart,
  monthRangeWithinFy,
  priorYearRange,
} from "../../utility/dashboardData";
import DashboardFilters from "../components/dashboard/DashboardFilters";
import KpiCards from "../components/dashboard/KpiCards";
import RevenueChart from "../components/dashboard/RevenueChart";
import CategoryBreakdown from "../components/dashboard/CategoryBreakdown";
import DiscountTable from "../components/dashboard/DiscountTable";
import HistoricalTrends from "../components/dashboard/HistoricalTrends";
import FiguresDidNotLoad from "../components/FiguresDidNotLoad";
import { onlyLiveSales } from "../lib/billStatus";

const EMPTY = { bills: [], items: [] };

const iso = (d) => {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// One call per period: schema/migration_dashboard_period.sql returns live-sale bills and their
// items with cost_price, filtered as onlyLiveSales does.
export async function fetchPeriod({ start, end }) {
  const { data, error } = await supabase.rpc("dashboard_period", { p_start: iso(start), p_end: iso(end) });
  if (error) throw error;
  return data;
}

export default function DashboardPage() {
  const [fyList, setFyList] = useState([]);
  const [filter, setFilter] = useState(null); // { startYear, fromIdx, toIdx }
  const [current, setCurrent] = useState(EMPTY);
  const [prior, setPrior] = useState(EMPTY);
  const [showComparison, setShowComparison] = useState(false);
  const [latestBillDate, setLatestBillDate] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  // Build FY tabs from earliest/latest live bill (once).
  useEffect(() => {
    (async () => {
      try {
        const [minRes, maxRes] = await Promise.all([
          onlyLiveSales(supabase.from("bills").select("orderdate")).order("orderdate", { ascending: true }).limit(1),
          onlyLiveSales(supabase.from("bills").select("orderdate")).order("orderdate", { ascending: false }).limit(1),
        ]);
        if (minRes.error) throw minRes.error;
        if (maxRes.error) throw maxRes.error;
        setLatestBillDate(maxRes.data?.[0]?.orderdate ?? null);

        const minDate = minRes.data?.[0] ? new Date(minRes.data[0].orderdate) : new Date();
        const maxDate = maxRes.data?.[0] ? new Date(maxRes.data[0].orderdate) : new Date();
        const list = buildFyList(minDate, maxDate);
        setFyList(list);

        const currentFyStart = getFinancialYearStart(new Date());
        const defaultYear = list.some((f) => f.startYear === currentFyStart)
          ? currentFyStart
          : (list[0]?.startYear ?? currentFyStart);
        setFilter({ startYear: defaultYear, fromIdx: 0, toIdx: 11 });
      } catch (e) {
        console.error(e);
        toast.error("Failed to load dashboard setup");
        setLoadFailed(true);
        setLoading(false);
      }
    })();
  }, []);

  const ranges = useMemo(() => {
    if (!filter) return null;
    const cur = monthRangeWithinFy(filter.startYear, filter.fromIdx, filter.toIdx);
    return { cur, prior: priorYearRange(cur) };
  }, [filter]);

  // The current period loads on its own, so turning the comparison on keeps its figures on screen.
  useEffect(() => {
    if (!ranges) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadFailed(false);
      try {
        const cur = await fetchPeriod(ranges.cur);
        if (!cancelled) setCurrent(cur);
      } catch (e) {
        console.error(e);
        if (cancelled) return;
        toast.error("Failed to load dashboard data");
        setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [ranges]);

  // Prior FY, only while the comparison is on. Until it arrives the cards show no change.
  useEffect(() => {
    setPrior(EMPTY);
    if (!ranges || !showComparison) return;
    let cancelled = false;
    (async () => {
      try {
        const pri = await fetchPeriod(ranges.prior);
        if (!cancelled) setPrior(pri);
      } catch (e) {
        console.error(e);
        if (cancelled) return;
        toast.error("Failed to load dashboard data");
        setLoadFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [ranges, showComparison]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Sales Dashboard</h1>
          {latestBillDate && (
            // Bills are entered from paper slips 15-30 days late, so recent months read low.
            <p className="text-xs text-gray-500">Bills entered up to {formatDate(latestBillDate)}</p>
          )}
        </div>
        {filter && (
          <DashboardFilters
            fyList={fyList.filter((f) => f.startYear >= filter.startYear)}
            value={filter}
            onChange={setFilter}
            showComparison={showComparison}
            onToggleComparison={() => setShowComparison((v) => !v)}
          />
        )}
      </div>

      {/* The figures are hidden on failure, so a failed load cannot be read as a period with no sales. */}
      {loadFailed ? (
        <FiguresDidNotLoad />
      ) : (
        <>
          <KpiCards current={current} prior={prior} loading={loading} showComparison={showComparison} />

          <div className="grid grid-cols-[2fr_1fr] gap-4 phone:grid-cols-[minmax(0,1fr)]">
            <RevenueChart current={current} prior={prior} range={filter ?? { startYear: 0, fromIdx: 0, toIdx: 11 }} loading={loading} showComparison={showComparison} />
            <CategoryBreakdown current={current} loading={loading} />
          </div>

          <div className="grid grid-cols-2 gap-4 phone:grid-cols-[minmax(0,1fr)]">
            <DiscountTable current={current} loading={loading} />
          </div>
        </>
      )}

      <HistoricalTrends />
    </div>
  );
}
