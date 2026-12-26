import React, { useState, useEffect, useRef, useCallback } from "react";
import { Link } from "react-router-dom";
import { Heart, ChevronLeft, ChevronRight } from "lucide-react";
import { getProductImagePaths, imageColor, knownProductImagePaths } from "../lib/productImage";
import { productImageAlt } from "../lib/seoText";
import { isSoldOut, orderImagesByColour } from "../lib/stock";
import { productPath } from "../lib/productPath";
import { useWishlist } from "../context/WishlistContext";
import BlurFillImage from "./BlurFillImage";
import { trackEvent } from "../lib/analytics";
import { selectItemPayload } from "../lib/ecommerceEvents";

// No visible title on the card (owner: the photo and fabric tag already say it),
// so the name lives only in image alt text, or here as sr-only text when there
// is no photo, to keep the card's <Link> announced with the product name.
function PlaceholderImage({ name }) {
  const initials = name
    ? name
        .split(/[\s-]+/)
        .slice(0, 2)
        .map((w) => w[0])
        .join("")
        .toUpperCase()
    : "BC";
  return (
    <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-storefront-charcoal to-storefront-warm gap-2">
      <span className="sr-only">{name}</span>
      <span
        aria-hidden="true"
        className="font-display text-3xl font-semibold text-storefront-gold opacity-60"
      >
        {initials}
      </span>
      <span className="text-[10px] text-storefront-cream/40 tracking-widest uppercase font-sans">
        Image coming soon
      </span>
    </div>
  );
}

// Badge from the product's real variant stock. Some card sources (wishlist
// snapshots) don't load `productsizecolors`; without variant
// data the stock is unknown, so show nothing rather than guess. No low-stock
// badge: ~78% of visible products have only 1-3 pieces, so it would sit on
// most cards and read as false scarcity (see deliveryEstimate.js history).
function stockBadge(variants) {
  return isSoldOut(variants) ? { label: "Sold out", soldOut: true } : null;
}

