import React, { useState, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { ShoppingBag, Menu, X, Search, User, Heart } from "lucide-react";
import { useCart } from "../context/CartContext";
import { useWishlist } from "../context/WishlistContext";
import { useStorefrontAuth } from "../context/StorefrontAuthContext";
import SearchOverlay from "./SearchOverlay";
import useHeaderCollapse from "../hooks/useHeaderCollapse";
import { TrustHighlights } from "./TrustBadges";
import { NAV_LINKS, DRAWER_LINKS, PROMO_MESSAGES } from "../lib/siteConfig";

const PROMO_INTERVAL_MS = 4000;

const ICON_LINK =
  "relative p-2 text-storefront-charcoal hover:text-storefront-gold transition-colors cursor-pointer";
const BADGE =
  "absolute top-0.5 right-0.5 min-w-[16px] h-4 flex items-center justify-center bg-storefront-gold text-storefront-cream text-[9px] font-sans font-semibold rounded-full px-1 leading-none";

function matchesMedia(query) {
  // jsdom and very old browsers lack matchMedia; treat as "no match".
  return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

const WIDE_QUERY = "(min-width: 768px)";

function useMediaMatch(query) {
  const [matches, setMatches] = useState(() => matchesMedia(query));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const list = window.matchMedia(query);
    const onChange = () => setMatches(list.matches);
    list.addEventListener?.("change", onChange);
    return () => list.removeEventListener?.("change", onChange);
  }, [query]);
  return matches;
}

function PromoMessage({ text, to, href }) {
  const cls = "underline-offset-4 hover:underline hover:text-white";
  if (to) return <Link to={to} className={cls}>{text}</Link>;
  if (href)
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>
        {text}
      </a>
    );
  return <span>{text}</span>;
}

// The shop facts take every other slot on phones, so they show at the fold
// on every page without crowding a 360px line.
const TRUST_SLOT = "trust";
const PHONE_SLOTS = PROMO_MESSAGES.flatMap((_, i) => [TRUST_SLOT, i]);
const WIDE_SLOTS = PROMO_MESSAGES.map((_, i) => i);

// Fixed-height action line. md+: shop facts stay on the left, promos rotate
// on the right. Phones: one rotating slot that alternates facts and promos.
// Pauses on hover/focus so a link can be clicked or read; reduced-motion
// visitors see the facts (and on md+ the first promo) with no rotation.
// The home page's trust band says the same facts just below, so there the
// line carries only the promos, centred.
function PromoLine({ facts = true }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reduceMotion] = useState(() => matchesMedia("(prefers-reduced-motion: reduce)"));
  const wide = useMediaMatch(WIDE_QUERY);
  const slots = wide || !facts ? WIDE_SLOTS : PHONE_SLOTS;

  useEffect(() => setIndex(0), [wide, facts]);

  useEffect(() => {
    if (paused || reduceMotion || slots.length < 2) return undefined;
    const id = setInterval(() => setIndex((i) => (i + 1) % slots.length), PROMO_INTERVAL_MS);
    return () => clearInterval(id);
  }, [paused, reduceMotion, slots.length]);

  const slot = slots[index % slots.length];
  return (
    <section
      aria-label="Promotions"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="h-8 flex items-center bg-storefront-charcoal text-storefront-cream text-[11px] sm:text-xs px-4 sm:px-6 lg:px-8 tracking-wider"
    >
      <div className={`max-w-7xl mx-auto w-full flex items-center justify-center gap-6 ${facts ? "md:justify-between" : ""}`}>
        {wide && facts && <TrustHighlights variant="bar" className="flex-shrink-0" />}
        <div aria-live="polite" aria-atomic="true" className={`min-w-0 truncate text-center ${facts ? "md:text-right" : ""}`}>
          {slot === TRUST_SLOT ? (
            <TrustHighlights variant="bar" className="justify-center" />
          ) : (
            <PromoMessage {...PROMO_MESSAGES[slot]} />
          )}
        </div>
      </div>
    </section>
  );
}

const SHORTCUT_HINT =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? "⌘K"
    : "Ctrl K";

function SearchBox({ onOpen, className = "" }) {
  return (
    <button
      type="button"
      aria-label="Search products"
      onClick={onOpen}
      className={`flex items-center gap-3 w-full h-10 px-4 bg-storefront-card border border-storefront-border rounded-md text-sm text-storefront-muted hover:border-storefront-gold transition-colors cursor-text ${className}`}
    >
      <Search size={17} className="flex-shrink-0 text-storefront-warm" aria-hidden="true" />
      <span className="flex-1 text-left truncate">Search sarees, lehengas, kurtis…</span>
      <kbd className="hidden lg:inline font-sans text-[10px] text-storefront-muted border border-storefront-border rounded px-1.5 py-0.5">
        {SHORTCUT_HINT}
      </kbd>
    </button>
  );
}

