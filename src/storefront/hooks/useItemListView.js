import { useEffect, useRef } from "react";
import { trackEvent } from "../lib/analytics";
import { itemListPayload, unreportedListItems } from "../lib/ecommerceEvents";

// Sends view_item_list once per list render; later pages of a growing list
// are sent as they arrive. The ref survives StrictMode's effect replay and
// ordinary re-renders, so neither repeats an event.
export default function useItemListView(list, products, loading = false) {
  const reported = useRef([]);
  const id = list?.id;
  const name = list?.name;

  useEffect(() => {
    if (!id || loading || !products?.length) return;
    const { products: fresh, startIndex, ids } = unreportedListItems(reported.current, products);
    reported.current = ids;
    if (!fresh.length) return;
    trackEvent("view_item_list", itemListPayload({ id, name }, fresh, startIndex));
  }, [id, name, products, loading]);
}
