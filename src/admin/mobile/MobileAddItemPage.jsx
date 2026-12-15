import React, { useEffect, useState } from "react";
import { supabase } from "lib/supabaseClient";
import { Button } from "../../components/ui/button";
import { createDraftProduct, listCategories } from "../lib/products";
import PhotoStep, { flattenPhotoGroups, newPhotoGroup, photoGroupColors } from "./PhotoStep";
import UploadList from "./UploadList";
import { usePhotoUploads } from "./usePhotoUploads";
import { useColorCodes } from "./useColorCodes";
import FillDetails from "./FillDetails";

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
      <h2 className="text-lg font-semibold">1. What is it?</h2>
      {state.status === "loading" && <p className="text-gray-500">Loading…</p>}
      {state.status === "error" && (
        <div className="space-y-2">
          <p role="alert" className="text-red-700">Could not load the categories.</p>
          <Button type="button" className="h-12 w-full text-base" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {state.status === "ready" && (
        <input
          type="search"
          aria-label="Find a category"
          placeholder="Type to find, e.g. saree"
          className="h-12 w-full rounded-lg border bg-white px-3 text-base"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="grid grid-cols-2 gap-3">
        {shown.map((c) => (
          <button
            key={c.categoryid}
            type="button"
            className="min-h-20 rounded-xl border-2 bg-white px-3 py-4 text-lg font-medium active:border-primary active:bg-primary/10"
            onClick={() => onPick(c)}
          >
            {c.name}
          </button>
        ))}
      </div>
      {state.status === "ready" && shown.length === 0 && (
        <p className="text-base text-gray-600">No category matches “{query.trim()}”.</p>
      )}
    </div>
  );
}

/**
 * /admin/m/add: pick a category, add photos, Save. Save creates the product first; only
 * once it exists (and its BC code is on screen) do the photos upload.
 */
export default function MobileAddItemPage() {
  const colors = useColorCodes();
  const uploads = usePhotoUploads();
  const [category, setCategory] = useState(null);
  const [groups, setGroups] = useState(() => [newPhotoGroup()]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [productId, setProductId] = useState(null);

  const photos = flattenPhotoGroups(groups);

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
    uploads.start(id, photos);
  };

  const startOver = () => {
    uploads.reset();
    setProductId(null);
    setCategory(null);
    setGroups([newPhotoGroup()]);
    setSaveError(null);
  };

  if (productId) {
    return (
      <div className="space-y-5">
        <div className="rounded-xl border-2 border-primary bg-white p-4 text-center">
          <p className="text-base text-gray-600">Write this on the tag</p>
          <p data-testid="new-code" className="select-all font-mono text-5xl font-bold tracking-wide">
            {productId}
          </p>
          <p className="mt-1 text-base text-gray-600">{category.name}</p>
        </div>
        <UploadList uploads={uploads} onRetry={(ids) => uploads.retry(productId, ids)} />
        {uploads.finished && (
          <>
            <FillDetails productId={productId} prefillColors={photoGroupColors(groups)} />
            <Button type="button" className="h-14 w-full text-lg" onClick={startOver}>
              Add another item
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
        <h2 className="text-lg font-semibold">2. Photos of the {category.name}</h2>
        <Button type="button" variant="ghost" className="h-12 text-base" disabled={saving} onClick={() => setCategory(null)}>
          Change
        </Button>
      </div>
      <PhotoStep groups={groups} onChange={setGroups} colors={colors} disabled={saving} />
      {saveError && (
        <p role="alert" className="text-base text-red-700">
          Could not create the item: {saveError}. No photos were uploaded.
        </p>
      )}
      <Button
        type="button"
        className="h-14 w-full text-lg"
        disabled={saving || photos.length === 0}
        onClick={save}
      >
        {saving ? "Saving…" : saveError ? "Retry" : `3. Save (${photos.length} photo${photos.length === 1 ? "" : "s"})`}
      </Button>
    </div>
  );
}
