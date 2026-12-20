import React, { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { CheckCircle2, Plus } from "lucide-react";
import { supabase } from "lib/supabaseClient";
import { Button } from "../../components/ui/button";
import { normalizeProductCode } from "../lib/products";
import { removeVariant } from "../lib/variants";
import { getProductForPhotos, listVariantStock } from "./mobileData";
import { defaultSizeFor } from "../components/ProductEditDialog";
import ColourCard, { UnsortedPhotos, usePreviews } from "./ColourCard";
import { buildCards, cardProblem, newExtra, newId, newPhotos, stockChanges } from "./itemCards";
import { movePhoto, trashPhoto } from "./uploadClient";
import { loadDrivePhotos, rememberDrivePhotos, seenDrivePhotos } from "./drivePhotos";
import UploadList from "./UploadList";
import StockAddList from "./StockAddList";
import { usePhotoUploads } from "./usePhotoUploads";
import { useStockAdds } from "./useStockAdds";
import { useColorCodes } from "./useColorCodes";
import { useSizeCodes } from "./useSizeCodes";
import FillDetails from "./FillDetails";
import { card, errorText, mutedText, primaryButton, secondaryButton } from "./ui";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What the save button says. */
function saveLabel(photoCount, stockCount) {
  if (!photoCount && !stockCount) return "Nothing to save yet";
  if (!stockCount) return `Upload ${plural(photoCount, "photo")}`;
  if (!photoCount) return `Save ${plural(stockCount, "stock change")}`;
  return `Save ${plural(photoCount, "photo")} and ${plural(stockCount, "stock change")}`;
}

/**
 * /admin/m/item/:productId: one card per colour with its photos and its sizes and pieces.
 * Drive photo moves and deletes, and size removals, happen at once; new photos and stock go
 * in with the save button. "Fill details" (the full form) is last and optional.
 * Spec: docs/superpowers/specs/2026-12-17-phone-item-colour-stock-design.md.
 */
export default function MobileItemPage() {
  const productId = normalizeProductCode(useParams().productId);
  // Keyed by code: opening another item starts with nothing typed or loaded from this one.
  return <ItemScreen key={productId} productId={productId} />;
}

function ItemScreen({ productId }) {
  const justCreated = Boolean(useLocation().state?.created);
  const colors = useColorCodes();
  const sizes = useSizeCodes();
  const uploads = usePhotoUploads();
  const stock = useStockAdds();
  const previews = usePreviews();
  const [state, setState] = useState({ status: "loading", product: null });
  const [variants, setVariants] = useState({ status: "loading", rows: [] });
  const [drivePhotos, setDrivePhotos] = useState(() => seenDrivePhotos(productId));
  const [drive, setDrive] = useState("loading"); // "loading" | "refreshing" (cache shown) | "ready" | "error"
  const [extras, setExtras] = useState([]);
  const [corrections, setCorrections] = useState({});
  const [photoActions, setPhotoActions] = useState({}); // fileId → { busy, error }
  const [variantActions, setVariantActions] = useState({}); // colour → { busy, error }
  // Bumped after a save, so stock and Drive photos load again.
  const [reload, setReload] = useState(0);
  // Bumped on coming back to this screen: stock and details may have changed on the computer.
  const [shown, setShown] = useState(0);

  useEffect(() => {
    const onShow = () => document.visibilityState === "visible" && setShown((n) => n + 1);
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const seen = seenDrivePhotos(productId);
    if (seen) setDrivePhotos(seen);
    setDrive(seen ? "refreshing" : "loading");
    // After a save the list must include the new photos, so it never joins an older lookup.
    loadDrivePhotos(productId, { fresh: reload > 0 })
      .then((photos) => {
        if (cancelled) return;
        setDrivePhotos(photos);
        setDrive("ready");
      })
      .catch(() => !cancelled && setDrive("error")); // listDrivePhotos logs the detail
    return () => {
      cancelled = true;
    };
  }, [productId, reload]);

  useEffect(() => {
    let cancelled = false;
    listVariantStock(supabase, productId)
      .then((rows) => !cancelled && setVariants({ status: "ready", rows }))
      .catch((err) => {
        console.error("[mobile] stock load failed", { productId, message: err.message });
        if (!cancelled) setVariants({ status: "error", rows: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [productId, reload, shown]);

  useEffect(() => {
    let cancelled = false;
    getProductForPhotos(supabase, productId)
      .then((product) => !cancelled && setState({ status: product ? "ready" : "missing", product }))
      .catch((err) => {
        console.error("[mobile] product load failed", { productId, message: err.message });
        // A failed re-read keeps the screen, and whatever was typed on it.
        if (!cancelled) setState((s) => (s.product ? s : { status: "error", product: null }));
      });
    return () => {
      cancelled = true;
    };
  }, [productId, reload, shown]);

  if (state.status === "loading") return <p className={mutedText}>Loading…</p>;
  if (state.status !== "ready") {
    return (
      <div className="space-y-3">
        <p role="alert" className={errorText}>
          {state.status === "missing"
            ? `${productId} is not in the system. Check the code on the tag.`
            : "Could not load this item. Check the internet and try again."}
        </p>
        <Button asChild variant="outline" className={`h-12 w-full text-base ${secondaryButton}`}>
          <Link to="/admin/m">Back to home</Link>
        </Button>
      </div>
    );
  }

  const { product } = state;
  const { unsorted, cards, pending } = buildCards({ variants: variants.rows, drivePhotos: drivePhotos ?? [], extras });
  const itemColours = cards.map((c) => c.color);
  // The item's own colours first: a photo usually belongs to one of them.
  const allColours = [...itemColours, ...colors.filter((c) => !itemColours.includes(c))];
  const unusedColours = colors.filter((c) => !itemColours.includes(c));
  const problems = Object.fromEntries(cards.map((c) => [c.color, cardProblem(c, corrections, product.unit_type)]));
  const blocked = Object.values(problems).some(Boolean);
  const photos = newPhotos(cards);
  const changes = stockChanges(cards, corrections);
  const stockProduct = {
    productid: product.productid,
    name: product.name ?? product.category_name,
    unit_type: product.unit_type,
  };
  const busy = uploads.items.length > 0 || stock.items.length > 0;
  const finished = (uploads.items.length === 0 || uploads.finished) && stock.finished;

  // A colour's new photos and size lines live on its extra, made on first use.
  const updateExtra = (color, change) =>
    setExtras((prev) => {
      const found = prev.find((e) => e.color === color);
      if (!found) return [...prev, { ...newExtra(color), ...change(newExtra(color)) }];
      return prev.map((e) => (e === found ? { ...e, ...change(e) } : e));
    });

  const setPhotoAction = (fileId, value) => setPhotoActions((prev) => ({ ...prev, [fileId]: value }));
  const changeDrivePhotos = (change) =>
    setDrivePhotos((prev) => {
      const next = change(prev ?? []);
      rememberDrivePhotos(productId, next);
      return next;
    });

  const on = {
    pickColour: (extraId, color) =>
      setExtras((prev) => {
        // Picking a colour the item already has joins that colour's card.
        if (prev.some((e) => e.color === color)) return prev.filter((e) => e.id !== extraId);
        return prev.map((e) => (e.id === extraId ? { ...e, color } : e));
      }),
    removePending: (extraId) => setExtras((prev) => prev.filter((e) => e.id !== extraId)),
    addPhotos: (color, fileList) => {
      const files = Array.from(fileList ?? []);
      if (files.length) updateExtra(color, (e) => ({ photos: [...e.photos, ...files.map((file) => ({ id: newId("photo"), file }))] }));
    },
    removePhoto: (color, photoId) => {
      previews.forget(photoId);
      updateExtra(color, (e) => ({ photos: e.photos.filter((p) => p.id !== photoId) }));
    },
    addSize: (color) => {
      const defaultSize = defaultSizeFor([{ categoryid: product.categoryid, name: product.category_name }], product.categoryid);
      updateExtra(color, (e) => ({ sizes: [...e.sizes, { id: newId("size"), size: defaultSize, quantity: "1" }] }));
    },
    updateSize: (color, lineId, change) =>
      updateExtra(color, (e) => ({ sizes: e.sizes.map((s) => (s.id === lineId ? { ...s, ...change } : s)) })),
    removeSize: (color, lineId) => updateExtra(color, (e) => ({ sizes: e.sizes.filter((s) => s.id !== lineId) })),
    correct: (variantid, value) => setCorrections((prev) => ({ ...prev, [variantid]: value })),
    removeVariant: async (variant) => {
      if (!window.confirm(`Remove ${variant.color} ${variant.size} from ${product.productid}?`)) return;
      setVariantActions((prev) => ({ ...prev, [variant.color]: { busy: true, error: null } }));
      try {
        await removeVariant(supabase, { product: stockProduct, variant });
        setVariants((prev) => ({ ...prev, rows: prev.rows.filter((v) => v.variantid !== variant.variantid) }));
        setCorrections(({ [variant.variantid]: _gone, ...rest }) => rest);
        setVariantActions((prev) => ({ ...prev, [variant.color]: { busy: false, error: null } }));
      } catch (err) {
        console.error("[mobile] variant remove failed", { productId, variantid: variant.variantid, message: err.message });
        setVariantActions((prev) => ({ ...prev, [variant.color]: { busy: false, error: err.message } }));
      }
    },
    movePhoto: async (photo, color) => {
      setPhotoAction(photo.fileId, { busy: true, error: null });
      try {
        const moved = await movePhoto({ productId: product.productid, fileId: photo.fileId, color });
        changeDrivePhotos((list) => list.map((p) => (p.fileId === photo.fileId ? { ...p, color: moved.color } : p)));
        setPhotoAction(photo.fileId, undefined);
      } catch (err) {
        setPhotoAction(photo.fileId, { busy: false, error: err.message }); // movePhoto logs the detail
      }
    },
    deletePhoto: async (photo) => {
      if (!window.confirm("Delete this photo? It stays in Drive's bin for 30 days.")) return;
      setPhotoAction(photo.fileId, { busy: true, error: null });
      try {
        await trashPhoto({ productId: product.productid, fileId: photo.fileId });
        changeDrivePhotos((list) => list.filter((p) => p.fileId !== photo.fileId));
        setPhotoAction(photo.fileId, undefined);
      } catch (err) {
        setPhotoAction(photo.fileId, { busy: false, error: err.message }); // trashPhoto logs the detail
      }
    },
  };

  const save = () => {
    if (changes.length) stock.start(stockProduct, changes);
    if (photos.length) uploads.start(product.productid, photos);
  };

  const done = () => {
    uploads.reset();
    stock.reset();
    setExtras([]);
    setCorrections({});
    setReload((n) => n + 1);
  };

  return (
    <div className="space-y-4">
      <div className={`p-4 ${justCreated ? "border-2 border-storefront-gold text-center" : ""} ${card}`}>
        {justCreated && <p className={`text-base ${mutedText}`}>Write this on the tag</p>}
        <p data-testid="item-code" className="select-all font-mono text-4xl font-bold tabular-nums tracking-wide">
          {product.productid}
        </p>
        <p className={`text-base ${mutedText}`}>{product.category_name ?? "No category"}</p>
        {product.producturl && (
          <p className="mt-2 flex flex-wrap items-center gap-x-2 text-base text-emerald-700">
            <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
            Photos in Drive
            <a
              href={product.producturl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-storefront-gold-dark underline underline-offset-2"
            >
              Open folder
            </a>
          </p>
        )}
      </div>

      {busy ? (
        <>
          <StockAddList stock={stock} onRetry={() => stock.retry(stockProduct)} />
          <UploadList uploads={uploads} onRetry={(ids) => uploads.retry(product.productid, ids)} />
          {finished && (
            <Button type="button" className={`h-14 w-full text-lg ${primaryButton}`} onClick={done}>
              Done
            </Button>
          )}
        </>
      ) : (
        <>
          {/* No Drive link means nothing uploaded yet (every new item): the lookup still runs, quietly. */}
          {drive === "loading" && product.producturl && <p className={mutedText}>Loading the photos in Drive…</p>}
          {drive === "ready" && product.producturl && drivePhotos?.length === 0 && (
            <p className={mutedText}>
              These photos were added outside the phone app, so they cannot be shown here. Tap Open folder to see them.
            </p>
          )}
          {drive === "error" && (
            <p role="alert" className={errorText}>
              Could not load the photos already in Drive. New photos and stock still save.
            </p>
          )}
          {variants.status === "loading" && <p className={mutedText}>Loading the stock…</p>}
          {variants.status === "error" && (
            <p role="alert" className={errorText}>
              Could not load the sizes and stock. Check the internet and open this item again.
            </p>
          )}

          <UnsortedPhotos
            photos={unsorted}
            colourOptions={allColours}
            actions={photoActions}
            onMove={on.movePhoto}
            onDelete={on.deletePhoto}
          />
          {cards.map((c) => (
            <ColourCard
              key={c.color}
              card={c}
              driveColourOptions={allColours}
              sizes={sizes}
              corrections={corrections}
              problem={problems[c.color]}
              photoActions={photoActions}
              variantAction={variantActions[c.color]}
              previews={previews}
              disabled={variants.status !== "ready"}
              on={on}
            />
          ))}
          {pending.map((e) => (
            <ColourCard key={e.id} card={e} pendingId={e.id} colourOptions={unusedColours} on={on} />
          ))}
          <Button
            type="button"
            variant="outline"
            className={`h-12 w-full text-base ${secondaryButton}`}
            disabled={variants.status !== "ready"}
            onClick={() => setExtras((prev) => [...prev, newExtra()])}
          >
            <Plus className="size-5" aria-hidden="true" />
            Add a colour
          </Button>

          <Button
            type="button"
            className={`h-14 w-full text-lg ${primaryButton}`}
            disabled={(photos.length === 0 && changes.length === 0) || blocked}
            onClick={save}
          >
            {saveLabel(photos.length, changes.length)}
          </Button>

          <div className="space-y-2 pt-2">
            <p className={`text-sm ${mutedText}`}>Optional: price, fabric, description and the rest.</p>
            <FillDetails productId={product.productid} onSaved={() => setReload((n) => n + 1)} />
          </div>
        </>
      )}
    </div>
  );
}
