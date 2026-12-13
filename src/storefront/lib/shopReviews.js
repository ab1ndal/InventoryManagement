import { supabase } from "lib/supabaseClient";

// Reviews the owner collected (from customers in the shop, or copied from Google), published from
// admin. The view holds only published rows. Ratings are shown one review at a time only: no
// average, no count, and no Review/AggregateRating structured data (Google treats self-collected
// shop reviews shown as stars in search as self-serving).
export const SHOP_REVIEWS_VIEW = "shop_reviews_public";
export const REVIEW_PHOTOS_BUCKET = "review-photos";
const COLUMNS =
  "id, source, reviewer_name, city, rating, body, occasion, review_date, photo_paths, product_id, google_review_url";

// How many shop reviews a product page shows when none are of that piece.
export const PDP_SHOP_REVIEW_COUNT = 3;

let pending = null;

// Every published review, newest first, read once per page load and shared by every section.
// Any failure (the view not deployed yet, offline) reads as no reviews, so sections just hide.
export function loadShopReviews() {
  if (!pending) {
    // Started inside a promise so even a synchronous client error lands in the catch below and
    // never breaks the page that asked.
    pending = Promise.resolve()
      .then(() =>
        supabase
          .from(SHOP_REVIEWS_VIEW)
          .select(COLUMNS)
          .order("review_date", { ascending: false })
          .order("id", { ascending: false })
      )
      .then(({ data, error }) => {
        if (error) throw error;
        return Array.isArray(data) ? data : [];
      })
      .catch((error) => {
        console.warn("shop reviews failed to load; hiding reviews", { error });
        return [];
      });
  }
  return pending;
}

export function resetShopReviewsCache() {
  pending = null;
}

// The product page's reviews: those of this piece when there are any, otherwise the latest shop
// reviews, flagged so the page can say they are about the shop and not the piece.
export function pickProductReviews(reviews, productId) {
  const ofPiece = productId ? reviews.filter((r) => r.product_id === productId) : [];
  if (ofPiece.length) return { kind: "product", reviews: ofPiece };
  return { kind: "shop", reviews: reviews.slice(0, PDP_SHOP_REVIEW_COUNT) };
}

export function reviewPhotoUrl(path) {
  if (!path) return null;
  return supabase.storage.from(REVIEW_PHOTOS_BUCKET).getPublicUrl(path).data.publicUrl;
}
