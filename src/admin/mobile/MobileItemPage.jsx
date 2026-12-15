import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { supabase } from "lib/supabaseClient";
import { Button } from "../../components/ui/button";
import { normalizeProductCode } from "../lib/products";
import { getProductForPhotos } from "./mobileData";
import PhotoStep, { flattenPhotoGroups, newPhotoGroup, photoGroupColors } from "./PhotoStep";
import UploadList from "./UploadList";
import { usePhotoUploads } from "./usePhotoUploads";
import { useColorCodes } from "./useColorCodes";
import FillDetails from "./FillDetails";
import { card, errorText, mutedText, primaryButton, secondaryButton } from "./ui";

/** /admin/m/item/:productId: add more photos to an existing BC code. */
export default function MobileItemPage() {
  const productId = normalizeProductCode(useParams().productId);
  const colors = useColorCodes();
  const uploads = usePhotoUploads();
  const [state, setState] = useState({ status: "loading", product: null });
  const [groups, setGroups] = useState(() => [newPhotoGroup()]);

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
  const { product } = state;
  const uploading = uploads.items.length > 0;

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
          Once they finish, the form reloads the item fresh, so it is safe again. */}
      {(!uploading || uploads.finished) && (
        <FillDetails productId={product.productid} prefillColors={photoGroupColors(groups)} />
      )}

      {uploading ? (
        <>
          <UploadList uploads={uploads} onRetry={(ids) => uploads.retry(product.productid, ids)} />
          {uploads.finished && (
            <Button
              type="button"
              className={`h-14 w-full text-lg ${secondaryButton}`}
              onClick={() => {
                uploads.reset();
                setGroups([newPhotoGroup()]);
              }}
            >
              Add more photos
            </Button>
          )}
        </>
      ) : (
        <>
          <h2 className="text-lg font-semibold">{product.producturl ? "Add more photos (optional)" : "Add photos"}</h2>
          <PhotoStep groups={groups} onChange={setGroups} colors={colors} />
          <Button
            type="button"
            className={`h-14 w-full text-lg ${primaryButton}`}
            disabled={photos.length === 0}
            onClick={() => uploads.start(product.productid, photos)}
          >
            Upload {photos.length} photo{photos.length === 1 ? "" : "s"}
          </Button>
        </>
      )}
    </div>
  );
}
