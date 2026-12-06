import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import ChooseShipperDialog from "../ChooseShipperDialog";

// Plain functions + mutable state: CRA resetMocks wipes jest.fn implementations.
let mockActions = [];
let mockActionImpl = null;
let mockToasts = [];
let mockKeyCounter = 0;
let mockDone = [];
let mockCourierErrors = [];

jest.mock("../onlineOrdersApi", () => ({
  action: async (payload) => {
    mockActions.push(payload);
    return mockActionImpl(payload);
  },
  newOpKey: () => `key-${++mockKeyCounter}`,
}));
jest.mock("sonner", () => ({
  toast: {
    success: (m) => mockToasts.push(["success", m]),
    error: (m, o) => mockToasts.push(["error", m, o?.description]),
  },
}));

const PKG = { weightKg: 0.5, lengthCm: 45, breadthCm: 35, heightCm: 12 };

const option = (over) => ({
  courierId: 1,
  courierName: "Delhivery Surface",
  rate: 113,
  air: false,
  etd: "Dec 05, 2026",
  etdHours: 96,
  etdDays: 4,
  pickupToday: true,
  nextPickup: null,
  cutoff: "14:00",
  rating: 4.2,
  rtoPerformance: 4.1,
  deliveryPerformance: 4,
  pickupPerformance: 3.9,
  rtoCharge: 90,
  ...over,
});

const AIR = option({
  courierId: 2,
  courierName: "Xpressbees Air",
  rate: 150.5,
  air: true,
  etd: "Dec 03, 2026",
  etdHours: 48,
  etdDays: 2,
  pickupToday: false,
  nextPickup: "Dec 02, 2026",
  cutoff: null,
  rating: null,
  rtoPerformance: 3,
  deliveryPerformance: 3.5,
  pickupPerformance: 4,
  rtoCharge: null,
});

const quote = (over = {}) => ({
  ok: true,
  package: PKG,
  chargeableKg: 3.78,
  options: [option(), AIR],
  recommendedId: 1,
  optionsError: null,
  porter: false,
  walletBalance: 2500,
  shippingPaid: 99,
  flags: [],
  ...over,
});

// package_guess: the database-only prefill that answers before the Shiprocket prices.
const guess = (over = {}) => ({ ok: true, package: PKG, chargeableKg: 3.78, porter: false, shippingPaid: 99, ...over });

const order = { id: "o1", order_ref: "WEB-000007" };

let mockQuote = null;
let mockGuess = null;

// Every call but the package_guess prefill, in order.
const sent = () => mockActions.filter((a) => a.action !== "package_guess");

// A promise the test settles by hand, to hold one call while the other answers.
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mockActions = [];
  mockToasts = [];
  mockKeyCounter = 0;
  mockDone = [];
  mockCourierErrors = [];
  mockQuote = quote();
  mockGuess = guess();
  mockActionImpl = (p) =>
    p.action === "courier_options" ? mockQuote : p.action === "package_guess" ? mockGuess : { ok: true };
});

const renderDialog = async (forOrder = order) => {
  render(
    <ChooseShipperDialog
      order={forOrder}
      open
      onClose={() => {}}
      onDone={() => mockDone.push(true)}
      onCourierError={(m) => mockCourierErrors.push(m)}
    />
  );
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(within(dialog).queryByTestId("prices-loading")).not.toBeInTheDocument());
  return dialog;
};

const renderLoading = () => {
  render(
    <ChooseShipperDialog order={order} open onClose={() => {}} onDone={() => mockDone.push(true)} onCourierError={() => {}} />
  );
  return screen.getByRole("dialog");
};

const field = (dialog, name) => within(dialog).getByLabelText(name);
const row = (id) => within(screen.getByTestId(`option-${id}`));
const chooseButton = (dialog) => within(dialog).getByRole("button", { name: "Choose" });
const refused = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

