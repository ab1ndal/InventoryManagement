import { render, screen, fireEvent, within } from "@testing-library/react";
import RtoCheckDialog from "../RtoCheckDialog";

// Kurta: 3 shipped, 1 refunded earlier → 2 still out. Dupatta: 1 out. Stole: already back.
const items = [
  { id: "i1", product_name: "Kurta", size: "M", color: "Red", qty: 3, shipped_qty: 3, rto_qty: 0, refunded_qty: 1 },
  { id: "i2", product_name: "Dupatta", size: null, color: null, qty: 1, shipped_qty: 1, rto_qty: 0, refunded_qty: 0 },
  { id: "i3", product_name: "Stole", size: null, color: null, qty: 1, shipped_qty: 1, rto_qty: 1, refunded_qty: 0 },
];

let submitted;
const renderDialog = (props = {}) => {
  submitted = [];
  render(
    <RtoCheckDialog
      open
      orderId="o1"
      items={items}
      pending={false}
      error={null}
      onClose={() => {}}
      onSubmit={(p) => submitted.push(p)}
      {...props}
    />
  );
  return screen.getByRole("dialog");
};

test("lists only units still out with the courier, all received and restocked by default", () => {
  const dialog = renderDialog();
  expect(within(dialog).getByLabelText("Received units of Kurta")).toHaveValue(2);
  expect(within(dialog).getByLabelText("Received units of Kurta")).toHaveAttribute("max", "2");
  expect(within(dialog).getByLabelText("Restock units of Dupatta")).toHaveValue(1);
  expect(within(dialog).queryByLabelText("Received units of Stole")).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Restock and refund" }));
  expect(submitted).toEqual([
    {
      action: "rto_check",
      orderId: "o1",
      items: [
        { itemId: "i1", receivedUnits: 2, restockUnits: 2 },
        { itemId: "i2", receivedUnits: 1, restockUnits: 1 },
      ],
    },
  ]);
});

test("restock is capped by received; a short check needs a note, which is sent", () => {
  const dialog = renderDialog();
  const confirm = within(dialog).getByRole("button", { name: "Restock and refund" });
  fireEvent.change(within(dialog).getByLabelText("Received units of Kurta"), { target: { value: "1" } });
  expect(within(dialog).getByLabelText("Restock units of Kurta")).toHaveValue(1);
  expect(confirm).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText("Check note"), { target: { value: "  One piece missing " } });
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  expect(submitted[0]).toEqual({
    action: "rto_check",
    orderId: "o1",
    items: [
      { itemId: "i1", receivedUnits: 1, restockUnits: 1 },
      { itemId: "i2", receivedUnits: 1, restockUnits: 1 },
    ],
    note: "One piece missing",
  });
});

test("received but not restocked also needs a note", () => {
  const dialog = renderDialog();
  fireEvent.change(within(dialog).getByLabelText("Restock units of Dupatta"), { target: { value: "0" } });
  expect(within(dialog).getByRole("button", { name: "Restock and refund" })).toBeDisabled();
});

test("shows a server error", () => {
  const dialog = renderDialog({ error: "a note is required" });
  expect(dialog).toHaveTextContent("a note is required");
});
