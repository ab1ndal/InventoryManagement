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

// Same result as fetchAllRows in at most two round trips instead of one per page: the first page
// also asks for the exact row count, then every remaining page is requested at once.
// makeQuery(selectOptions) must return a fresh query that passes selectOptions to its .select()
// and has a stable .order() (unique key last), or concurrent pages can repeat or skip rows.
export async function fetchAllRowsParallel(makeQuery, pageSize = PAGE_SIZE) {
  const first = await makeQuery({ count: "exact" }).range(0, pageSize - 1);
  if (first.error) throw first.error;
  const out = [...(first.data || [])];
  const total = first.count ?? 0;
  if (out.length < pageSize || total <= pageSize) return out;
  const starts = [];
  for (let from = pageSize; from < total; from += pageSize) starts.push(from);
  const pages = await Promise.all(starts.map((from) => makeQuery().range(from, from + pageSize - 1)));
  for (const { data, error } of pages) {
    if (error) throw error;
    out.push(...(data || []));
  }
  return out;
}
