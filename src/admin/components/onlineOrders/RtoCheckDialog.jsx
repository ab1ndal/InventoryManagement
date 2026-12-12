import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Textarea } from "../../../components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog";
import { rtoUnits } from "./orderHelpers";

const variantText = (it) => [it.size, it.color].filter(Boolean).join(" / ");

export default function RtoCheckDialog({ open, orderId, items, pending, error, onClose, onSubmit }) {
  const rows = items.map((it) => ({ it, units: rtoUnits(it) })).filter((r) => r.units > 0);
  const [lines, setLines] = useState(() =>
    Object.fromEntries(rows.map((r) => [r.it.id, { received: r.units, restock: r.units }]))
  );
  const [note, setNote] = useState("");

  const payloadItems = rows.map((r) => ({
    itemId: r.it.id,
    receivedUnits: lines[r.it.id].received,
    restockUnits: lines[r.it.id].restock,
  }));
  const expected = rows.reduce((s, r) => s + r.units, 0);
  const restocked = payloadItems.reduce((s, i) => s + i.restockUnits, 0);

  const set = (id, patch) =>
    setLines((l) => {
      const next = { ...l[id], ...patch };
      next.restock = Math.min(next.restock, next.received);
      return { ...l, [id]: next };
    });
  const toInt = (raw, max) => Math.min(max, Math.max(0, Math.floor(Number(raw) || 0)));

  const needsNote = restocked < expected;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg bg-white">
        <DialogHeader>
          <DialogTitle>Check returned parcel</DialogTitle>
          <DialogDescription>
            Count what came back in the parcel. Restock only pieces fit to resell. Every piece below is
            refunded to the original payment; shipping is not refunded.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <ul className="space-y-2">
            {rows.map(({ it, units }) => {
              const l = lines[it.id];
              return (
                <li key={it.id} className="rounded border p-2">
                  <div className="font-medium">
                    {it.product_name}
                    {it.productid ? ` · ${it.productid}` : ""}
                    {variantText(it) ? ` (${variantText(it)})` : ""} · expected {units}
                  </div>
                  <div className="mt-1 flex gap-4">
                    <label className="flex items-center gap-2">
                      Received
                      <input
                        type="number"
                        min={0}
                        max={units}
                        aria-label={`Received units of ${it.product_name}`}
                        className="h-8 w-16 rounded-md border border-input bg-white px-2 text-right"
                        value={l.received}
                        onChange={(e) => set(it.id, { received: toInt(e.target.value, units) })}
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      Restock
                      <input
                        type="number"
                        min={0}
                        max={l.received}
                        aria-label={`Restock units of ${it.product_name}`}
                        className="h-8 w-16 rounded-md border border-input bg-white px-2 text-right"
                        value={l.restock}
                        onChange={(e) => set(it.id, { restock: toInt(e.target.value, l.received) })}
                      />
                    </label>
                  </div>
                </li>
              );
            })}
          </ul>

          <label className="block">
            <span className="mb-1 block font-medium">
              Note {needsNote ? "(required: pieces missing or not restocked)" : "(optional)"}
            </span>
            <Textarea aria-label="Check note" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {error && <p className="rounded-md border border-red-200 bg-red-50 p-2 text-red-800">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Back
          </Button>
          <Button
            onClick={() =>
              onSubmit({
                action: "rto_check",
                orderId,
                items: payloadItems,
                ...(note.trim() ? { note: note.trim() } : {}),
              })
            }
            disabled={pending || rows.length === 0 || (needsNote && !note.trim())}
          >
            {pending ? "Working…" : "Restock and refund"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
