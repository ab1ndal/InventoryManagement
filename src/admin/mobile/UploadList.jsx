import React from "react";
import { CheckCircle2, Loader2, AlertCircle, Clock } from "lucide-react";
import { Button } from "../../components/ui/button";

const LABELS = {
  waiting: "Waiting",
  uploading: "Uploading…",
  done: "Done",
  failed: "Failed",
};

function StatusIcon({ status }) {
  if (status === "done") return <CheckCircle2 className="size-6 text-green-600" aria-hidden="true" />;
  if (status === "uploading") return <Loader2 className="size-6 animate-spin text-primary" aria-hidden="true" />;
  if (status === "failed") return <AlertCircle className="size-6 text-red-600" aria-hidden="true" />;
  return <Clock className="size-6 text-gray-400" aria-hidden="true" />;
}

/** Per-photo upload status with Retry for failures. */
export default function UploadList({ uploads, onRetry }) {
  const { items, running, failedIds } = uploads;
  if (items.length === 0) return null;
  const done = items.filter((it) => it.status === "done").length;
  return (
    <section aria-label="Photo uploads" className="space-y-3">
      <p className="text-base font-medium" aria-live="polite">
        {done} of {items.length} photos uploaded
      </p>
      <ul className="space-y-2">
        {items.map((it, i) => (
          <li
            key={it.id}
            data-testid="upload-row"
            data-status={it.status}
            className="flex items-center gap-3 rounded-lg border bg-white p-3"
          >
            <StatusIcon status={it.status} />
            <div className="min-w-0 flex-1">
              <p className="text-base">
                Photo {i + 1}
                {it.color ? ` · ${it.color}` : ""} — {LABELS[it.status]}
              </p>
              {it.error && <p className="text-sm text-red-700">{it.error}</p>}
            </div>
            {it.status === "failed" && (
              <Button
                type="button"
                variant="outline"
                className="h-12 px-4 text-base"
                disabled={running}
                onClick={() => onRetry([it.id])}
              >
                Retry
              </Button>
            )}
          </li>
        ))}
      </ul>
      {failedIds.length > 1 && (
        <Button
          type="button"
          variant="outline"
          className="h-12 w-full text-base"
          disabled={running}
          onClick={() => onRetry(failedIds)}
        >
          Retry all failed
        </Button>
      )}
    </section>
  );
}
