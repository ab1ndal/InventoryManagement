import React from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";

// Real store photo (owner's photos, 2026-10-25). Set to null to fall back to
// the text-only layout; never use a placeholder box.
const STORE_PHOTO_URL = "/store/store-sarees.webp";

// The shop's own facts, told once on the home page: where it is, since when, who picks the stock,
// plus sizes, and that exchanges happen here (policyContent.js: in store, within 7 days).
export default function BrandStory() {
  return (
    <section className="py-16 sm:py-20 bg-storefront-cream">
      <div
        className={`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 ${
          STORE_PHOTO_URL ? "grid grid-cols-1 md:grid-cols-2 gap-10 lg:gap-16 items-center" : ""
        }`}
      >
        {STORE_PHOTO_URL && (
          <img
            src={STORE_PHOTO_URL}
            alt="Inside the Bindal's Creation store"
            loading="lazy"
            decoding="async"
            className="aspect-[4/3] w-full object-cover rounded-sm"
          />
        )}

        <div className={STORE_PHOTO_URL ? "" : "max-w-2xl mx-auto text-center"}>
          <h2 className="font-display font-semibold text-storefront-charcoal text-[clamp(2rem,4vw,3rem)] leading-tight [text-wrap:balance] mb-4">
            Our shop at Sihani Gate, Ghaziabad, since 2017
          </h2>
          <div
            className={`space-y-3 font-sans text-base text-storefront-warm leading-relaxed mb-8 ${
              STORE_PHOTO_URL ? "max-w-md" : "max-w-xl mx-auto"
            }`}
          >
            <p>
              A family-run shop. Every saree, lehenga and suit is handpicked by us, and we keep{" "}
              <Link
                to="/collections/plus-size"
                className="text-storefront-charcoal underline decoration-storefront-charcoal/30 underline-offset-4 hover:text-storefront-gold hover:decoration-storefront-gold"
              >
                plus sizes up to 6XL
              </Link>
              .
            </p>
            <p>Ordered online? You can exchange it here, at the shop, within 7 days of delivery.</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
            <Link
              to="/about"
              className="group inline-flex items-center gap-2 text-storefront-charcoal font-sans text-[15px] font-medium border-b border-storefront-charcoal/30 hover:border-storefront-gold hover:text-storefront-gold pb-1 transition-colors"
            >
              Read our story
              <ArrowRight size={14} className="group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
            </Link>
            <Link
              to="/contact"
              className="inline-flex items-center text-storefront-charcoal font-sans text-[15px] font-medium border-b border-storefront-charcoal/30 hover:border-storefront-gold hover:text-storefront-gold pb-1 transition-colors"
            >
              Address and timings
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
