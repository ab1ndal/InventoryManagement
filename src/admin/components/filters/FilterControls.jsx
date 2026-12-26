import React, { useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { Button } from "../../../components/ui/button";

// One look for every admin table filter: same height, readable text, labelled for screen
// readers (placeholders vanish once typed), admin-blue focus. Text and number boxes fill
// their cell or slot; dropdowns size to their options so a bar of them stays on one line.
export const filterControlClass =
  "h-8 phone:h-11 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-800 placeholder:text-gray-500 focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";

// Number boxes: no spin arrows (they eat narrow columns), decimal keypad on touch, and the
// mouse wheel scrolls the page instead of stepping a focused value.
const noSpin =
  "tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

/** Text filter. `label` names it for screen readers and is the default placeholder. */
export function FilterText({ label, value, onChange, placeholder = label, className = "", ...rest }) {
  return (
    <input
      type="text"
      aria-label={label}
      placeholder={placeholder}
      autoComplete="off"
      className={`${filterControlClass} w-full ${className}`}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      {...rest}
    />
  );
}

/** Number filter (min/max boxes). Passes the typed text through, like the text filter. */
export function FilterNumber({ label, value, onChange, placeholder = label, className = "", ...rest }) {
  return (
    <input
      type="number"
      step="any"
      inputMode="decimal"
      aria-label={label}
      placeholder={placeholder}
      className={`${filterControlClass} w-full ${noSpin} ${className}`}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      onWheel={(e) => e.currentTarget.blur()}
      {...rest}
    />
  );
}

/** Dropdown filter: native <select> (fast, keyboard and phone friendly) in the shared look. */
export function FilterSelect({ label, value, onChange, children, className = "", ...rest }) {
  return (
    <select
      aria-label={label}
      className={`${filterControlClass} pr-7 ${className}`}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      {...rest}
    >
      {children}
    </select>
  );
}

/** How many filters differ from their starting value. */
export function countActiveFilters(filters, initial) {
  return Object.keys(initial).filter((k) => {
    const a = filters[k];
    const b = initial[k];
    return Array.isArray(a) ? JSON.stringify(a) !== JSON.stringify(b) : (a ?? "") !== (b ?? "");
  }).length;
}

/**
 * The bar above a table: filters (children) on the left; "N filters on" and Clear on the
 * right. Clear is disabled when nothing is filtered.
 *
 * columnFilters: the table below has its filters in the headings, which a phone hides. Adds a
 * phone-only button that shows them (index.css reads data-column-filters).
 */
export function FilterBar({ children, activeCount = 0, onClear, className = "", columnFilters = false }) {
  const [showColumnFilters, setShowColumnFilters] = useState(false);
  return (
    <div
      className={`mb-3 flex flex-wrap items-center gap-2 ${className}`}
      data-column-filters={columnFilters && showColumnFilters ? "open" : undefined}
    >
      {columnFilters && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="hidden phone:inline-flex h-11"
          aria-expanded={showColumnFilters}
          onClick={() => setShowColumnFilters((v) => !v)}
        >
          <SlidersHorizontal aria-hidden="true" />
          {showColumnFilters ? "Hide filters" : "Filters"}
        </Button>
      )}
      {children}
      <div className="ml-auto flex items-center gap-2">
        {activeCount > 0 && (
          <span className="text-sm text-gray-600" aria-live="polite">
            {activeCount} filter{activeCount === 1 ? "" : "s"} on
          </span>
        )}
        {onClear && (
          <Button type="button" variant="outline" size="sm" className="h-8 phone:h-11" disabled={activeCount === 0} onClick={onClear}>
            <X aria-hidden="true" />
            Clear filters
          </Button>
        )}
      </div>
    </div>
  );
}
