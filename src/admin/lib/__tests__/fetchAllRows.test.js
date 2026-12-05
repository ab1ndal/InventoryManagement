import { fetchAllRowsParallel } from "../fetchAllRows";

// A fake table: each query answers on a later tick, so a test can see which pages were asked
// for before any answer arrived.
function fakeTable(rowCount, { failFrom } = {}) {
  const rows = Array.from({ length: rowCount }, (_, i) => ({ id: i }));
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const makeQuery = (selectOptions) => ({
    range: (from, to) => {
      calls.push({ from, to, selectOptions });
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise((resolve) =>
        setTimeout(() => {
          inFlight -= 1;
          if (from === failFrom) return resolve({ data: null, error: new Error("page failed") });
          resolve({
            data: rows.slice(from, to + 1),
            count: selectOptions?.count === "exact" ? rowCount : null,
            error: null,
          });
        }, 0)
      );
    },
  });
  return { makeQuery, calls, maxInFlight: () => maxInFlight };
}

test("returns every row, asking for the remaining pages all at once", async () => {
  const table = fakeTable(25);
  const rows = await fetchAllRowsParallel(table.makeQuery, 10);
  expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 25 }, (_, i) => i));
  expect(table.calls.map((c) => [c.from, c.to])).toEqual([[0, 9], [10, 19], [20, 29]]);
  expect(table.calls[0].selectOptions).toEqual({ count: "exact" });
  expect(table.maxInFlight()).toBe(2);
});

test("stops after the first page when it holds everything", async () => {
  const table = fakeTable(10);
  expect(await fetchAllRowsParallel(table.makeQuery, 10)).toHaveLength(10);
  expect(table.calls).toHaveLength(1);
});

test("an empty table is one request", async () => {
  const table = fakeTable(0);
  expect(await fetchAllRowsParallel(table.makeQuery, 10)).toEqual([]);
  expect(table.calls).toHaveLength(1);
});

test("a failed page fails the whole read instead of returning a partial list", async () => {
  const table = fakeTable(25, { failFrom: 20 });
  await expect(fetchAllRowsParallel(table.makeQuery, 10)).rejects.toThrow("page failed");
});
