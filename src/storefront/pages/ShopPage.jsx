import React, { useState, useCallback, useMemo } from "react";
import { useLocation } from "react-router-dom";
import { X, SlidersHorizontal } from "lucide-react";
import useShopFilters from "../hooks/useShopFilters";
import FilterSidebar, { FilterSidebarSkeleton } from "../components/shop/FilterSidebar";
import FilterDrawer from "../components/shop/FilterDrawer";
import ProductGrid, { ProductGridSkeleton } from "../components/shop/ProductGrid";
import LoadError from "../components/shop/LoadError";
import SortControl from "../components/shop/SortControl";
import Seo from "../components/Seo";
import { SHOP_DESCRIPTION, SHOP_TITLE } from "../lib/seoText";
import { serverScreen } from "../lib/serverPage";

function ActiveChips({ filters, categoryOptions, sizeDisplayMap, onClearOne, onClearAll }) {
  const chips = [];

  filters.categories.forEach((id) => {
    const cat = categoryOptions.find((c) => c.categoryid === id);
    // An old link can name a category that has gone: it still needs a chip, or it could not be removed.
    if (cat || categoryOptions.length) chips.push({ label: cat?.name ?? id, field: "categories", value: id });
  });
  filters.colors.forEach((v) => chips.push({ label: v, field: "colors", value: v }));
  filters.sizes.forEach((v) => chips.push({ label: sizeDisplayMap[v] ?? v, field: "sizes", value: v }));
  filters.fabrics.forEach((v) => chips.push({ label: v, field: "fabrics", value: v }));
  if (filters.priceMin !== null || filters.priceMax !== null) {
    const min = filters.priceMin != null ? `₹${Number(filters.priceMin).toLocaleString("en-IN")}` : "₹0";
    const max = filters.priceMax != null ? `₹${Number(filters.priceMax).toLocaleString("en-IN")}` : "";
    chips.push({ label: max ? `${min} – ${max}` : `From ${min}`, field: "price", value: "price" });
  }

  if (chips.length === 0) return null;

  return (
    <div className="flex items-center gap-2 flex-wrap mt-3">
      {chips.map((chip, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onClearOne(chip.field, chip.value)}
          aria-label={`Remove filter ${chip.label}`}
          className="flex items-center gap-1.5 bg-storefront-charcoal text-storefront-cream font-sans text-[10px] tracking-wide px-3 py-1 hover:bg-storefront-warm transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-storefront-charcoal focus-visible:ring-offset-2"
        >
          {chip.label}
          <X size={10} className="opacity-70" aria-hidden="true" />
        </button>
      ))}
      <button
        type="button"
        onClick={onClearAll}
        className="text-[10px] font-sans text-storefront-muted hover:text-storefront-charcoal underline underline-offset-2 transition-colors duration-150 cursor-pointer ml-1 tracking-wide"
      >
        Clear all
      </button>
    </div>
  );
}

