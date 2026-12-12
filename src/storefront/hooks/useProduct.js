import { useState, useEffect, useCallback } from "react";
import { supabase } from "lib/supabaseClient";
import { primeProductImages } from "../lib/productImage";

// What `.single()` reports when no row matches: the product does not exist, or row security hides
// it (no photo, no price). Any other error is a failed read of a product that may well exist.
const NO_ROW = "PGRST116";

// `notFound`: the product is not on the storefront. `error`: the read failed; `retry` repeats it.
// Kept apart because only a missing product may tell search engines to drop the page.
export function useProduct(publicId) {
  const [product, setProduct] = useState(null);
  const [variants, setVariants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!publicId) return;

    let cancelled = false;

    async function fetch() {
      setLoading(true);
      setError(null);
      setNotFound(false);

      // Variants come embedded: the route carries only the public id, and
      // a second query keyed by the internal id would add a round trip.
      const { data, error } = await supabase
        .from("products")
        .select(
          "productid, public_id, name:display_title, description, categoryid, fabric, retailprice, producturl, unit_type, categories(name), productsizecolors(variantid, size, color, stock), productimages(imageurl, displayorder, productcolor)"
        )
        .eq("public_id", publicId)
        .order("size", { referencedTable: "productsizecolors" })
        .order("color", { referencedTable: "productsizecolors" })
        .single();

      if (cancelled) return;

      if (error) {
        if (error.code === NO_ROW) {
          setNotFound(true);
        } else {
          console.error("useProduct: product read failed", { publicId, error });
          setError(error);
        }
        setLoading(false);
        return;
      }

      // Photos come embedded so the page shows its main photo without a second round trip.
      primeProductImages([data]);
      const { productsizecolors, productimages: _images, ...row } = data;
      setProduct(row);
      setVariants(productsizecolors ?? []);
      setLoading(false);
    }

    fetch();
    return () => { cancelled = true; };
  }, [publicId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { product, variants, loading, error, notFound, retry };
}
