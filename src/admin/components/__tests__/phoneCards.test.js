import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MockupRow from "../MockupRow";
import SupplierTransactionsTab from "../SupplierTransactionsTab";
import SalespersonSelector from "../billing/SalespersonSelector";
import { supabase } from "../../../lib/supabaseClient";
import { loadActiveSalespeople } from "../billing/billingLookups";

jest.mock("../../../lib/supabaseClient", () => ({ supabase: { from: jest.fn() } }));
jest.mock("../billing/billingLookups", () => ({ loadActiveSalespeople: jest.fn() }));

// The headings are hidden on a phone, so a cell or tick box must name itself.
test("each mockup tick box is named and its whole line can be tapped", async () => {
  const onToggle = jest.fn();
  render(
    <table><tbody>
      <MockupRow canEdit onToggle={onToggle} row={{ productid: "BC25001", purchaseprice: 100, video: false, redo: true }} />
    </tbody></table>,
  );
  expect(screen.getAllByRole("checkbox")).toHaveLength(8);
  expect(screen.getByRole("checkbox", { name: "Redo BC25001" })).toBeChecked();
  await userEvent.click(screen.getByText("Video"));
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(onToggle).toHaveBeenCalledWith("BC25001", "video", true);
});

test("a supplier payment card shows its amount once, as a credit", async () => {
  const answer = (data) => {
    const q = { select: () => q, order: () => q, then: (ok) => Promise.resolve({ data, error: null }).then(ok) };
    return q;
  };
  supabase.from.mockImplementation((table) =>
    answer(table === "suppliers"
      ? [{ supplierid: 1, name: "Test Traders" }]
      : [{ transaction_id: 5, supplier_id: 1, type: "payment", amount: 500, transaction_date: "2026-07-01", suppliers: { name: "Test Traders" } }]));
  render(<SupplierTransactionsTab />);
  const row = (await screen.findByRole("cell", { name: "Test Traders" })).closest("tr");
  const cell = (label) => within(row).getAllByRole("cell").find((c) => c.dataset.label === label);
  expect(cell("Credit")).toHaveTextContent("₹500.00");
  expect(cell("Credit")).not.toHaveClass("phone-hide");
  expect(cell("Debit")).toHaveClass("phone-hide");
});

test("opening the salesperson list scrolls it clear of the Save buttons", async () => {
  loadActiveSalespeople.mockResolvedValue({ data: [{ salesperson_id: 1, name: "Test Person" }], error: null });
  const scrolled = jest.fn();
  Element.prototype.scrollIntoView = scrolled;
  render(<SalespersonSelector selectedIds={[]} setSelectedIds={() => {}} />);
  const box = screen.getByPlaceholderText("Search salesperson");
  await screen.findByPlaceholderText("Search salesperson");
  await new Promise((r) => setTimeout(r, 0));
  await userEvent.click(box);
  await screen.findByText("Test Person");
  expect(scrolled).toHaveBeenCalledWith({ block: "nearest" });
  delete Element.prototype.scrollIntoView;
});
