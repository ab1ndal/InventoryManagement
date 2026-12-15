import React from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { card, mutedText } from "./ui";

/** Tappable rows of BC codes, each opening its Edit product page. */
export default function ProductList({ rows }) {
  if (rows.length === 0) return null;
  return (
    <ul className={`divide-y divide-storefront-border overflow-hidden ${card}`}>
      {rows.map((p) => (
        <li key={p.productid}>
          <Link
            to={`/admin/m/item/${p.productid}`}
            className="flex min-h-16 items-center gap-3 px-4 py-3 active:bg-stone-100 focus-visible:bg-stone-100 focus-visible:outline-none"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-mono text-lg font-semibold tabular-nums">{p.productid}</span>
              <span className={`block truncate text-sm ${mutedText}`}>
                {p.category_name ?? "No category"}
                {p.producturl ? " · Photos in Drive" : " · No photos yet"}
              </span>
            </span>
            <ChevronRight className={`size-5 shrink-0 ${mutedText}`} aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
