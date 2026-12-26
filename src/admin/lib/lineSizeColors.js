// Size and colour of saved bill lines. bill_items stores neither: a stock line has them on its
// variant, a manual line on manual_items (its product_code, which has no foreign key to join on).
const byKey = (rows, key) => new Map((rows || []).map((r) => [r[key], r]));

async function readIn(client, table, key, ids) {
  if (ids.length === 0) return new Map();
  const { data, error } = await client.from(table).select(`${key}, size, color`).in(key, ids);
  if (error) throw error;
  return byKey(data, key);
}

/** Returns line => { size, color }, null where unknown. Throws when a read fails. */
export async function fetchLineSizeColors(client, lines) {
  const variantIds = lines.filter((l) => l.variantid).map((l) => l.variantid);
  const manualIds = lines.filter((l) => !l.variantid && l.product_code).map((l) => l.product_code);
  const [variants, manuals] = await Promise.all([
    readIn(client, "productsizecolors", "variantid", variantIds),
    readIn(client, "manual_items", "manual_item_id", manualIds),
  ]);
  return (line) => {
    const row = line.variantid ? variants.get(line.variantid) : manuals.get(line.product_code);
    return { size: row?.size || null, color: row?.color || null };
  };
}
