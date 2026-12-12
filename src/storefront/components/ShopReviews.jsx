import React, { useState } from "react";
import { ArrowUpRight, Star } from "lucide-react";
import useShopReviews from "../hooks/useShopReviews";
import { pickProductReviews, reviewPhotoUrl } from "../lib/shopReviews";
import { GOOGLE_REVIEWS_URL } from "../lib/siteConfig";

// Home shows the newest few: two rows of three on desktop, a swipe row on phones.
const HOME_COUNT = 6;
// Longer texts start clamped to five lines with a toggle; shorter ones never need it.
const CLAMP_FROM_CHARS = 220;

const monthYear = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" });
function formatReviewDate(date) {
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : monthYear.format(d);
}

function Stars({ rating }) {
  return (
    <span role="img" aria-label={`Rated ${rating} out of 5`} className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          size={14}
          strokeWidth={1.5}
          aria-hidden="true"
          className={n <= rating ? "fill-storefront-gold text-storefront-gold" : "text-storefront-border"}
        />
      ))}
    </span>
  );
}

function ReviewCard({ review }) {
  const [expanded, setExpanded] = useState(false);
  const photo = reviewPhotoUrl(review.photo_paths?.[0]);
  const long = (review.body?.length ?? 0) > CLAMP_FROM_CHARS;
  const date = formatReviewDate(review.review_date);
  const where = [review.city, review.occasion].filter(Boolean).join(" · ");
  const bodyId = `review-body-${review.id}`;
  const rating = Number.isInteger(review.rating) && review.rating >= 1 && review.rating <= 5 ? review.rating : null;

  return (
    <li className="flex w-[82%] max-w-[340px] flex-shrink-0 snap-start flex-col overflow-hidden border border-storefront-border/70 bg-white md:w-auto md:max-w-none">
      {photo && (
        <img
          src={photo}
          alt={`Shared by ${review.reviewer_name} with their review`}
          width={600}
          height={450}
          loading="lazy"
          decoding="async"
          className="aspect-[4/3] w-full bg-storefront-cream object-cover"
        />
      )}
      <figure className="flex flex-1 flex-col gap-3 p-5">
        {rating && <Stars rating={rating} />}
        <blockquote>
          <p
            id={bodyId}
            className={`whitespace-pre-line font-sans text-[15px] leading-relaxed text-storefront-warm ${long && !expanded ? "line-clamp-5" : ""}`}
          >
            {review.body}
          </p>
        </blockquote>
        {long && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={bodyId}
            onClick={() => setExpanded((v) => !v)}
            className="-my-2 self-start py-2 font-sans text-[13px] font-medium text-storefront-gold underline-offset-4 hover:underline focus-visible:underline"
          >
            {expanded ? "Show less" : "Read more"}
          </button>
        )}
        <figcaption className="mt-auto border-t border-storefront-border/60 pt-3 font-sans text-xs leading-snug text-storefront-muted">
          <span className="block text-sm font-semibold text-storefront-charcoal">{review.reviewer_name}</span>
          {where && <span className="mt-0.5 block">{where}</span>}
          <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {date && <span>{date}</span>}
            {review.source === "google" &&
              (review.google_review_url ? (
                <a
                  href={review.google_review_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-medium text-storefront-charcoal underline-offset-4 hover:text-storefront-gold hover:underline"
                >
                  Google review
                  <ArrowUpRight size={12} aria-hidden="true" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              ) : (
                <span className="font-medium text-storefront-charcoal">Google review</span>
              ))}
          </span>
        </figcaption>
      </figure>
    </li>
  );
}

function ReviewList({ reviews, label }) {
  return (
    // Swipe row with snap on phones (cards peek so the row reads as scrollable); grid from md.
    // Cards keep their own height (items-start), so one photo card does not stretch short texts into empty boxes.
    <ul
      aria-label={label}
      className="-mx-4 flex items-start snap-x snap-mandatory gap-4 overflow-x-auto scroll-px-4 px-4 pb-2 sm:-mx-6 sm:scroll-px-6 sm:px-6 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0 md:pb-0 lg:gap-6"
    >
      {reviews.map((r) => (
        <ReviewCard key={r.id} review={r} />
      ))}
    </ul>
  );
}

function SectionHeading({ id, children }) {
  return (
    <div className="flex items-center gap-3">
      <div className="h-px w-8 bg-storefront-gold/50" aria-hidden="true" />
      <h2 id={id} className="font-display text-2xl font-semibold text-storefront-charcoal lg:text-3xl">
        {children}
      </h2>
    </div>
  );
}

// "What our customers say" on Home. Hidden entirely while there are no published reviews.
export function HomeShopReviews() {
  const reviews = useShopReviews();
  if (reviews.length === 0) return null;
  return (
    <section aria-labelledby="shop-reviews-heading" className="bg-storefront-cream px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 lg:mb-8">
          <SectionHeading id="shop-reviews-heading">What our customers say</SectionHeading>
          {GOOGLE_REVIEWS_URL && (
            <a
              href={GOOGLE_REVIEWS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-sans text-[11px] uppercase tracking-[0.15em] text-storefront-charcoal transition-colors hover:text-storefront-gold"
            >
              See all reviews on Google
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          )}
        </div>
        <ReviewList reviews={reviews.slice(0, HOME_COUNT)} label="Customer reviews" />
      </div>
    </section>
  );
}

// Product page: reviews of this piece when there are any, else the latest shop reviews, labelled
// as such so nobody reads them as reviews of the piece. Hidden while there are none at all.
export function ProductShopReviews({ productId }) {
  const all = useShopReviews();
  if (all.length === 0) return null;
  const { kind, reviews } = pickProductReviews(all, productId);
  return (
    <section aria-labelledby="product-reviews-heading" className="mt-20">
      <div className="mb-6">
        <SectionHeading id="product-reviews-heading">{kind === "product" ? "Reviews of this piece" : "Shop reviews"}</SectionHeading>
        {kind === "shop" && (
          <p className="mt-2 font-sans text-sm text-storefront-muted">
            What customers say about our shop, not about this piece.
          </p>
        )}
      </div>
      <ReviewList reviews={reviews} label={kind === "product" ? "Reviews of this piece" : "Shop reviews"} />
    </section>
  );
}
