import React, { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { supabase } from "lib/supabaseClient";
import { loadSearchLookups, searchProducts, searchWords } from "./mobileData";
import ProductList from "./ProductList";
import { errorText, field, mutedText } from "./ui";

const TYPING_PAUSE_MS = 300;

/** /admin/m/search: find items by part of the BC code, name, category, fabric or colour. */
export default function MobileSearchPage() {
  const [query, setQuery] = useState("");
  const [state, setState] = useState({ status: "idle", rows: [] });

  // Warm the category/colour lists while the person starts typing; a failure here is
  // retried by the search itself, which reports it.
  useEffect(() => {
    loadSearchLookups(supabase).catch(() => {});
  }, []);

  useEffect(() => {
    if (searchWords(query).length === 0) {
      setState({ status: "idle", rows: [] });
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setState((s) => ({ ...s, status: "loading" }));
      searchProducts(supabase, query)
        .then((rows) => !cancelled && setState({ status: "ready", rows }))
        .catch((err) => {
          console.error("[mobile] search failed", { query, message: err.message });
          if (!cancelled) setState({ status: "error", rows: [] });
        });
    }, TYPING_PAUSE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="space-y-4">
      <label className="relative block">
        <span className="sr-only">Search products</span>
        <Search className={`pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 ${mutedText}`} aria-hidden="true" />
        <input
          type="search"
          autoFocus
          autoComplete="off"
          enterKeyHint="search"
          placeholder="BC code, saree, silk, pink…"
          className={`${field} pl-10 text-lg`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div aria-live="polite" className="space-y-3">
        {state.status === "idle" && (
          <p className={mutedText}>Type part of a BC code, a category, fabric or colour. More words narrow it down.</p>
        )}
        {state.status === "loading" && <p className={mutedText}>Searching…</p>}
        {state.status === "error" && (
          <p role="alert" className={errorText}>
            Could not search. Check the internet and try again.
          </p>
        )}
        {state.status === "ready" && state.rows.length === 0 && (
          <p className={mutedText}>Nothing matches “{query.trim()}”.</p>
        )}
        {state.status === "ready" && state.rows.length === 30 && (
          <p className={`text-sm ${mutedText}`}>Showing the newest 30. Add a word to narrow it down.</p>
        )}
      </div>
      <ProductList rows={state.rows} />
    </div>
  );
}
