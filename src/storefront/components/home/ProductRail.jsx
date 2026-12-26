import React, { useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import ProductCard from "../ProductCard";
import useItemListView from "../../hooks/useItemListView";
import { CARD_COLUMNS } from "../../lib/earlyReads";
import { IN_STOCK_COLUMN, IN_STOCK_EMBED, RAIL_SIZE } from "../../lib/homeRails";

// Columns used by ProductCard, plus the in-stock embed; shared by every home rail query,
// which must also filter `.gt(IN_STOCK_COLUMN, 0)`.
export const RAIL_PRODUCT_COLUMNS =
  `${CARD_COLUMNS}, ${IN_STOCK_EMBED}`;
export { IN_STOCK_COLUMN, RAIL_SIZE };

// The browser leaves a far-off rail undrawn, photos included, until the shopper scrolls near it. Lazy
// loading alone fetched nearly every rail's photos up front. The sizes are the rail's real height on a
// phone and from `sm` up, held as its space until then: update them if the card or padding changes.
const DEFER_OFFSCREEN_CLASS =
  "[content-visibility:auto] [contain-intrinsic-size:auto_422px] sm:[contain-intrinsic-size:auto_506px]";

const ITEM_CLASS = "w-44 flex-shrink-0 sm:w-56";

function ProductSkeleton() {
  return (
    <div className={ITEM_CLASS} aria-hidden="true">
      <div className="aspect-[3/4] animate-pulse rounded-sm bg-storefront-border/50" />
      <div className="mt-2 space-y-1.5">
        <div className="h-3.5 w-3/4 animate-pulse rounded bg-storefront-border/50" />
        <div className="h-3.5 w-1/3 animate-pulse rounded bg-storefront-border/50" />
      </div>
    </div>
  );
}

const arrowClass =
  "flex h-9 w-9 items-center justify-center rounded-full border border-storefront-border text-storefront-charcoal transition-colors hover:border-storefront-gold hover:text-storefront-gold cursor-pointer";

/**
 * A titled, horizontally scrolling row of product cards.
 * Renders nothing once loaded if there are no products.
 */
export default function ProductRail({
  title,
  products,
  loading,
  viewAllHref,
  viewAllLabel = "View all",
  tone = "white",
  listId = null,
}) {
  const scrollRef = useRef(null);
  const list = useMemo(() => (listId ? { id: listId, name: title } : null), [listId, title]);
  useItemListView(list, products, loading);

  if (!loading && products.length === 0) return null;

  function scroll(dir) {
    scrollRef.current?.scrollBy({ left: dir * 480, behavior: "smooth" });
  }

  return (
    <section className={`${DEFER_OFFSCREEN_CLASS} py-10 sm:py-12 ${tone === "cream" ? "bg-storefront-cream" : "bg-white"}`}>
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-5 flex items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-semibold text-storefront-charcoal sm:text-3xl">
              {title}
            </h2>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2">
            {viewAllHref && (
              <Link
                to={viewAllHref}
                className="group mr-1 inline-flex items-center gap-1.5 font-sans text-sm font-medium text-storefront-charcoal hover:text-storefront-gold"
              >
                {viewAllLabel}
                <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            )}
            <button type="button" onClick={() => scroll(-1)} aria-label={`Scroll ${title} left`} className={`hidden sm:flex ${arrowClass}`}>
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => scroll(1)} aria-label={`Scroll ${title} right`} className={`hidden sm:flex ${arrowClass}`}>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          ref={scrollRef}
          className="scrollbar-hide -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:gap-4 sm:px-0"
        >
          {loading
            ? Array.from({ length: 6 }).map((_, i) => <ProductSkeleton key={i} />)
            : products.map((p, i) => (
                <div key={p.productid} className={`${ITEM_CLASS} snap-start`}>
                  <ProductCard product={p} list={list} position={i} />
                </div>
              ))}
        </div>
      </div>
    </section>
  );
}
