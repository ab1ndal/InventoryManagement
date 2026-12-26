import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../../components/ui/button";
import { Label } from "../../../components/ui/label";
import { supabase } from "../../../lib/supabaseClient";
import { addSlipPhoto, listSlipPhotos, removeSlipPhoto, slipPhotoUrl } from "../../lib/billSlipPhotos";
import { resizePhoto } from "../onlineOrders/resizePhoto";

// Larger than packed photos (1600): small handwritten figures must stay readable for audits.
// The CLI shrinks to the same size (scripts/admin-cli/slipPhoto.mjs).
const SLIP_MAX_SIDE_PX = 2000;

// The bill form cannot close during a save, so an upload that never answers must end as a failed one.
export const UPLOAD_LIMIT_MS = 90000;

function withinUploadLimit(upload) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("The upload took too long. Check the internet, then press Retry.")), UPLOAD_LIMIT_MS);
  });
  return Promise.race([upload, limit]).finally(() => clearTimeout(timer));
}

/** "FY26-000554", then "FY26-000554 (2)" ...; drafts have no number yet, so "Bill Photo 1" ... */
export function billPhotoName(billNumber, index) {
  if (!billNumber) return `Bill Photo ${index + 1}`;
  return index === 0 ? billNumber : `${billNumber} (${index + 1})`;
}

/**
 * Optional photos of the paper slip a bill was written on, picked or dropped. On a saved bill
 * they upload straight away. On a new bill they wait, already shrunk, and upload when the
 * save gives the bill an id: saving closes the form, so asking staff to save first would mean
 * reopening every bill.
 *
 * The form must await `ref.saveWaiting(billId)` before it closes, or waiting photos are lost with
 * this component. It resolves to how many are still not saved; those stay listed with Retry.
 */
const BillSlipPhotos = forwardRef(function BillSlipPhotos({ billId, billNumber = null, onWaitingChange }, ref) {
  const [photos, setPhotos] = useState([]);
  const [waiting, setWaitingState] = useState([]); // [{ file, failed }]
  const [jobs, setJobs] = useState(0);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef(null);
  const waitingRef = useRef([]);
  const lastJobRef = useRef(Promise.resolve());
  const pending = jobs > 0;

  const setWaiting = useCallback(
    (next) => {
      waitingRef.current = next(waitingRef.current);
      setWaitingState(waitingRef.current);
      onWaitingChange?.(waitingRef.current.length);
    },
    [onWaitingChange],
  );

  // One job at a time, so a save pressed while photos are still shrinking waits for them.
  const enqueue = useCallback((job) => {
    setJobs((n) => n + 1);
    const run = lastJobRef.current.then(job).finally(() => setJobs((n) => n - 1));
    lastJobRef.current = run.catch(() => {});
    return run;
  }, []);

  const load = useCallback(async () => {
    if (!billId) return setPhotos([]);
    try {
      setPhotos(await listSlipPhotos(supabase, billId));
    } catch (err) {
      toast.error("Could not load bill photos", { description: err.message });
    }
  }, [billId]);

  useEffect(() => {
    load();
  }, [load]);

  const saveWaiting = useCallback(
    (id) =>
      enqueue(async () => {
        let saved = 0;
        for (const item of waitingRef.current.filter((w) => !w.failed)) {
          const { file } = item;
          try {
            await withinUploadLimit(addSlipPhoto(supabase, id, { body: file, contentType: file.type, size: file.size }));
            setWaiting((prev) => prev.filter((w) => w !== item));
            saved += 1;
          } catch (err) {
            setWaiting((prev) => prev.map((w) => (w === item ? { file, failed: true } : w)));
            toast.error(`Bill photo not saved: ${file.name}`, { description: err.message });
          }
        }
        if (saved > 0) {
          toast.success(saved === 1 ? "Bill photo added" : "Bill photos added");
          await load();
        }
        return waitingRef.current.length;
      }),
    [enqueue, load, setWaiting],
  );

  useImperativeHandle(ref, () => ({ saveWaiting }), [saveWaiting]);

  useEffect(() => {
    if (billId && waiting.some((w) => !w.failed)) saveWaiting(billId);
  }, [billId, waiting, saveWaiting]);

  const addPhotos = async (picked) => {
    if (!picked.length) return;
    await enqueue(async () => {
      const files = await Promise.all(picked.map((f) => resizePhoto(f, { maxSidePx: SLIP_MAX_SIDE_PX })));
      setWaiting((prev) => [...prev, ...files.map((file) => ({ file, failed: false }))]);
    });
    if (fileRef.current) fileRef.current.value = "";
  };

  const dropProps = {
    onDragOver: (e) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e) => {
      e.preventDefault();
      setDragging(false);
      if (!pending) addPhotos(Array.from(e.dataTransfer.files || []).filter((f) => f.type.startsWith("image/")));
    },
  };

  const viewPhoto = async (photo) => {
    // Opened before the await so Safari treats it as a click-initiated popup.
    const win = window.open("", "_blank");
    try {
      const url = await slipPhotoUrl(supabase, photo);
      if (win) {
        win.opener = null;
        win.location = url;
      }
    } catch (err) {
      win?.close();
      toast.error("Could not open bill photo", { description: err.message });
    }
  };

  const removePhoto = (photo) =>
    enqueue(async () => {
      try {
        await removeSlipPhoto(supabase, photo);
        toast.success("Bill photo removed");
      } catch (err) {
        toast.error("Could not remove bill photo", { description: err.message });
      }
      await load();
    });

  return (
    <section
      className={`space-y-2 rounded-md border border-dashed p-3 ${dragging ? "border-primary bg-primary/5" : ""}`}
      {...dropProps}
    >
      <Label>
        Bill Photo <span className="text-muted-foreground text-xs font-normal">(optional)</span>
      </Label>
      {(photos.length > 0 || waiting.length > 0) && (
        <ul className="space-y-1 text-sm">
          {photos.map((photo, index) => (
            <li key={photo.id} className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="link" className="h-auto p-0" onClick={() => viewPhoto(photo)}>
                {billPhotoName(billNumber, index)}
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => removePhoto(photo)}>
                Remove
              </Button>
            </li>
          ))}
          {waiting.map((item, index) => (
            <li key={`${item.file.name}-${index}`} className="flex flex-wrap items-center gap-2">
              <span>{item.file.name}</span>
              {item.failed ? (
                <>
                  <span className="text-xs text-destructive">not saved</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => setWaiting((prev) => prev.map((w) => (w === item ? { ...w, failed: false } : w)))}
                  >
                    Retry
                  </Button>
                </>
              ) : (
                <span className="text-xs text-muted-foreground">{billId ? "saving…" : "saves with the bill"}</span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setWaiting((prev) => prev.filter((w) => w !== item))}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        aria-label="Add bill photos"
        className="hidden"
        onChange={(e) => addPhotos(Array.from(e.target.files || []))}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => fileRef.current?.click()}>
          {pending ? "Saving…" : "Add Bill Photo"}
        </Button>
        <span className="text-xs text-muted-foreground phone:hidden">or drop photos here</span>
      </div>
    </section>
  );
});

export default BillSlipPhotos;
