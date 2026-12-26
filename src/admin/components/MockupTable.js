// src/admin/components/MockupTable.js
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import MockupRow from "./MockupRow";
import { Button } from "../../components/ui/button";
import { Loader2 } from "lucide-react";
import { logActivity } from "../../lib/activityLog";
import { useTableFilters } from "../hooks/useTableFilters";
import {
  FilterBar,
  FilterNumber,
  FilterSelect,
  FilterText,
  countActiveFilters,
} from "./filters/FilterControls";

const ROWS_PER_PAGE = 100;

// Flag filters: "" = All, "true" / "false" = Yes / No.
const INITIAL_FILTERS = {
  productid: "",
  category: "",
  fabric: "",
  size: "",
  color: "",
  redo: "",
  base_mockup: "",
  file_mockup: "",
  mockup: "",
  video: "",
  ig_post: "",
  ig_reel: "",
  whatsapp: "",
};

const FLAG_FILTERS = [
  ["redo", "Redo"],
  ["base_mockup", "Base Mockup"],
  ["file_mockup", "File Mockup"],
  ["mockup", "Mockup"],
  ["video", "Video"],
  ["ig_post", "IG Post"],
  ["ig_reel", "IG Reel"],
  ["whatsapp", "WhatsApp"],
];

export default function MockupTable({ canEdit }) {
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(0);
  const [inputPage, setInputPage] = useState("1");
  const [stats, setStats] = useState(null);

  // header rows are stacked sticky — measure actual heights so the rows
  // below don't overlap when content (and thus row height) changes
  const headerRowRef = useRef(null);
  const statsRowRef = useRef(null);
  const [stickyOffsets, setStickyOffsets] = useState({ statsTop: 0, filterTop: 0 });

  useLayoutEffect(() => {
    const measure = () => {
      const headerHeight = headerRowRef.current?.offsetHeight || 0;
      const statsHeight = statsRowRef.current?.offsetHeight || 0;
      setStickyOffsets({
        statsTop: headerHeight,
        filterTop: headerHeight + statsHeight,
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (headerRowRef.current) ro.observe(headerRowRef.current);
    if (statsRowRef.current) ro.observe(statsRowRef.current);
    return () => ro.disconnect();
  }, [stats, rows]);

  // Debounced so typing a product ID runs one row query + stats RPC after the pause,
  // not one per keystroke.
  const { filters, setFilter, debouncedFilters, resetFilters } =
    useTableFilters(INITIAL_FILTERS);

  // reset to first page when filters change
  useEffect(() => {
    setCurrentPage(0);
  }, [debouncedFilters]);

  const pageCount = useMemo(
    () => Math.max(1, Math.ceil(totalCount / ROWS_PER_PAGE)),
    [totalCount]
  );

  useEffect(() => {
    setInputPage(String(currentPage + 1));
  }, [currentPage]);

  useEffect(() => {
    // A filter change on a later page loads twice (old page, then page 0); drop the
    // stale answer so it cannot land after the fresh one.
    let stale = false;
    const run = async () => {
      setLoading(true);
      try {
        // start building query
        let baseQuery = supabase.from("mockups_view");

        // apply filters to row query
        const applyFilters = (q) => {
          if (debouncedFilters.productid)
            q = q.ilike("productid", `%${debouncedFilters.productid}%`);
          if (debouncedFilters.category)
            q = q.ilike("category", `%${debouncedFilters.category}%`);
          if (debouncedFilters.fabric) q = q.ilike("fabric", `%${debouncedFilters.fabric}%`);
          if (debouncedFilters.size) q = q.ilike("sizes", `%${debouncedFilters.size}%`);
          if (debouncedFilters.color) q = q.ilike("colors", `%${debouncedFilters.color}%`);

          [
            "redo",
            "base_mockup",
            "file_mockup",
            "mockup",
            "video",
            "ig_post",
            "ig_reel",
            "whatsapp",
          ].forEach((field) => {
            const val = (debouncedFilters[field] || "").toLowerCase();
            if (val === "true") q = q.eq(field, true);
            if (val === "false") q = q.eq(field, false);
          });
          return q;
        };

        // add ordering and pagination
        const from = currentPage * ROWS_PER_PAGE;
        const to = from + ROWS_PER_PAGE - 1;

        let rowQuery = applyFilters(
          baseQuery
            .select("*", { count: "exact" })
            .order("year_code", { ascending: true })
            .order("product_num", { ascending: true })
            .range(from, to)
        );

        // run both queries in parallel: rows + stats RPC
        const [
          { data: rowData, error: rowErr, count },
          { data: statsData, error: statsErr },
        ] = await Promise.all([
          rowQuery,
          supabase
            .rpc("mockups_stats_filtered", {
              _productid: debouncedFilters.productid || null,
              _category: debouncedFilters.category || null,
              _fabric: debouncedFilters.fabric || null,
              _size: debouncedFilters.size || null,
              _color: debouncedFilters.color || null,
              _redo:
                debouncedFilters.redo === "true"
                  ? true
                  : debouncedFilters.redo === "false"
                  ? false
                  : null,
              _base_mockup:
                debouncedFilters.base_mockup === "true"
                  ? true
                  : debouncedFilters.base_mockup === "false"
                  ? false
                  : null,
              _file_mockup:
                debouncedFilters.file_mockup === "true"
                  ? true
                  : debouncedFilters.file_mockup === "false"
                  ? false
                  : null,
              _mockup:
                debouncedFilters.mockup === "true"
                  ? true
                  : debouncedFilters.mockup === "false"
                  ? false
                  : null,
              _video:
                debouncedFilters.video === "true"
                  ? true
                  : debouncedFilters.video === "false"
                  ? false
                  : null,
              _ig_post:
                debouncedFilters.ig_post === "true"
                  ? true
                  : debouncedFilters.ig_post === "false"
                  ? false
                  : null,
              _ig_reel:
                debouncedFilters.ig_reel === "true"
                  ? true
                  : debouncedFilters.ig_reel === "false"
                  ? false
                  : null,
              _whatsapp:
                debouncedFilters.whatsapp === "true"
                  ? true
                  : debouncedFilters.whatsapp === "false"
                  ? false
                  : null,
            })
            .single(),
        ]);

        if (stale) return;
        if (rowErr) throw new Error(rowErr.message);
        if (statsErr) throw new Error(statsErr.message);

        setRows(rowData || []);
        setTotalCount(count || 0);
        setStats(statsData || null);
      } catch (err) {
        console.error(err);
        //toast({
        //  variant: "destructive",
        //  title: "Load failed",
        //  description: err.message,
        //});
      } finally {
        if (!stale) setLoading(false);
      }
    };

    run();
    return () => {
      stale = true;
    };
  }, [currentPage, debouncedFilters]);
const onToggle = async (productid, field, value) => {
  try {
    const patch = { [field]: value };
    if (field === "ig_post")
      patch.ig_post_date = value ? new Date().toISOString() : null;
    if (field === "whatsapp")
      patch.whatsapp_post_date = value ? new Date().toISOString() : null;

    const { error } = await supabase
      .from("mockups")
      .update(patch)
      .eq("productid", productid);
    if (error) throw new Error(error.message);

    logActivity({
      action: "update",
      entityType: "mockup",
      entityId: productid,
      summary: `Edited mockup for product ${productid} — ${field} ${!value}→${value}`,
    });

    setRows((prev) =>
      prev.map((r) => (r.productid === productid ? { ...r, ...patch } : r))
    );
    //toast({ title: "Saved" });
  } catch (err) {
    console.error(err);
    //toast({
    //  variant: "destructive",
    //  title: "Save failed",
    //  description: err.message,
    //});
  }
};

  return (
    <div className="overflow-x-auto">
      <FilterBar
        className="m-2"
        columnFilters
        activeCount={countActiveFilters(filters, INITIAL_FILTERS)}
        onClear={resetFilters}
      />
      <div className="overflow-y-auto max-h-[80vh] phone:max-h-none">
        <table className="product-table phone-cards w-full border-collapse">
          <thead className="bg-gray-100">
            <tr ref={headerRowRef}>
              <th className="sticky top-0 z-30 bg-gray-100 w-32 text-center">
                Product ID
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-32 text-center">
                Purchase Z Code
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-32 text-center">
                Category
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-32 text-center">
                Fabric
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-24 text-center">
                Redo
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-24 text-center">
                Base Mockup
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-24 text-center">
                File Mockup
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-24 text-center">
                Mockup
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-24 text-center">
                Video
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-24 text-center">
                IG Post
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-24 text-center">
                IG Reel
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-24 text-center">
                WhatsApp
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-36 text-center">
                Last IG Post
              </th>
              <th className="sticky top-0 z-30 bg-gray-100 w-40 text-center">
                Last WhatsApp Post
              </th>
            </tr>
            {stats && (
              <tr ref={statsRowRef} className="text-xs text-gray-600">
                <th className="sticky z-20 bg-gray-100" style={{ top: stickyOffsets.statsTop }}></th>
                <th className="sticky z-20 bg-gray-100" style={{ top: stickyOffsets.statsTop }}></th>
                <th className="sticky z-20 bg-gray-100" style={{ top: stickyOffsets.statsTop }}></th>
                <th className="sticky z-20 bg-gray-100" style={{ top: stickyOffsets.statsTop }}></th>
                <th className="sticky z-20 bg-gray-100 text-center" style={{ top: stickyOffsets.statsTop }}>
                  {stats.redo_true}/{stats.total_count}
                </th>
                <th className="sticky z-20 bg-gray-100 text-center" style={{ top: stickyOffsets.statsTop }}>
                  {stats.base_mockup_true}/{stats.total_count}
                </th>
                <th className="sticky z-20 bg-gray-100 text-center" style={{ top: stickyOffsets.statsTop }}>
                  {stats.file_mockup_true}/{stats.total_count}
                </th>
                <th className="sticky z-20 bg-gray-100 text-center" style={{ top: stickyOffsets.statsTop }}>
                  {stats.mockup_true}/{stats.total_count}
                </th>
                <th className="sticky z-20 bg-gray-100 text-center" style={{ top: stickyOffsets.statsTop }}>
                  {stats.video_true}/{stats.total_count}
                </th>
                <th className="sticky z-20 bg-gray-100 text-center" style={{ top: stickyOffsets.statsTop }}>
                  {stats.ig_post_true}/{stats.total_count}
                </th>
                <th className="sticky z-20 bg-gray-100 text-center" style={{ top: stickyOffsets.statsTop }}>
                  {stats.ig_reel_true}/{stats.total_count}
                </th>
                <th className="sticky z-20 bg-gray-100 text-center" style={{ top: stickyOffsets.statsTop }}>
                  {stats.whatsapp_true}/{stats.total_count}
                </th>
                <th className="sticky z-20 bg-gray-100" style={{ top: stickyOffsets.statsTop }}></th>
                <th className="sticky z-20 bg-gray-100" style={{ top: stickyOffsets.statsTop }}></th>
              </tr>
            )}
            {/* filter row */}
            <tr className="phone-filters">
              <th className="sticky z-10 bg-gray-100" style={{ top: stickyOffsets.filterTop }}>
                <FilterText
                  label="Product ID"
                  className="px-1.5"
                  value={filters.productid}
                  onChange={(v) => setFilter("productid", v)}
                />
              </th>
              <th className="sticky z-10 bg-gray-100" style={{ top: stickyOffsets.filterTop }}></th>
              <th className="sticky z-10 bg-gray-100" style={{ top: stickyOffsets.filterTop }}>
                <FilterText
                  label="Category"
                  className="px-1.5"
                  value={filters.category}
                  onChange={(v) => setFilter("category", v)}
                />
              </th>
              <th className="sticky z-10 bg-gray-100" style={{ top: stickyOffsets.filterTop }}>
                <FilterText
                  label="Fabric"
                  className="px-1.5"
                  value={filters.fabric}
                  onChange={(v) => setFilter("fabric", v)}
                />
              </th>
              {FLAG_FILTERS.map(([f, label]) => (
                <th
                  key={f}
                  data-label={stats ? `${label} (${stats[`${f}_true`]} of ${stats.total_count})` : label}
                  className="sticky z-10 bg-gray-100" style={{ top: stickyOffsets.filterTop }}>
                  <FilterSelect
                    label={label}
                    className="w-full px-1.5"
                    value={filters[f]}
                    onChange={(v) => setFilter(f, v)}
                  >
                    <option value="">All</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </FilterSelect>
                </th>
              ))}
              <th className="sticky z-10 bg-gray-100" style={{ top: stickyOffsets.filterTop }}></th>
              <th className="sticky z-10 bg-gray-100" style={{ top: stickyOffsets.filterTop }}></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={14} className="text-center py-6">
                  <Loader2 className="h-5 w-5 mx-auto animate-spin text-muted-foreground" />
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <MockupRow
                  key={row.productid}
                  row={row}
                  onToggle={onToggle}
                  canEdit={canEdit}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* pagination */}
      <div className="flex justify-center items-center gap-2 py-4 flex-wrap text-sm text-gray-600">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setCurrentPage(0)}
          disabled={currentPage === 0}
        >
          First
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setCurrentPage((p) => Math.max(p - 1, 0))}
          disabled={currentPage === 0}
        >
          Previous
        </Button>
        <div className="flex items-center gap-2">
          <span>Page</span>
          <FilterNumber
            label="Page number"
            placeholder=""
            inputMode="numeric"
            step={1}
            className="!w-16 text-center"
            min={1}
            max={pageCount}
            value={inputPage}
            onChange={setInputPage}
            onBlur={() => {
              const n = parseInt(inputPage, 10);
              if (!Number.isNaN(n) && n >= 1 && n <= pageCount) {
                setCurrentPage(n - 1);
              } else {
                setInputPage(String(currentPage + 1));
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const n = parseInt(inputPage, 10);
                if (!Number.isNaN(n) && n >= 1 && n <= pageCount) {
                  setCurrentPage(n - 1);
                } else {
                  setInputPage(String(currentPage + 1));
                }
              }
            }}
          />
          <span>of {pageCount}</span>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setCurrentPage((p) => p + 1)}
          disabled={currentPage + 1 >= pageCount}
        >
          Next
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setCurrentPage(pageCount - 1)}
          disabled={currentPage === pageCount - 1}
        >
          Last
        </Button>
      </div>
    </div>
  );
}
