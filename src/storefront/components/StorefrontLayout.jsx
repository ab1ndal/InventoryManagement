import React, { useEffect } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router-dom";
import StorefrontHeader from "./StorefrontHeader";
import StorefrontFooter from "./StorefrontFooter";
import { CartProvider } from "../context/CartContext";
import { WishlistProvider } from "../context/WishlistContext";
import { StorefrontAuthProvider } from "../context/StorefrontAuthContext";
import { ListMemoryProvider } from "../context/ListMemoryContext";
import CartDrawer from "./cart/CartDrawer";
import WhatsAppFab from "./WhatsAppFab";
import { initAnalytics, trackPageView } from "../lib/analytics";
import { stopClarity } from "../lib/clarity";
import RouteErrorBoundary from "components/RouteErrorBoundary";

export default function StorefrontLayout() {
  const location = useLocation();
  const navigationType = useNavigationType();

  useEffect(() => {
    initAnalytics();
    // Leaving the storefront in this tab (e.g. to /admin) must end Clarity recording.
    return () => stopClarity();
  }, []);

  useEffect(() => {
    trackPageView(location.pathname);
  }, [location.pathname]);

  // BrowserRouter keeps the old scroll position across links, so a category
  // or product clicked from far down a page opened mid-page. Back/forward
  // (POP) is left to the browser so returning to a list keeps its place
  // (ListMemoryContext draws the list as long as it was).
  useEffect(() => {
    if (navigationType !== "POP") window.scrollTo(0, 0);
  }, [location.pathname, navigationType]);

  return (
    <StorefrontAuthProvider>
      <CartProvider>
        <WishlistProvider>
          <div className="min-h-dvh bg-storefront-cream font-sans text-storefront-charcoal">
            <StorefrontHeader />
            {/* A screen tall, so the footer starts below the fold: on a page still short from loading it
                showed, then jumped away as the content arrived. */}
            <main className="min-h-screen">
              <RouteErrorBoundary>
                <ListMemoryProvider>
                  <Outlet />
                </ListMemoryProvider>
              </RouteErrorBoundary>
            </main>
            <StorefrontFooter />
            <CartDrawer />
            <WhatsAppFab />
          </div>
        </WishlistProvider>
      </CartProvider>
    </StorefrontAuthProvider>
  );
}
