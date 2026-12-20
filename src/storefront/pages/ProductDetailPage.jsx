import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from "react";
import { useParams, useNavigate, useLocation, Link } from "react-router-dom";
import {
  ArrowLeft,
  ShoppingBag,
  ChevronLeft,
  ChevronRight,
  Expand,
  Heart,
  MessageCircle,
  Phone,
  RefreshCw,
  Truck,
} from "lucide-react";
import { toast } from "sonner";
import { useProduct } from "../hooks/useProduct";
import { SHOP_PHONE_TEL } from "../lib/siteConfig";
import { useVariantAvailability } from "../hooks/useVariantAvailability";
import { getProductImagePaths, imageUrl, imageColor } from "../lib/productImage";
import { PRODUCT_PHOTO_WIDTH } from "../lib/imageVariant";
import BlurFillImage from "../components/BlurFillImage";
import VariantPicker from "../components/product/VariantPicker";
import ProductSpecs from "../components/product/ProductSpecs";
import SizeGuideDialog from "../components/product/SizeGuideDialog";
import { formatSize, compareSizes } from "../lib/sizes";
import ImageLightbox from "../components/product/ImageLightbox";
import StickyAddToCart from "../components/product/StickyAddToCart";
import TrustBadges, { TrustHighlights } from "../components/TrustBadges";
import { flyToCart } from "../lib/flyToCart";
import MoreLikeThis from "../components/product/MoreLikeThis";
import { ProductShopReviews } from "../components/ShopReviews";
import { useCart } from "../context/CartContext";
import Seo from "../components/Seo";
import BrowseOptions from "../components/BrowseOptions";
import LoadError from "../components/shop/LoadError";
import { DELIVERY_ESTIMATE, PRICE_NOTE, RETURNS_BADGE, stockNote, heldNote } from "../lib/deliveryEstimate";
import { stripMarkdown, whatsappProductUrl } from "../lib/productText";
import { missingChoiceLabel, missingChoiceRow } from "../lib/variantChoice";
import { productImageAlt, productMetaDescription } from "../lib/seoText";
import { categoryGroup } from "../lib/similarProducts";
import { isSoldOut } from "../lib/stock";
import { parseProductParam, productPath } from "../lib/productPath";
import { serverPageContent } from "../lib/serverPage";
import { trackEvent } from "../lib/analytics";
import { viewItemPayload } from "../lib/ecommerceEvents";
import usePhotoViewTracking from "../hooks/usePhotoViewTracking";

const TRUST_POINTS = [
  { icon: Heart, label: "Handpicked with love" },
  { icon: RefreshCw, label: RETURNS_BADGE, to: "/policies/returns" },
  { icon: MessageCircle, label: "WhatsApp help" },
];

// Distinct values in first-seen order (variants arrive sorted by size, colour).
function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

const HIGHLIGHT_MS = 2500;

// The main photo's frame, shared with the loading state so the page holds the
// same space before and after the product arrives. Beside the thumbnail rail
// (sm+) self-start stops the row stretching it to the rail's height. Stacked on
// phones it must keep the default stretch: self-start there sizes the frame
// from its contents, so it stays collapsed until the photo has downloaded.
// Phones cap the frame's height so the name and price show on the first
// screen, not only the photo (half of phone product views lasted under 10s);
// the frame stays full width and BlurFillImage picks the fit for the new shape.
// The 18rem floor keeps the photo large on short screens. The reserve includes
// the 2rem trust line above the name. Short screens (landscape phones) have no
// sticky header, so the frame fits the screen above the sticky cart bar instead.
const GALLERY_FRAME =
  "flex-1 sm:self-start aspect-[3/4] max-h-[max(18rem,calc(100svh-35rem))] sm:max-h-none md:max-w-[calc((100svh-182px)*0.75)] short:max-h-[calc(100svh-7rem)] short:md:max-w-none bg-storefront-cream";

function BackToShopLink({ group }) {
  return (
    <Link
      to={group ? `/collections/${group.slug}` : "/shop"}
      className="inline-flex items-center gap-1.5 text-[10px] font-sans tracking-[0.15em] uppercase text-storefront-muted hover:text-storefront-charcoal transition-colors mb-4 sm:mb-8"
    >
      <ArrowLeft size={11} />
      {group ? group.title : "Shop"}
    </Link>
  );
}

