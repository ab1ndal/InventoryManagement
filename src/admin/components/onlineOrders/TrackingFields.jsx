// Carrier and tracking number fields of a manual delivery (Porter / own delivery).
export const EMPTY_TRACKING = { carrier: "", trackingNumber: "" };
// The server allows 40 characters for each (admin-order-action, online_order_set_manual_tracking).
const TRACKING_TEXT_MAX = 40;

// Optional on a manual delivery: often the number exists only once the parcel is handed over.
export default function TrackingFields({ value, onChange }) {
  const inputClass = "h-9 w-full rounded-md border border-input bg-white px-2";
  return (
    <div className="grid gap-2 text-sm sm:grid-cols-2">
      <label className="block">
        <span className="mb-1 block font-medium">Carrier (optional)</span>
        <input
          type="text"
          className={inputClass}
          value={value.carrier}
          maxLength={TRACKING_TEXT_MAX}
          placeholder="e.g. India Post, DTDC"
          onChange={(e) => onChange({ ...value, carrier: e.target.value })}
        />
      </label>
      <label className="block">
        <span className="mb-1 block font-medium">Tracking number (optional)</span>
        <input
          type="text"
          className={inputClass}
          value={value.trackingNumber}
          maxLength={TRACKING_TEXT_MAX}
          autoComplete="off"
          placeholder="e.g. EE123456789IN"
          onChange={(e) => onChange({ ...value, trackingNumber: e.target.value })}
        />
      </label>
    </div>
  );
}
