// Supabase caps each response at 1000 rows and returns the first 1000 without an error, so
// an unpaged select over a growing table silently drops its newest rows.
export const PAGE_SIZE = 1000;

// makeQuery() must return a fresh query each call. Loops with .range until a short page.
export async function fetchAllRows(makeQuery, pageSize = PAGE_SIZE) {
  let from = 0;
  const out = [];
  for (;;) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }
  return out;
}
