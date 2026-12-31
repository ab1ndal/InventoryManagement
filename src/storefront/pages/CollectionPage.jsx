import React, { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "lib/supabaseClient";
import Seo from "../components/Seo";
import LoadError from "../components/shop/LoadError";
import WeddingFunctionLinks from "../components/WeddingFunctionLinks";
import { WEDDING_FUNCTION_SLUGS, collectionDescription, getCollection, segmentsFilter } from "../lib/collections";
import { serverDescription } from "../lib/serverPage";
import { MAX_SCOPED_PRODUCT_IDS } from "../hooks/useShopFilters";
import { featuredOrder } from "../hooks/sortOptions";
import { useListMemory } from "../context/ListMemoryContext";
import ShopPage, { ShopPageLoading } from "./ShopPage";

// PostgREST's response cap: the whole segment is fetched so the Featured pick
// sees every product, and a full response means it was likely cut.
const SEGMENT_ROW_LIMIT = 1000;

// Google reads the app's tag, so it repeats the server's wording, price included.
const seoDescription = (collection) =>
  serverDescription(`/collections/${collection.slug}`) ?? collectionDescription(collection);

export default function CollectionPage() {
  const { slug } = useParams();
  const collection = getCollection(slug);
  // Shaadi Shimmer and every wedding function page lead with the row of
  // function links, so shoppers move between functions.
  const weddingLinks =
    slug === "diwali" || WEDDING_FUNCTION_SLUGS.includes(slug) ? (
      <WeddingFunctionLinks currentSlug={slug} />
    ) : null;
  return (
    <>
      {weddingLinks}
      <CollectionBody slug={slug} collection={collection} />
    </>
  );
}

function CollectionBody({ slug, collection }) {
  // Curated lists (Diwali), category and size collections all get the full
  // shop filters; keyed so switching collections starts fresh filters for the new
  // scope. Curated lists default to their curated order.
  if (collection?.segments?.length) return <SegmentCollection key={slug} collection={collection} />;

  if (collection?.productIds?.length || collection?.categoryIds?.length || collection?.sizes?.length) {
    return (
      <ShopPage
        key={slug}
        title={collection.title}
        seoTitle={collection.seoTitle}
        seoDescription={seoDescription(collection)}
        scopeCategoryIds={collection.productIds ? null : collection.categoryIds}
        scopeProductIds={collection.productIds || null}
        scopeSizes={collection.sizes || null}
        scopeColors={collection.colors || null}
        featuredSort={WEDDING_FUNCTION_SLUGS.includes(slug)}
        listId={`collection_${slug}`}
      />
    );
  }

  return <EmptyCollection collection={collection} />;
}

// Price-banded segments can't be expressed as a category scope (the filter
// RPC takes one price range for all categories), so they resolve to a product
// list first, in the wedding Featured order, and then behave like a curated
// list. Ordered here, not by the database: product ids sort as text, so
// `productid desc` is not newest first.
function SegmentCollection({ collection }) {
  // undefined = loading, null = failed.
  // Coming back to the page, the list it had is there at once.
  const { recall, remember } = useListMemory("segment");
  const [recalledIds] = useState(recall);
  const [productIds, setProductIds] = useState(recalledIds ?? undefined);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (productIds) remember(productIds);
  }, [productIds, remember]);

  useEffect(() => {
    if (recalledIds) return undefined;
    let cancelled = false;
    setProductIds(undefined);
    supabase
      .from("products")
      .select("productid, categoryid")
      .or(segmentsFilter(collection.segments))
      .limit(SEGMENT_ROW_LIMIT)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data) {
          console.error("CollectionPage: segment product query failed", { error, slug: collection.slug });
          setProductIds(null);
          return;
        }
        if (data.length >= SEGMENT_ROW_LIMIT) {
          // A full response may be cut short, so the Featured pick could miss products.
          console.error("CollectionPage: segment products may be truncated", {
            slug: collection.slug,
            rows: data.length,
          });
        }
        setProductIds(featuredOrder(data).slice(0, MAX_SCOPED_PRODUCT_IDS).map((p) => p.productid));
      });
    return () => {
      cancelled = true;
    };
  }, [collection, attempt, recalledIds]);

  if (productIds === undefined) {
    return (
      <ShopPageLoading
        title={collection.title}
        seoTitle={collection.seoTitle}
        seoDescription={seoDescription(collection)}
      />
    );
  }
  // A failed query must not read as an empty collection.
  if (productIds === null) {
    return (
      <div className="min-h-screen bg-storefront-cream">
        <Seo title={collection.seoTitle} description={seoDescription(collection)} />
        <div className="border-b border-storefront-border">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
            <h1 className="font-display font-semibold text-3xl sm:text-4xl text-storefront-charcoal leading-none">
              {collection.title}
            </h1>
          </div>
        </div>
        <LoadError message="Couldn't load products." onRetry={() => setAttempt((n) => n + 1)} />
      </div>
    );
  }
  if (!productIds.length) return <EmptyCollection collection={collection} />;
  return (
    <ShopPage
      title={collection.title}
      seoTitle={collection.seoTitle}
      seoDescription={seoDescription(collection)}
      scopeProductIds={productIds}
      listId={`collection_${collection.slug}`}
    />
  );
}

// Unknown slugs, and placeholder collections with no membership yet, which
// point to the shop.
function EmptyCollection({ collection }) {
  if (!collection) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-20 text-center">
        <Seo title="Collection not found" noindex />
        <h1 className="font-display text-2xl font-semibold text-storefront-charcoal mb-3">
          Collection not found
        </h1>
        <Link
          to="/collections"
          className="text-xs font-sans tracking-widest uppercase text-storefront-gold hover:underline"
        >
          Browse all collections
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-storefront-cream">
      <Seo title={collection.seoTitle} description={seoDescription(collection)} />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 text-center">
        <h1 className="font-display font-semibold text-4xl sm:text-5xl text-storefront-charcoal leading-tight mb-3">
          {collection.title}
        </h1>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-14">
        <div className="text-center py-12">
          <p className="font-sans text-sm text-storefront-charcoal mb-4">
            Curated pieces coming soon — browse the full shop.
          </p>
          <Link
            to="/shop"
            className="text-xs font-sans tracking-widest uppercase text-storefront-gold hover:underline"
          >
            Browse the full shop
          </Link>
        </div>
      </div>
    </div>
  );
}
