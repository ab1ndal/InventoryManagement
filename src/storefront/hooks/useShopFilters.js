import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "lib/supabaseClient";
import { buildFamilyIndex } from "../../utility/attributeFamilies";
import { CURATED_SORT, featuredOrder, sortByCuratedOrder, sortOptionsFor, sortOrderClause } from "./sortOptions";
import { formatSize } from "../lib/sizes";
import {
  buildAvailabilityArgs,
  colorCodesFor,
  computeAvailability,
  fabricCodesFor,
  mapAvailability,
  orderByCount,
} from "./shopAvailability";
import { fetchFilterOptions } from "./filterOptionsCache";
import { CARD_COLUMNS, GRID_PAGE_SIZE } from "../lib/earlyReads";
import { primeProductImages } from "../lib/productImage";
import { useListMemory } from "../context/ListMemoryContext";
import { readFilters, readSort, writeFilters, writeSort } from "./shopUrlState";

// A product-id scope (curated collection) is loaded whole: its filter options
// are computed client-side from every scoped variant, and the curated sort
// orders all of it in the browser before paging. That is only safe while the
// list stays far below PostgREST's 1000-row response cap (which would silently
// truncate it) and short enough for the `in` filter's GET URL.
export const MAX_SCOPED_PRODUCT_IDS = 200;

// Names one filter and sort choice.
const queryKey = (filters, sort) => JSON.stringify([filters, sort]);

const SCOPE_OPTION_COLUMNS = "productid, categoryid, fabric, retailprice, productsizecolors(color, size)";

// Longest the filter column shows placeholders before it shows whatever has arrived.
export const OPTIONS_WAIT_MS = 4000;

const INITIAL_FILTERS = {
  categories: [],
  colors: [],
  sizes: [],
  fabrics: [],
  priceMin: null,
  priceMax: null,
};

// Which filter options still have matching products, per dimension, computed
// in SQL by get_shop_available_options (each dimension ignores its own filter
// so selecting a colour never greys out other colours). Returns family-level
// Sets, or null on failure so the UI fails open (nothing greyed or hidden).
//
// The RPC can't filter by product id, so a product-id scope passes its loaded
// rows as `scopeRows` and the same computation runs locally (null rows = the
// scope failed to load, so fail open).
async function fetchAvailableOptions(filters, fabricIndex, colorIndex, scopeRows) {
  const args = buildAvailabilityArgs(filters, colorIndex.familyToCodes, fabricIndex.familyToCodes);
  if (scopeRows !== undefined) {
    if (!scopeRows) return null;
    return mapAvailability(
      computeAvailability(scopeRows, args, colorIndex.codeToFamilies),
      colorIndex.codeToFamilies,
      fabricIndex.codeToFamilies
    );
  }
  const { data, error } = await supabase.rpc("get_shop_available_options", args);
  if (error || !data) {
    console.error("useShopFilters: get_shop_available_options failed", { error, args });
    return null;
  }
  return mapAvailability(data, colorIndex.codeToFamilies, fabricIndex.codeToFamilies);
}

// A category page (e.g. Suits = ["ST", "RMS"]) limits every query to its
// categories until the shopper narrows further with the Category filter; a
// size page (Plus Size = 4XL and up) does the same with its sizes, and a
// colour page (Haldi = Yellow, Orange) with its colour families.
export function scopeFilters(filters, scopeCategoryIds, scopeSizes = null, scopeColors = null) {
  let scoped = filters;
  if (scopeCategoryIds?.length && !filters.categories.length)
    scoped = { ...scoped, categories: scopeCategoryIds };
  if (scopeSizes?.length && !filters.sizes.length) scoped = { ...scoped, sizes: scopeSizes };
  if (scopeColors?.length && !filters.colors.length) scoped = { ...scoped, colors: scopeColors };
  return scoped;
}

