import React, { useEffect, useRef } from "react";
import ProductCard from "../ProductCard";
import ServerScreen from "../ServerScreen";
import useItemListView from "../../hooks/useItemListView";
import { GRID_PAGE_SIZE } from "../../lib/earlyReads";

function ProductSkeleton() {
  return (
    <div aria-hidden="true" data-testid="product-placeholder">
      <div className="aspect-[3/4] bg-storefront-border/40 animate-pulse" />
      <div className="mt-3 space-y-2 p-4 pt-3">
        <div className="h-3 bg-storefront-border/40 animate-pulse rounded-sm w-3/4" />
        <div className="h-3 bg-storefront-border/40 animate-pulse rounded-sm w-1/3" />
      </div>
    </div>
  );
}

export function ProductGridSkeleton() {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 lg:gap-5">
      {Array.from({ length: 8 }).map((_, i) => (
        <ProductSkeleton key={i} />
      ))}
    </div>
  );
}

// Scrolling auto-loads only the first two pages; after that a button, so the
// footer can be reached on big collections.
const AUTO_LOAD_LIMIT = 48;

// About two phone screens, so the next page is usually there before the shopper is.
const LOAD_AHEAD = "1200px 0px";

// `drawnCards`: the element holding the cards the server drew for this address, if any (lib/serverPage.js).
export default function ProductGrid({
  products,
  loading,
  loadingMore,
  hasMore,
  fetchNextPage,
  photoColors = null,
  list = null,
  drawnCards = null,
}) {
  const sentinelRef = useRef(null);
  useItemListView(list, products, loading);
  const autoLoad = products.length < AUTO_LOAD_LIMIT;
  // Holds the next page's place, so its products do not push the footer off the shopper's screen.
  const placeholders = hasMore && (autoLoad || loadingMore) ? GRID_PAGE_SIZE : 0;

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && autoLoad && hasMore && !loadingMore) {
          fetchNextPage();
        }
      },
      { rootMargin: LOAD_AHEAD }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
    // `loading` swaps the grid out, so the sentinel drawn afterwards is a new element to watch.
  }, [loading, autoLoad, hasMore, loadingMore, fetchNextPage]);

  if (loading) {
    // Skeletons would blank the cards the server already drew.
    if (drawnCards) return <ServerScreen element={drawnCards} />;
    return <ProductGridSkeleton />;
  }

  if (products.length === 0) {
    return (
      <div className="py-24 text-center">
        <p className="font-display text-3xl text-storefront-charcoal mb-3">
          No products found
        </p>
        <p className="font-sans text-sm text-storefront-muted">
          Try adjusting your filters to see more results.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="relative">
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 lg:gap-5">
          {products.map((p, i) => (
            <ProductCard key={p.productid} product={p} priority={i < 4} photoColors={photoColors} list={list} position={i} />
          ))}
        </div>
        {/* Sentinel for infinite scroll */}
        <div ref={sentinelRef} className="absolute bottom-0 h-1 w-full" aria-hidden="true" />
      </div>

      {placeholders > 0 && (
        <div
          className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 lg:gap-5 mt-3 lg:mt-5"
        >
          {Array.from({ length: placeholders }).map((_, i) => (
            <ProductSkeleton key={i} />
          ))}
        </div>
      )}

      {hasMore && !autoLoad && !loadingMore && (
        <div className="text-center mt-10">
          <button
            type="button"
            onClick={fetchNextPage}
            className="border border-storefront-charcoal text-storefront-charcoal hover:bg-storefront-charcoal hover:text-storefront-cream font-sans text-sm font-medium tracking-widest uppercase px-10 py-3.5 transition-colors duration-200 cursor-pointer"
          >
            Load more
          </button>
        </div>
      )}

      {!hasMore && products.length > 0 && (
        <p className="text-center font-sans text-xs tracking-[0.2em] uppercase text-storefront-muted mt-12">
          End of results
        </p>
      )}
    </>
  );
}
