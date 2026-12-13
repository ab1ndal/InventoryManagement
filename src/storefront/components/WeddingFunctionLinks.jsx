import React, { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { WEDDING_FUNCTION_SLUGS, getCollection } from "../lib/collections";
import { loadHindiFont } from "../lib/hindiFont";

const FUNCTIONS = WEDDING_FUNCTION_SLUGS.map(getCollection);

// Home band only. Each function is written in Hindi the way a shaadi card lists its programme,
// with the page name in English letters and the plain function under it, for anyone who does not
// read Devanagari.
const PROGRAMME = {
  engagement: { hindi: "रिश्ता पक्का", plain: "Engagement" },
  haldi: { hindi: "गेंदा फूल हल्दी", plain: "Haldi" },
  mehendi: { hindi: "मेहंदी मस्ती", plain: "Mehendi" },
  sangeet: { hindi: "संगीत सितारे", plain: "Sangeet" },
  bhaat: { hindi: "मामा का भात", plain: "Bhaat" },
  shaadi: { hindi: "धूमधाम शादी", plain: "Wedding day" },
  "cocktail-reception": { hindi: "रंगीन रात", plain: "Reception" },
  "nayi-dulhan": { hindi: "नई नवेली", plain: "Bridal trousseau" },
};
const HINDI_TEXT = Object.values(PROGRAMME)
  .map(({ hindi }) => hindi)
  .join("");

// Two columns on phones so all eight show without a sideways scroll, four from sm up.
// Ruled like a card's programme, not boxed.
function Programme() {
  useEffect(() => loadHindiFont(HINDI_TEXT), []);
  return (
    <ol className="grid grid-cols-2 gap-x-4 sm:grid-cols-4 sm:gap-x-6">
      {FUNCTIONS.map(({ slug, title }) => {
        const { hindi, plain } = PROGRAMME[slug];
        return (
          <li key={slug} className="border-t border-storefront-border">
            <Link
              to={`/collections/${slug}`}
              className="group flex flex-col pb-5 pt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-storefront-gold focus-visible:ring-offset-2"
            >
              <span
                lang="hi"
                className="font-hindi text-xl leading-snug text-storefront-charcoal transition-colors duration-150 group-hover:text-storefront-gold sm:text-2xl"
              >
                {hindi}
              </span>
              <span className="mt-1 font-sans text-sm font-medium text-storefront-charcoal">{title}</span>
              <span className="font-sans text-xs text-storefront-warm">{plain}</span>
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
          <div className="mt-5">
            <Programme />
          </div>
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
