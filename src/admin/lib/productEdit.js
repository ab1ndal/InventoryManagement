// src/admin/lib/productEdit.js
// Saves an edit made in ProductEditDialog: the product row, its variants and
// their stock. Shared by the desktop inventory table and the phone item page.
// Functions take the Supabase client as a parameter.
import { logActivityWith } from "./activity.js";
import { variantLabel, productEditSummary } from "../../utility/activitySummary.js";
import { variantChanges } from "../../utility/variantDiff.js";
import { moveRenamedColourPhotos, renamedColours } from "./renamedColourPhotos.js";

// Only what the person changed is written. The form may have been opened long ago, and writing
// back everything it loaded would undo edits made since, such as the Drive link the phone adds.
function changedFields(fields, oldProduct) {
  if (!oldProduct) return fields;
  return Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => String(value ?? "") !== String(oldProduct[key] ?? ""))
  );
}

/**
 * Writes `updatedProduct` (ProductEditDialog's output: product fields plus
 * `variants`) and deletes `deletedVariants`.
 *
 * `oldProduct` and `loadedVariants` are what the form was opened with: they
 * decide what changed. `onStockApplied(variantid, delta)` runs after each
 * stock_adjust succeeds, so the caller can record it at once and a retry after
 * a later failure does not apply that delta twice. Throws on the first failed
 * write. Returns `{ productData, upserts, photoError }` for the caller's own state: `photoError`
 * is set when everything saved but a renamed colour's Drive photos could not follow it.
 */
export async function saveProductEdit(
  client,
  {
    updatedProduct,
    deletedVariants = [],
    oldProduct,
    loadedVariants = [],
    categories = [],
    onStockApplied = () => {},
  }
) {
  const log = (entry) => logActivityWith(client, entry);
  const { variants: updatedVariants = [], ...productData } = updatedProduct;

  const fields = changedFields(
    {
      name: productData.name,
      categoryid: productData.categoryid,
      fabric: productData.fabric,
      title_detail: productData.title_detail,
      purchaseprice: productData.purchaseprice,
      retailprice: productData.retailprice,
      description: productData.description,
      producturl: productData.producturl,
      unit_type: productData.unit_type,
    },
    oldProduct
  );
  if (Object.keys(fields).length > 0) {
    const { error: productError } = await client
      .from("products")
      .update({
        ...fields,
        // A hand edit marks the copy as the shop's own, so the AI
        // description batch skips this product from now on.
        ...((oldProduct?.description ?? "") !== (productData.description ?? "") && {
          description_source: "manual",
        }),
      })
      .eq("productid", productData.productid);
    if (productError) throw new Error(productError.message);
  }

  const changed = productEditSummary(oldProduct, productData, categories);
  if (changed) {
    log({
      action: "update",
      entityType: "product",
      entityId: productData.productid,
      summary: `Edited product ${productData.productid} — ${changed}`,
    });
  }

  const upserts = updatedVariants
    .filter((v) => v.size && v.color)
    .map((v) => ({
      variantid: v.variantid || undefined,
      productid: productData.productid,
      size: v.size,
      color: v.color,
      stock: v.stock ?? 0,
    }));

  // Stock moves concurrently (online orders, billing), so an existing
  // variant's stock is never re-written as the absolute value loaded into
  // the form: only a user-changed stock is applied, as a delta via
  // stock_adjust. Existing and new variants go in separate upserts because
  // PostgREST nulls columns missing from some rows of a mixed batch.
  const loadedVariant = (u) =>
    u.variantid ? loadedVariants.find((v) => v.variantid === u.variantid) : undefined;
  const existingUpserts = upserts
    .filter((u) => loadedVariant(u) && variantChanges(loadedVariant(u), u).sizeOrColorChanged)
    .map(({ stock, ...rest }) => rest);
  const newUpserts = upserts.filter((u) => !loadedVariant(u));
  const stockAdjustments = upserts
    .filter((u) => loadedVariant(u))
    .map((u) => ({
      variantid: u.variantid,
      delta: Number(u.stock) - Number(loadedVariant(u).stock ?? 0),
    }))
    .filter((a) => a.delta !== 0);

  for (const batch of [existingUpserts, newUpserts]) {
    if (batch.length === 0) continue;
    const { error: upsertError } = await client
      .from("productsizecolors")
      .upsert(batch, { onConflict: ["variantid"] });
    if (upsertError) throw new Error(upsertError.message);
  }

  for (const { variantid, delta } of stockAdjustments) {
    const { error: stockError } = await client.rpc("stock_adjust", {
      p_variant: variantid,
      p_delta: delta,
      p_reason: "manual_edit",
      p_ref: productData.productid,
    });
    if (stockError) throw new Error(stockError.message);
    onStockApplied(variantid, delta);
  }

  upserts.forEach((u) => {
    const old = loadedVariants.find((v) => v.variantid === u.variantid);
    if (!u.variantid || !old) {
      log({
        action: "create",
        entityType: "variant",
        entityId: productData.productid,
        summary: `Added variant ${variantLabel(u.size, u.color)} to product ${productData.productid} — ${productData.name} (stock ${Number(u.stock) || 0})`,
      });
    } else {
      const { sizeOrColorChanged, stockChanged, stockDelta } = variantChanges(old, u);
      if (sizeOrColorChanged) {
        log({
          action: "update",
          entityType: "variant",
          entityId: productData.productid,
          summary: `Edited variant of product ${productData.productid} — ${productData.name}: ${variantLabel(old.size, old.color)} → ${variantLabel(u.size, u.color)}`,
        });
      }
      if (stockChanged) {
        const dir = stockDelta >= 0 ? "Increased" : "Decreased";
        log({
          action: "update",
          entityType: "stock",
          entityId: productData.productid,
          summary: `${dir} stock of ${variantLabel(u.size, u.color)}, product ${productData.productid} — ${productData.name}: ${Number(old.stock)} → ${Number(u.stock)} (${stockDelta >= 0 ? "+" : ""}${stockDelta})`,
        });
      }
    }
  });

  await Promise.all(
    deletedVariants.map(async ({ variantid }) => {
      if (!variantid) return;
      const { error: deleteError } = await client
        .from("productsizecolors")
        .delete()
        .eq("variantid", variantid);
      if (deleteError) throw new Error(deleteError.message);
    })
  );

  deletedVariants
    .filter((d) => d.variantid)
    .forEach((d) => {
      const old = loadedVariants.find((v) => v.variantid === d.variantid);
      log({
        action: "delete",
        entityType: "variant",
        entityId: productData.productid,
        summary: `Deleted variant ${variantLabel(old?.size, old?.color)} from product ${productData.productid} — ${productData.name}`,
      });
    });

  let photoError = null;
  const renames = renamedColours(loadedVariants, upserts);
  if (renames.length > 0) {
    try {
      await moveRenamedColourPhotos(client, productData.productid, renames);
    } catch (error) {
      console.error("[productEdit] photos did not follow the renamed colour", {
        productId: productData.productid, renames, message: error.message,
      });
      photoError = `Photos are still filed under ${renames.map((r) => r.from).join(", ")}. Change their colour on the phone.`;
    }
  }

  return { productData, upserts, photoError };
}