test("asks for the guess and the options with no package and prefills the package it gets back", async () => {
  const dialog = await renderDialog();
  expect(mockActions.slice(0, 2)).toEqual([
    { action: "package_guess", orderId: "o1" },
    { action: "courier_options", orderId: "o1" },
  ]);
  expect(field(dialog, "Weight (kg)")).toHaveValue(0.5);
  expect(field(dialog, "Length (cm)")).toHaveValue(45);
  expect(field(dialog, "Breadth (cm)")).toHaveValue(35);
  expect(field(dialog, "Height (cm)")).toHaveValue(12);
  expect(within(dialog).getByTestId("billed-weight")).toHaveTextContent("Billed weight: 3.78 kg");
});

test("billed weight follows the typed size live", async () => {
  const dialog = await renderDialog();
  fireEvent.change(field(dialog, "Length (cm)"), { target: { value: "10" } });
  fireEvent.change(field(dialog, "Breadth (cm)"), { target: { value: "10" } });
  fireEvent.change(field(dialog, "Height (cm)"), { target: { value: "2" } });
  expect(within(dialog).getByTestId("billed-weight")).toHaveTextContent("Billed weight: 0.50 kg");
  fireEvent.change(field(dialog, "Weight (kg)"), { target: { value: "1.2" } });
  expect(within(dialog).getByTestId("billed-weight")).toHaveTextContent("Billed weight: 1.20 kg");
});

test.each([
  ["Weight (kg)", "0.55", "Weight must be 0.1 to 30 kg, with at most 1 decimal"],
  ["Weight (kg)", "31", "Weight must be 0.1 to 30 kg, with at most 1 decimal"],
  ["Weight (kg)", "", "Weight must be 0.1 to 30 kg, with at most 1 decimal"],
  ["Length (cm)", "151", "Length, breadth and height must be whole cm from 1 to 150"],
  ["Height (cm)", "2.5", "Length, breadth and height must be whole cm from 1 to 150"],
  ["Breadth (cm)", "0", "Length, breadth and height must be whole cm from 1 to 150"],
])("%s %j is refused before asking the server", async (name, value, message) => {
  const dialog = await renderDialog();
  fireEvent.change(field(dialog, name), { target: { value } });
  expect(dialog).toHaveTextContent(message);
  expect(within(dialog).queryByTestId("billed-weight")).not.toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Get prices" })).toBeDisabled();
});

test("Get prices sends the typed package and shows the new list", async () => {
  const dialog = await renderDialog();
  fireEvent.change(field(dialog, "Length (cm)"), { target: { value: "10" } });
  fireEvent.change(field(dialog, "Breadth (cm)"), { target: { value: "10" } });
  fireEvent.change(field(dialog, "Height (cm)"), { target: { value: "2" } });
  const small = { weightKg: 0.5, lengthCm: 10, breadthCm: 10, heightCm: 2 };
  mockQuote = quote({ package: small, chargeableKg: 0.5, options: [option({ rate: 82 })] });
  fireEvent.click(within(dialog).getByRole("button", { name: "Get prices" }));
  await waitFor(() => expect(row(1).getByText("₹82")).toBeInTheDocument());
  expect(sent()[1]).toEqual({ action: "courier_options", orderId: "o1", package: small });
  expect(screen.queryByTestId("option-2")).not.toBeInTheDocument();
});

test("each row shows name, price, delivery date, pickup, scores and the return charge", async () => {
  await renderDialog();
  expect(row(1).getByText("Delhivery Surface")).toBeInTheDocument();
  expect(row(1).getByText("₹113")).toBeInTheDocument();
  expect(screen.getByTestId("option-1")).toHaveTextContent("Surface");
  expect(screen.getByTestId("option-1")).toHaveTextContent("Delivery by Dec 05, 2026 (4 days)");
  expect(screen.getByTestId("option-1")).toHaveTextContent("Pickup today (by 14:00)");
  expect(screen.getByTestId("option-1")).toHaveTextContent(
    "Scores out of 5: overall 4.2 · delivery 4 · pickup 3.9 · returns 4.1"
  );
  expect(screen.getByTestId("option-1")).toHaveTextContent("If returned: ₹90");

  expect(row(2).getByText("₹150.50")).toBeInTheDocument();
  expect(screen.getByTestId("option-2")).toHaveTextContent("Air");
  expect(screen.getByTestId("option-2")).toHaveTextContent("Delivery by Dec 03, 2026 (2 days)");
  expect(screen.getByTestId("option-2")).toHaveTextContent("Pickup Dec 02, 2026");
  expect(screen.getByTestId("option-2")).toHaveTextContent("overall —");
  expect(screen.getByTestId("option-2")).toHaveTextContent("If returned: —");
});

