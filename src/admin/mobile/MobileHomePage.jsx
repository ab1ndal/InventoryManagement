import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Camera, PencilLine, Search } from "lucide-react";
import { supabase } from "lib/supabaseClient";
import { Button } from "../../components/ui/button";
import { normalizeProductCode } from "../lib/products";
import { getProductForPhotos, listNewestProducts, loadCategories } from "./mobileData";
import ProductList from "./ProductList";
import { prefetchDrivePhotos } from "./drivePhotos";
import { card, errorText, field, mutedText, primaryButton, secondaryButton } from "./ui";

/** Newest items whose Drive photos start loading while Home is read (each lookup is ~2 s). */
export const PREFETCH_NEWEST = 5;

const bigButton = "h-auto min-h-16 w-full justify-start gap-3 px-5 py-4 text-lg font-semibold [&_svg:not([class*='size-'])]:size-6";

function AddPhotosForm({ onCancel }) {
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    const productId = normalizeProductCode(code);
    if (!productId) {
      setError("Type the BC code from the tag.");
      return;
    }
    setChecking(true);
    setError(null);
    prefetchDrivePhotos([productId]); // alongside the code check, not after it
    try {
      const product = await getProductForPhotos(supabase, productId);
      if (!product) {
        setError(`${productId} is not in the system. Check the code on the tag.`);
        return;
      }
      navigate(`/admin/m/item/${productId}`);
    } catch (err) {
      console.error("[mobile] code check failed", { productId, message: err.message });
      setError("Could not check the code. Check the internet and try again.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <form onSubmit={submit} className={`space-y-3 p-4 ${card}`}>
      <label className="block text-base font-medium">
        BC code on the tag
        <input
          autoFocus
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          placeholder="BC26001"
          className={`mt-2 block font-mono text-lg uppercase tabular-nums ${field}`}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className={errorText}>
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="outline" className={`h-12 flex-1 text-base ${secondaryButton}`} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" className={`h-12 flex-1 text-base ${primaryButton}`} disabled={checking}>
          {checking ? "Checking…" : "Open"}
        </Button>
      </div>
    </form>
  );
}

function NewestList() {
  const [state, setState] = useState({ status: "loading", rows: [] });

  useEffect(() => {
    let cancelled = false;
    listNewestProducts(supabase)
      .then((rows) => {
        if (cancelled) return;
        setState({ status: "ready", rows });
        // A Drive link means photos were uploaded; the rest have none to load.
        prefetchDrivePhotos(rows.filter((p) => p.producturl).slice(0, PREFETCH_NEWEST).map((p) => p.productid));
      })
      .catch((err) => {
        console.error("[mobile] newest products failed", { message: err.message });
        if (!cancelled) setState({ status: "error", rows: [] });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section aria-label="Newest items" className="space-y-3">
      <h2 className={`text-sm font-semibold ${mutedText}`}>Newest items</h2>
      {state.status === "loading" && <p className={mutedText}>Loading…</p>}
      {state.status === "error" && <p className={errorText}>Could not load the newest items.</p>}
      {state.status === "ready" && state.rows.length === 0 && <p className={mutedText}>No items yet.</p>}
      <ProductList rows={state.rows} />
    </section>
  );
}

/** /admin/m: add, edit or find a product, plus the newest codes. */
export default function MobileHomePage() {
  const navigate = useNavigate();
  const [askingCode, setAskingCode] = useState(false);

  // Warm up "Add product" while Home is read: its code and the categories it lists.
  useEffect(() => {
    import("./MobileAddItemPage").catch((err) => console.warn("[mobile] add screen preload failed", { message: err.message }));
    loadCategories(supabase).catch((err) => console.warn("[mobile] categories preload failed", { message: err.message }));
  }, []);

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <Button type="button" className={`${bigButton} ${primaryButton}`} onClick={() => navigate("/admin/m/add")}>
          <Camera aria-hidden="true" />
          Add product
        </Button>
        {askingCode ? (
          <AddPhotosForm onCancel={() => setAskingCode(false)} />
        ) : (
          <Button type="button" variant="outline" className={`${bigButton} ${secondaryButton}`} onClick={() => setAskingCode(true)}>
            <PencilLine aria-hidden="true" />
            Edit product
          </Button>
        )}
        <Button type="button" variant="outline" className={`${bigButton} ${secondaryButton}`} onClick={() => navigate("/admin/m/search")}>
          <Search aria-hidden="true" />
          Search product
        </Button>
      </div>
      <NewestList />
    </div>
  );
}
