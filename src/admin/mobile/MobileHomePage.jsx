import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Camera, ImagePlus } from "lucide-react";
import { supabase } from "lib/supabaseClient";
import { Button } from "../../components/ui/button";
import { normalizeProductCode } from "../lib/products";
import { getProductForPhotos, listNewestProducts } from "./mobileData";

const bigButton = "h-auto min-h-16 w-full justify-start gap-3 px-5 py-4 text-lg [&_svg:not([class*='size-'])]:size-6";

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
    <form onSubmit={submit} className="space-y-3 rounded-xl border bg-white p-4">
      <label className="block text-base font-medium">
        BC code on the tag
        <input
          autoFocus
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          placeholder="BC26001"
          className="mt-1 block h-12 w-full rounded-lg border px-3 text-lg uppercase"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="text-base text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-12 flex-1 text-base" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" className="h-12 flex-1 text-base" disabled={checking}>
          {checking ? "Checking…" : "Next"}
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
      .then((rows) => !cancelled && setState({ status: "ready", rows }))
      .catch((err) => {
        console.error("[mobile] newest products failed", { message: err.message });
        if (!cancelled) setState({ status: "error", rows: [] });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section aria-label="Newest items" className="space-y-2">
      <h2 className="text-base font-semibold text-gray-700">Newest items</h2>
      {state.status === "loading" && <p className="text-gray-500">Loading…</p>}
      {state.status === "error" && <p className="text-red-700">Could not load the newest items.</p>}
      {state.status === "ready" && state.rows.length === 0 && <p className="text-gray-500">No items yet.</p>}
      <ul className="divide-y rounded-xl border bg-white">
        {state.rows.map((p) => (
          <li key={p.productid}>
            <Link
              to={`/admin/m/item/${p.productid}`}
              className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 active:bg-gray-50"
            >
              <span>
                <span className="block font-mono text-lg font-semibold">{p.productid}</span>
                <span className="block text-sm text-gray-600">{p.category_name ?? "No category"}</span>
              </span>
              <span className={`text-sm ${p.producturl ? "text-green-700" : "text-gray-500"}`}>
                {p.producturl ? "Photos in Drive" : "No photos yet"}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** /admin/m: start a new item or add photos to one, plus the newest codes. */
export default function MobileHomePage() {
  const navigate = useNavigate();
  const [askingCode, setAskingCode] = useState(false);

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Button type="button" className={bigButton} onClick={() => navigate("/admin/m/add")}>
          <Camera aria-hidden="true" />
          Add new item
        </Button>
        {askingCode ? (
          <AddPhotosForm onCancel={() => setAskingCode(false)} />
        ) : (
          <Button type="button" variant="outline" className={bigButton} onClick={() => setAskingCode(true)}>
            <ImagePlus aria-hidden="true" />
            Add photos to an item
          </Button>
        )}
      </div>
      <NewestList />
    </div>
  );
}