test("the suggested courier is pre-selected and labelled; Porter is never pre-selected", async () => {
  mockQuote = quote({ recommendedId: 2, porter: true });
  const dialog = await renderDialog();
  expect(within(dialog).getByRole("radio", { name: "Xpressbees Air" })).toBeChecked();
  expect(row(2).getByText("Suggested")).toBeInTheDocument();
  expect(row(1).queryByText("Suggested")).not.toBeInTheDocument();
  expect(within(dialog).getByRole("radio", { name: "Porter" })).not.toBeChecked();
  expect(within(dialog).getByRole("radio", { name: "Own delivery" })).not.toBeChecked();
});

test("shows the date promised at checkout and tags couriers that would arrive after it", async () => {
  mockQuote = quote({ promisedBy: "2026-12-13", options: [option({ late: true }), { ...AIR, late: false }] });
  const dialog = await renderDialog();
  expect(within(dialog).getByTestId("promised-by")).toHaveTextContent("Promised to arrive by Sun 13 Dec");
  expect(row(1).getByText("Late")).toBeInTheDocument();
  expect(row(2).queryByText("Late")).not.toBeInTheDocument();
  // A late courier can still be chosen: the admin weighs price against the promise.
  expect(within(dialog).getByRole("radio", { name: "Delhivery Surface" })).toBeChecked();
  expect(chooseButton(dialog)).toBeEnabled();
});

test("an answer without the promise fields shows no promise and no Late tags", async () => {
  const dialog = await renderDialog();
  expect(within(dialog).queryByTestId("promised-by")).not.toBeInTheDocument();
  expect(within(dialog).queryByText("Late")).not.toBeInTheDocument();
  expect(within(dialog).queryByTestId("express-order")).not.toBeInTheDocument();
});

test("an express order is tagged Express", async () => {
  const dialog = await renderDialog({ ...order, shipping_speed: "express" });
  expect(within(dialog).getByTestId("express-order")).toHaveTextContent("Express");
});

test("context line: what the customer paid and the wallet; warning when the choice costs more", async () => {
  const dialog = await renderDialog();
  expect(dialog).toHaveTextContent("Customer paid ₹99 for shipping");
  expect(dialog).toHaveTextContent("Shiprocket wallet: ₹2,500");
  // The suggested ₹113 is pre-selected against ₹99 paid.
  expect(dialog).toHaveTextContent("This costs ₹14 more than the customer paid for shipping.");
  fireEvent.click(within(dialog).getByRole("radio", { name: "Xpressbees Air" }));
  expect(dialog).toHaveTextContent("This costs ₹51.50 more than the customer paid for shipping.");
  fireEvent.click(within(dialog).getByRole("radio", { name: "Own delivery" }));
  expect(dialog).not.toHaveTextContent("more than the customer paid");
});

test("no warning when the courier costs no more than the customer paid", async () => {
  mockQuote = quote({ shippingPaid: 113 });
  const dialog = await renderDialog();
  expect(within(dialog).getByRole("radio", { name: "Delhivery Surface" })).toBeChecked();
  expect(dialog).not.toHaveTextContent("more than the customer paid");
});

test("free shipping and an unknown wallet", async () => {
  mockQuote = quote({ shippingPaid: 0, walletBalance: null });
  const dialog = await renderDialog();
  expect(dialog).toHaveTextContent("Customer paid no shipping");
  expect(dialog).toHaveTextContent("Shiprocket wallet: unknown");
  expect(dialog).not.toHaveTextContent("more than the customer paid");
});