function productCountLabel(n) {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? "product" : "products"}`;
}

function PageHeader({ title }) {
  return (
    <div className="border-b border-storefront-border bg-storefront-cream">
      {/* Title only: the page's products say what it holds, and search engines read the meta description. */}
      {/* Phones keep the title and toolbar tight so two rows of products
          start on the first screen. */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 sm:py-6">
        <h1 className="font-display font-semibold text-2xl sm:text-4xl text-storefront-charcoal leading-none">
          {title}
        </h1>
      </div>
    </div>
  );
}

const BODY = "max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 sm:py-6 lg:flex lg:gap-10";
const SIDEBAR_COLUMN = "hidden lg:block w-[220px] flex-shrink-0";
const TOOLBAR = "mb-3 pb-3 sm:mb-5 sm:pb-4 border-b border-storefront-border";

// The page before its product scope is known, laid out like the page that replaces it.
export function ShopPageLoading({ title, seoTitle, seoDescription }) {
  return (
    <div className="min-h-screen bg-storefront-cream">
      <Seo title={seoTitle} description={seoDescription} />
      <PageHeader title={title} />
      <div className={BODY}>
        <div className={SIDEBAR_COLUMN}>
          <FilterSidebarSkeleton />
        </div>
        <div className="flex-1 min-w-0">
          <div className={TOOLBAR}>
            {/* As tall as the sort control. */}
            <p className="flex h-[31px] items-center font-sans text-xs tracking-wide text-storefront-muted">Loading…</p>
          </div>
          <ProductGridSkeleton />
        </div>
      </div>
    </div>
  );
}

// Also renders collections: category ones (/collections/suits) limited to
// `scopeCategoryIds`, size ones (/collections/plus-size) limited to
// `scopeSizes`, colour ones (/collections/haldi) also limited to `scopeColors`,
// and curated lists (/collections/diwali) limited to
// `scopeProductIds`, which also get a "Featured" (list order) sort. Wedding
// function pages set `featuredSort` for a "Featured" group rotation.
export default function ShopPage({
  title = "Shop",
  seoTitle = SHOP_TITLE,
  seoDescription = SHOP_DESCRIPTION,
  scopeCategoryIds = null,
  scopeProductIds = null,
  scopeSizes = null,
  scopeColors = null,
  featuredSort = false,
  listId = "shop",
}) {
  const {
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
    colorOptions,
    colorFamilyHex,
    sizeOptions,
    sizeDisplayMap,
    fabricOptions,
    availableOptions,
    baseOptions,
    optionsSettled,
    error,
    retry,
    photoColors,
  } = useShopFilters({ scopeCategoryIds, scopeProductIds, scopeSizes, scopeColors, featuredSort });

  const list = useMemo(() => ({ id: listId, name: title }), [listId, title]);
  const drawnCards = serverScreen(useLocation());
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Stable so the drawer's open effect (focus, scroll lock) runs once per open.
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  // Mounted twice: desktop column and mobile drawer. Each is display:none at
  // the other breakpoint, so only one is ever interactive.
  const sidebar = (
    <FilterSidebar
      filters={filters}
      categoryOptions={categoryOptions}
      colorOptions={colorOptions}
      colorFamilyHex={colorFamilyHex}
      sizeOptions={sizeOptions}
      sizeDisplayMap={sizeDisplayMap}
      fabricOptions={fabricOptions}
      availableOptions={availableOptions}
      baseOptions={baseOptions}
      toggle={toggle}
      setPrice={setPrice}
      clearField={clearField}
      clearOne={clearOne}
    />
  );

  return (
    <div className="min-h-screen bg-storefront-cream">
      <Seo title={seoTitle} description={seoDescription} />
      <PageHeader title={title} />

      <div className={BODY}>
        {/* Desktop sidebar: sticks below the site header, scrolls on its own */}
        <aside aria-label="Product filters" className={SIDEBAR_COLUMN}>
          <div className="sticky top-[174px] max-h-[calc(100vh-198px)] overflow-y-auto overscroll-contain pr-4 pb-6">
            {optionsSettled ? sidebar : <FilterSidebarSkeleton />}
          </div>
        </aside>

        <div className="flex-1 min-w-0">
          {/* Toolbar: filters (mobile) · count · sort, then active chips */}
          <div className={TOOLBAR}>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 sm:gap-4">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  aria-haspopup="dialog"
                  aria-expanded={drawerOpen}
                  className="lg:hidden flex items-center gap-2 whitespace-nowrap border border-storefront-border px-3 py-1.5 font-sans text-xs tracking-wide text-storefront-charcoal hover:border-storefront-charcoal transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-storefront-charcoal"
                >
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  Filters{activeCount > 0 && ` (${activeCount})`}
                </button>
                <p
                  aria-live="polite"
                  className="font-sans text-xs tracking-wide text-storefront-muted tabular-nums whitespace-nowrap"
                >
                  {loading ? "Loading…" : productCountLabel(totalCount)}
                </p>
              </div>
              <SortControl value={sortBy} onChange={setSortBy} options={sortOptions} />
            </div>
            <ActiveChips
              filters={filters}
              categoryOptions={categoryOptions}
              sizeDisplayMap={sizeDisplayMap}
              onClearOne={clearOne}
              onClearAll={clearAll}
            />
          </div>

          {error ? (
            <LoadError message={error} onRetry={retry} />
          ) : (
            <ProductGrid
              products={products}
              loading={loading}
              loadingMore={loadingMore}
              hasMore={hasMore}
              fetchNextPage={fetchNextPage}
              photoColors={photoColors}
              list={list}
              drawnCards={drawnCards}
            />
          )}
        </div>
      </div>

      <FilterDrawer
        open={drawerOpen}
        onClose={closeDrawer}
        footerLabel={loading ? "Show products" : `Show ${productCountLabel(totalCount)}`}
      >
        {sidebar}
      </FilterDrawer>
    </div>
  );
}
