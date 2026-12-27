import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import BillingForm from "../BillingForm";
import { clearBillingLookups } from "../billingLookups";
import { addSlipPhoto } from "../../../lib/billSlipPhotos";
import { UPLOAD_LIMIT_MS } from "../BillSlipPhotos";
import { resizePhoto } from "../../onlineOrders/resizePhoto";
import { toast } from "sonner";

// What "Save Draft" on a new bill must keep, or say it could not.
const mockDb = { failTable: null, inserted: null };

const mockChain = (table) => {
  let op = "select";
  let single = false;
  const run = () => {
    if (op === "insert" && mockDb.failTable === table) return Promise.resolve({ data: null, error: { message: "refused" } });
    if (table === "bills" && op === "insert") return Promise.resolve({ data: { billid: 42, bill_number: null }, error: null });
    if (table === "customers") {
      return Promise.resolve({ data: { first_name: "Asha", last_name: "", phone: "999", store_credit: 0 }, error: null });
    }
    if (table === "vouchers") {
      return Promise.resolve({ data: { voucher_id: "V1", customerid: null, expiry_date: null, value: 50, redeemed: false, held_order_id: null }, error: null });
    }
    if (table === "productsizecolors") return Promise.resolve({ data: [{ variantid: "v1", stock: 5 }], error: null });
    if (table === "salespersons") return Promise.resolve({ data: [{ salesperson_id: 3, name: "Ravi", active: true }], error: null });
    return Promise.resolve({ data: single ? null : [], error: null });
  };
  const chain = {};
  ["select", "eq", "in", "is", "not", "or", "order", "limit", "update", "delete"].forEach((m) => (chain[m] = () => chain));
  chain.insert = (row) => {
    op = "insert";
    if (table === "bills") mockDb.inserted = row;
    return chain;
  };
  chain.single = chain.maybeSingle = () => {
    single = true;
    return run();
  };
  chain.then = (res, rej) => run().then(res, rej);
  return chain;
};

jest.mock("../../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => mockChain(table),
    rpc: () => Promise.resolve({ data: 0, error: null }),
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));
jest.mock("../../../lib/billSlipPhotos", () => ({
  addSlipPhoto: jest.fn(),
  listSlipPhotos: () => Promise.resolve([]),
}));
jest.mock("../../onlineOrders/resizePhoto", () => ({ resizePhoto: jest.fn() }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() } }));
jest.mock("../../../../lib/activityLog", () => ({ logActivity: () => {} }));
jest.mock("../SalespersonSelector", () => ({ setSelectedIds }) => (
  <button type="button" onClick={() => setSelectedIds([3])}>
    Stub salesperson
  </button>
));
jest.mock("../AddItemDialog", () => (props) =>
  props.editItem ? null : (
    <button
      type="button"
      onClick={() =>
        props.onAdd({
          _id: "row1", source: "inventory", variantid: "v1", productid: "BC25001", product_name: "Kurti", quantity: 1,
          unit_type: "piece", mrp: 150, alteration_charge: 0, quickDiscountPct: 0, gstRate: 5, stitchType: "unstitched",
        })
      }
    >
      Stub add item
    </button>
  ),
);

