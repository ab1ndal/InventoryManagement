import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import AmountInput, { cleanAmount } from "../AmountInput";

test("cleanAmount keeps digits, one point and 2 decimals; drops minus and letters", () => {
  expect(cleanAmount("3050")).toBe("3050");
  expect(cleanAmount("-500")).toBe("500");
  expect(cleanAmount("1,570.5")).toBe("1570.5");
  expect(cleanAmount("12.345")).toBe("12.34");
  expect(cleanAmount("1.2.3")).toBe("1.23");
  expect(cleanAmount("abc")).toBe("");
  expect(cleanAmount("")).toBe("");
});

function Box() {
  const [v, setV] = useState("");
  return <AmountInput placeholder="Amount" value={v} onChange={setV} />;
}

test("is a text box (no wheel stepping) and refuses a negative amount", () => {
  render(<Box />);
  const input = screen.getByPlaceholderText("Amount");
  expect(input).toHaveAttribute("type", "text");
  expect(input).toHaveAttribute("inputmode", "decimal");
  fireEvent.change(input, { target: { value: "-250" } });
  expect(input).toHaveValue("250");
});
