import { fireEvent, render, screen } from "@testing-library/react";
import { FilterBar } from "../FilterControls";

test("the phone Filters button marks the bar open, which is what shows the heading filters", () => {
  const { container } = render(<FilterBar columnFilters onClear={() => {}} />);
  expect(container.innerHTML).not.toContain("data-column-filters");
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  expect(container.innerHTML).toContain('data-column-filters="open"');
  expect(screen.getByRole("button", { name: "Hide filters" })).toHaveAttribute("aria-expanded", "true");
});

test("a bar whose filters are all in view has no Filters button", () => {
  render(<FilterBar onClear={() => {}} />);
  expect(screen.queryByRole("button", { name: "Filters" })).toBeNull();
});