test("order risk flags read as plain sentences", async () => {
  mockQuote = quote({ flags: ["address_mismatch", "bad_phone", "earlier_rto"] });
  const dialog = await renderDialog();
  const flags = within(dialog).getByTestId("risk-flags");
  expect(within(flags).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "Pincode is in a different state from the address",
    "Phone number looks wrong",
    "This customer had a parcel returned before",
  ]);
});

test("no flags, no flag box", async () => {
  const dialog = await renderDialog();
  expect(within(dialog).queryByTestId("risk-flags")).not.toBeInTheDocument();
});

test("Choose books the selected courier with the package, price and an op key", async () => {
  const dialog = await renderDialog();
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockDone).toHaveLength(1));
  expect(sent()[1]).toEqual({
    action: "choose_shipper",
    orderId: "o1",
    opKey: "key-1",
    package: PKG,
    courierId: 1,
    rate: 113,
  });
  expect(mockToasts).toContainEqual(["success", "Courier booked, order packed"]);
});

test("a changed size must be priced again before a courier can be chosen", async () => {
  const dialog = await renderDialog();
  expect(chooseButton(dialog)).toBeEnabled();
  fireEvent.change(field(dialog, "Weight (kg)"), { target: { value: "1" } });
  expect(chooseButton(dialog)).toBeDisabled();
  expect(dialog).toHaveTextContent("Prices are for the old size — press Get prices");
  // Own delivery needs no price.
  fireEvent.click(within(dialog).getByRole("radio", { name: "Own delivery" }));
  expect(chooseButton(dialog)).toBeEnabled();
});

test("409 price_changed replaces the list, asks to choose again, and the next Choose uses a new key", async () => {
  const dialog = await renderDialog();
  const fresh = [option({ rate: 140 }), AIR];
  mockActionImpl = (p) => {
    if (p.action === "choose_shipper" && p.opKey === "key-1") {
      throw refused("price_changed", "the courier price changed; choose again", { status: 409, options: fresh });
    }
    return p.action === "courier_options" ? mockQuote : { ok: true };
  };
  fireEvent.click(chooseButton(dialog));
  expect(await within(dialog).findByText("Prices changed — check and choose again")).toBeInTheDocument();
  expect(row(1).getByText("₹140")).toBeInTheDocument();
  expect(within(dialog).getByRole("radio", { name: "Delhivery Surface" })).not.toBeChecked();
  expect(chooseButton(dialog)).toBeDisabled();
  expect(mockDone).toEqual([]);

  fireEvent.click(within(dialog).getByRole("radio", { name: "Delhivery Surface" }));
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockDone).toHaveLength(1));
  expect(sent()[2]).toMatchObject({ action: "choose_shipper", opKey: "key-2", courierId: 1, rate: 140 });
});

test("a failed courier list shows why and leaves Porter and own delivery usable", async () => {
  mockQuote = quote({ options: [], recommendedId: null, optionsError: "Shiprocket timed out", porter: true });
  const dialog = await renderDialog();
  expect(dialog).toHaveTextContent("Courier prices could not be loaded: Shiprocket timed out");
  expect(chooseButton(dialog)).toBeDisabled();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Own delivery" }));
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockDone).toHaveLength(1));
  expect(sent()[1]).toEqual({ action: "choose_manual", orderId: "o1", courier: "self" });
});

test("Porter is offered only for a local pincode", async () => {
  const dialog = await renderDialog();
  expect(within(dialog).queryByRole("radio", { name: "Porter" })).not.toBeInTheDocument();
  expect(within(dialog).getByRole("radio", { name: "Own delivery" })).toBeInTheDocument();
});

test("Porter sends choose_manual with the typed fare and tracking, trimmed", async () => {
  mockQuote = quote({ porter: true });
  const dialog = await renderDialog();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Porter" }));
  fireEvent.change(field(dialog, "Porter fare (₹, optional)"), { target: { value: "350" } });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Carrier (optional)" }), { target: { value: " Porter " } });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Tracking number (optional)" }), {
    target: { value: "CRN 12/34 " },
  });
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockDone).toHaveLength(1));
  expect(sent()[1]).toEqual({
    action: "choose_manual",
    orderId: "o1",
    courier: "porter",
    fare: 350,
    carrier: "Porter",
    trackingNumber: "CRN 12/34",
  });
  expect(mockToasts).toContainEqual(["success", "Order packed"]);
});

