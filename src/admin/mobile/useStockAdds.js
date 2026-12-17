import { useCallback, useRef, useState } from "react";
import { supabase } from "lib/supabaseClient";
import { addVariantStock, correctVariantStock } from "../lib/variants";

// Per-line stock state for the phone screens: each colour + size typed on a colour card is
// added with addVariantStock, which adds to an existing variant through stock_adjust (shown
// in History) and creates a missing one. One line at a time, in screen order. A line only
// fails before anything is written, so Retry never adds the same stock twice; a line that
// went through is never run again. A line with `variant` is a correction of a count already
// there ({ variant, from, to }), applied as the difference by correctVariantStock.
// Each item: { id, color, size, quantity | variant+from+to, status: "waiting" | "saving" | "done" | "failed", error, stock }.
export function useStockAdds() {
  const [items, setItems] = useState([]);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);

  const patch = (id, change) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...change } : it)));

  const runQueue = useCallback(async (product, queue) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    try {
      for (const it of queue) {
        patch(it.id, { status: "saving", error: null });
        try {
          const result = it.variant
            ? await correctVariantStock(supabase, { product, variant: it.variant, from: it.from, to: it.to })
            : await addVariantStock(
              supabase,
              { product, size: it.size, color: it.color, quantity: it.quantity },
              { source: "from phone" },
            );
          patch(it.id, { status: "done", stock: result.stock });
        } catch (err) {
          console.error("[mobile] stock add failed", {
            productId: product.productid,
            color: it.color,
            size: it.size,
            message: err.message,
          });
          patch(it.id, { status: "failed", error: err.message || "Could not add stock" });
        }
      }
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, []);

  /**
   * Applies `entries` ([{ color, size, quantity }] adds, [{ color, size, variant, from, to }]
   * corrections) to `product` ({ productid, name, unit_type }), replacing any earlier list.
   */
  const start = useCallback(
    (product, entries) => {
      const queue = entries.map((e) => ({ ...e, id: `${e.variant ? "fix" : "add"}|${e.color}|${e.size}`, status: "waiting", error: null }));
      setItems(queue);
      return runQueue(product, queue);
    },
    [runQueue],
  );

  const retry = useCallback(
    (product) => {
      const queue = items.filter((it) => it.status === "failed");
      if (queue.length === 0) return Promise.resolve();
      setItems((prev) => prev.map((it) => (it.status === "failed" ? { ...it, status: "waiting", error: null } : it)));
      return runQueue(product, queue);
    },
    [items, runQueue],
  );

  const reset = useCallback(() => setItems([]), []);

  const failed = items.some((it) => it.status === "failed");
  const finished = !running && items.every((it) => it.status === "done" || it.status === "failed");
  return { items, running, finished, failed, start, retry, reset };
}