// A curated collection's product list, with every variant's colour/size, for
// local filter options. Null on failure.
async function fetchScopeRows(scopeProductIds) {
  const { data, error } = await supabase
    .from("products")
    .select(SCOPE_OPTION_COLUMNS)
    .in("productid", scopeProductIds);
  if (error || !data) {
    console.error("useShopFilters: scoped product options query failed", { error, scopeProductIds });
    return null;
  }
  return data;
}

// `scopeCategoryIds` / `scopeProductIds` / `scopeSizes` / `scopeColors` must be
// stable for the hook's lifetime; callers remount (key) when they change.
// `featuredSort` (wedding function pages) offers and defaults to the Featured
// group rotation (featuredOrder) on a category scope.
export default function useShopFilters({
  scopeCategoryIds = null,
  scopeProductIds = null,
  scopeSizes = null,
  scopeColors = null,
  featuredSort = false,
} = {}) {
  if (scopeProductIds && scopeProductIds.length > MAX_SCOPED_PRODUCT_IDS) {
    throw new Error(
      `useShopFilters: scopeProductIds has ${scopeProductIds.length} ids; at most ${MAX_SCOPED_PRODUCT_IDS} are supported`
    );
  }

  const [searchParams, setSearchParams] = useSearchParams();
  // Compared as text, so a change to any other parameter does not re-run the queries.
  const filtersKey = JSON.stringify(readFilters(searchParams, { scopeCategoryIds, scopeSizes, scopeColors }));
  const filters = useMemo(() => JSON.parse(filtersKey), [filtersKey]);
  const defaultSort = scopeProductIds || featuredSort ? CURATED_SORT : "newest";
  const sortOptions = sortOptionsFor(Boolean(scopeProductIds) || featuredSort);
  const sortBy = readSort(searchParams, sortOptions, defaultSort);

  // The list as the shopper left it, when they come back to it.
  const { recall, remember } = useListMemory("list");
  const [recalled] = useState(recall);

  const [products, setProducts] = useState(recalled?.products ?? []);
  const [loading, setLoading] = useState(!recalled);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(recalled?.hasMore ?? false);
  const [totalCount, setTotalCount] = useState(recalled?.totalCount ?? 0);
  const [offset, setOffset] = useState(recalled?.offset ?? 0);
  const [error, setError] = useState(null); // user-facing product load failure

  const [categoryOptions, setCategoryOptions] = useState([]);
  const [colorOptions, setColorOptions] = useState([]); // family names (filter buckets)
  const [colorFamilyHex, setColorFamilyHex] = useState({}); // family -> swatch hex
  const [sizeOptions, setSizeOptions] = useState([]);
  const [sizeDisplayMap, setSizeDisplayMap] = useState({});
  const [fabricOptions, setFabricOptions] = useState([]);
  const [priceBounds, setPriceBounds] = useState({ min: 0, max: 25000 });

  const [availableOptions, setAvailableOptions] = useState(null);
  const [baseOptions, setBaseOptions] = useState(null);
  // The colour and fabric maps below have loaded, or failed to. A link can arrive with those filters
  // already set, and asking before then would look like no product matches.
  const [optionsReady, setOptionsReady] = useState(false);
  // Every option list has its final entries, or failed to load. Until then the lists grow and shrink.
  const [optionsSettled, setOptionsSettled] = useState(false);
  // These requests are POSTs, which have no timeout: one that never answers must not hide the filters.
  useEffect(() => {
    const timer = setTimeout(() => setOptionsSettled(true), OPTIONS_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const debounceRef = useRef(null);
  // Incremented per filter change; responses carrying an older id are stale.
  const availabilityRequestRef = useRef(0);
  // Product-list generation: bumped by every fresh (non-append) query. A
  // response from an older generation (superseded filters/sort, or a next
  // page requested before they changed) is discarded so it can't overwrite
  // or append to newer results.
  const queryGenerationRef = useRef(0);
  // The choice (queryKey) the products on screen answer; null while a fresh list loads.
  const loadedKeyRef = useRef(recalled ? queryKey(filters, sortBy) : null);
  // fabric family <-> code maps, loaded once from the `fabrics` lookup. A ref
  // (not state) so the query callbacks read the latest without re-subscribing.
  const fabricIndexRef = useRef({ familyToCodes: {}, codeToFamilies: {} });
  // color maps: family -> [codes] (multi-family), code -> [families].
  const colorIndexRef = useRef({ familyToCodes: {}, codeToFamilies: {} });
  // Product-id scope rows for local availability; undefined = no such scope.
  const scopeRowsRef = useRef(undefined);

  useEffect(() => {
    async function fetchOptions() {
      // All filter vocabularies come from one RPC (get_shop_filter_options) in
      // a single round-trip. This replaces seven parallel anon queries whose
      // concurrent burst was what triggered Cloudflare's `__cf_bm` bot cookie.
      // The fetch layer (src/lib/supabaseFetch.js) adds timeout + retry; on
      // failure the filters simply stay at their defaults.
      const [{ data, error }, scopeRows] = await Promise.all([
        fetchFilterOptions(),
        scopeProductIds ? fetchScopeRows(scopeProductIds) : undefined,
      ]);
      scopeRowsRef.current = scopeRows;
      if (error || !data) {
        setOptionsReady(true);
        setOptionsSettled(true);
        return;
      }

      // Inside a category page or curated list, offer only the categories it
      // covers, and none when there is just one (a single always-on checkbox
      // filters nothing).
      const scopeCategories = scopeProductIds
        ? (scopeRows || []).map((p) => p.categoryid)
        : scopeCategoryIds;
      const categories = data.categories || [];
      const scopedCategories = scopeCategories
        ? categories.filter((c) => scopeCategories.includes(c.categoryid))
        : categories;
      setCategoryOptions(scopedCategories.length > 1 || !scopeCategories ? scopedCategories : []);

      const colorFams = data.color_families || [];
      if (colorFams.length) {
        // Filter buckets = families, ordered by color_families.sort_order. A
        // colour page offers only its own families, like a size page.
        const families = colorFams.map((f) => f.family);
        setColorOptions(scopeColors ? families.filter((f) => scopeColors.includes(f)) : families);
        setColorFamilyHex(Object.fromEntries(colorFams.map((f) => [f.family, f.hex])));
      }

      const colorRows = data.colors || [];
      if (colorRows.length) {
        // Multi-family maps: a code lists 1..n families; each family gathers
        // every code that includes it, so filtering any family surfaces it.
        const familyToCodes = {};
        const codeToFamilies = {};
        colorRows.forEach(({ code, families }) => {
          const fams = families || [];
          codeToFamilies[code] = fams;
          fams.forEach((fam) => (familyToCodes[fam] ||= []).push(code));
        });
        colorIndexRef.current = { familyToCodes, codeToFamilies };
      }

      // Every distinct size code on any variant, including products the
      // storefront hides (no images). Sorted by the reference table order; the
      // list is narrowed to shop products below, once base availability lands.
      const rawSizes = (data.distinct_sizes || []).filter(Boolean);
      const sizeDefs = data.sizes || [];
      let sortedSizes;
      if (sizeDefs.length) {
        // Labels that are still raw codes ("XL|42") get the shared
        // customer-facing format; worded ones ("28 (Waist)") are kept.
        const displayMap = {};
        sizeDefs.forEach((s) => {
          displayMap[s.code] = s.label.includes("|") ? formatSize(s.code) : s.label;
        });
        setSizeDisplayMap(displayMap);

        const orderMap = Object.fromEntries(sizeDefs.map((s) => [s.code, s.sort_order]));
        sortedSizes = [...rawSizes].sort((a, b) => (orderMap[a] ?? 9999) - (orderMap[b] ?? 9999));
      } else {
        // Fallback if sizes reference table is empty
        sortedSizes = [...rawSizes].sort();
      }

      const fabrics = data.fabrics || [];
      if (fabrics.length) {
        // Multi-family: a fabric code lists 1..n families. Shared index builder;
        // the filter lists families ordered by member-code count (proxy volume).
        const { familyToCodes, codeToFamilies, orderedFamilies } = buildFamilyIndex(fabrics);
        fabricIndexRef.current = { familyToCodes, codeToFamilies };
        setFabricOptions(orderedFamilies);
      }

      setOptionsReady(true);

      if (data.price_max != null) {
        const max = Math.ceil(Number(data.price_max) / 500) * 500;
        setPriceBounds({ min: 0, max: max || 25000 });
      }

      // Base availability (no filters) hides options no shop product has, e.g.
      // reference sizes never stocked. Runs after the indices above are set
      // because code -> family mapping depends on them.
      const base = await fetchAvailableOptions(
        scopeFilters(INITIAL_FILTERS, scopeCategoryIds, scopeSizes, scopeColors),
        fabricIndexRef.current,
        colorIndexRef.current,
        scopeRowsRef.current
      );
      setBaseOptions(base);
      // Sizes are published only now: the variant-size vocabulary spans every
      // product, mostly hidden ones, so showing it before base availability
      // flashed dozens of sizes no shop product has behind "View more". If
      // availability failed (null), fail open with the full list like the
      // other filters. Availability ignores the size filter for the size
      // dimension, so a size scope is cut here explicitly.
      const shopSizes = base ? sortedSizes.filter((s) => base.sizes.has(s)) : sortedSizes;
      setSizeOptions(scopeSizes ? shopSizes.filter((s) => scopeSizes.includes(s)) : shopSizes);
      setOptionsSettled(true);
    }
    fetchOptions();
  }, [scopeCategoryIds, scopeProductIds, scopeSizes, scopeColors]);

  // Debounced server-side available options — fires only when filters are active
  useEffect(() => {
    // Any filter change invalidates in-flight requests, including the switch
    // back to "no filters" below, so a slow older response can't overwrite.
    const requestId = ++availabilityRequestRef.current;

    const hasActiveFilters =
      filters.categories.length > 0 ||
      filters.colors.length > 0 ||
      filters.sizes.length > 0 ||
      filters.fabrics.length > 0 ||
      filters.priceMin !== null ||
      filters.priceMax !== null;

    if (!hasActiveFilters) {
      setAvailableOptions(null);
      return;
    }
    if (!optionsReady) return;

    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      const available = await fetchAvailableOptions(
        scopeFilters(filters, scopeCategoryIds, scopeSizes, scopeColors),
        fabricIndexRef.current,
        colorIndexRef.current,
        scopeRowsRef.current
      );
      if (requestId !== availabilityRequestRef.current) return;
      setAvailableOptions(available);
    }, 200);

    return () => clearTimeout(debounceRef.current);
  }, [filters, optionsReady, scopeCategoryIds, scopeSizes, scopeColors]);

  const runQuery = useCallback(async (requestedFilters, currentOffset, append, currentSort) => {
    const currentFilters = scopeFilters(requestedFilters, scopeCategoryIds, scopeSizes, scopeColors);
    const generation = append ? queryGenerationRef.current : ++queryGenerationRef.current;
    const isStale = () => generation !== queryGenerationRef.current;
    if (!append) loadedKeyRef.current = null;
    append ? setLoadingMore(true) : setLoading(true);

    try {
      // Colour/size live on variant rows. Filter them inside PostgREST with an
      // aliased inner embed instead of fetching matching product IDs first:
      // that ID list was capped at 1000 rows (of ~10.6k) and silently
      // truncated, and paging it would overflow the GET URL. Colour and size
      // apply to the same embedded row, so they must co-occur on one variant.
      // The plain `productsizecolors(stock)` embed stays unfiltered because the
      // Sold-out badge needs every variant's stock.
      let select = CARD_COLUMNS;
      if (currentFilters.colors.length > 0 || currentFilters.sizes.length > 0)
        select += ", match:productsizecolors!inner(productid)";

      let query = supabase.from("products").select(select, { count: "exact" });

      if (scopeProductIds) query = query.in("productid", scopeProductIds);

      if (currentFilters.colors.length > 0)
        query = query.in(
          "match.color",
          colorCodesFor(currentFilters.colors, colorIndexRef.current.familyToCodes)
        );
      if (currentFilters.sizes.length > 0)
        query = query.in("match.size", currentFilters.sizes);
      if (currentFilters.categories.length > 0)
        query = query.in("categoryid", currentFilters.categories);
      if (currentFilters.priceMin !== null)
        query = query.gte("retailprice", currentFilters.priceMin);
      if (currentFilters.priceMax !== null)
        query = query.lte("retailprice", currentFilters.priceMax);
      if (currentFilters.fabrics.length > 0)
        query = query.in(
          "fabric",
          fabricCodesFor(currentFilters.fabrics, fabricIndexRef.current.familyToCodes)
        );

      // The database can't order by position in the curated list, so that
      // sort fetches the whole scope (bounded by MAX_SCOPED_PRODUCT_IDS) and
      // orders and pages it here. A wedding category scope's Featured rotation
      // does the same (a few hundred rows, under the 1000-row response cap).
      const curated = scopeProductIds && currentSort === CURATED_SORT;
      const featured = !scopeProductIds && featuredSort && currentSort === CURATED_SORT;
      if (!curated && !featured) {
        const { column, ascending } = sortOrderClause(currentSort);
        query = query.order(column, { ascending });
        // Equal prices come back in any order, so without a second, unique column a product could
        // show on two pages and another on none.
        if (column !== "added_seq") query = query.order("added_seq", { ascending: false });
        query = query.range(currentOffset, currentOffset + GRID_PAGE_SIZE - 1);
      }

      const { data, count, error: queryError } = await query;
      if (isStale()) return;
      if (queryError) {
        console.error("useShopFilters: product query failed", {
          error: queryError,
          filters: currentFilters,
          offset: currentOffset,
          sort: currentSort,
        });
        setError("Couldn't load products.");
        // Stop infinite scroll from re-requesting a failing page, and don't
        // leave the previous filters' results on screen after a failed reload.
        setHasMore(false);
        if (!append) {
          setProducts([]);
          setTotalCount(0);
        }
        return;
      }

      const rows = data || [];
      primeProductImages(rows);
      if (featured && count > rows.length) {
        // The response cap cut the scope: the rotation is missing products.
        console.error("useShopFilters: featured scope truncated", {
          count,
          received: rows.length,
          filters: currentFilters,
        });
      }
      let fetched = rows;
      if (curated) fetched = sortByCuratedOrder(rows, scopeProductIds);
      if (featured) fetched = featuredOrder(rows);
      if (curated || featured) fetched = fetched.slice(currentOffset, currentOffset + GRID_PAGE_SIZE);
      setError(null);
      loadedKeyRef.current = queryKey(requestedFilters, currentSort);
      setProducts((prev) => (append ? [...prev, ...fetched] : fetched));
      setTotalCount(count || 0);
      setHasMore(
        curated || featured ? currentOffset + GRID_PAGE_SIZE < rows.length : fetched.length === GRID_PAGE_SIZE
      );
    } finally {
      // A superseded query leaves the loading flags to the current one.
      if (!isStale()) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [scopeCategoryIds, scopeProductIds, scopeSizes, scopeColors, featuredSort]);

  // A plain list does not wait, and does not run twice when the options arrive. A colour page
  // always waits: its colours are a filter too.
  const queryReady =
    optionsReady || (filters.colors.length === 0 && !scopeColors?.length && filters.fabrics.length === 0);

  useEffect(() => {
    if (!queryReady || loadedKeyRef.current === queryKey(filters, sortBy)) return;
    setOffset(0);
    runQuery(filters, 0, false, sortBy);
  }, [filters, sortBy, runQuery, queryReady]);

  // Not while the products on screen still answer an older choice than the address.
  useEffect(() => {
    if (loading || loadingMore || error || loadedKeyRef.current !== queryKey(filters, sortBy)) return;
    remember({ products, hasMore, totalCount, offset });
  }, [remember, filters, sortBy, products, hasMore, totalCount, offset, loading, loadingMore, error]);

  // Re-runs the current query from the first page (after a load failure).
  const retry = useCallback(() => {
    setOffset(0);
    runQuery(filters, 0, false, sortBy);
  }, [filters, runQuery, sortBy]);

  const fetchNextPage = useCallback(() => {
    const next = offset + GRID_PAGE_SIZE;
    setOffset(next);
    runQuery(filters, next, true, sortBy);
  }, [filters, offset, runQuery, sortBy]);

  // The router applies a URL change a moment later, so a second quick tap would otherwise start from the
  // old URL and undo the first. Replace, not push: Back leaves the list instead of undoing each tap in turn.
  const latestParams = useRef(searchParams);
  useEffect(() => {
    latestParams.current = searchParams;
  }, [searchParams]);

  const updateParams = useCallback(
    (change) => {
      latestParams.current = change(latestParams.current);
      setSearchParams(latestParams.current, { replace: true });
    },
    [setSearchParams]
  );

  const setFilters = useCallback(
    (change) => {
      updateParams((params) =>
        writeFilters(params, change(readFilters(params, { scopeCategoryIds, scopeSizes, scopeColors })))
      );
    },
    [updateParams, scopeCategoryIds, scopeSizes, scopeColors]
  );

  const setSortBy = useCallback(
    (sort) => updateParams((params) => writeSort(params, sort, defaultSort)),
    [updateParams, defaultSort]
  );

  const toggle = useCallback((field, value) => {
    setFilters((prev) => {
      const arr = prev[field];
      return {
        ...prev,
        [field]: arr.includes(value) ? arr.filter((v) => v !== value) : [...arr, value],
      };
    });
  }, [setFilters]);

  const setPrice = useCallback((min, max) => {
    setFilters((prev) => ({ ...prev, priceMin: min, priceMax: max }));
  }, [setFilters]);

  const clearField = useCallback((field) => {
    setFilters((prev) => ({ ...prev, [field]: [] }));
  }, [setFilters]);

  const clearAll = useCallback(() => setFilters(() => INITIAL_FILTERS), [setFilters]);

  const clearOne = useCallback((field, value) => {
    if (field === "price") {
      setFilters((prev) => ({ ...prev, priceMin: null, priceMax: null }));
    } else {
      setFilters((prev) => ({
        ...prev,
        [field]: prev[field].filter((v) => v !== value),
      }));
    }
  }, [setFilters]);

  // Colour codes the list is filtered by (the shopper's pick, else the page's colours), so each card can
  // lead with a photo in a matching colour. Null until the colour map is in, or when no colour applies.
  const photoColors = useMemo(() => {
    const families = filters.colors.length ? filters.colors : scopeColors || [];
    if (!families.length || !optionsReady) return null;
    return colorCodesFor(families, colorIndexRef.current.familyToCodes);
  }, [filters, scopeColors, optionsReady]);

  // Ordered by the scope's unfiltered counts, so the list stays put while the
  // shopper filters.
  const colorCounts = baseOptions?.colorCounts ?? null;
  const orderedColorOptions = useMemo(
    () => orderByCount(colorOptions, colorCounts),
    [colorOptions, colorCounts]
  );

  const activeCount =
    filters.categories.length +
    filters.colors.length +
    filters.sizes.length +
    filters.fabrics.length +
    (filters.priceMin !== null || filters.priceMax !== null ? 1 : 0);

  return {
    filters,
    products,
    loading,
    loadingMore,
    hasMore,
    totalCount,
    fetchNextPage,
    sortBy,
    setSortBy,
    sortOptions,
    toggle,
    setPrice,
    clearAll,
    clearOne,
    clearField,
    activeCount,
    categoryOptions,
    colorOptions: orderedColorOptions,
    colorFamilyHex,
    sizeOptions,
    sizeDisplayMap,
    fabricOptions,
    priceBounds,
    availableOptions,
    baseOptions,
    optionsSettled,
    error,
    retry,
    photoColors,
  };
}
