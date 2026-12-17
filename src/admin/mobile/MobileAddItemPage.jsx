import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "lib/supabaseClient";
import { Button } from "../../components/ui/button";
import { createDraftProduct } from "../lib/products";
import { loadCategories } from "./mobileData";
import { errorText, field, mutedText, primaryButton } from "./ui";

function CategoryStep({ onPick }) {
  const [state, setState] = useState({ status: "loading", categories: [] });
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading", categories: [] });
    loadCategories(supabase)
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

/**
 * /admin/m/add: pick a category and the item is created at once, so its BC code can go on the
 * tag first; the item's own screen then takes photos by colour, sizes and stock. An add left
 * halfway is an empty draft, which still shows in the phone's newest list.
 */
export default function MobileAddItemPage() {
  const navigate = useNavigate();
  const [category, setCategory] = useState(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState(null);

  const create = async (picked) => {
    setCategory(picked);
    setCreating(true);
    setError(null);
    try {
      const id = await createDraftProduct(supabase, { categoryid: picked.categoryid });
      navigate(`/admin/m/item/${id}`, { replace: true, state: { created: true } });
    } catch (err) {
      console.error("[mobile] create product failed", { categoryid: picked.categoryid, message: err.message });
      setError(err.message || "Could not create the item.");
      setCreating(false);
    }
  };

  if (creating) return <p className={mutedText}>Making a new {category.name} code…</p>;
  if (error) {
    return (
      <div className="space-y-3">
        <p role="alert" className={errorText}>
          Could not create the item: {error}. Nothing was saved.
        </p>
        <Button type="button" className={`h-14 w-full text-lg ${primaryButton}`} onClick={() => create(category)}>
          Retry
        </Button>
        <Button type="button" variant="ghost" className="h-12 w-full rounded-xl text-base" onClick={() => setError(null)}>
          Pick another category
        </Button>
      </div>
    );
  }
  return <CategoryStep onPick={create} />;
}