const slip = (name) => new File(["x"], name, { type: "image/jpeg" });
const pick = (...files) => fireEvent.change(screen.getByLabelText("Add bill photos"), { target: { files } });
const saveDraft = async () => {
  await waitFor(() => expect(screen.getByRole("button", { name: "Save Draft" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
};

let closes;
function openBill(props) {
  render(<BillingForm open onOpenChange={(o) => closes.push(o)} {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Stub add item" }));
}

beforeEach(() => {
  mockDb.failTable = null;
  clearBillingLookups();
  closes = [];
  resizePhoto.mockImplementation(async (f) => f);
  addSlipPhoto.mockResolvedValue({ id: "a1" });
});

test("photos on a new bill are saved with the draft before the form closes", async () => {
  let finishUpload;
  addSlipPhoto.mockReturnValue(new Promise((resolve) => (finishUpload = resolve)));
  openBill();
  pick(slip("one.jpg"));
  await screen.findByText("saves with the bill");
  await saveDraft();
  await waitFor(() => expect(addSlipPhoto).toHaveBeenCalledWith(expect.anything(), 42, expect.objectContaining({ size: 1 })));
  expect(closes).toEqual([]);
  await act(async () => finishUpload({ id: "a1" }));
  await waitFor(() => expect(closes).toEqual([false]));
});

test("a photo still being shrunk when Save Draft is pressed is saved too", async () => {
  let finishResize;
  resizePhoto.mockReturnValue(new Promise((resolve) => (finishResize = resolve)));
  openBill();
  pick(slip("one.jpg"));
  await saveDraft();
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Draft saved")));
  expect(closes).toEqual([]);
  await act(async () => finishResize(slip("one.jpg")));
  await waitFor(() => expect(closes).toEqual([false]));
  expect(addSlipPhoto).toHaveBeenCalledTimes(1);
});

test("a photo that fails keeps the form open with Retry, does not stop the others, and blocks a second save", async () => {
  addSlipPhoto.mockRejectedValueOnce(new Error("network"));
  const onSubmit = jest.fn();
  openBill({ onSubmit });
  pick(slip("one.jpg"), slip("two.jpg"));
  await screen.findAllByText("saves with the bill");
  await saveDraft();
  expect(await screen.findByText(/did not upload/)).toBeInTheDocument();
  expect(addSlipPhoto).toHaveBeenCalledTimes(2);
  expect(closes).toEqual([]);
  expect(onSubmit).not.toHaveBeenCalled(); // the bills page closes the form on it
  expect(screen.queryByText("two.jpg")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save Draft" })).toBeDisabled();

  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/no photos are waiting/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(closes).toEqual([false]);
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

test("cannot be closed while the bill and its photos are still saving", async () => {
  let finishUpload;
  addSlipPhoto.mockReturnValue(new Promise((resolve) => (finishUpload = resolve)));
  openBill();
  pick(slip("one.jpg"));
  await screen.findByText("saves with the bill");
  await saveDraft();
  await waitFor(() => expect(addSlipPhoto).toHaveBeenCalled());
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(toast.info).toHaveBeenCalledWith("Still saving this bill", expect.anything());
  expect(screen.queryByText("Discard Unsaved Changes?")).not.toBeInTheDocument();
  expect(closes).toEqual([]);
  await act(async () => finishUpload({ id: "a1" }));
  await waitFor(() => expect(closes).toEqual([false]));
});

test("an upload that never answers ends as a failed photo", async () => {
  addSlipPhoto.mockReturnValue(new Promise(() => {}));
  openBill();
  pick(slip("one.jpg"));
  await screen.findByText("saves with the bill");
  await waitFor(() => expect(screen.getByRole("button", { name: "Save Draft" })).toBeEnabled());
  jest.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
    for (let i = 0; i < 50 && !addSlipPhoto.mock.calls.length; i += 1) await act(async () => jest.advanceTimersByTime(1));
    expect(addSlipPhoto).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(UPLOAD_LIMIT_MS));
  } finally {
    jest.useRealTimers();
  }
  expect(await screen.findByText(/did not upload/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
});

test("Cancel asks first when only a photo was added", async () => {
  render(<BillingForm open onOpenChange={(o) => closes.push(o)} />);
  pick(slip("one.jpg"));
  await screen.findByText("saves with the bill");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(await screen.findByText("Discard Unsaved Changes?")).toBeInTheDocument();
  expect(closes).toEqual([]);
});

test("says so when the salespeople could not be saved", async () => {
  mockDb.failTable = "bill_salespersons";
  jest.spyOn(console, "error").mockImplementation(() => {});
  openBill();
  fireEvent.click(screen.getByRole("button", { name: "Stub salesperson" }));
  await saveDraft();
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Salespeople not saved on the draft", expect.anything()));
  console.error.mockRestore();
});

test("keeps the voucher with the draft, without spending it", async () => {
  openBill();
  fireEvent.click(screen.getByRole("button", { name: /Discounts & Voucher/ }));
  fireEvent.change(screen.getByPlaceholderText("Enter voucher code"), { target: { value: "V1" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply Voucher" }));
  await screen.findAllByText(/Voucher #V1/);
  await saveDraft();
  await waitFor(() => expect(closes).toEqual([false]));
  expect(mockDb.inserted.draft_credits).toEqual({ voucher_id: "V1" });
  expect(toast.warning).not.toHaveBeenCalled();
});

test("an ordinary draft gives no warning", async () => {
  openBill({ prefilledCustomerId: 7 });
  await saveDraft();
  await waitFor(() => expect(closes).toEqual([false]));
  expect(mockDb.inserted.draft_credits).toBeNull();
  expect(toast.warning).not.toHaveBeenCalled();
});
