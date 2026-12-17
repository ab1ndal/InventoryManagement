import React from "react";
import { CheckCircle2, Loader2, AlertCircle, Clock } from "lucide-react";
import { Button } from "../../components/ui/button";
import { card, secondaryButton } from "./ui";

function StatusIcon({ status }) {
  if (status === "done") return <CheckCircle2 className="size-6 text-emerald-600" aria-hidden="true" />;
  if (status === "saving") return <Loader2 className="size-6 animate-spin text-storefront-gold" aria-hidden="true" />;
  if (status === "failed") return <AlertCircle className="size-6 text-red-600" aria-hidden="true" />;
  return <Clock className="size-6 text-storefront-muted" aria-hidden="true" />;
}

function statusText(it) {
  const fix = Boolean(it.variant);
  if (it.status === "done") return `${fix ? "Corrected" : "Added"}, now ${it.stock} in stock`;
  if (it.status === "saving") return fix ? "Correcting…" : "Adding…";
  if (it.status === "failed") return fix ? "Not corrected" : "Not added";
  return "Waiting";
}

const change = (it) => (it.variant ? `${it.from} → ${it.to}` : `+${it.quantity}`);

/** Per colour + size stock status, with one Retry for the lines that failed. */
export default function StockAddList({ stock, onRetry }) {
  const { items, running, failed } = stock;
  if (items.length === 0) return null;
  return (
    <section aria-label="Stock" className="space-y-3">
      <p className="text-base font-medium" aria-live="polite">
        Stock
      </p>
      <ul className="space-y-2">
        {items.map((it) => (
          <li
            key={it.id}
            data-testid="stock-row"
            data-status={it.status}
            className={`flex items-center gap-3 p-3 ${card}`}
          >
            <StatusIcon status={it.status} />
            <div className="min-w-0 flex-1">
              <p className="text-base">
                {it.color} {it.size} {change(it)} — {statusText(it)}
              </p>
              {it.error && <p className="text-sm text-red-700">{it.error}</p>}
            </div>
          </li>
        ))}
      </ul>
      {failed && (
        <Button
          type="button"
          variant="outline"
          className={`h-12 w-full text-base ${secondaryButton}`}
          disabled={running}
          onClick={onRetry}
        >
          Retry stock
        </Button>
      )}
    </section>
  );
}
