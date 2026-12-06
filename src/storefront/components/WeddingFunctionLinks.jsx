import React, { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { WEDDING_FUNCTION_SLUGS, getCollection } from "../lib/collections";

const FUNCTIONS = WEDDING_FUNCTION_SLUGS.map(getCollection);

/**
 * One row of links to the wedding function pages, in function order, title
 * only. With a heading it is the home page band; without, the compact row at
 * the top of Shaadi Shimmer and of each function page, with the current page
 * marked. Scrolls sideways on phones, one row of eight from lg up.
 */
export default function WeddingFunctionLinks({ heading = null, currentSlug = null }) {
  // The compact row sits above a product list, so it stays short.
  const size = heading ? "min-h-[48px] py-2.5 text-base" : "min-h-[40px] py-1.5 text-sm";
  const listRef = useRef(null);

  // On a phone the current page can sit past the screen edge: centre it in the row, without moving the page.
  useEffect(() => {
    const list = listRef.current;
    const current = list?.querySelector('[aria-current="page"]')?.parentElement;
    if (current) list.scrollLeft = current.offsetLeft - (list.clientWidth - current.offsetWidth) / 2;
  }, [currentSlug]);

  const row = (
    <ul
      ref={listRef}
      className="scrollbar-hide relative -mx-4 flex gap-2 overflow-x-auto px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-8 lg:gap-3 lg:overflow-visible lg:px-0"
    >
      {FUNCTIONS.map(({ slug, title }) => {
        const current = slug === currentSlug;
        return (
          <li key={slug} className="flex-shrink-0 lg:flex-shrink">
            <Link
              to={`/collections/${slug}`}
              aria-current={current ? "page" : undefined}
              className={`flex h-full ${size} items-center justify-center border px-4 text-center font-display font-semibold leading-tight transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-storefront-gold focus-visible:ring-offset-2 whitespace-nowrap lg:whitespace-normal lg:px-3 ${
                current
                  ? "border-storefront-charcoal bg-storefront-charcoal text-storefront-cream"
                  : "border-storefront-border bg-white text-storefront-charcoal hover:border-storefront-gold hover:text-storefront-gold"
              }`}
            >
              {title}
            </Link>
          </li>
        );
      })}
    </ul>
  );

  if (heading) {
    return (
      <section aria-labelledby="wedding-functions-heading" className="bg-storefront-cream py-10 sm:py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <h2
            id="wedding-functions-heading"
            className="mb-5 font-display text-2xl font-semibold text-storefront-charcoal sm:text-3xl"
          >
            {heading}
          </h2>
          {row}
        </div>
      </section>
    );
  }

  return (
    <nav aria-label="Wedding functions" className="border-b border-storefront-border bg-storefront-cream">
      <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6 lg:px-8">{row}</div>
    </nav>
  );
}