// Holds the product page's layout so nothing moves when the content arrives:
// the photo frame keeps its place and the footer stays below the fold.
function ProductLoading() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-8 pb-28 min-h-svh">
      <BackToShopLink />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[1.1fr_1fr] gap-6 sm:gap-10 lg:gap-16">
        <div className="flex flex-col-reverse sm:flex-row gap-3">
          <div className="hidden sm:block sm:w-[72px] flex-shrink-0" />
          <div data-testid="product-loading-frame" className={`${GALLERY_FRAME} flex items-center justify-center`}>
            <div className="w-7 h-7 border-2 border-storefront-charcoal border-t-transparent rounded-full animate-spin" />
          </div>
        </div>
      </div>
    </div>
  );
}

function GalleryPlaceholder({ name }) {
  const initials = name
    ? name
        .split(/[\s-]+/)
        .slice(0, 2)
        .map((w) => w[0])
        .join("")
        .toUpperCase()
    : "BC";
  return (
    <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-storefront-charcoal to-storefront-warm gap-3">
      <span className="font-display text-5xl font-semibold text-storefront-gold opacity-60">
        {initials}
      </span>
      <span className="text-[10px] text-storefront-cream/40 tracking-widest uppercase font-sans">
        Image coming soon
      </span>
    </div>
  );
}

function ProductGallery({ paths, name, active, onSelect, onEnlarge }) {
  const touchX = useRef(null);
  const count = paths.length;
  const hasGallery = count > 1;

  const step = (dir) => onSelect((active + dir + count) % count);

  const onTouchStart = (e) => {
    touchX.current = e.touches[0].clientX;
  };
  const onTouchEnd = (e) => {
    if (touchX.current === null || !hasGallery) return;
    const dx = e.changedTouches[0].clientX - touchX.current;
    if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1);
    touchX.current = null;
  };

  return (
    <div className="flex flex-col-reverse sm:flex-row gap-3">
      {/* Thumbnail rail */}
      {hasGallery && (
        <div className="flex sm:flex-col gap-2 overflow-x-auto sm:overflow-visible md:max-h-[calc(100svh-182px)] md:overflow-y-auto sm:w-[72px] flex-shrink-0">
          {paths.map((path, i) => (
            <button
              key={path}
              type="button"
              aria-label={`View image ${i + 1}`}
              aria-current={i === active}
              onClick={() => onSelect(i)}
              className={`relative w-12 sm:w-full aspect-[3/4] flex-shrink-0 overflow-hidden border transition-colors duration-200 cursor-pointer ${
                i === active
                  ? "border-storefront-gold"
                  : "border-storefront-border/60 hover:border-storefront-charcoal/50"
              }`}
            >
              <BlurFillImage path={path} alt="" width={150} fit="auto" />
            </button>
          ))}
        </div>
      )}

      {/* Main image. On md+ the width is capped so the 3:4 frame fits the
          screen below the sticky header (166px) with 16px to spare;
          otherwise landscape screens cut off the top and bottom. */}
      <div
        className={`group relative overflow-hidden ${GALLERY_FRAME}`}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {count > 0 ? (
          <button
            type="button"
            aria-label="Enlarge image"
            onClick={onEnlarge}
            className="block w-full h-full cursor-zoom-in"
          >
            <BlurFillImage
              key={paths[active]}
              path={paths[active]}
              alt={productImageAlt(name, imageColor(paths[active]), active + 1, paths.length)}
              width={PRODUCT_PHOTO_WIDTH}
              fit="auto"
              eager
              priority={active === 0}
            />
            <span className="pointer-events-none absolute top-3 right-3 p-2 bg-white/85 text-storefront-charcoal opacity-0 group-hover:opacity-100 transition-opacity duration-200 hidden sm:flex">
              <Expand size={15} aria-hidden="true" />
            </span>
          </button>
        ) : (
          <GalleryPlaceholder name={name} />
        )}

        {hasGallery && (
          <>
            <button
              type="button"
              aria-label="Previous image"
              onClick={() => step(-1)}
              className="absolute left-2 top-1/2 -translate-y-1/2 p-2 bg-white/85 backdrop-blur-sm text-storefront-charcoal opacity-0 group-hover:opacity-100 hover:bg-white transition-opacity duration-200 cursor-pointer hidden sm:flex"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              aria-label="Next image"
              onClick={() => step(1)}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-2 bg-white/85 backdrop-blur-sm text-storefront-charcoal opacity-0 group-hover:opacity-100 hover:bg-white transition-opacity duration-200 cursor-pointer hidden sm:flex"
            >
              <ChevronRight size={18} />
            </button>
            <span className="absolute bottom-2.5 right-3 bg-storefront-charcoal/70 text-white text-[10px] font-sans tracking-wide px-2 py-0.5 tabular-nums">
              {active + 1} / {count}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

// What the server sent for this product, so a failed read still shows what it is.
function ServerProductContent({ path }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const content = serverPageContent(path);
    ref.current.replaceChildren(...(content ? [content] : []));
  }, [path]);
  return (
    <div
      ref={ref}
      className="pb-16 font-sans text-sm text-storefront-charcoal space-y-3 [&_h1]:font-display [&_h1]:text-2xl [&_h1]:my-3 [&_h2]:font-display [&_h2]:text-xl [&_h2]:mt-8 [&_li]:my-2 [&_p]:my-3"
    />
  );
}

function ProductNotFound() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-24 min-h-svh text-center">
      <Seo title="Product not found" noindex />
      <p className="font-sans text-storefront-muted text-sm mb-6">
        Product not found.
      </p>
      <BrowseOptions />
    </div>
  );
}

