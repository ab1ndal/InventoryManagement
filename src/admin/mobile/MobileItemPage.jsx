import React, { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { supabase } from "lib/supabaseClient";
import { Button } from "../../components/ui/button";
import { normalizeProductCode } from "../lib/products";
import { getProductForPhotos } from "./mobileData";
import { defaultSizeFor } from "../components/ProductEditDialog";
import PhotoStep, {
  flattenPhotoGroups,
  groupsFromDrivePhotos,
  hasIncompleteStock,
  newPhotoGroup,
  photoGroupColors,
  stockEntries,
  untouchedGroups,
} from "./PhotoStep";
import { listDrivePhotos } from "./uploadClient";
import UploadList from "./UploadList";
import StockAddList from "./StockAddList";
import { usePhotoUploads } from "./usePhotoUploads";
import { useStockAdds } from "./useStockAdds";
import { useColorCodes } from "./useColorCodes";
import { useSizeCodes } from "./useSizeCodes";
import FillDetails from "./FillDetails";
import { card, errorText, mutedText, primaryButton, secondaryButton } from "./ui";

// Drive photos per BC code from earlier visits in this tab: shown at once on a revisit while the
// fresh list loads (a Drive lookup takes a few seconds).
const drivePhotosSeen = new Map();
export const forgetDrivePhotos = () => drivePhotosSeen.clear();

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What the save button says: photos only keep the old "Upload" wording. */
function saveLabel(photoCount, pieces) {
  if (!pieces) return `Upload ${plural(photoCount, "photo")}`;
  if (!photoCount) return `Add ${plural(pieces, "piece")} to stock`;
  return `Save ${plural(photoCount, "photo")} and ${plural(pieces, "piece")}`;
}

/**
 * /admin/m/item/:productId: add more photos to an existing BC code, and stock by colour
 * and size. Stock for a colour and size the item already has is added to what is there.
 */
export default function MobileItemPage() {
  const productId = normalizeProductCode(useParams().productId);
  const colors = useColorCodes();
  const sizes = useSizeCodes();
  const uploads = usePhotoUploads();
  const stock = useStockAdds();
  const [state, setState] = useState({ status: "loading", product: null });
  const [groups, setGroups] = useState(() => [newPhotoGroup()]);
  const [drive, setDrive] = useState("loading"); // "loading" | "refreshing" (cache shown) | "ready" | "error"
  // Bumped after a save, so the cards reload with the photos just added.
  const [driveLoad, setDriveLoad] = useState(0);

  // The cards last filled from Drive (cache or answer); replaced by a newer answer only if unchanged.
  const filledRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const seen = drivePhotosSeen.get(productId);
    if (seen) {
      filledRef.current = groupsFromDrivePhotos(seen);
      setGroups((prev) => (untouchedGroups(prev) ? filledRef.current : prev));
    }
    setDrive(seen ? "refreshing" : "loading");
    listDrivePhotos(productId)
      .then(({ photos }) => {
        if (cancelled) return;
        drivePhotosSeen.set(productId, photos);
        setDrive("ready");
        // Only fills cards nobody has started on, so a slow answer never wipes what was typed.
        setGroups((prev) => {
          if (prev !== filledRef.current && !untouchedGroups(prev)) return prev;
          filledRef.current = groupsFromDrivePhotos(photos);
          return filledRef.current;
        });
      })
      .catch(() => !cancelled && setDrive("error")); // listDrivePhotos logs the detail
    return () => {
      cancelled = true;
    };
  }, [productId, driveLoad]);

  useEffect(() => {
    let cancelled = false;
    getProductForPhotos(supabase, productId)
      .then((product) => !cancelled && setState({ status: product ? "ready" : "missing", product }))
      .catch((err) => {
        console.error("[mobile] product load failed", { productId, message: err.message });
        if (!cancelled) setState({ status: "error", product: null });
      });
    return () => {
      cancelled = true;
    };
  }, [productId]);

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

  const photos = flattenPhotoGroups(groups);
  const entries = stockEntries(groups);
  const pieces = entries.reduce((sum, e) => sum + e.quantity, 0);
  const incomplete = hasIncompleteStock(groups);
  const { product } = state;
  const stockProduct = {
    productid: product.productid,
    name: product.name ?? product.category_name,
    unit_type: product.unit_type,
  };
  const busy = uploads.items.length > 0 || stock.items.length > 0;
  const finished = (uploads.items.length === 0 || uploads.finished) && stock.finished;

  const save = () => {
    if (entries.length) stock.start(stockProduct, entries);
    if (photos.length) uploads.start(product.productid, photos);
  };

  return (
    <div className="space-y-4">
      <div className={`p-4 ${card}`}>
        <p data-testid="item-code" className="font-mono text-3xl font-bold tabular-nums">
          {product.productid}
        </p>
        <p className={`text-base ${mutedText}`}>{product.category_name ?? "No category"}</p>
        {/* The upload sets producturl to the item's Drive folder, so it marks photos taken. */}
        {product.producturl ? (
          <p className="mt-3 flex flex-wrap items-center gap-x-2 text-base text-emerald-700">
            <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
            Photos already in Drive
            <a
              href={product.producturl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-storefront-gold-dark underline underline-offset-2"
            >
              Open folder
            </a>
          </p>
        ) : (
          <p className={`mt-3 text-base ${mutedText}`}>No photos in Drive yet</p>
        )}
      </div>

      {/* Not while photos upload: the upload sets the Drive link this form would save over.
          Nor while stock goes in: the form would show the variants from before it.
          Once both finish, the form reloads the item fresh, so it is safe again. */}
      {(!busy || finished) && (
        <FillDetails productId={product.productid} prefillColors={photoGroupColors(groups)} />
      )}

      {busy ? (
        <>
          <StockAddList stock={stock} onRetry={() => stock.retry(stockProduct)} />
          <UploadList uploads={uploads} onRetry={(ids) => uploads.retry(product.productid, ids)} />
          {finished && (
            <Button
              type="button"
              className={`h-14 w-full text-lg ${secondaryButton}`}
              onClick={() => {
                uploads.reset();
                stock.reset();
                setGroups([newPhotoGroup()]);
                setDriveLoad((n) => n + 1);
              }}
            >
              Add more photos
            </Button>
          )}
        </>
      ) : (
        <>
          <h2 className="text-lg font-semibold">{product.producturl ? "Add more photos (optional)" : "Add photos"}</h2>
          {drive === "loading" && <p className={mutedText}>Loading the photos in Drive…</p>}
          {drive === "error" && (
            <p role="alert" className={errorText}>
              Could not load the photos already in Drive. New photos and stock still save.
            </p>
          )}
          <PhotoStep
            groups={groups}
            onChange={setGroups}
            colors={colors}
            sizes={sizes}
            defaultSize={defaultSizeFor([{ categoryid: product.categoryid, name: product.category_name }], product.categoryid)}
          />
          {incomplete && (
            <p className={errorText}>Each size line needs a size and a whole number above 0, or remove it.</p>
          )}
          <Button
            type="button"
            className={`h-14 w-full text-lg ${primaryButton}`}
            disabled={(photos.length === 0 && entries.length === 0) || incomplete}
            onClick={save}
          >
            {saveLabel(photos.length, pieces)}
          </Button>
        </>
      )}
    </div>
  );
}
