import { render, screen, fireEvent } from "@testing-library/react";
import { FilterBar, FilterNumber, FilterSelect, FilterText, countActiveFilters } from "../FilterControls";

test("controls are labelled and report the typed value", () => {
  const onText = jest.fn();
  const onNum = jest.fn();
  const onSel = jest.fn();
  render(
    <>
      <FilterText label="Product ID" value="" onChange={onText} />
      <FilterNumber label="Retail min" value="" onChange={onNum} />
      <FilterSelect label="Status" value="" onChange={onSel}>
        <option value="">All</option>
        <option value="paid">Paid</option>
      </FilterSelect>
    </>
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Product ID" }), { target: { value: "BC26" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Retail min" }), { target: { value: "1500" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "paid" } });
  expect(onText).toHaveBeenCalledWith("BC26");
  expect(onNum).toHaveBeenCalledWith("1500");
  expect(onSel).toHaveBeenCalledWith("paid");
});

test("the wheel over a focused number filter lets go of it instead of changing it", () => {
  render(<FilterNumber label="Stock min" value="5" onChange={() => {}} />);
  const box = screen.getByRole("spinbutton", { name: "Stock min" });
  box.focus();
  fireEvent.wheel(box);
  expect(box).not.toHaveFocus();
});

test("counts changed filters and Clear is off when none are", () => {
  const initial = { q: "", type: "all", statuses: [] };
  expect(countActiveFilters(initial, initial)).toBe(0);
  expect(countActiveFilters({ q: "x", type: "all", statuses: ["paid"] }, initial)).toBe(2);

  const onClear = jest.fn();
  const { rerender } = render(<FilterBar activeCount={0} onClear={onClear} />);
  expect(screen.getByRole("button", { name: "Clear filters" })).toBeDisabled();
  rerender(<FilterBar activeCount={2} onClear={onClear} />);
  expect(screen.getByText("2 filters on")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(onClear).toHaveBeenCalled();
});
