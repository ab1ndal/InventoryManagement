import React from "react";
import Seo from "../components/Seo";
import BrowseOptions from "../components/BrowseOptions";

export default function NotFoundPage() {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center text-center px-4 py-24">
      <Seo
        title="Page not found"
        description="The page you’re looking for doesn’t exist or may have moved."
        noindex
      />
      <h1 className="font-display text-4xl sm:text-5xl font-semibold text-storefront-charcoal mb-4">
        Page not found
      </h1>
      <p className="font-sans text-sm text-storefront-muted mb-8 max-w-md">
        The page you’re looking for doesn’t exist or may have moved.
      </p>
      <BrowseOptions />
    </div>
  );
}