// Keyed by public id so following a "More like this" card starts the new
// product fresh (no selected variant, quantity or photo carried over), while
// replacing a stale name in the address keeps the page as it is.
// StorefrontLayout scrolls each new page to the top.
export default function ProductDetailPage() {
  const { productid: param } = useParams();
  const parsed = parseProductParam(param);

  // Old BC-code and malformed addresses cannot name a product: no query.
  if (parsed.kind !== "id") return <ProductNotFound />;
  return <ProductDetail key={parsed.publicId} publicId={parsed.publicId} param={param} />;
}

function ProductDetail({ publicId, param }) {
  const { product, variants, loading, error, notFound, retry } = useProduct(publicId);
  const productid = product?.productid;
  const canonicalPath = product ? productPath(product) : null;
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  // The address last replaced, so each canonical address is written at most
  // once even if the param has not caught up by the next render.
  const replacedTo = useRef(null);
  const [selectedVariant, setSelectedVariant] = useState(null);
  const [pickedSize, setPickedSize] = useState(null);
  const [pickedColour, setPickedColour] = useState(null);
  // Picker row ringed after a tap on a button that is waiting for a choice.
  const [highlightRow, setHighlightRow] = useState(null);
  const [quantity, setQuantity] = useState(1);
  // null until known: the thumbnail rail sits above the info column on phones,
  // so the page waits for it rather than pushing the content down when it lands.
  const [imagePaths, setImagePaths] = useState(null);
  const [activeImage, setActiveImage] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const addToCartRef = useRef(null);
  const pickerRef = useRef(null);
  const { addItem, openCart } = useCart();
  const availability = useVariantAvailability(selectedVariant?.variantid);

  const colours = useMemo(() => unique(variants.map((v) => v.color)), [variants]);
  // In-stock sizes for the Details table (stock summed across colours).
  const sizes = useMemo(
    () =>
      unique(variants.filter((v) => v.stock > 0).map((v) => v.size))
        .sort(compareSizes)
        .map(formatSize),
    [variants]
  );

  // A stale name or an upper-case id still opens the product; the address
  // bar is then corrected without adding a history entry.
  useEffect(() => {
    if (!canonicalPath || replacedTo.current === canonicalPath) return;
    if (param === canonicalPath.slice("/product/".length)) return;
    replacedTo.current = canonicalPath;
    navigate(canonicalPath + search, { replace: true });
  }, [canonicalPath, param, search, navigate]);

  useEffect(() => {
    if (!productid) return;
    let active = true;
    getProductImagePaths(productid).then((paths) => {
      if (active) {
        setImagePaths(paths);
        setActiveImage(0);
      }
    });
    return () => {
      active = false;
    };
  }, [productid]);

  // Once per product: the ref survives re-renders and StrictMode's effect replay.
  const viewTracked = useRef(null);
  useEffect(() => {
    if (!product || viewTracked.current === product.productid) return;
    viewTracked.current = product.productid;
    trackEvent("view_item", viewItemPayload(product));
  }, [product]);
  usePhotoViewTracking(productid, activeImage);

  useEffect(() => {
    if (!highlightRow) return;
    const timer = setTimeout(() => setHighlightRow(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlightRow]);

  if (loading || (product && !imagePaths)) {
    return <ProductLoading />;
  }

  if (notFound) {
    return <ProductNotFound />;
  }

  // A failed read is not a missing product: no noindex, or a passing failure while a search engine
  // renders the page would drop a live product from search.
  if (error || !product) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 min-h-svh">
        <LoadError message="Couldn't load this product." onRetry={retry} />
        <ServerProductContent path={pathname} />
      </div>
    );
  }

  const categoryName = product.categories?.name;
  const description = stripMarkdown(product.description);
  const price = Number(product.retailprice);
  const soldOut = isSoldOut(variants);
  const ogImage = imagePaths.length
    ? imageUrl(imagePaths[0], { width: 1200 })
    : undefined;
  // What this shopper can buy: stock minus other shoppers' cart holds. Raw
  // stock until that loads (or if it can't be read).
  const maxQty = availability ? Number(availability.available) : selectedVariant?.stock ?? 0;
  const heldByOthers = availability !== null && Number(availability.stock) > 0 && maxQty <= 0;
  const canAddToCart = selectedVariant !== null && maxQty > 0;
  const stockLabel = heldByOthers
    ? heldNote(availability.others_expire_at)
    : selectedVariant
      ? stockNote(maxQty)
      : null;
  const whatsappHref = whatsappProductUrl({
    name: product.name,
    productid,
    pageUrl: `${window.location.origin}${canonicalPath}`,
    soldOut,
  });

  // Soft-disabled while a choice is missing: the button stays tappable and
  // points at the row to fill instead of adding anything.
  const missingChoice =
    !soldOut && !selectedVariant && variants.length > 0
      ? { hasSize: pickedSize !== null, hasColour: pickedColour !== null }
      : null;
  const missingLabel = missingChoice && missingChoiceLabel(missingChoice);

  function handleSizeChange(size) {
    setPickedSize(size);
    setHighlightRow(null);
  }

  function handleColourChange(colour) {
    setPickedColour(colour);
    setHighlightRow(null);
  }

  function handleVariantSelect(variant) {
    setHighlightRow(null);
    setSelectedVariant(variant);
    setQuantity(1);
    showColourPhoto(variant?.color);
  }

  // Jump to a photo of the picked colour (owner 2026-10-25). Stay put when
  // the current photo already shows it or no photo is tagged with it.
  function showColourPhoto(colour) {
    if (!colour) return;
    const isColour = (path) => imageColor(path)?.toLowerCase() === colour.toLowerCase();
    if (isColour(imagePaths[activeImage])) return;
    const index = imagePaths.findIndex(isColour);
    if (index >= 0) setActiveImage(index);
  }

  function handleAddToCart(event) {
    if (!canAddToCart) return;
    const photo = imagePaths[activeImage] ?? imagePaths[0];
    const added = addItem({
      variant_id: selectedVariant.variantid,
      product_id: productid,
      quantity,
      name: product.name,
      category: categoryName,
      size: selectedVariant.size,
      color: selectedVariant.color,
      price,
      image_url: imageUrl(photo, {
        width: 400,
      }),
      stock: maxQty,
    });
    if (added === 0) {
      trackEvent("add_to_cart_failed", { item_id: productid, reason: "stock_limit" });
      const inCart =
        maxQty === 1
          ? "The last piece is already in your cart"
          : `All ${maxQty} in stock are already in your cart`;
      toast.info(inCart, {
        action: { label: "View cart", onClick: openCart },
      });
      return;
    }
    flyToCart({
      from: event.currentTarget,
      image: photo ? imageUrl(photo, { width: 150 }) : null,
    });
    // The open drawer is the confirmation, one tap from Checkout; a success
    // toast on top of it covered the phone's sticky Add bar.
    openCart();
    if (added < quantity) {
      toast.info(`Only ${maxQty} in stock — your cart now has all of them`);
    }
  }

  // A tap on a disabled Add to Cart: sold out, or the last pieces sit in other carts.
  function handleBlockedTap() {
    if (canAddToCart || missingChoice) return;
    const reason = soldOut ? "sold_out" : heldByOthers ? "held_by_other" : null;
    if (reason) trackEvent("add_to_cart_failed", { item_id: productid, reason });
  }

  // Until a variant is chosen both Add to Cart buttons take the shopper to the
  // picker and ring the row still missing; nothing is added.
  function handleAddOrChoose(event) {
    if (canAddToCart) {
      handleAddToCart(event);
    } else if (missingChoice) {
      trackEvent("add_to_cart_no_size", { item_id: productid, missing: missingChoiceRow(missingChoice) });
      setHighlightRow(missingChoiceRow(missingChoice));
      pickerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  return (
    <>
      <Seo
        title={product.name}
        description={productMetaDescription({ name: product.name, text: description, price })}
        type="product"
        image={ogImage}
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-8 pb-28">
        {/* Breadcrumb */}
        <BackToShopLink group={categoryGroup(product.categoryid)} />

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[1.1fr_1fr] gap-6 sm:gap-10 lg:gap-16">
          {/* Gallery — stays in view on desktop while the info column scrolls.
              The sticky header is 150px tall on md+, so stick 16px below it.
              Short screens have no sticky header, so nothing sticks. */}
          <div className="md:sticky md:top-[166px] md:self-start short:static">
            <ProductGallery
              paths={imagePaths}
              name={product.name}
              active={activeImage}
              onSelect={setActiveImage}
              onEnlarge={() => setLightboxOpen(true)}
            />
          </div>

          {/* Info */}
          <div className="flex flex-col">
            {/* Smaller on phones only via max-sm: a responsive sm:text-3xl
                would bring its own line height and override leading-tight
                on tablets and laptops. */}
            {/* Above the name, not under the price: on phones the price sits at the
                fold, where the WhatsApp button and sticky cart bar would cover it.
                The full set sits under Add to Cart. */}
            <TrustHighlights variant="chips" className="mb-3" />
            <h1 className="font-display text-3xl max-sm:text-2xl max-sm:leading-tight lg:text-4xl font-semibold text-storefront-charcoal leading-tight mb-3">
              {product.name}
            </h1>

            {soldOut ? (
              <p className="font-sans text-2xl font-semibold text-storefront-muted mb-6">
                Sold out
              </p>
            ) : (
              <>
                <p className="font-sans text-2xl font-semibold text-storefront-charcoal tabular-nums mb-1">
                  ₹{price.toLocaleString("en-IN")}
                </p>

                <p className="text-xs text-storefront-muted font-sans tracking-wide mb-6">
                  {PRICE_NOTE}
                </p>
              </>
            )}

            {/* Nothing to choose when sold out: every size would be struck through. */}
            {!soldOut && (
              <div ref={pickerRef} className="border-t border-storefront-border pt-6 mb-6">
                {variants.length > 0 ? (
                  <VariantPicker
                    variants={variants}
                    onVariantSelect={handleVariantSelect}
                    onSizeChange={handleSizeChange}
                    onColourChange={handleColourChange}
                    highlight={highlightRow}
                    itemId={productid}
                    sizeAction={<SizeGuideDialog categoryid={product.categoryid} sizes={variants.map((v) => v.size)} itemId={productid} />}
                  />
                ) : (
                  <div className="flex items-center justify-between gap-4">
                    <p className="text-xs text-storefront-muted font-sans">
                      No variants available.
                    </p>
                    <SizeGuideDialog categoryid={product.categoryid} itemId={productid} />
                  </div>
                )}
              </div>
            )}

            {/* Quantity selector */}
            {canAddToCart && (
              <div className="flex items-center gap-3 mb-4">
                <span className="text-[10px] font-medium tracking-[0.15em] uppercase text-storefront-charcoal font-sans">
                  Qty
                </span>
                <div className="flex items-center border border-storefront-border">
                  <button
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    disabled={quantity <= 1}
                    className="w-8 h-8 flex items-center justify-center text-storefront-charcoal hover:bg-storefront-cream disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  >
                    −
                  </button>
                  <span className="w-10 text-center text-sm font-sans tabular-nums">
                    {quantity}
                  </span>
                  <button
                    onClick={() => setQuantity((q) => Math.min(maxQty, q + 1))}
                    disabled={quantity >= maxQty}
                    className="w-8 h-8 flex items-center justify-center text-storefront-charcoal hover:bg-storefront-cream disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  >
                    +
                  </button>
                </div>
              </div>
            )}

            {/* Add to Cart — the sticky bar takes over once this leaves view */}
            <button
              ref={addToCartRef}
              disabled={!canAddToCart && !missingChoice}
              onClick={handleAddOrChoose}
              onPointerUp={handleBlockedTap}
              className="w-full flex items-center justify-center gap-2 bg-storefront-gold text-white font-sans text-xs tracking-widest uppercase py-4 hover:bg-storefront-gold-dark transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {!soldOut && <ShoppingBag size={15} aria-hidden="true" />}
              {soldOut
                ? "Sold out"
                : canAddToCart
                  ? "Add to Cart"
                  : heldByOthers
                    ? "In someone's cart"
                    : missingLabel ?? "Choose a size and colour"}
            </button>
            {stockLabel && (
              <p className="text-xs text-center text-storefront-muted font-sans mt-2.5">
                {stockLabel}
              </p>
            )}
            <TrustBadges variant="product" className="mt-3" />

            {/* Ask the shop: a message or a call, side by side under the buy button. Sold out
                pieces stack them, so "Ask us to make this" keeps one line on a phone. */}
            <div className={`mt-3 grid gap-2 ${soldOut ? "" : "grid-cols-2"}`}>
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className={`flex items-center justify-center gap-2 border border-storefront-charcoal font-sans text-[11px] sm:text-xs tracking-wider uppercase py-3.5 transition-colors duration-150 ${
                  soldOut
                    ? "bg-storefront-charcoal text-storefront-cream hover:bg-storefront-warm"
                    : "text-storefront-charcoal hover:bg-storefront-charcoal hover:text-storefront-cream"
                }`}
              >
                <MessageCircle size={15} aria-hidden="true" />
                {soldOut ? "Ask us to make this" : "Ask on WhatsApp"}
              </a>
              <a
                href={SHOP_PHONE_TEL}
                className="flex items-center justify-center gap-2 border border-storefront-charcoal font-sans text-[11px] sm:text-xs tracking-wider uppercase py-3.5 text-storefront-charcoal transition-colors duration-150 hover:bg-storefront-charcoal hover:text-storefront-cream"
              >
                <Phone size={15} aria-hidden="true" />
                Call the shop
              </a>
            </div>

            {!soldOut && (
              <p className="flex items-center gap-2 text-xs text-storefront-charcoal font-sans tracking-wide mt-5">
                <Truck size={15} className="text-storefront-gold flex-shrink-0" aria-hidden="true" />
                {DELIVERY_ESTIMATE}
              </p>
            )}
            <p className="text-xs text-storefront-muted font-sans mt-2">
              Want it in another colour or size?{" "}
              <Link to="/customize" className="text-storefront-charcoal underline underline-offset-2 hover:text-storefront-gold">
                Our tailors can make it for you
              </Link>
            </p>

            <ul className="grid grid-cols-3 gap-2 border-y border-storefront-border/70 py-4 mt-5 mb-8">
              {TRUST_POINTS.map(({ icon: Icon, label, to }) => (
                <li
                  key={label}
                  className="flex flex-col items-center text-center gap-1.5 text-[11px] leading-snug text-storefront-muted font-sans"
                >
                  <Icon size={16} className="text-storefront-gold" aria-hidden="true" />
                  {to ? (
                    <Link to={to} className="underline underline-offset-2 hover:text-storefront-charcoal">
                      {label}
                    </Link>
                  ) : (
                    label
                  )}
                </li>
              ))}
            </ul>

            <ProductSpecs
              productId={productid}
              fabric={product.fabric}
              category={categoryName}
              colours={colours}
              sizes={sizes}
            />

            {description && (
              <section aria-labelledby="product-description">
                <h2
                  id="product-description"
                  className="text-[10px] font-medium tracking-[0.2em] uppercase text-storefront-charcoal font-sans mb-3"
                >
                  Description
                </h2>
                <p className="text-sm text-storefront-charcoal font-sans leading-relaxed whitespace-pre-line">
                  {description}
                </p>
              </section>
            )}
          </div>
        </div>

        <ProductShopReviews productId={productid} />

        <MoreLikeThis product={product} colours={colours} />
      </div>

      <ImageLightbox
        open={lightboxOpen}
        onOpenChange={setLightboxOpen}
        paths={imagePaths}
        index={activeImage}
        onIndexChange={setActiveImage}
        name={product.name}
      />

      <StickyAddToCart
        targetRef={addToCartRef}
        image={imagePaths.length ? imageUrl(imagePaths[0], { width: 150 }) : null}
        name={product.name}
        price={price}
        soldOut={soldOut}
        label={soldOut ? "Sold out" : canAddToCart ? "Add to Cart" : heldByOthers ? "In someone's cart" : missingLabel ?? "Choose a size and colour"}
        disabled={heldByOthers || soldOut}
        onClick={handleAddOrChoose}
        onBlockedTap={handleBlockedTap}
      />
    </>
  );
}