export default function StorefrontHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const location = useLocation();
  const { itemCount, openCart } = useCart();
  const { count: wishlistCount } = useWishlist();
  const { user } = useStorefrontAuth();
  const collapsed = useHeaderCollapse(menuOpen);

  useEffect(() => {
    setMenuOpen(false);
    setSearchOpen(false);
  }, [location]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Cmd/Ctrl-K toggles search, command-palette style.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Phones: the header sticks 32px up, so the promo line (h-8 below md)
  // scrolls away and the logo row stays. The search row is its own sticky
  // strip right under the logo row (56px + 1px border); scrolling down
  // slides it up behind the logo row with a transform, so nothing below
  // moves, and the logo row's search icon takes over. md+ is unchanged.
  // Short screens (landscape phones) never stick: the header would cover
  // half the page.
  return (
    <>
      <header
        className={`sticky -top-8 md:top-0 short:static z-50 bg-storefront-cream font-sans transition-shadow duration-200 ${
          scrolled ? (collapsed ? "shadow-sm" : "md:shadow-sm") : ""
        }`}
      >
        <PromoLine facts={location.pathname !== "/"} />

        {/* Main row: logo · search · icons. On phones its border only shows
            once the search row below has tucked away. */}
        <div
          className={`border-b ${
            collapsed ? "border-storefront-border" : "border-transparent md:border-storefront-border"
          }`}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 md:h-[72px] flex items-center justify-between gap-4 lg:gap-8">
            <div className="flex items-center gap-1 flex-shrink-0">
              {/* Mobile hamburger */}
              <button
                aria-label={menuOpen ? "Close menu" : "Open menu"}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
                className={`md:hidden -ml-2 ${ICON_LINK}`}
              >
                {menuOpen ? <X size={22} /> : <Menu size={22} />}
              </button>

              <Link to="/" className="flex items-center gap-2.5">
                {/* Bare "BC" letters, no ring (owner 2026-10-25): the full logo's
                    filigree shrinks the letters to illegible at header height.
                    rem sizing so it scales with zoom. */}
                <img
                  src="/logo-monogram.png"
                  alt="Bindal's Creation"
                  width={210}
                  height={256}
                  className="h-11 md:h-14 w-auto object-contain"
                />
                <span className="hidden sm:block font-display font-semibold text-lg md:text-xl text-storefront-charcoal leading-tight">
                  Bindal's<br />
                  <span className="text-storefront-gold">Creation</span>
                </span>
              </Link>
            </div>

            <SearchBox
              onOpen={() => setSearchOpen(true)}
              className="hidden md:flex max-w-xl"
            />

            <div className="flex items-center gap-1 sm:gap-2 flex-shrink-0">
              {/* Search stays one tap away while the search row is tucked away. */}
              <button
                type="button"
                aria-label="Search products"
                aria-hidden={!collapsed}
                tabIndex={collapsed ? 0 : -1}
                onClick={() => setSearchOpen(true)}
                className={`md:hidden ${ICON_LINK} transition-opacity duration-200 motion-reduce:transition-none ${
                  collapsed ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
              >
                <Search size={20} />
              </button>

              <Link to="/wishlist" aria-label="Wishlist" className={ICON_LINK}>
                <Heart size={20} />
                {wishlistCount > 0 && (
                  <span className={BADGE}>{wishlistCount > 99 ? "99+" : wishlistCount}</span>
                )}
              </Link>

              <Link
                to={user ? "/account" : "/login"}
                aria-label={user ? "Account" : "Sign in"}
                className={ICON_LINK}
              >
                <User size={20} />
              </Link>

              <button aria-label="Cart" onClick={openCart} className={ICON_LINK} data-cart-target>
                <ShoppingBag size={20} />
                {itemCount > 0 && (
                  <span className={BADGE}>{itemCount > 99 ? "99+" : itemCount}</span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Desktop category row */}
        <nav
          aria-label="Categories"
          className="hidden md:block border-b border-storefront-border bg-storefront-card"
        >
          <ul className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-11 flex items-center justify-center gap-4 lg:gap-9">
            {NAV_LINKS.map(({ label, to, highlight }) => (
              <li key={label}>
                <Link
                  to={to}
                  className={`whitespace-nowrap text-[13px] tracking-wide transition-colors duration-150 ${
                    highlight
                      ? "font-semibold text-storefront-gold hover:text-storefront-gold-dark"
                      : "font-medium text-storefront-charcoal hover:text-storefront-gold"
                  }`}
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />
      </header>

      <div
        data-mobile-search-row
        aria-hidden={collapsed}
        className={`md:hidden sticky top-[57px] short:static z-40 font-sans transition-[transform,visibility] duration-200 ease-out motion-reduce:transition-none ${
          collapsed ? "-translate-y-full invisible" : ""
        }`}
      >
        {/* Mobile search row */}
        <div className={`bg-storefront-cream border-b border-storefront-border px-4 pb-2.5 ${scrolled ? "shadow-sm" : ""}`}>
          <SearchBox onOpen={() => setSearchOpen(true)} className="h-9" />
        </div>

        {/* Mobile drawer */}
        {menuOpen && (
          <nav
            aria-label="Mobile menu"
            className="md:hidden bg-storefront-cream border-b border-storefront-border max-h-[calc(100dvh-8rem)] overflow-y-auto"
          >
            <ul className="flex flex-col px-4 py-2">
              {[...NAV_LINKS, ...DRAWER_LINKS].map(({ label, to, highlight }, i) => (
                <li
                  key={label}
                  className={`border-b border-storefront-border last:border-0 ${
                    i === NAV_LINKS.length ? "border-t-4 border-t-storefront-border/60" : ""
                  }`}
                >
                  <Link
                    to={to}
                    className={`block py-3 px-2 text-sm transition-colors ${
                      highlight
                        ? "font-semibold text-storefront-gold"
                        : "font-medium text-storefront-charcoal hover:text-storefront-gold"
                    }`}
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </>
  );
}