// `photoColors`: colour codes the list is filtered by; a photo in one of them leads the carousel.
// `list` ({ id, name }) and `position`: the product list this card sits in and its place there, for select_item.
export default function ProductCard({ product, priority = false, photoColors = null, list = null, position = 0 }) {
  const [images, setImages] = useState(() =>
    orderImagesByColour(knownProductImagePaths(product.productid) ?? [], photoColors, imageColor)
  ); // storage object paths
  const [index, setIndex] = useState(0);
  // The other photos sit beside the first, close enough for the browser to download them all for
  // every card on the page, so they wait until the shopper touches or points at this card.
  const [touched, setTouched] = useState(false);
  const touchX = useRef(null);
  const { has, toggle } = useWishlist();
  const wishlisted = has(product.productid);

  useEffect(() => {
    let active = true;
    getProductImagePaths(product.productid).then((paths) => {
      if (!active || !paths.length) return;
      setImages(orderImagesByColour(paths, photoColors, imageColor));
      setIndex(0);
    });
    return () => {
      active = false;
    };
  }, [product.productid, photoColors]);

  const count = images.length;
  const hasCarousel = count > 1;

  // Stop the parent <Link> from navigating when using carousel controls.
  const go = useCallback(
    (e, dir) => {
      e.preventDefault();
      e.stopPropagation();
      setIndex((i) => (i + dir + count) % count);
    },
    [count]
  );

  const goTo = useCallback((e, i) => {
    e.preventDefault();
    e.stopPropagation();
    setIndex(i);
  }, []);

  const onTouchStart = (e) => {
    setTouched(true);
    touchX.current = e.touches[0].clientX;
  };
  const onTouchEnd = (e) => {
    if (touchX.current === null || !hasCarousel) return;
    const dx = e.changedTouches[0].clientX - touchX.current;
    if (Math.abs(dx) > 40) setIndex((i) => (i + (dx < 0 ? 1 : -1) + count) % count);
    touchX.current = null;
  };

  const badge = stockBadge(product.productsizecolors);
  // Names are stored as "Fabric-Category" ("Cotton-Kurta Pajama").
  const displayName = product.name?.replace(/-/g, " ");

  return (
    <Link
      to={productPath(product)}
      onClick={list ? () => trackEvent("select_item", selectItemPayload(list, product, position)) : undefined}
      className="group block bg-white overflow-hidden border border-storefront-border/60 hover:border-storefront-gold/60 transition-colors duration-200"
    >
      {/* Image / carousel */}
      <div
        className="relative aspect-[3/4] overflow-hidden bg-storefront-cream"
        onPointerEnter={() => setTouched(true)}
        onFocus={() => setTouched(true)}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {count > 0 ? (
          <div
            className={`flex h-full w-full transition-transform duration-500 ease-out ${
              badge?.soldOut ? "opacity-60" : ""
            }`}
            style={{ transform: `translateX(-${index * 100}%)` }}
          >
            {images.map((path, i) => (
              <div key={path} className="w-full h-full flex-shrink-0">
                {(i === 0 || touched) && (
                  <BlurFillImage
                    path={path}
                    alt={productImageAlt(displayName, imageColor(path), i + 1, count)}
                    width={600}
                    eager={priority && i === 0}
                    fit="auto"
                  />
                )}
              </div>
            ))}
          </div>
        ) : (
          <PlaceholderImage name={displayName} />
        )}

        {/* Carousel arrows (desktop hover) */}
        {hasCarousel && (
          <>
            <button
              type="button"
              aria-label="Previous image"
              onClick={(e) => go(e, -1)}
              className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 bg-white/85 backdrop-blur-sm text-storefront-charcoal opacity-0 group-hover:opacity-100 hover:bg-white transition-opacity duration-200 cursor-pointer hidden sm:flex"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              aria-label="Next image"
              onClick={(e) => go(e, 1)}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 bg-white/85 backdrop-blur-sm text-storefront-charcoal opacity-0 group-hover:opacity-100 hover:bg-white transition-opacity duration-200 cursor-pointer hidden sm:flex"
            >
              <ChevronRight size={16} />
            </button>
          </>
        )}

        {/* Dots */}
        {hasCarousel && (
          <div className="absolute bottom-2.5 left-0 right-0 flex items-center justify-center gap-1.5 z-10">
            {images.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Go to image ${i + 1}`}
                onClick={(e) => goTo(e, i)}
                className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                  i === index
                    ? "w-4 bg-white"
                    : "w-1.5 bg-white/60 hover:bg-white/90"
                }`}
              />
            ))}
          </div>
        )}

        {/* Wishlist */}
        <button
          type="button"
          aria-label={wishlisted ? `Remove ${displayName} from wishlist` : `Add ${displayName} to wishlist`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggle(product);
          }}
          className={`absolute top-2 right-2 sm:top-3 sm:right-3 z-10 p-2 bg-white/80 backdrop-blur-sm transition-[opacity,background-color] duration-200 hover:bg-white cursor-pointer ${
            wishlisted ? "opacity-100" : "sm:opacity-0 sm:group-hover:opacity-100"
          }`}
        >
          <Heart
            size={14}
            className={wishlisted ? "text-storefront-gold fill-storefront-gold" : "text-storefront-charcoal"}
          />
        </button>

        {/* Stock badge only. No category tag on the photo: it covered faces, and
            the photo already shows what the product is. */}
        {badge && (
          <div className="absolute top-2 left-2 sm:top-3 sm:left-3 z-10">
            <span className="block text-[9px] tracking-[0.14em] uppercase px-2 sm:px-2.5 py-1 font-sans font-semibold bg-storefront-charcoal text-storefront-cream">
              {badge.label}
            </span>
          </div>
        )}
      </div>

      {/* Info */}
      <div className="p-3 sm:px-4">
        {/* min-h keeps the row a price line tall when a sold-out card hides its price */}
        <div className="flex items-baseline justify-between gap-2 min-h-6">
          {!badge?.soldOut && (
            <span className="font-sans text-base font-semibold text-storefront-charcoal tabular-nums">
              ₹{Number(product.retailprice).toLocaleString("en-IN")}
            </span>
          )}
          {product.fabric && (
            <span className="text-[10px] text-storefront-muted font-sans tracking-[0.12em] uppercase truncate">
              {product.fabric}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
