import React from "react";
import CategoryBand from "../components/home/CategoryBand";
import HeroSlider from "../components/home/HeroSlider";
import OfferBand from "../components/home/OfferBand";
import TailoringBand from "../components/home/TailoringBand";
import ProductRail from "../components/home/ProductRail";
import TrustBar from "../components/home/TrustBar";
import TrustBadges from "../components/TrustBadges";
import BrandStory from "../components/home/BrandStory";
import { HomeShopReviews } from "../components/ShopReviews";
import WeddingFunctionLinks from "../components/WeddingFunctionLinks";
import Seo from "../components/Seo";
import { HOME_DESCRIPTION, HOME_TITLE } from "../lib/seoText";
import { CATEGORY_RAILS, railHref } from "../lib/homeRails";
import { getCollection } from "../lib/collections";
import useHomeRails from "../hooks/useHomeRails";

const CURATED = getCollection("diwali");

export default function HomePage() {
  const { loading, curated, newArrivals, rails } = useHomeRails();
  return (
    <>
      <Seo title={HOME_TITLE} description={HOME_DESCRIPTION} />
      <h1 className="sr-only">Bindal's Creation: handpicked Indian ethnic wear and custom tailoring</h1>
      <CategoryBand />
      <HeroSlider />
      <TrustBadges variant="home" />
      <HomeShopReviews />
      <OfferBand />
      <WeddingFunctionLinks heading="Shop by Wedding Function" />
      <ProductRail
        title={CURATED.title}
        products={curated}
        loading={loading}
        viewAllHref={`/collections/${CURATED.slug}`}
        listId={`home_${CURATED.slug}`}
      />
      <TailoringBand />
      <ProductRail title="New Arrivals" products={newArrivals} loading={loading} viewAllHref="/shop" tone="cream" listId="home_new_arrivals" />
      {CATEGORY_RAILS.map((rail, i) => (
        <ProductRail
          key={rail.slug}
          title={rail.title}
          products={rails[i] || []}
          loading={loading}
          viewAllHref={railHref(rail)}
          listId={`home_${rail.slug}`}
          tone={i % 2 === 0 ? "white" : "cream"}
        />
      ))}
      <TrustBar />
      <BrandStory />
    </>
  );
}
