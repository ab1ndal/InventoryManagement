import { useEffect, useRef } from "react";
import { trackEvent } from "../lib/analytics";

// photo_view once per photo index per product page view, whichever way the
// shopper got there (swipe, arrow, thumbnail, lightbox, colour pick). The
// first photo shows by default (view_item covers it) and is never counted.
// The ref absorbs re-renders and StrictMode's effect replay; the page is keyed
// by product, so a new product starts a fresh set.
export default function usePhotoViewTracking(itemId, index) {
  const seen = useRef(new Set([0]));
  useEffect(() => {
    if (!itemId || seen.current.has(index)) return;
    seen.current.add(index);
    trackEvent("photo_view", { item_id: itemId, index });
  }, [itemId, index]);
}