test("Porter fare is optional: blank sends null", async () => {
  mockQuote = quote({ porter: true });
  const dialog = await renderDialog();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Porter" }));
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockDone).toHaveLength(1));
  expect(sent()[1]).toEqual({ action: "choose_manual", orderId: "o1", courier: "porter", fare: null });
});

test("a Porter fare above the customer's shipping warns too; a bad fare blocks Choose", async () => {
  mockQuote = quote({ porter: true });
  const dialog = await renderDialog();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Porter" }));
  fireEvent.change(field(dialog, "Porter fare (₹, optional)"), { target: { value: "120" } });
  expect(dialog).toHaveTextContent("This costs ₹21 more than the customer paid for shipping.");
  fireEvent.change(field(dialog, "Porter fare (₹, optional)"), { target: { value: "-5" } });
  expect(chooseButton(dialog)).toBeDisabled();
});

test("own delivery is always offered and sends choose_manual self; no fare box", async () => {
  const dialog = await renderDialog();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Own delivery" }));
  expect(within(dialog).queryByLabelText("Porter fare (₹, optional)")).not.toBeInTheDocument();
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockDone).toHaveLength(1));
  expect(sent()[1]).toEqual({ action: "choose_manual", orderId: "o1", courier: "self" });
});

test("no tracking fields for a Shiprocket courier", async () => {
  const dialog = await renderDialog();
  expect(within(dialog).queryByRole("textbox", { name: "Carrier (optional)" })).not.toBeInTheDocument();
});

test("502 courier_error shows the courier's message and hands it to the order screen", async () => {
  const dialog = await renderDialog();
  mockActionImpl = (p) => {
    if (p.action === "choose_shipper") throw refused("courier_error", "Courier refused the pickup", { status: 502 });
    return mockQuote;
  };
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockCourierErrors).toEqual(["Courier refused the pickup"]));
  expect(mockToasts).toContainEqual(["error", "Courier error", "Courier refused the pickup"]);
  expect(mockDone).toEqual([]);
});

test("409 busy keeps the dialog and a second Choose reuses the op key", async () => {
  const dialog = await renderDialog();
  mockActionImpl = (p) => {
    if (p.action === "choose_shipper") throw refused("busy", "busy", { status: 409 });
    return mockQuote;
  };
  fireEvent.click(chooseButton(dialog));
  await waitFor(() =>
    expect(mockToasts).toContainEqual(["error", "Another staff member is working on this order", undefined])
  );
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockActions.filter((a) => a.action === "choose_shipper")).toHaveLength(2));
  expect(mockActions.filter((a) => a.action === "choose_shipper").map((a) => a.opKey)).toEqual(["key-1", "key-1"]);
  expect(mockDone).toEqual([]);
});

test("after an unknown failure, the same choice reuses the op key; another row or size gets a new one", async () => {
  const dialog = await renderDialog();
  mockActionImpl = (p) => {
    if (p.action === "choose_shipper") throw refused(null, "Network down");
    return mockQuote;
  };
  const shipperKeys = () => mockActions.filter((a) => a.action === "choose_shipper").map((a) => a.opKey);
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockToasts).toContainEqual(["error", "Action failed", "Network down"]));
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(shipperKeys()).toEqual(["key-1", "key-1"]));

  fireEvent.click(within(dialog).getByRole("radio", { name: "Xpressbees Air" }));
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(shipperKeys()).toEqual(["key-1", "key-1", "key-2"]));
  expect(mockActions.at(-1)).toMatchObject({ courierId: 2, rate: 150.5 });

  // Same row, new size: a new choice too.
  const bigger = { ...PKG, weightKg: 1 };
  mockQuote = quote({ package: bigger, recommendedId: 2 });
  fireEvent.change(field(dialog, "Weight (kg)"), { target: { value: "1" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Get prices" }));
  await waitFor(() => expect(chooseButton(dialog)).toBeEnabled());
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(shipperKeys()).toEqual(["key-1", "key-1", "key-2", "key-3"]));
  expect(mockActions.at(-1)).toMatchObject({ courierId: 2, package: bigger });
});

