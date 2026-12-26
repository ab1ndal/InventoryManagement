import { render, screen, fireEvent } from "@testing-library/react";
import InventoryPage from "../InventoryPage";

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: () => ({ select: async () => ({ data: [], error: null }) }),
    rpc: async () => ({ data: null, error: null }),
  },
}));
jest.mock("../../../components/hooks/use-toast", () => ({ useToast: () => ({ toast: () => {} }) }));
jest.mock("../../../lib/activityLog", () => ({ logActivity: () => {} }));
jest.mock("../../components/ProductEditDialog", () => () => null);
// The real table reads Supabase; one filter box bound to the page's filter state is enough
// to prove the bar counts and clears what the table's filter row types.
jest.mock("../../components/ProductTable", () => {
  const React = require("react");
  const { FilterText } = require("../../components/filters/FilterControls");
  return React.forwardRef(({ filters, setFilters }, _ref) => (
    <FilterText
      label="Product ID"
      value={filters.productid}
      onChange={(value) => setFilters({ ...filters, productid: value })}
    />
  ));
});

test("Clear filters empties a typed filter and is off when nothing is filtered", async () => {
  render(<InventoryPage />);
  const clear = screen.getByRole("button", { name: "Clear filters" });
  expect(clear).toBeDisabled();

  fireEvent.change(screen.getByLabelText("Product ID"), { target: { value: "BC25" } });
  fireEvent.click(screen.getByRole("button", { name: "Live products needing a title" }));
  expect(screen.getByText("2 filters on")).toBeInTheDocument();

  fireEvent.click(clear);
  expect(screen.getByLabelText("Product ID")).toHaveValue("");
  expect(screen.getByRole("button", { name: "Live products needing a title" })).toHaveAttribute("aria-pressed", "false");
  expect(clear).toBeDisabled();
});
