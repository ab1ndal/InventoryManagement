import { Input } from "../../../components/ui/input";

/** Digits with at most one "." and 2 decimals; anything else (minus, letters, a second ".") is dropped. */
export function cleanAmount(text) {
  const [whole, ...rest] = String(text ?? "").replace(/[^0-9.]/g, "").split(".");
  return rest.length ? `${whole}.${rest.join("").slice(0, 2)}` : whole;
}

/**
 * Rupee amount box for payments. A text box, not type="number": a number box changes its
 * value when the mouse wheel scrolls over it and accepts negative numbers.
 */
export default function AmountInput({ value, onChange, ...rest }) {
  return (
    <Input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={value}
      onChange={(e) => onChange(cleanAmount(e.target.value))}
    />
  );
}