test.each(["package_guess", "courier_options", "choose_shipper"])("409 bad_state on %s says the order changed and reloads", async (failing) => {
  mockActionImpl = (p) => {
    if (p.action === failing) throw refused("bad_state", "order is packed", { status: 409 });
    return p.action === "courier_options" ? mockQuote : p.action === "package_guess" ? mockGuess : { ok: true };
  };
  render(
    <ChooseShipperDialog order={order} open onClose={() => {}} onDone={() => mockDone.push(true)} onCourierError={() => {}} />
  );
  const dialog = await screen.findByRole("dialog");
  if (failing === "choose_shipper") {
    await within(dialog).findByTestId("option-1");
    fireEvent.click(chooseButton(dialog));
  }
  await waitFor(() => expect(mockDone).toHaveLength(1));
  expect(mockToasts).toContainEqual(["error", "This order has changed", "order is packed"]);
});

test("any other failure to load prices is shown with the size kept, and Get prices tries again", async () => {
  mockActionImpl = () => {
    throw refused(null, "Network down");
  };
  render(
    <ChooseShipperDialog order={order} open onClose={() => {}} onDone={() => mockDone.push(true)} onCourierError={() => {}} />
  );
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText("Could not load prices: Network down")).toBeInTheDocument();
  // Own delivery needs no price, so it stays usable.
  expect(within(dialog).getByRole("radio", { name: "Own delivery" })).toBeInTheDocument();
  // Nothing to prefill from: the staff types the size.
  fireEvent.change(field(dialog, "Weight (kg)"), { target: { value: "0.5" } });
  fireEvent.change(field(dialog, "Length (cm)"), { target: { value: "45" } });
  fireEvent.change(field(dialog, "Breadth (cm)"), { target: { value: "35" } });
  fireEvent.change(field(dialog, "Height (cm)"), { target: { value: "12" } });
  mockActionImpl = (p) => (p.action === "courier_options" ? mockQuote : { ok: true });
  fireEvent.click(within(dialog).getByRole("button", { name: "Get prices" }));
  expect(await screen.findByTestId("option-1")).toBeInTheDocument();
  expect(sent()[1]).toEqual({ action: "courier_options", orderId: "o1", package: PKG });
  expect(dialog).not.toHaveTextContent("Could not load prices");
});

// ---------- loading: the guess first, then the Shiprocket prices ----------

/** Hold courier_options (and optionally package_guess) until the test settles them. */
function holdCalls({ holdGuess = false } = {}) {
  const calls = { options: [], guess: [] };
  mockActionImpl = (p) => {
    if (p.action === "courier_options") {
      const d = deferred();
      calls.options.push(d);
      return d.promise;
    }
    if (p.action === "package_guess") {
      if (!holdGuess) return mockGuess;
      const d = deferred();
      calls.guess.push(d);
      return d.promise;
    }
    return { ok: true };
  };
  return calls;
}

test("the guessed size fills the fields before prices arrive; the prices do not overwrite a typed size", async () => {
  const calls = holdCalls();
  const dialog = renderLoading();
  await waitFor(() => expect(field(dialog, "Weight (kg)")).toHaveValue(0.5));
  expect(field(dialog, "Height (cm)")).toHaveValue(12);
  expect(within(dialog).getByTestId("billed-weight")).toHaveTextContent("Billed weight: 3.78 kg");
  expect(within(dialog).getByTestId("prices-loading")).toBeInTheDocument();

  fireEvent.change(field(dialog, "Weight (kg)"), { target: { value: "1" } });
  await act(async () => calls.options[0].resolve(quote({ package: { ...PKG, heightCm: 20 } })));
  expect(field(dialog, "Weight (kg)")).toHaveValue(1);
  expect(field(dialog, "Height (cm)")).toHaveValue(12);
});

