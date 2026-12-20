// A product's phone photos sit in a Drive folder named after their colour. When the product form
// renames a colour, its photos must follow, or the phone shows the old colour as a second card
// with photos and no sizes, which blocks saving (BC26380, 2026-12-19).

/** [{ from, to }] for colours that left the product because every renamed variant got the same new one. */
export function renamedColours(loadedVariants, savedVariants) {
  const saved = new Map(savedVariants.filter((v) => v.variantid).map((v) => [v.variantid, v.color]));
  const still = new Set(savedVariants.map((v) => v.color));
  const targets = new Map();
  for (const { variantid, color } of loadedVariants) {
    const now = saved.get(variantid);
    if (!color || !now || now === color || still.has(color)) continue;
    targets.set(color, (targets.get(color) ?? new Set()).add(now));
  }
  // A colour split into two has no single folder to move to; the phone's photo picker sorts it.
  return [...targets].filter(([, to]) => to.size === 1).map(([from, to]) => ({ from, to: [...to][0] }));
}

/** Moves the photos of each renamed colour. Throws on the first failure; moved photos stay moved. */
export async function moveRenamedColourPhotos(client, productId, renames) {
  const invoke = async (body) => {
    const { data, error } = await client.functions.invoke("inventory-photos", { body: { productId, ...body } });
    if (error) throw error;
    return data;
  };
  const { photos } = await invoke({ action: "list" });
  for (const { from, to } of renames) {
    for (const { fileId } of photos.filter((p) => p.color === from)) {
      await invoke({ action: "move", fileId, color: to });
    }
  }
}
