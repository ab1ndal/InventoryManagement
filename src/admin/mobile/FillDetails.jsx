import React, { useRef, useState } from "react";
import { supabase } from "lib/supabaseClient";
import { Button } from "../../components/ui/button";
import ProductEditDialog from "../components/ProductEditDialog";
import { saveProductEdit } from "../lib/productEdit";
import { getProductForEdit } from "./mobileData";
import { errorText, secondaryButton, successText } from "./ui";

/**
 * "Fill details" for one BC code: opens the desktop product form (category, fabric,
 * prices, description, sizes, colours, stock) and saves it the same way the desktop
 * inventory does. Colours photographed on this screen start as variant rows. `onSaved` runs
 * after a save, so the screen can reload what the form changed.
 */
export default function FillDetails({ productId, prefillColors = [], onSaved }) {
  const [state, setState] = useState({ status: "idle", data: null });
  const [saved, setSaved] = useState(false);
  const [photoError, setPhotoError] = useState(null);
  // Latest variants as stored: a retry after a partial stock failure must diff against
  // what already went through, not what the form was opened with.
  const variantsRef = useRef([]);

  const open = async () => {
    setSaved(false);
    setPhotoError(null);
    setState({ status: "loading", data: null });
    try {
      const data = await getProductForEdit(supabase, productId);
      if (!data) {
        setState({ status: "missing", data: null });
        return;
      }
      variantsRef.current = data.variants;
      setState({ status: "open", data });
    } catch (err) {
      console.error("[mobile] product details failed to load", { productId, message: err.message });
      setState({ status: "error", data: null });
    }
  };

  const save = async (updatedProduct, deletedVariants) => {
    const { data } = state;
    try {
      const result = await saveProductEdit(supabase, {
        updatedProduct,
        deletedVariants,
        oldProduct: data.product,
        loadedVariants: variantsRef.current,
        categories: data.categories,
        onStockApplied: (variantid, delta) => {
          variantsRef.current = variantsRef.current.map((v) =>
            v.variantid === variantid ? { ...v, stock: Number(v.stock ?? 0) + delta } : v
          );
        },
      });
      setPhotoError(result?.photoError ?? null);
    } catch (err) {
      console.error("[mobile] product save failed", { productId, message: err.message });
      throw err; // The dialog shows the message and stays open with what was entered.
    }
    setSaved(true);
    onSaved?.();
  };

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        className={`h-14 w-full text-lg font-semibold ${secondaryButton}`}
        disabled={state.status === "loading"}
        onClick={open}
      >
        {state.status === "loading" ? "Loading…" : "Fill details (price, sizes, stock)"}
      </Button>
      {saved && (
        <p role="status" className={successText}>
          Details saved for {productId}.
        </p>
      )}
      {photoError && (
        <p role="alert" className={errorText}>
          {photoError}
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className={errorText}>
          Could not load {productId}. Check the internet and try again.
        </p>
      )}
      {state.status === "missing" && (
        <p role="alert" className={errorText}>
          {productId} is not in the system.
        </p>
      )}
      {state.data && (
        <ProductEditDialog
          open={state.status === "open"}
          onClose={() => setState((s) => ({ ...s, status: "idle" }))}
          product={state.data.product}
          variants={state.data.variants}
          categories={state.data.categories}
          onSave={save}
          isSuperAdmin={state.data.isSuperAdmin}
          prefillColors={prefillColors}
        />
      )}
    </div>
  );
}