test("a field typed before the guess arrives is kept; the other three still fill", async () => {
  const calls = holdCalls({ holdGuess: true });
  const dialog = renderLoading();
  fireEvent.change(field(dialog, "Weight (kg)"), { target: { value: "1.2" } });
  await act(async () => calls.guess[0].resolve(guess()));
  expect(field(dialog, "Weight (kg)")).toHaveValue(1.2);
  expect(field(dialog, "Length (cm)")).toHaveValue(45);
  expect(field(dialog, "Breadth (cm)")).toHaveValue(35);
  expect(field(dialog, "Height (cm)")).toHaveValue(12);
  // The later prices answer refills nothing.
  await act(async () => calls.options[0].resolve(quote({ package: { ...PKG, heightCm: 20 } })));
  expect(field(dialog, "Height (cm)")).toHaveValue(12);
});

test("closing before a 409 bad_state answer: no toast, no reload", async () => {
  const calls = holdCalls({ holdGuess: true });
  const { unmount } = render(
    <ChooseShipperDialog order={order} open onClose={() => {}} onDone={() => mockDone.push(true)} onCourierError={() => {}} />
  );
  unmount();
  const gone = refused("bad_state", "order is packed", { status: 409 });
  await act(async () => {
    calls.guess[0].reject(gone);
    calls.options[0].reject(gone);
  });
  expect(mockToasts).toEqual([]);
  expect(mockDone).toEqual([]);
});

test("prices answering first fill the fields; the later guess does not overwrite them", async () => {
  const calls = holdCalls({ holdGuess: true });
  const dialog = renderLoading();
  const priced = { ...PKG, weightKg: 2 };
  await act(async () => calls.options[0].resolve(quote({ package: priced })));
  expect(field(dialog, "Weight (kg)")).toHaveValue(2);
  await act(async () => calls.guess[0].resolve(guess()));
  expect(field(dialog, "Weight (kg)")).toHaveValue(2);
});

test("Own delivery and Porter can be chosen before the prices arrive", async () => {
  mockGuess = guess({ porter: true });
  holdCalls();
  const dialog = renderLoading();
  const porter = await within(dialog).findByRole("radio", { name: "Porter" });
  expect(chooseButton(dialog)).toBeDisabled();
  expect(dialog).toHaveTextContent("Waiting for prices");
  fireEvent.click(porter);
  expect(chooseButton(dialog)).toBeEnabled();
  expect(dialog).not.toHaveTextContent("Waiting for prices");
  fireEvent.click(within(dialog).getByRole("radio", { name: "Own delivery" }));
  fireEvent.click(chooseButton(dialog));
  await waitFor(() => expect(mockDone).toHaveLength(1));
  expect(sent().at(-1)).toEqual({ action: "choose_manual", orderId: "o1", courier: "self" });
});

test("while prices load: three placeholder rows and a polite progress line; then the list", async () => {
  const calls = holdCalls();
  const dialog = renderLoading();
  const status = within(dialog).getByTestId("prices-status");
  expect(status).toHaveAttribute("aria-live", "polite");
  expect(status).toHaveTextContent("Getting live prices from Shiprocket… usually a few seconds");
  expect(within(dialog).getAllByTestId("price-skeleton")).toHaveLength(3);
  expect(within(dialog).queryByTestId("option-1")).not.toBeInTheDocument();

  await act(async () => calls.options[0].resolve(quote()));
  expect(within(dialog).queryByTestId("prices-loading")).not.toBeInTheDocument();
  // The same live region stays mounted, now empty, ready for the next status.
  expect(within(dialog).getByTestId("prices-status")).toBe(status);
  expect(status).toBeEmptyDOMElement();
  expect(within(dialog).queryAllByTestId("price-skeleton")).toHaveLength(0);
  expect(within(dialog).getByRole("radio", { name: "Delhivery Surface" })).toBeChecked();
});

