# Shop reviews

Reviews of the shop, shown on the website: a "What our customers say" section on the home page, and under each product page (reviews of that piece if any, otherwise up to 3 latest shop reviews, labelled as reviews of the shop). Nothing shows while no review is published.

## Add a customer review

1. Ask the customer on WhatsApp if we may show their review (and photo, if any) on our website. Keep their "yes" message.
2. Admin > Reviews > Add review.
3. Source: Customer. Name in display form only: first name and surname initial (for example "Asha R."). City is optional.
4. Paste their words in Text. Fix spelling only; do not change meaning.
5. Rating is optional. Leave it empty if they did not give one; the site shows stars only when a rating is set.
6. Occasion (wedding, festival, ...) and product link are optional. Link a product only if the review is about that piece.
7. Add photos they sent (several allowed; the app shrinks them).
8. Tick "Customer agreed to show this on our website", then Publish.

## Consent rule

A customer review cannot be published without the consent tick. The app blocks it and the database rejects it too. A draft can be saved without consent while you wait for the customer's reply. If a customer asks to be removed, press Hide (or Delete to remove the photos too).

Never put phone numbers, addresses, order numbers or full surnames in the name or text.

## Google reviews

1. Open the review on the shop's Google profile and copy its share link.
2. Admin > Reviews > Add review, Source: Google. Copy the reviewer's display name (shorten to first name and initial), the text, the star rating and the review date. Paste the link in Google review URL.
3. The site labels it "Google review" and links back to Google.

Moderate Google reviews for spam, abuse and personal information, not by star rating: do not pick only 5-star reviews.

## What the site never does

- No average or total rating on the site.
- No review structured data for search engines (Google does not show stars for a shop's own reviews of itself).

## Setup (once)

Apply `schema/migration_shop_reviews.sql` in the Supabase SQL editor. It creates the `shop_reviews` table, the public `shop_reviews_public` view and the public `review-photos` storage bucket with admin-only upload.
