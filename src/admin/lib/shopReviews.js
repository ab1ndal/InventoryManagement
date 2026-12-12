// src/admin/lib/shopReviews.js
// Shop reviews the owner collects (customer reviews sent on WhatsApp, selected Google
// reviews) for the storefront. Functions take the Supabase client as a parameter.
//
// Photos live in the public review-photos bucket under {reviewId}/. The page uploads
// them before writing the row, so a failed row write removes the photos it just put up.

import { normalizeProductCode } from "./products.js";

export const REVIEW_BUCKET = "review-photos";
export const REVIEW_SOURCES = ["customer", "google"];
export const REVIEW_STATUSES = ["draft", "published", "hidden"];

const COLUMNS =
  "id, source, reviewer_name, city, rating, body, occasion, review_date, photo_paths, product_id, google_review_url, consent_confirmed, status, created_at, updated_at";

const blank = (v) => String(v ?? "").trim() === "";

/**
 * Plain-words reasons a review cannot be saved (or published), keyed by field.
 * Empty object = fine. Saving a draft without consent is allowed; publishing a
 * customer review is not, matching the database check.
 */
export function validateReview(values, { publish = false } = {}) {
  const errors = {};
  if (!REVIEW_SOURCES.includes(values.source)) errors.source = "Choose where the review came from.";
  if (blank(values.reviewer_name)) errors.reviewer_name = "Reviewer name is required.";
  if (blank(values.body)) errors.body = "Review text is required.";
  if (blank(values.review_date) || Number.isNaN(Date.parse(values.review_date))) {
    errors.review_date = "Review date is required.";
  }
  if (!blank(values.rating)) {
    const rating = Number(values.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      errors.rating = "Rating must be a whole number from 1 to 5.";
    }
  }
  if (!blank(values.google_review_url)) {
    let url = null;
    try {
      url = new URL(String(values.google_review_url).trim());
    } catch {
      url = null;
    }
    if (!url || url.protocol !== "https:") {
      errors.google_review_url = "Google review link must start with https://";
    }
  }
  if (publish && values.source === "customer" && !values.consent_confirmed) {
    errors.consent_confirmed =
      "Cannot publish: the customer has not agreed to show this review on our website. Tick the consent box once they have, or save it as a draft.";
  }
  return errors;
}

/** Form values → table row. Empty optional fields become null. */
export function reviewRow(values) {
  const text = (v) => (blank(v) ? null : String(v).trim());
  return {
    source: values.source,
    reviewer_name: String(values.reviewer_name).trim(),
    city: text(values.city),
    rating: blank(values.rating) ? null : Number(values.rating),
    body: String(values.body).trim(),
    occasion: text(values.occasion),
    review_date: values.review_date,
    product_id: text(values.product_id),
    google_review_url: values.source === "google" ? text(values.google_review_url) : null,
    consent_confirmed: Boolean(values.consent_confirmed),
  };
}

export async function listReviews(client) {
  const { data, error } = await client
    .from("shop_reviews")
    .select(COLUMNS)
    .order("review_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

/** Inserts when id is new, updates otherwise. */
export async function saveReview(client, { id, isNew, row }) {
  const query = isNew
    ? client.from("shop_reviews").insert({ id, ...row })
    : client.from("shop_reviews").update(row).eq("id", id);
  const { error } = await query;
  if (error) throw new Error(`Could not save review by ${row.reviewer_name}: ${error.message}`);
}

export async function setReviewStatus(client, id, status) {
  if (!REVIEW_STATUSES.includes(status)) throw new Error(`Unknown review status: ${status}`);
  const { error } = await client.from("shop_reviews").update({ status }).eq("id", id);
  if (error) throw new Error(`Could not set review ${id} to ${status}: ${error.message}`);
}

export async function deleteReview(client, review) {
  const { error } = await client.from("shop_reviews").delete().eq("id", review.id);
  if (error) throw new Error(`Could not delete review by ${review.reviewer_name}: ${error.message}`);
  await removeReviewPhotos(client, review.photo_paths ?? []);
}

/** Productid if it exists, else null. Codes are normalised the way slips write them. */
export async function findProductId(client, rawCode) {
  const code = normalizeProductCode(rawCode);
  if (!code) return null;
  const { data, error } = await client
    .from("products")
    .select("productid")
    .eq("productid", code)
    .maybeSingle();
  if (error) throw new Error(`Could not look up product ${code}: ${error.message}`);
  return data?.productid ?? null;
}

/** Uploads one already-shrunk photo; returns its path inside the bucket. */
export async function uploadReviewPhoto(client, reviewId, file) {
  const ext = file.type === "image/jpeg" ? "jpg" : (file.name.split(".").pop() || "jpg").toLowerCase();
  const path = `${reviewId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await client.storage
    .from(REVIEW_BUCKET)
    .upload(path, file, { contentType: file.type || "image/jpeg", upsert: false });
  if (error) throw new Error(`Photo ${file.name} did not upload: ${error.message}`);
  return path;
}

export async function removeReviewPhotos(client, paths) {
  if (!paths.length) return;
  const { error } = await client.storage.from(REVIEW_BUCKET).remove(paths);
  if (error) throw new Error(`Could not remove ${paths.length} review photo(s): ${error.message}`);
}

export function reviewPhotoUrl(client, path) {
  return client.storage.from(REVIEW_BUCKET).getPublicUrl(path).data.publicUrl;
}
