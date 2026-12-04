import { useCallback, useRef, useState } from "react";
import { prepareImage } from "./imagePrep";
import { uploadPhoto } from "./uploadClient";

// Per-photo upload state for the phone screens. Photos go up one at a time, in order, so
// the edge function's Drive folder find-or-create never races with itself.
// Each item: { id, file, color, status: "waiting" | "uploading" | "done" | "failed", error }.
export function usePhotoUploads() {
  const [items, setItems] = useState([]);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);

  const patch = (id, change) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...change } : it)));

  const runQueue = useCallback(async (productId, queue) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    try {
      for (const it of queue) {
        patch(it.id, { status: "uploading", error: null });
        try {
          const prepared = await prepareImage(it.file);
          await uploadPhoto({
            productId,
            color: it.color,
            fileName: prepared.fileName,
            contentType: prepared.contentType,
            dataBase64: prepared.base64,
          });
          patch(it.id, { status: "done" });
        } catch (err) {
          patch(it.id, { status: "failed", error: err.message || "Upload failed" });
        }
      }
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, []);

  /** Starts uploading `photos` ([{ id, file, color }]) to productId, replacing any earlier list. */
  const start = useCallback(
    (productId, photos) => {
      const queue = photos.map((p) => ({ ...p, status: "waiting", error: null }));
      setItems(queue);
      return runQueue(productId, queue);
    },
    [runQueue],
  );

  const retry = useCallback(
    (productId, ids) => {
      const wanted = new Set(ids);
      const queue = items.filter((it) => wanted.has(it.id) && it.status === "failed");
      if (queue.length === 0) return Promise.resolve();
      setItems((prev) => prev.map((it) => (wanted.has(it.id) && it.status === "failed" ? { ...it, status: "waiting", error: null } : it)));
      return runQueue(productId, queue);
    },
    [items, runQueue],
  );

  const reset = useCallback(() => setItems([]), []);

  const failedIds = items.filter((it) => it.status === "failed").map((it) => it.id);
  const finished = items.length > 0 && !running && items.every((it) => it.status === "done" || it.status === "failed");
  return { items, running, finished, failedIds, start, retry, reset };
}
