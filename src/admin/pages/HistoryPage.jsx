import React, { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { formatDateTimeIST } from "../../utility/dateFormat";
import { toast } from "sonner";
import { useTableFilters } from "../hooks/useTableFilters";
import {
  FilterBar,
  FilterSelect,
  FilterText,
  countActiveFilters,
  filterControlClass,
} from "../components/filters/FilterControls";

const PAGE_SIZE = 50;

const ACTIONS = ["create", "update", "delete"];
const ENTITY_TYPES = [
  "product", "variant", "stock", "mockup", "bill", "customer",
  "supplier", "supplier_bill", "discount", "category", "user", "salesperson",
];

// Module-level so the reference stays stable for useTableFilters' reset.
const INITIAL_FILTERS = { actor: "", action: "", entityType: "", dateFrom: "", dateTo: "", search: "" };

const actionBadge = {
  create: "bg-green-100 text-green-700",
  update: "bg-blue-100 text-blue-700",
  delete: "bg-red-100 text-red-700",
};

export default function HistoryPage() {
  const [rows, setRows] = useState([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState([]);

  // The query reads the debounced copy so typing in search fetches once, after a pause.
  const { filters, setFilter, debouncedFilters, resetFilters } = useTableFilters(INITIAL_FILTERS);
  const { actor, action, entityType, dateFrom, dateTo, search } = debouncedFilters;

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id, email")
        .order("email");
      setUsers(data || []);
    })();
  }, []);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;

    let query = supabase
      .from("activity_log")
      .select(
        "id, created_at, actor_id, action, entity_type, entity_id, summary, profiles(email)",
        { count: "exact" }
      )
      .order("created_at", { ascending: false })
      .range(from, to);

    if (actor) query = query.eq("actor_id", actor);
    if (action) query = query.eq("action", action);
    if (entityType) query = query.eq("entity_type", entityType);
    if (dateFrom) query = query.gte("created_at", `${dateFrom}T00:00:00+05:30`);
    if (dateTo) query = query.lte("created_at", `${dateTo}T23:59:59+05:30`);
    if (search.trim()) query = query.ilike("summary", `%${search.trim()}%`);

    const { data, error, count: total } = await query;
    if (error) {
      toast.error("Failed to load history");
      setRows([]);
      setCount(0);
    } else {
      setRows(data || []);
      setCount(total || 0);
    }
    setLoading(false);
  }, [page, actor, action, entityType, dateFrom, dateTo, search]);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  // Any filter change resets to first page.
  useEffect(() => {
    setPage(0);
  }, [actor, action, entityType, dateFrom, dateTo, search]);

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const activeCount = countActiveFilters(filters, INITIAL_FILTERS);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">History Log</h1>

      <FilterBar activeCount={activeCount} onClear={resetFilters}>
        <FilterSelect label="User" className="w-fit" value={filters.actor} onChange={(v) => setFilter("actor", v)}>
          <option value="">All users</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>{u.email}</option>
          ))}
        </FilterSelect>
        <FilterSelect label="Action" className="w-fit" value={filters.action} onChange={(v) => setFilter("action", v)}>
          <option value="">All actions</option>
          {ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
        </FilterSelect>
        <FilterSelect label="Type" className="w-fit" value={filters.entityType} onChange={(v) => setFilter("entityType", v)}>
          <option value="">All types</option>
          {ENTITY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </FilterSelect>
        <label className="flex items-center gap-1 text-sm text-gray-600">
          From
          <input
            type="date"
            className={`${filterControlClass} w-fit`}
            value={filters.dateFrom}
            onChange={(e) => setFilter("dateFrom", e.target.value)}
          />
        </label>
        <label className="flex items-center gap-1 text-sm text-gray-600">
          To
          <input
            type="date"
            className={`${filterControlClass} w-fit`}
            value={filters.dateTo}
            onChange={(e) => setFilter("dateTo", e.target.value)}
          />
        </label>
        <FilterText
          label="Search summary"
          placeholder="Search summary…"
          className="flex-1 min-w-[180px]"
          value={filters.search}
          onChange={(v) => setFilter("search", v)}
        />
      </FilterBar>

      <div className="bg-white rounded shadow overflow-x-auto">
        <table className="phone-cards min-w-full text-sm">
          <thead className="bg-gray-100 text-gray-600">
            <tr>
              <th className="text-left px-3 py-2 whitespace-nowrap">Time (IST)</th>
              <th className="text-left px-3 py-2 whitespace-nowrap">User</th>
              <th className="text-left px-3 py-2">Action</th>
              <th className="text-left px-3 py-2">Type</th>
              <th className="text-left px-3 py-2">Summary</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">Loading…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">No entries</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="border-t">
                  <td data-label="Time (IST)" className="px-3 py-2 whitespace-nowrap">{formatDateTimeIST(r.created_at)}</td>
                  <td data-label="User" className="px-3 py-2 whitespace-nowrap">{r.profiles?.email || "—"}</td>
                  <td data-label="Action" className="px-3 py-2">
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${actionBadge[r.action] || "bg-gray-100 text-gray-700"}`}>
                      {r.action}
                    </span>
                  </td>
                  <td data-label="Type" className="px-3 py-2 whitespace-nowrap">{r.entity_type}</td>
                  <td className="px-3 py-2">{r.summary}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm text-gray-600">
        <span>{count} entries</span>
        <div className="flex items-center gap-2">
          <button
            className="px-3 py-1 border rounded disabled:opacity-40"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >Prev</button>
          <span>Page {page + 1} / {totalPages}</span>
          <button
            className="px-3 py-1 border rounded disabled:opacity-40"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >Next</button>
        </div>
      </div>
    </div>
  );
}
