import React, { useId, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { CATEGORY_LINKS } from "../lib/siteConfig";

const TILES = [...CATEGORY_LINKS, { label: "Shop all", to: "/shop" }];

// A way forward from a page with nothing on it (empty cart or wishlist, a missing product, a 404):
// a search box and the header's category pages. The form keeps a real GET to /search so it works
// before the app has loaded; once it has, the app navigates without reloading.
export default function BrowseOptions({ onNavigate }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  // The closed cart drawer can hold a second copy on the same page.
  const inputId = useId();

  const submit = (e) => {
    e.preventDefault();
    const clean = query.trim();
    if (!clean) return;
    navigate(`/search?q=${encodeURIComponent(clean)}`);
    onNavigate?.();
  };

  return (
    <div className="mx-auto w-full max-w-md text-left">
      {/* Phones already show the header's search bar right above, so only wider screens get this one. */}
      <form
        action="/search"
        method="get"
        role="search"
        onSubmit={submit}
        className="hidden md:flex mb-5"
      >
        <label htmlFor={inputId} className="sr-only">
          Search products
        </label>
        <input
          id={inputId}
          type="search"
          name="q"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search sarees, lehengas…"
          className="min-w-0 flex-1 border border-storefront-border bg-white px-3 py-2 font-sans text-sm text-storefront-charcoal placeholder:text-storefront-muted focus:border-storefront-charcoal focus:outline-none"
        />
        <button
          type="submit"
          aria-label="Search"
          className="flex items-center border border-l-0 border-storefront-charcoal bg-storefront-charcoal px-3 text-storefront-cream hover:bg-storefront-warm transition-colors"
        >
          <Search size={16} />
        </button>
      </form>
      <p className="font-sans text-xs text-storefront-muted">
        <span className="md:hidden">Browse</span>
        <span className="hidden md:inline">Or browse</span>
      </p>
      <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {TILES.map((l) => (
          <li key={l.to}>
            <Link
              to={l.to}
              onClick={onNavigate}
              className="block border border-storefront-border px-2 py-2.5 text-center font-sans text-xs text-storefront-charcoal hover:border-storefront-charcoal transition-colors"
            >
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
