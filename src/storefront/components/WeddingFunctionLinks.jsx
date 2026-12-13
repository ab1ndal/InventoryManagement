import React, { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { WEDDING_FUNCTION_SLUGS, getCollection } from "../lib/collections";

const FUNCTIONS = WEDDING_FUNCTION_SLUGS.map(getCollection);

// Home cards only. The page names are playful, so each card also says plainly which function it is,
// with a stripe in the colour that function is known for.
const PROGRAMME = {
  engagement: { plain: "Engagement", stripe: "#C2185B" },
  haldi: { plain: "Haldi", stripe: "#F2A900" },
  mehendi: { plain: "Mehendi", stripe: "#4F7A28" },
  sangeet: { plain: "Sangeet", stripe: "#8E24AA" },
  bhaat: { plain: "Bhaat", stripe: "#E8711A" },
  shaadi: { plain: "Wedding day", stripe: "#9B1B1B" },
  "cocktail-reception": { plain: "Reception", stripe: "#283593" },
  "nayi-dulhan": { plain: "Bridal trousseau", stripe: "#D98C9A" },
};

// Phones: a sideways row of fixed-width cards, each with two lines of room for the title so one-line
// and two-line names leave the cards the same height. lg: two rows of four, wide enough for one line.
function ProgrammeCards() {
  return (
    <ol className="scrollbar-hide -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0">
      {FUNCTIONS.map(({ slug, title }, i) => {
        const { plain, stripe } = PROGRAMME[slug];
        return (
          <li key={slug} className="w-[148px] flex-shrink-0 lg:w-auto">
            <Link
              to={`/collections/${slug}`}
              className="group flex h-full flex-col border border-storefront-border bg-white px-3.5 pb-3.5 pt-3 transition duration-200 hover:-translate-y-0.5 hover:border-storefront-gold hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-storefront-gold focus-visible:ring-offset-2"
              style={{ borderTop: `3px solid ${stripe}` }}
            >
              <span className="font-sans text-[11px] font-semibold tabular-nums tracking-wider text-storefront-gold">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="mt-1.5 min-h-[2.5em] font-display lg:min-h-0 text-base font-semibold leading-tight text-storefront-charcoal group-hover:text-storefront-gold">
                {title}
              </span>
              <span className="mt-1 font-sans text-xs text-storefront-warm">{plain}</span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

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
            className="font-display text-2xl font-semibold text-storefront-charcoal sm:text-3xl"
          >
            {heading}
          </h2>
          <p className="mb-5 mt-1 font-sans text-sm text-storefront-warm">From the rishta to the trousseau, in order.</p>
          <ProgrammeCards />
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