describe("slow prices", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test("after 10 s the line says still waiting; Try again asks again and a late first answer is ignored", async () => {
    const calls = holdCalls();
    const dialog = renderLoading();
    // Settle the guess without waitFor, which would move the fake clock.
    await act(async () => {});
    expect(field(dialog, "Weight (kg)")).toHaveValue(0.5);
    expect(within(dialog).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();

    act(() => jest.advanceTimersByTime(9999));
    expect(within(dialog).getByTestId("prices-status")).not.toHaveTextContent("Still waiting");
    act(() => jest.advanceTimersByTime(1));
    expect(within(dialog).getByTestId("prices-status")).toHaveTextContent("Still waiting on Shiprocket…");
    // Only the status text is announced: Try again sits outside the live region.
    expect(within(within(dialog).getByTestId("prices-status")).queryByRole("button")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(sent().filter((a) => a.action === "courier_options")).toEqual([
      { action: "courier_options", orderId: "o1" },
      { action: "courier_options", orderId: "o1", package: PKG },
    ]);
    expect(within(dialog).getByTestId("prices-status")).toHaveTextContent("Getting live prices from Shiprocket");

    await act(async () => calls.options[1].resolve(quote({ options: [option({ rate: 99 })] })));
    expect(row(1).getByText("₹99")).toBeInTheDocument();
    // The first, slower answer arrives last: it must not replace the newer list.
    await act(async () => calls.options[0].resolve(quote({ options: [option({ rate: 500 })] })));
    expect(row(1).getByText("₹99")).toBeInTheDocument();
    // Nor may the old request's timer bring back "still waiting".
    act(() => jest.advanceTimersByTime(20000));
    expect(within(dialog).queryByTestId("prices-loading")).not.toBeInTheDocument();
  });
});

test("a size edited after prices loaded fades the old rows and highlights Get prices", async () => {
  const dialog = await renderDialog();
  const getPrices = () => within(dialog).getByRole("button", { name: "Get prices" });
  expect(within(dialog).getByTestId("courier-rows")).not.toHaveClass("opacity-50");
  expect(getPrices().className).not.toContain("bg-primary");
  fireEvent.change(field(dialog, "Weight (kg)"), { target: { value: "1" } });
  expect(within(dialog).getByTestId("courier-rows")).toHaveClass("opacity-50");
  expect(screen.getByTestId("option-1")).toBeInTheDocument();
  expect(dialog).toHaveTextContent("Prices are for the old size — press Get prices");
  expect(getPrices().className).toContain("bg-primary");
});

test("a failed price call shows a plain message and Try again; Porter and own delivery stay usable", async () => {
  mockGuess = guess({ porter: true });
  const calls = holdCalls();
  const dialog = renderLoading();
  await act(async () => calls.options[0].reject(refused(null, "Network down")));
  expect(dialog).toHaveTextContent("Could not load prices: Network down");
  expect(within(dialog).queryByTestId("prices-loading")).not.toBeInTheDocument();
  expect(within(dialog).getByRole("radio", { name: "Porter" })).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Own delivery" }));
  expect(chooseButton(dialog)).toBeEnabled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
  expect(within(dialog).getByTestId("prices-loading")).toBeInTheDocument();
  await act(async () => calls.options[1].resolve(quote({ porter: true })));
  expect(dialog).not.toHaveTextContent("Could not load prices");
  expect(screen.getByTestId("option-1")).toBeInTheDocument();
});

test("a courier list error from Shiprocket offers Try again with the current size", async () => {
  mockQuote = quote({ options: [], recommendedId: null, optionsError: "Shiprocket timed out" });
  const dialog = await renderDialog();
  mockQuote = quote();
  fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
  expect(await screen.findByTestId("option-1")).toBeInTheDocument();
  expect(sent().at(-1)).toEqual({ action: "courier_options", orderId: "o1", package: PKG });
  expect(dialog).not.toHaveTextContent("Courier prices could not be loaded");
});

test("order risk flags appear when the prices arrive", async () => {
  mockQuote = quote({ flags: ["bad_phone"] });
  const calls = holdCalls();
  const dialog = renderLoading();
  await waitFor(() => expect(field(dialog, "Weight (kg)")).toHaveValue(0.5));
  expect(within(dialog).queryByTestId("risk-flags")).not.toBeInTheDocument();
  await act(async () => calls.options[0].resolve(mockQuote));
  expect(within(dialog).getByTestId("risk-flags")).toHaveTextContent("Phone number looks wrong");
});
