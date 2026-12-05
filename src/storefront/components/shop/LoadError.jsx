import React from "react";

export default function LoadError({ message, onRetry }) {
  return (
    <div role="alert" className="py-24 text-center">
      <p className="font-display text-2xl text-storefront-charcoal mb-2">
        Couldn't load products
      </p>
      <p className="font-sans text-sm text-storefront-muted mb-6">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="bg-storefront-charcoal text-storefront-cream font-sans text-[11px] font-medium tracking-widest uppercase px-8 py-2.5 hover:bg-storefront-warm transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-storefront-gold focus-visible:ring-offset-2"
        >
          Retry
        </button>
      )}
    </div>
  );
}
