# Todo

Pruned 2026-10-29. Finished work lives in git history / PRs; this file keeps only what is open plus the
reference facts still needed.

## ▶ PICKUP (updated 2026-12-20; resume here)

2026-12-20: LIVE #331-#340 (phone search/size order, colour + manual-item clean-up with FKs, metre items no size,
  WhatsApp button steps aside from home counts on phones #340; regress 12/12 before+after). Pooja's Admin invite
  claimed (Google sign-in). Merged branches cleaned (local + remote). Kept on purpose: feat/feed-ai-text (#193 closed,
  AI feed text not wanted), fix/auto-refund-retry (local only, no PR, 12-12; probably superseded by gap B #291, check before deleting), feat/whatsapp-shop-alert
  (#229 open, worktree ../retail-inventory-wa).
  NEXT: smaller main script (222 KB, speed); behaviour data ~12-26; GSC duplicate recheck ~12-29; Staff role waits owner.

2026-12-12: LIVE #288-#297 (refund rules, behaviour events, trust badges + projection, gap B, exchange, cancel
  credit, dry-run commit fix) and #299 hero fits first screen + "Call the shop" (regress before/after no diff).
  LIVE later 12-12: #298 reviews (migration applied), #300 calm band, #301 wedding cards/no hero proof,
  #302 designs badge "in our shop" (owner applies schema/migration_trust_stats_shop_designs.sql -> 3,500+).
  OPEN: #303 home unslop (Hindi wedding programme) waits owner OK of Hindi strings; regress before/after merge.
  Unslop skills installed 12-12: plugin unslop@heydamir, ~/.claude/skills/no-ai-slop (marcosnovo skipped: hook on every edit).
  Google reviews auto-import: proposed Business Profile API route, owner undecided.
  Waiting: Black L BC25379 count (shop), AI "match the family" (plan in private
  audits/2026-12-12-trust-research/), behaviour data review ~2026-12-26.
  Cashfree support replied 2026-12-12: confirms auto refund of duplicate/late payments, refund total capped,
  no off switch. Gap B (#291) already handles all of it; no code change. Notes in api-notes-cashfree-gmail.md.
  Known nits (FAB overlap FIXED #340 2026-12-20): footer/top-bar contrast
  and 10-11px text (impeccable detect). impeccable sends usage telemetry; owner to decide `telemetry off`.

2026-12-06 late: MERGED + live (regress.sh 12/12 no diff): #273 checkout labels/autofill, #274 dead-end pages
  (search + category tiles), #275 Clarity loader (off until REACT_APP_CLARITY_ID set in Vercel) + GA4 digest
  (`node scripts/ga4-digest.mjs`, output in private audits/digests/), #276 colour row before size, #277 denser
  phone collection screen. 33 of 43 generic titles applied (atomic update; files in private audits/2026-12-06-titles/);
  10 flagged wait on shop check S5. Remote: 112 merged branches deleted; agent worktrees removed.
  Owner decisions 2026-12-06: no courier exchanges (site stays in-store only); new orders save customer title
  (ALREADY LIVE since #198, 2026-11-07: online_order_create uses display_title; the #278 agent misread it); colour filter most-common first (counts in get_shop_available_options);
  hide the extra search box on phones on dead-end pages; no wedding tile; privacy policy date -> 6 Dec 2026.
  Parked: abandoned-cart email (cart_items has 0 rows ever: all shoppers are guests).
  LATER SAME NIGHT: #278 LIVE (checkout-quote v32 + create-order v33 deployed; quote line = display_title; prices
  = baseline). #279 LIVE (phone hides extra dead-end search; privacy policy dated 6 Dec 2026). Clarity LIVE:
  project zp2f6t1zkx in Vercel REACT_APP_CLARITY_ID (prod), redeployed; tag loads on /, collections, checkout,
  not /admin. regress 12/12 after each. Owner kept: tappable struck-through variant options, promo line on phones.
  #280 LIVE 2026-12-06: colour filter most-common first (migration applied + `_migrations` row; regress 12/12).
  Clarity settings checked in Chrome: Balanced masking, GA4 linked, cookies + bot detection on; owner's own IP
  blocked; query params t + code masked.
  Clarity AI Visibility 2026-12-06: Brand names DONE (user entry "Bindals Creations" + 8 spelling variants, beside
  Clarity's auto "Bindal's Creation"; bare "Bindals" left out = other shop). Citation DONE 2026-12-07 (domain www locked;
  first read: 5 citations, homepage, query "bindals", 0 AI-referred sessions). Bot activity: skipped (owner 2026-12-06; site on
  Vercel, Clarity has no Vercel option, Cloudflare move declined).
  GSC 2026-12-06: URL Inspection scan of 925 sitemap URLs: 796 indexed, 64 unknown, 33 stale noindex (live pages
  now index,follow since #265; need recrawl), 32 discovered/crawled-not-indexed. 8 new lehengas requested in GSC UI
  (via Chrome); BC252867 held for S4 price. Queue for ~10/day: ~/dev/BindalsCreation/audits/2026-12-06-indexing/QUEUE.md
  (order: stale noindex, then unknown, then not-indexed). Re-scan: node inspect.mjs pattern (fetch, 5 parallel).
  Daily 9:00 PST launchd job requests 10/day (owner OK 2026-12-06): ~/dev/BindalsCreation/gsc-indexing/ (run.sh,
  pick.mjs, queue.txt 118 left, requested.tsv, hold.txt = BC252867, runs/<date>.log); removes itself when queue empty.
  NEXT: (0) Check runs/<date>.log after first 9:00 run (2026-12-07); release BC252867 from hold.txt after S4. (1) Next week: `node scripts/ga4-digest.mjs` (view_item data from 2026-12-07) + watch Clarity
  recordings of phone shoppers. (2) Titles: 10 flagged wait on OWNER-QUESTIONS S5. (3) Porter (owner form).

2026-12-06 evening: MERGED + live (regress.sh no diff after each): #268 cleanup, #269 GA4 ecommerce events (live hits
  seen), #271 one checkout total + WhatsApp bubble hidden on cart/checkout/drawer, #267 men's pages (jodhpuri-suits,
  nehru-jackets, coat-pant-suits). #266 Standard air swap LIVE (owner deployed 4 functions 20:45 UTC; 12-pincode re-quote identical to baseline, no city met the air rule):
  25 tall (9:16, 2:3) photos re-cropped to 3:4 LIVE (owner OK): new `_3x4` files in bucket mockups, productimages
  switched; rollback SQL + scripts in ~/dev/BindalsCreation/audits/2026-12-06-recrop/. PR #270 (adaptive contain
  fallback for tall photos) MERGED + live 2026-12-06 (owner: keep generator sizes as today; regress no diff).
  New lehengas titled (BC252864/867, BC25208-217) + colour renames; 14 new lehenga URLs unknown to Google, owner
  requests indexing manually (10/day). Men page names OK (owner 2026-12-06); SJ-3P + S3P added to /collections/men (#272 LIVE).

Shipped and live 2026-12-05: #244 Monthly Sales paging + expired discounts, #245 gift code cap (10%, max 1,000),
#246 GET500 promo removed, #247 Vouchers tab removed + Google review line in bill WhatsApp, #248 /collections/groom
and /collections/wedding-guest, #249 home rails in-stock only, #250 Dashboard one RPC (migration applied + recorded)
+ clarity fixes + salesperson table removed, #251 admin page loads faster (Inventory parallel paging, guard dedupe).

MERGED 2026-12-06 (owner: "Lets merge all the PRs"; regress.sh before/after each, no diff): #261 home rails
  (live: 96 product links, no repeats), #262 wedding Featured order, #265 noindex-on-error + price-led snippets
  (live meta checked). Request indexing for the * products in audits/2026-12-05-seo/REPORT.md now.
  8 wedding pages: all "Submitted and indexed" by Google on 2026-12-06 (URL Inspection) - no request needed.
MERGED 2026-12-06 (owner OK): #263 Newest by added_seq (migration applied + `_migrations` row; anon read OK) and
  #264 Express (migration applied + recorded, checkout-quote / create-order / admin-order-action deployed, then merged;
  live quote: Bengaluru Std 300 / Exp 520 3 days sooner; Mumbai + Delhi no Express). regress.sh no diff after each.
  First real Express order not seen yet.
  - DONE: Standard air swap (#266), GA4 ecommerce events (#269), men's pages (#267, #272).
  - OPEN: unique titles. 2026-12-06 live count: 43 visible products have no title_detail; 31 share 8 titles.
  - OPEN: replay the stalled Delhi mobile checkout.

NEXT 1: Shopper UX fixes (owner picked 3 of 4, 2026-12-05; "sold-out last" NOT chosen). Owner rule: OK as long as
  no regression -> run ~/dev/BindalsCreation/audits/2026-12-05-ux/regress.sh before AND after every merge (12 live
  checks: status + content + region); revert at once if any differs.
  - DONE: server region bom1 LIVE (#256): uncached TTFB 1.1-1.9 s -> 0.35-0.47 s (from US); 12/12 checks same.
  - DONE: size guide by category LIVE (#257): men chest/waist, women bust, kids age; link hidden on Free Size /
    Unstitched / Semi-stitched. Open (owner): kids KP codes "6|26" second number meaning; add Trousers/Jeans/dhoti/
    safari sets to men's guide?; OK to hide guide on Semi-stitched?
  - DONE: Add opens cart drawer, Checkout primary, phone toasts top-center LIVE (#258, 2026-12-05): 2250 tests pass
    on merged main; regress.sh 12/12 same before/after; iPhone 13 live check: Add -> drawer with CHECKOUT + View
    cart link, test item removed after.
  - DONE: Pay button shows no amount before pincode LIVE (#259, 2026-12-05).
  - DONE 2026-12-06: median courier + delivery date LIVE (#260). Charge = median of good-rated (rating, RTO >= 4)
    SURFACE couriers (air only if no surface); checkout "Arrives <1st open day + etd> - <2nd open day + etd + 2>";
    shop closed Tuesday; orders.promised_by (migration applied + recorded); Choose shipper shows promise + Late tags.
    Functions checkout-quote v29+, create-order, admin-order-action, run-jobs redeployed. Live quotes (2,695 item):
    201001 150, 110001 180, 226001 270, 560001 300, 781001 250, 400001 520 (Mumbai high: check courier list on a real
    order). Fallback slabs still cheapest-based (owner: keep for now). Checkout UI not seen live (needs sign-in).
    Shop CLOSED TUESDAY (owner 2026-12-05): shop processing days skip Tuesday; courier days do not.
  - DONE: Express shipping LIVE (#264). Rules: Express is NOT free above Rs 5,000 (Standard stays free there);
    Standard = median good surface, air if <= Rs 50 dearer and >= 2 days faster, air if no surface (Mumbai);
    Express shown only if fastest good air >= 2 days faster than Standard. First real Express order not seen yet.
  - DONE: wedding Featured round-robin (#262) and Newest by real recency (#263).
  - NEXT SESSION (owner 2026-12-06): Porter Express for Delhi NCR (110/121/122/201): surface already 2 days there, air no
    faster, Porter = only faster local option. Owner 2026-12-06 (later): WANTS faster local delivery -> integrate Porter API in a NEW session (start with integration options research, then build). Path: owner submits form at
    porter.in/api-integrations -> UAT key -> live fare quote at checkout (needs lat/lng geocoding of address,
    2-wheeler 20 kg). Open: fee (live fare vs zone flat fee), promise (next open day vs same-day cutoff),
    Ghaziabad -> Delhi/Gurgaon cross-city on 2-wheeler. Notes: docs/superpowers/specs/2026-12-01-api-notes-porter.md.
  - DONE: shipping-cost mismatch (one checkout total) + WhatsApp bubble hidden in buying path (#271).
  - NEXT: remaining report ideas: autofill, saree blouse line, red in filter. Report (private, GA4 figures):
    ~/dev/BindalsCreation/audits/2026-12-05-ux/REPORT.md.
  Wedding pages LIVE 2026-12-05 (#252). Wedding is PERMANENT: no season wording, no hub page, no header link.

NEXT 2: Refactor audit items 1-3 (private report ~/dev/BindalsCreation/audits/2026-12-05-refactor/REPORT.md):
  1. DONE 2026-12-05: bill_delete_draft RPC LIVE (#255), migration applied + recorded.
  2. DONE: ProductTable paging throws/logs on any failed read (#251 id reads, #268 visible page, with tests).
  3. Unpaged reads stopping at 1000: DONE, LIVE 2026-12-05 (#253 customer form, #254 home category band).
  DONE #268: react-datepicker, web-vitals, dead Navbar.js removed (plotly.js stays: required peer of react-plotly.js).
  Later: shared bill_save payload (app + CLI readable errors), Monthly Sales + customer spend to SQL, two toast
  systems, duplicated helpers.
  CustomerTable shows zero spend (not an error) if its bills read fails.
- InventoryPage still reads profiles itself (could reuse guard profile). ~300 ms lazy-load after guard.

Other open:
- Merchant Center: 8 products image_link_internal_error_fallback (not disapproved). Recheck ~2026-12-12; ?v=2 in
  src/seoRender/feed.js feedItem only if stuck/disapproved.
- Owner/staff: OWNER-QUESTIONS.md S1-S3 (lehenga colours, Rohit size, supplier catch-up); drafts FY26-000494, -000498;
  PR #243 OAuth, PR #229 WhatsApp number, Google Ads.
- BC25022 still has price 0 in admin (checked 2026-12-06), so it stays hidden: owner to set the price.
- Mockup generator: https://garment-mockup-gen.vercel.app

Owner approvals standing: review-then-merge agent PRs one at a time, verify live after each. Prod migrations still
need explicit OK per change. Gotchas: public repo (no business figures in commits/PRs); edge deploy needs
`--use-api --import-map supabase/functions/deno.json`; agent worktrees lack node_modules/.env (symlink node_modules,
dummy REACT_APP_SUPABASE_*); a PR touching same files as a just-merged one conflicts - merge main in, no force-push;
live admin check = scratchpad tour/nav.mjs pattern (memory reference_admin_screenshot_tour).

## ▶ RIGHT NOW (2026-11-05)

Nothing is broken or urgent. Newest changes are live but not all proven on real use.

Owner:
- [ ] Admin check (~5 min) at `/admin/bills`: full-name customer search; wrong payment shows the red box; Final Amount
      over 30% off shows the warning. Do not confirm a real bill.
- [ ] Send the shop questions as one WhatsApp batch (ask Claude to format them).
- [ ] Later: one accountant session; name one complaints contact for the website.

Waiting, nothing to do:
- Merchant Center review of the 25 test products (feed `?sample=25`). "Found by Google" is hidden on purpose. Do not
  turn on automatic image improvements.
- First real courier lookup by `tracking-sweeper`, about 09:17 UTC on 2026-11-05.

Claude, next:
- [x] 2026-12-05 gift code cap LIVE: migration applied + recorded, PR #245 merged, run-jobs v40 deployed.
      GET500 header promo removed (PR #246, live-checked).
- [x] 2026-12-05 (DONE #251) Admin latency (code-only, measured from US): Inventory 8.2 s = 12 sequential products_admin pages
      then 4 productsizecolors pages (fetch pages in parallel, variants alongside); every page ~1-2 s of
      claim_admin_invite + profiles (twice on superadmin routes) + order badge queries before content (run invite
      claim once at sign-in, role once, badges non-blocking); Customers loads customers then bills (parallel).
- [x] 2026-12-05 (DONE #250) Dashboard speed (owner approved migration): one RPC returning the period's bills + items with
      cost_price + salesperson ids as jsonb (security invoker; costs via variant_costs, which is is_admin()-filtered),
      replacing ~10 sequential requests (~8.6 s). Keep component logic unchanged. Same PR: no blank cards on
      "Add FY", stop margin line at current month, partial-month marker, "Unassigned" salesperson row,
      "bills entered up to <date>". Audit notes in this session's chat; profile script approach in memory
      reference_admin_screenshot_tour.
- [x] Transactional bill save, step 1: `bill_save` live and unused since PR #171 (2026-11-05). Rolled-back
      production run 2026-11-08 09:46 IST: 114 pass, 0 fail; afterwards no fixtures, counter FY26 BoS still 395, max
      billid 440 (the run used up about 25 bill ids, so the next bill id jumps; bill numbers unaffected). Plan in the owner's private audit folder.
- [ ] CLI gap (owner 2026-11-22): no way to edit or finalize an existing draft bill. `bill create` only makes new
      bills; drafts must be finished on the Bills screen. Slip 472 (FY26-000495) had to be finished through the
      browser (add 2 lines, Finalize). Add `bill draft add-line` / `bill finalize --number` (or `bill edit --spec`)
      on the same path as the screen's Edit Bill, then `bill pdf`.
- [ ] Transactional bill save, step 2: one supervised real paper slip through the admin CLI on `bill_save`, read
      back with `bill show`. Needs the CLI switched to the RPC first (small PR) and the owner's OK for the prod write.
- [x] Tracking sweep checked 2026-11-07: 22 cron runs since 2026-11-05, all succeeded (HTTP 200). WEB-000006 out-for-delivery and delivered both arrived by webhook (`courier-status`), so the sweep had nothing to fix; no open shipments now. A sweep-applied change is still unproven, only matters if a webhook is lost.
- [x] Bill PDFs: FY26-000394/395 (2026-11-07) are 175 KB each, down from 5-7 MB.
- [x] Vercel Oct 8 - Nov 7 (Hobby): Fast Data Transfer 3.29 GB of 100 GB, Fast Origin Transfer 370 MB of 10 GB. CLI `vercel metrics` needs Pro; read the dashboard usage page.
- [ ] PR #196 LIVE 2026-11-07: customer phone as +91 box + number box (no live reformat), "Add this customer" prefilled from the bill search. Owner to try on the next new customer. Supplier form same field, PR #197 LIVE 2026-11-07 (extra numbers stay free text, no +91: landlines).
- [x] (Full feed switched 2026-11-14) Merchant Center: fix what Google flags, then point the source at the full feed (778 items). Held 2026-11-04: review still running. AI labels: owner decided none (2026-11-06).
- [ ] Order emails: Gmail filed a real order's emails in Spam. PR #172 is live but unproven: both formats reached the Inbox on the one test account. Check placement on the next real orders. Own-domain sending is the lasting fix, not possible for now.
- [ ] Shiprocket Brand Name set to Bindals Creation 2026-11-04: confirm on the next Shiprocket email.

## PARKED by owner 2026-11-06 (do not start without the owner)

- Vercel "10 GB" warning: almost certainly Hobby Fast Origin Transfer, from `/images/*` passing every photo through
  Vercel since 2026-11-04 (#139). Vercel can't cache them: Supabase adds `set-cookie: __cf_bm`. Fix A = make the
  rewrite cacheable (rewrite-caching header + drop set-cookie, test on preview with GET, not HEAD) or a tiny image
  proxy function; fix B = point images back at Supabase (zero Vercel use, loses Google Images: Storage sends
  `x-robots-tag: none`). If the limit nears, do B at once. Cold Supabase misses take ~2 s per photo.
- Manual tracking number added after "Picked up": send the customer an email? Carrier links: not now. Edit after
  delivery: stays allowed.
- Storage (~16 GB, Supabase Pro so within quota): `mockups-temp` 8.2 GB = 1,536 unreviewed batch mockups for 716
  products with no photo (review, shrink to WebP, or drop and mark cards rejected). DONE 2026-12-06 (owner OK): archival PNGs in `mockups` deleted
  (5 GB freed) and mockup-generator stopped publishing them (its PR #22).
- Old bill PDFs: new ones are JPEG since #189 (expect ~0.2 MB; confirm on the next saved bill). Regenerating the 386
  stored 6 MB bills needs owner OK. Regenerate path leaves old `-v<timestamp>` files (17 orphans, 108 MB).
- Bill line discount in ₹ instead of % (deferred 2026-11-11): form state keeps `quickDiscountPct`, so ₹ entry
  round-trips through a 2-decimal % and drifts (₹100 on ₹2,995 → 3.34% → ₹100.03); CLI floors the % and leans on
  balance discount. DB already stores ₹ (`bill_items.discount_total`), so code-only, no migration: swap to a ₹ field
  in billUtils, ItemRow, ManualItemForm, InventoryPicker, InvoiceView, generateBillText, billPdf, BillingForm
  (rehydrate + 30% checks), admin/lib/bills.js; ~half day. Open question: on qty/MRP change, keep ₹ fixed
  (recommended, matches slip) or rescale.

Dropped 2026-11-05: real test orders. The first Shiprocket parcel (WEB-000006) was still in transit a week later in
the same pincode, so the shop delivers by its own means (Self delivery preselected, #187; tracking number #188) and
keeps Shiprocket for bulk.

## SEO / AEO (updated 2026-11-04)

**Refresh 2026-12-05** (private report ~/dev/BindalsCreation/audits/2026-12-05-seo/REPORT.md): 823 of 910 sitemap URLs
indexed (was 49 of 854), products 798 of 877; search ~12x per day vs baseline, non-brand demand is menswear (Japanese
coat pant, Jodhpuri, Nehru jacket). 8 wedding pages unknown to Google: request those first (list in report). Next code:
GA4 ecommerce events (view_item, item lists, items on add_to_cart, search), men's pages for Jodhpuri / Nehru jacket /
coat-pant (owner names), unique titles for 40 generic-title products, replay the stalled Delhi mobile checkout.

Plan and rules: `tasks/seo-aeo-plan.md`.

**Live 2026-11-04:** PRs #139 photos, #140 lazy private pages, #138 titles and alt text, #141 Merchant feed. Checked on production: photos
return `x-robots-tag: all`, sitemap lists 1,028 photos, feed has 778 valid items, no page errors or failed requests across 8 pages.

**Dev, next**
- [x] Vercel usage checked 2026-11-14 (Oct 15 - Nov 14, Hobby): Fast Data Transfer 3.62 GB of 100 GB, Fast Origin Transfer 435 MB of 10 GB, 60K function invocations, Active CPU 1h 21m. No limit concern. `vercel usage` CLI returns 404 on Hobby; read the dashboard. Still to do: one real checkout, because it now loads on demand.
- [x] Rich Results Test 2026-11-04: collection (Breadcrumbs, Carousels) and product (Product, Merchant, Breadcrumbs) valid; product has non-critical warnings.
- [x] Indexing requested 2026-11-04: kurta-pajama, about, contact, all-products. Search Console's page report was still dated 2026-10-22.
- [ ] Saree titles LIVE 2026-11-04: all 89 unique, final list in `tasks/title-drafts/sarees.json`. Wait 4 weeks of Search Console data, then decide on other categories. Check recorded colours against photos first.
- [ ] New photos will go live with shared titles such as "Silk Saree", because `title_detail` is empty until someone fills it. 731 visible products have none, and about 2,860 more have no photo yet. mockup-generator is getting `title_detail` drafting on branch `feat/title-detail` (started 2026-11-04).
- [x] Kids collection + header link LIVE 2026-11-06 (PR #191): all five C- categories, 5 kurta pajamas at launch; more join as photos are approved. Indexing requested for `/collections/kids` 2026-11-06 (was "URL is not on Google", referring page none detected).
- [x] Home offer band LIVE 2026-11-09 (PR #206): gold band under the hero, offer in `HOME_OFFER` (siteConfig.js), hides after `endsOn`. Swap the config when GET500 ends 2026-11-30. GA4 baseline 5-8 Nov: ~11 real visitors, 0 add to cart.
- [x] 2026-11-09 overnight: "since 2017" hero line (PR #207); KP + saree rails under ₹2,000 lead home (PR #208, live, crawler HTML checked); 10 indexing requests (BC26170, BC25796, BC25784, BC25783, BC25782, BC25876, BC252624, BC252622, BC252621, BC252116). Owner review files at repo root (git-excluded): CATEGORY-ASSESSMENT.md, PHOTO-PRIORITY.md, COUNTER-CARD.pdf.
- [ ] Owner: online pricing decision; check counter card Hindi; slip batch 391-416 blocked on Downloads access (slip-to-cli/runs/2026-11-08/report.md).
- [x] Shipping markup (plan 1.5) LIVE 2026-11-06 (PR #192): free delivery across India at ₹5,000+ only; below that is a courier quote, so no rate stated. Rich Results Test on /contact 2026-11-06: 4 valid (Local business, Organization, Return policy, Shipping policy); warnings were optional `priceRange` (left out: no fixed value stays true) and `refundType` (added as FullRefund, PR #195, live).
- [x] Decided 2026-11-06 (owner): no AI labels on feed text or photos; owner vets every photo and text in detail. PR #193 closed, branch `feat/feed-ai-text` kept. Risk accepted: Google Merchant Center asks for `structured_title`/`structured_description` and IPTC `DigitalSourceType` on AI content, with no review exemption (support.google.com/merchants/answer/14743464). Revisit if Merchant Center flags items. Do not reopen otherwise.
- [x] IndexNow LIVE 2026-11-06 (PR #194): daily 08:00 IST workflow sends sitemap changes to Bing and other IndexNow engines; first run sent all 850 pages (status 200; the very first try got 403 SiteVerificationNotCompleted, fine minutes later). A failed run emails via GitHub; state is kept so the next day retries.
- [ ] Manual "Request indexing" 2026-11-07, 10 URLs, all accepted (~1 min each, no quota hit): /collections, /collections/everyday, /faq, /size-guide, sarees BC25005, BC25008, BC25057, BC251579, BC251716, BC251762. Spend daily requests on collection/site pages first, then best-titled products. Daily automation via Claude in Chrome: not set up; needs a check that a background run can drive Chrome.
- [ ] 1.9 field data: Search Console Core Web Vitals 2026-11-14 says not enough usage data (mobile and desktop); recheck once traffic grows. Shopping reports same day: Product snippets 17 valid, Merchant listings 17 valid, Breadcrumbs 28 valid, 0 invalid.
- [ ] Add photos in batches and watch Search Console: "Crawled, not indexed" rising means slow down and improve the thinnest pages. Sitemap, feed and all-products pick up new products automatically.
- [ ] Index check 2026-11-07 (URL Inspection API, all 850 sitemap pages): 29 indexed. Site pages 10 of 13 and collections 10 of 12 indexed (Kids indexed 2026-11-07, a day after the request). Products 9 of 823: 660 "Discovered - currently not indexed" (known, not yet crawled), 154 unknown to Google, 1 crawled not indexed. No canonical mismatches. Read: Google is rationing crawl on a young, low-authority site; not a page fault. Levers: links from collections to products, outside links (Business Profile, Instagram), time. Re-run monthly and compare; access in memory reference_search_console_api.
  - 2026-11-14 requests via Claude in Chrome, 10 sarees with their own titles, all accepted: BC25001, BC25006, BC25007, BC25011, BC25030, BC25051, BC25053, BC251593, BC251717, BC251745. Next unrequested saree candidates (not indexed): BC25003, BC25004, BC25012, BC25024, BC25031, BC25047, BC25050, BC25054, BC25056, BC25059. Keep each Chrome batch to one URL (about 55 s); two URLs in one batch timed out.
  - 2026-11-14 re-run (854 URLs): 49 indexed (was 29). Site pages 13 of 13, collections 11 of 12 (only /collections/diwali not), products 24 of 828. Nearly every product sent with "Request indexing" on 2026-11-07 and 2026-11-09 is now indexed, and few others are: manual requests work, so keep sending about 10 a day. 603 discovered-not-indexed, 200 unknown to Google, 1 crawled-not-indexed.
  - Daily quota is 10: an 11th request on 2026-11-14 got "Quota Exceeded". BC25003 still unrequested; start there next day.
- [ ] Rankings baseline 2026-11-14 (Search Console API, 2026-08-14 to 2026-11-13): 887 impressions, 26 clicks; by month Aug 161/5, Sep 55/0, Oct 230/7, Nov 1-13 441/14. All 32 queries are brand queries ("bindals ghaziabad" pos 3.5, "bindal ghaziabad" 4.4, "bindals" 10.1, the last shared with an unrelated Delhi "Bindals" chain). Non-brand: one impression ("kurta pajama for men in ghaziabad", pos 8). Page titles already target "<category> in Ghaziabad", so the gap is index coverage and authority, not markup. Re-run monthly with the same date window length.
- [ ] AI answers baseline 2026-11-14 (Google AI Mode and ChatGPT; Perplexity needs sign-in, Copilot opened a work account, both skipped). Category questions, shop named in 0 of 8 answers: "best saree shop in Ghaziabad", "where to buy lehenga in Ghaziabad", "kurta pajama shop in Ghaziabad" (both engines), "custom lehenga stitching from photo in Ghaziabad" (AI Mode). Both engines list Maps shops by rating and review count: named shops have 160 to 2,500 reviews at 4.2 to 4.9; this shop has 25 at 3.8. Brand question "Bindal's Creation Ghaziabad": both correct. AI Mode drew on the site and Instagram (since 2017, Sihani Gate, tailoring, WhatsApp); ChatGPT drew on Maps and a WedMeGood listing (bridal budget ₹20,000 to ₹90,000) and missed men's wear and tailoring. Levers, in order: Google reviews (3.2, counter card), more indexed pages. Owner 2026-11-14: JustDial and WedMeGood listings are stale and were made by those sites, not the shop; option is to claim and correct them (owner, phone code), not create new ones.
  - Nearby comparison 2026-11-14 (Google Maps): Turab Nagar / Naya Ganj saree shops Vishal Saree Centre 4.9 (601), Palki 3.9 (522), Aashima 3.8 (368), Nitara 3.6 (83), Jindal Sarees 3.8 (48). Wider central Ghaziabad: Manyavar 4.9 (2,553), Odhni 4.8 (2,100), Frontier Cloth House 5.0 (679), Shagun Sarees 4.1 (530), Shagun Apparel 4.9 (385), Milan Fashion 4.9 (352). Shop: 3.8 (25). Websites: Vishal has an info-only site, Odhni a full online store (Shopify), most market shops none.
- [x] DONE #247 (2026-12-05), footer link not added: Google review line in the bill WhatsApp message (`src/admin/components/BillTable.js` ~178, wording needs owner OK) plus a "Review us on Google" footer link. Review link already on Contact and delivered orders. Unknown: how often staff use the WhatsApp bill button.
- Next session: request indexing from BC25003 (10/day). Repeat the same questions monthly.
- [x] (701 of 701 LIVE 2026-11-15) Titles for the 701 untitled live products drafted 2026-11-14 (photo-checked; 29 held for colour or wrong-photo questions). Review file `TITLE-REVIEW.html` (repo root, git-excluded, self-contained) goes to a reviewer; they send back `title-review-results-*.json`; then apply approved titles to prod after owner sees the summary.
- [ ] Customer title on order lines: PR #198 LIVE 2026-11-08 (owner 2026-11-07: title fine everywhere, incl. bills and Shiprocket; old orders keep the name). Product code next to it for exchanges: PR #199 merged + migration applied 2026-11-08 (customer order lookup, account orders, admin return dialogs live). `order-status` (v24) and `run-jobs` (v31) deployed 2026-11-08, so the order link page and emails show the code too. Check both on the next real order.
- [x] Needs title list in admin: Inventory toggle, PR #173.
- [x] Collection intro text removed 2026-11-05 (owner: no page descriptors). Step 2.5 now waits for real buying advice from the owner.

**Owner**
- [x] Delivery area decided 2026-11-05: all India, no out-of-state warnings anywhere.
- [ ] Google Ads account, for Keyword Planner volumes (2.1). PAUSED 2026-12-06 by owner: new account made on the shop's business Google account (India / IST / INR, no campaign, description and tags = ready-made ethnic wear, not tailoring). Blocked on owner adding a payments profile (manual payments); Keyword Planner redirects to the payment page until then. Resume: owner adds payments profile, then pull volumes for category + Ghaziabad queries. Merchant Center is linked to the Business Profile (2026-12-06); two unknown old Ads accounts were unlinked from it.
- [x] Merchant Center account 5899745962 set up 2026-11-05: test feed `?sample=25` under review, account shipping flat ₹250 under ₹5,000. Full feed after the review (see Claude, next).
- [x] Merchant Center 2026-11-14: test feed 49/49 approved, zero issues. Full feed switched on (787 items, 0 file issues). Return window 7 days set, packing days skip Tuesday, customer-service contact added. PR #217 LIVE: feed sends material, product_type and closer Google categories. API access via the reader service account (Admin, owner's choice).
- [x] (Superseded: see Other open, recheck ~2026-12-12) Merchant Center ~2026-11-16: read approvals on all 787 and fix rejections. Early read 2026-11-14 (API): 811 products, 777 approved, 8 pending, 26 disapproved for `image_link_internal_error` ("Image not processed"). All 26 image URLs return 200 webp like approved ones, so Google-side; expect them to clear on the next daily fetch. Phone verification deferred to 2026-11-15: no phone set in Business info yet; owner gives shop number, SMS code goes to the shop phone. Watch for "incorrect shipping cost": account says flat ₹250 under ₹5,000, checkout uses a live quote.
  - 2026-11-19 read: 812 products, 787 approved, 25 still disapproved `image_link_internal_error` (did not clear after 5 daily fetches). Compared with approved: same webp format (VP8), same sizes, same upload date (2026-10-22), same headers and speed through the `/images/` rewrite. No site-side difference found. Proposed fix (awaiting owner OK): cache-bust only these 25 image URLs (`?v=2`) so Google fetches them as new images.
- [x] Business Profile website link fixed: Google Search panel shows `http://www.bindalscreations.com/` (checked 2026-11-05), which 308s to `https://www.`.
- [x] Bing Webmaster Tools site added 2026-11-06 (data takes up to 48 h). Sitemap submitted there 2026-11-07 (property `bindalscreations.com`). AI training and grounding: no setting needed, both default to Allow and the site sends no NoArchive/NoCache (Bing blog 2026-10-30; new rules from 2027-02-01). Check Site Explorer and Search Performance after 2026-11-09.
  - Checked 2026-11-14: Site Explorer 137 URLs, 132 indexed, 0 errors, 2 warnings, 5 excluded; 55 impressions and 1 click in 6 months. Search Performance 11 impressions, 0 clicks (data from 2026-11-11). AI Performance (Copilot citations): 0. `/wishlist` and `/login` still listed from crawls before the noindex shell (PR #131); expect them to drop on recrawl, recheck next month.
- [ ] Review QR counter card. Real shop and tailoring photos.

Decided, 2026-11-04: home wording names women, men and kids. Owner considers it settled, do not reopen.

Decided, 2026-11-04: Vercel's edge cache does not engage for the image rewrite (always MISS, even with
`x-vercel-enable-rewrite-caching` and `CDN-Cache-Control`), so those headers were dropped. Speed matches direct Storage.

## ONLINE ORDERS: go-live

State 2026-10-29: everything built, deployed, configured. Cashfree on PRODUCTION keys (+ prod webhook, domain
whitelisted, UPI + cards active, settlement bank active). Shiprocket KYC done, wallet ₹1,000, pickup `Shop`
verified. Customer login email via Gmail SMTP with branded templates. `checkout_live = false`.
Untested against real services: payment on production keys (task above) and Process with Shiprocket (below).

**Shipping (test parcel DEFERRED by owner 2026-10-29)**
- [ ] Test parcel to a UP family address through the real flow (checkout on briefly, cheap item, admin Process →
  AWB, label, Bill of Supply, pickup). Check the label PDF: Shiprocket's customer invoice must NOT go in the parcel
  (composition dealer can't issue a "Tax Invoice"). Until this runs, fallback = book the parcel by hand in Shiprocket.
- [ ] With the parcel: Shiprocket live checks 5 (update keeps shipment) and 7 (webhook retry) —
  `docs/superpowers/specs/2026-10-23-api-notes-shiprocket.md` § Live checks.
- [ ] After the parcel: compare wallet deduction with the quote (GST included? ₹5 "Smart Order" charged? if so add
  ₹5 before rounding). Owner accepts absorbing GST; rule = never undercharge freight.
- [ ] Buy packaging (2 bags + 1 box); pack a kurti, saree, lehenga; measure + weigh; replace the assumed sizes in
  `supabase/functions/_shared/shipping.ts` (and LIGHT/MEDIUM/HEAVY kg if needed).
- [ ] Returns "Must verify" after a real delivery: `.superpowers/sdd/2026-10-26-online-returns/final-review.md`
  (mark delivered, open/receive/refund a return, photo upload, refund email, in-store exchange of an online bill).
- Keep `REBOOK_API_CANCEL` unset until cancel-by-AWB is verified on a real shipment.
- Optional: Cashfree API + success-rate alerts (dashboard → Developers); request Net Banking activation.

**Reference**
- Pricing: median good-rated surface courier (#260; air swap #266, Express #264) rounded up to ₹10; free ≥ ₹5,000; no-rate fallback by chargeable weight
  ≤0.5 kg ₹90, ≤1 ₹140, ≤2 ₹150, ≤3 ₹180, ≤5 ₹230 (PR #79). WhatsApp checkout still flat ₹150.
- Deploy: `supabase functions deploy <fn> --use-api --import-map supabase/functions/deno.json`. `supabase/config.toml` fixes the
  gateway check for functions that take no user token (webhooks, cron). Check `supabase functions list` after deploying. Secrets propagate without redeploy. Migrations: `npm run migrate` from the
  branch that holds the file (it only sees files in the checked-out tree).
- Webhooks: Cashfree → `https://epotsxdugwfhyeiudjox.supabase.co/functions/v1/cashfree-webhook` (v2026-01-01,
  success/failed/dropped); Shiprocket → `https://www.bindalscreations.com/hooks/courier-status` (x-api-key).
- Sandbox orders WEB-000001..05 are cancelled test data (refund legs closed as 'failed'). First real order = WEB-000006.
- Names: website/brand **Bindal's Creation**; legal/GST **Bindals Creation** ("Bindals Creation (Prop. Pooja Bindal)").
  Address always *58 Sihani Gate Market, Near Durga Bhabhi Chowk, Ghaziabad, UP 201001* (never the GST record's
  "Subhangini Fancy Saree"). Cashfree account manager: Saurabh Kumar.
- Shiprocket API user bindalscreations+api@gmail.com (Orders/Shipments/Courier); token for scripts: owner runs the
  login curl in their own terminal (`read -s` password) → session scratchpad `sr/login.json`, valid ~10 days.

**Follow-ups (non-blocking)**
- [ ] "Send back to To-check" for an order stuck in processing after AWB.
- [ ] After PR #110: a courier refusal stops Process with no way to pick another courier in admin (Porter or cancel
  only). Add a "choose courier" admin action if this happens in practice.
- [ ] Deferred returns polish: customer order page Returned badge; customer self-service return request; hide the
  Shipping line in ExchangePage for online bills; edge sortReturns compares timestamps as strings.
- [ ] Owner question: manual (non-catalogue) items never restock on in-store exchange — switch on?

## STOREFRONT

**Owner (content / decisions)**
- [ ] Photos of 2-4 custom pieces (customer reference + finished piece) for /customize. Top trust fix.
- [ ] Tailor/embroidery photo to replace the CC BY zari stock photo on About (Craftsmanship section).
- [ ] Fix BC25022's price in admin (₹0, hidden from the storefront until then).
- [ ] Decide: product names back on cards? "Diwali Glam" name? sentence-case page titles? Inter body font?
- [ ] First-order discount terms (amount + how to claim) before it goes on the promo line.
- [ ] Curate Festive collection (hidden until then). Wedding pages LIVE (#248, #252).
- [ ] Optional: Diwali 50 swaps via `tasks/diwali-pick-sheet.html`.

**Build later** (details in `tasks/site-review-2026-10-25.md`)
- [ ] PDP mobile: one sticky action; beige add-to-cart looks disabled.
- [x] "More like this" mixed men's coat suits with women's 3-pc suits. Done 2026-11-07: owner moved BC26215 (women's kurta suit, sizes 2XL|44) from S3P to ST Suits in admin; title now "Cotton Suits". S3P now holds only men's suits. Future women's 3-pc suits go in ST or RMS, not S3P.
- [ ] Home (rails no longer repeat, #261): trust bar as a plain fact strip; collections index made visual; nav taxonomy.
- [ ] Mobile footer: compact accordions.
- [ ] Filters cleanup (fabric bug, greyed options, size groups), after Diwali.

## CUSTOM TAILORING (main differentiator; Phase A live)

- [ ] Owner: take requests on WhatsApp; quote; advance + balance by Cashfree Payment Links from the dashboard (live).
- [ ] Full build (upload form, status page, admin, payment links via API): `tasks/customization-plan.md` phases 2-9.
  When setting its webhook, tick PAYMENT_LINK_EVENT (Payment Link tab).

## PRODUCT DESCRIPTIONS + TAGS

Source of truth: `tasks/description-revamp-plan.md`, `scripts/describe/README.md`.
- [ ] Owner: review pilot-20 tags (https://claude.ai/artifact/E8SaPSKde8J1p8W2yeZkpc), then write them.
- [ ] Admin product form tag picker (`replace_product_tags`, scope 'all').
- [ ] Batches of the other ~767 products (about 150 each, each reviewed on its own page).
- [ ] Then PDP detail rows + Occasion and Work filters.

## CA / LEGAL

- [ ] CA: composition shop selling online intra-state from its own site.
- [ ] CA: is shipping charged to customers part of composition turnover (1% on it)? Is GSTIN invoicing ON in
  Shiprocket fine for a composition dealer?
- [ ] CA: own-fabric stitching as a service; does a custom-order advance create a time of supply (receipt voucher)?
- PARKED (owner 2026-10-29): HSN on Bills of Supply. Rule 49 lists HSN on a BoS; the ≤₹5 cr B2C relief is
  written for tax invoices (Rule 46). CA can't classify products. Draft if revived: 6203 men's suits/ensembles/
  trousers/jeans/kurta pajama/sherwani/blazer/Nehru; 6204 women's lehenga/gown/dress/readymade suits/cord sets/
  skirt-top/sharara/plazo/kurti; 6205 shirt; 6206 tops; 6109/6110/6104 knitted T-shirt/sweatshirt/legging;
  6214 dupatta/shawl/safa; 7117 mala; sarees by fibre 5407 synthetic, 5007 pure silk, 5208 cotton, 5804 net.
  Open: "Silk" sarees art silk?; is ST "Suits" unstitched fabric?; kurti 6204 vs 6206. GST registration lists
  6210/5903/5209/5407/7117 (6210 likely wrong).

## RETENTION (after checkout goes live)

- [ ] Abandoned-cart emails (signed-in customers).
- [ ] Liked-item emails (back in stock, price drop); needs consent + unsubscribe.
- [ ] Later, only if demand shows: COD with a surcharge and OTP/WhatsApp confirmation.
- If login emails drift to Spam: move auth/order mail to Resend/Brevo on bindalscreations.com (SPF/DKIM/DMARC);
  see `tasks/auth-email-plan.md`.

## PARKED: online seller = regular-scheme LLP (2026-10-20)

Owner chose UP-only sales from the composition shop. Revive only for India-wide delivery: SANTOSH GLOBAL LLP
(GSTIN 09AFKFS5575H1ZC) needs an LLP current account, gateway/courier KYC in the LLP's name, GST tax invoices,
and CA answers on stock transfer and related-party pricing. CA doc:
https://claude.ai/code/artifact/342df0ee-b022-4959-86c6-dc0367787dfa

## ROADMAP (not scheduled)

- WhatsApp notifications for the shop (new order) and customers (milestones, covers phone-only customers):
  `tasks/future-whatsapp-notifications.md`.
  **Sender number (findings 2026-10-31):**
  - Do NOT put the shop number +91 98108 73280 on the API. It is the owner's personal + business WhatsApp; direct
    Cloud API registration removes it from the app. "Coexistence" (app + API on one number) needs the WhatsApp
    Business app ≥ 2.24.17, a paid BSP (Interakt/AiSensy/DoubleTick; Meta allows it only via a Solution Partner/Tech
    Provider), India support is contested (DoubleTick says yes; 360dialog/Woztell list India unsupported), and it
    turns off broadcast lists, disappearing/view-once/live location, group sync. Rejected.
  - Chosen: a separate sender SIM (an old number is fine). Needs one-time SMS/voice OTP and must not be on the
    WhatsApp app at registration (delete the account first). Set a 6-digit PIN; keep the SIM recharged. One-way:
    the number can't go back to the app while on the API. 98108 73280 stays as is: it receives the shop alerts,
    and customer templates carry a "Chat with us" wa.me/919810873280 button so replies reach the owner.
  - Prior setup: a Cloud API bill sender (`send-bill-sms`, template `bindals_invoice`, "alternate number") was
    removed 2026-07-09 in `e99227f` (function undeployed, secrets unset; bills now use wa.me links). Prod has no
    `WHATSAPP_*` secrets. Meta-side assets may still exist; may only ever have been Meta's free US test number.
  - [ ] Owner: business.facebook.com → WhatsApp Manager → Phone numbers. +91 "Connected" → reuse (send Phone
    Number ID + display-name status). Only a +1 test number, or nothing → register the old SIM. Also check whether
    `bindals_invoice` is still an approved template.
- Catalogue tagging with Jev: `tasks/future-jev-catalogue-tagging.md`.

## Other

- WhatsApp Community marketing and event promo copy: `tasks/whatsapp-community.md`.
- Storefront action plan (Diwali 8 Nov 2026): `tasks/storefront-action-plan.md`.
