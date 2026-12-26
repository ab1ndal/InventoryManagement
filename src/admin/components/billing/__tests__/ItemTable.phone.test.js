import { render, screen, within } from "@testing-library/react";
import ItemTable from "../ItemTable";

const line = {
  _id: "a", productid: "BC1", product_name: "Silk Saree", quantity: 2, mrp: 1000,
  quickDiscountPct: 10, gstRate: 5, alteration_charge: 0, unit_type: "piece",
};
// On a phone the headings are hidden, so each cell has to carry its own name.
const labels = () =>
  within(screen.getAllByRole("row")[1]).getAllByRole("cell")
    .filter((td) => !td.classList.contains("phone-hide"))
    .map((td) => td.getAttribute("data-label"))
    .filter(Boolean);

test("a bill of supply line names every figure and drops the empty ones", () => {
  render(<ItemTable items={[line]} setItems={() => {}} />);
  expect(screen.getByRole("table")).toHaveClass("phone-cards");
  expect(labels()).toEqual(["Quantity", "MRP", "Discount", "Total"]);
});

test("a tax invoice line also names its GST, alteration and salesperson", () => {
  render(
    <ItemTable items={[{ ...line, alteration_charge: 200, salesperson_id: 7 }]} setItems={() => {}} docType="invoice" salespersonMap={{ 7: "Asha" }} />
  );
  expect(labels()).toEqual(["Salesperson", "Quantity", "MRP", "Discount", "Alteration", "GST%", "Subtotal", "GST amount", "Total"]);
});
