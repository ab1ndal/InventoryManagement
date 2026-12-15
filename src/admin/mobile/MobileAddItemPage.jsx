import React, { useEffect, useState } from "react";
import { supabase } from "lib/supabaseClient";
import { Button } from "../../components/ui/button";
import { createDraftProduct, listCategories } from "../lib/products";
import { defaultSizeFor } from "../components/ProductEditDialog";
import PhotoStep, {
  flattenPhotoGroups,
  hasIncompleteStock,
  newPhotoGroup,
  photoGroupColors,
  stockEntries,
} from "./PhotoStep";
import UploadList from "./UploadList";
import StockAddList from "./StockAddList";
import { usePhotoUploads } from "./usePhotoUploads";
import { useStockAdds } from "./useStockAdds";
import { useColorCodes } from "./useColorCodes";
import { useSizeCodes } from "./useSizeCodes";
import FillDetails from "./FillDetails";
import { errorText, field, mutedText, primaryButton } from "./ui";

function CategoryStep({ onPick }) {
  const [state, setState] = useState({ status: "loading", categories: [] });
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading", categories: [] });
    listCategories(supabase)
      .then((categories) => !cancelled && setState({ status: "ready", categories }))
      .catch((err) => {
        console.error("[mobile] categories failed to load", { message: err.message });
        if (!cancelled) setState({ status: "error", categories: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const needle = query.trim().toLowerCase();
  const shown = state.categories.filter((c) => c.name.toLowerCase().includes(needle));

  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">What is it?</h2>
      {state.status === "loading" && <p className={mutedText}>Loading…</p>}
      {state.status === "error" && (
        <div className="space-y-2">
          <p role="alert" className={errorText}>Could not load the categories.</p>
          <Button type="button" className={`h-12 w-full text-base ${primaryButton}`} onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {state.status === "ready" && (
        <input
          type="search"
          aria-label="Find a category"
          placeholder="Type to find, e.g. saree"
          className={field}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="grid grid-cols-2 gap-3">
        {shown.map((c) => (
          <button
            key={c.categoryid}
            type="button"
            className="min-h-20 rounded-2xl border border-storefront-border bg-white px-3 py-4 text-lg font-medium text-storefront-charcoal shadow-sm active:border-storefront-gold active:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-storefront-gold"
            onClick={() => onPick(c)}
          >
            {c.name}
          </button>
        ))}
      </div>
      {state.status === "ready" && shown.length === 0 && (
        <p className={mutedText}>No category matches “{query.trim()}”.</p>
      )}
    </div>
  );
}

const piecesText = (n) => `${n} piece${n === 1 ? "" : "s"}`;

/**
 * /admin/m/add: pick a category, add photos (and, per colour, sizes with stock), Save.
 * Save creates the product first; only once it exists (and its BC code is on screen) do
 * the photos upload and the stock go in.
 */
export default function MobileAddItemPage() {
  const colors = useColorCodes();
  const sizes = useSizeCodes();
  const uploads = usePhotoUploads();
  const stock = useStockAdds();
  const [category, setCategory] = useState(null);
  const [groups, setGroups] = useState(() => [newPhotoGroup()]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [productId, setProductId] = useState(null);

  const photos = flattenPhotoGroups(groups);
  const entries = stockEntries(groups);
  const pieces = entries.reduce((sum, e) => sum + e.quantity, 0);
  const incomplete = hasIncompleteStock(groups);
  // A new draft has no name yet: the category stands in for it in the History line.
  const stockProduct = (id) => ({ productid: id, name: category.name, unit_type: "piece" });

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    let id;
    try {
      id = await createDraftProduct(supabase, { categoryid: category.categoryid });
    } catch (err) {
      console.error("[mobile] create product failed", { categoryid: category.categoryid, message: err.message });
      setSaveError(err.message || "Could not create the item.");
      setSaving(false);
      return;
    }
    setProductId(id);
    setSaving(false);
    stock.start(stockProduct(id), entries);
    uploads.start(id, photos);
  };

  const startOver = () => {
    uploads.reset();
    stock.reset();
    setProductId(null);
    setCategory(null);
    setGroups([newPhotoGroup()]);
    setSaveError(null);
  };

  if (productId) {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl border-2 border-storefront-gold bg-white p-5 text-center shadow-sm">
          <p className={`text-base ${mutedText}`}>Write this on the tag</p>
          <p data-testid="new-code" className="select-all font-mono text-5xl font-bold tabular-nums tracking-wide">
            {productId}
          </p>
          <p className={`mt-1 text-base ${mutedText}`}>{category.name}</p>
        </div>
        <StockAddList stock={stock} onRetry={() => stock.retry(stockProduct(productId))} />
        <UploadList uploads={uploads} onRetry={(ids) => uploads.retry(productId, ids)} />
        {uploads.finished && stock.finished && (
          <>
            <FillDetails productId={productId} prefillColors={photoGroupColors(groups)} />
            <Button type="button" className={`h-14 w-full text-lg ${primaryButton}`} onClick={startOver}>
              Add another product
            </Button>
          </>
        )}
      </div>
    );
  }

  if (!category) return <CategoryStep onPick={setCategory} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Photos of the {category.name}</h2>
        <Button type="button" variant="ghost" className="h-12 rounded-xl text-base text-storefront-gold-dark hover:bg-stone-100" disabled={saving} onClick={() => setCategory(null)}>
          Change
        </Button>
      </div>
      <PhotoStep
        groups={groups}
        onChange={setGroups}
        colors={colors}
        sizes={sizes}
        defaultSize={defaultSizeFor([category], category.categoryid)}
        disabled={saving}
      />
      {saveError && (
        <p role="alert" className={errorText}>
          Could not create the item: {saveError}. Nothing was saved.
        </p>
      )}
      {incomplete && (
        <p className={errorText}>Each size line needs a size and a whole number above 0, or remove it.</p>
      )}
      <Button
        type="button"
        className={`h-14 w-full text-lg ${primaryButton}`}
        disabled={saving || photos.length === 0 || incomplete}
        onClick={save}
      >
        {saving
          ? "Saving…"
          : saveError
            ? "Retry"
            : `Save (${photos.length} photo${photos.length === 1 ? "" : "s"}${pieces ? `, ${piecesText(pieces)}` : ""})`}
      </Button>
    </div>
  );
}
