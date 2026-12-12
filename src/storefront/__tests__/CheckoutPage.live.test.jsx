import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import CheckoutPage from "../pages/CheckoutPage";
import { OrdersApiError } from "../lib/ordersApi";

jest.mock("../hooks/useTrustStats", () => ({ useTrustStats: () => ({ orders: 500, customers: 450, designs: 850, since_year: 2017 }) }));
jest.mock("../components/FreeShippingNudge", () => ({ amount }) =>
  require("react").createElement("div", { "data-testid": "free-shipping-nudge", "data-amount": amount })
);
const mockUseCart = jest.fn();
jest.mock("../context/CartContext", () => ({ useCart: () => mockUseCart() }));
const mockAuth = jest.fn();
jest.mock("../context/StorefrontAuthContext", () => ({ useStorefrontAuth: () => mockAuth() }));

const mockApi = {
  getCheckoutLive: jest.fn(),
  quote: jest.fn(),
  createOrder: jest.fn(),
  loadCashfree: jest.fn(),
  fetchMyCustomer: jest.fn(),
  newAttemptKey: jest.fn(),
};
jest.mock("../lib/ordersApi", () => ({
  ...jest.requireActual("../lib/ordersApi"),
  getCheckoutLive: (...a) => mockApi.getCheckoutLive(...a),
  quote: (...a) => mockApi.quote(...a),
  createOrder: (...a) => mockApi.createOrder(...a),
  loadCashfree: (...a) => mockApi.loadCashfree(...a),
  fetchMyCustomer: (...a) => mockApi.fetchMyCustomer(...a),
  newAttemptKey: (...a) => mockApi.newAttemptKey(...a),
}));


const ITEM = { variant_id: "v1", product_id: "BC1", quantity: 2, name: "Silk Saree", size: "FREE", color: "Red", price: 1500, image_url: null };
const ATTEMPT_KEY = "11111111-2222-4333-8444-555555555555";

function quoteResponse(over = {}) {
  const { quote: quoteOver, ...rest } = over;
  return {
    live: true,
    quote: {
      lines: [{ variantId: "v1", productId: "BC1", name: "Silk Saree", size: "FREE", color: "Red", unitPrice: 1500, qty: 2, promoShare: 0, paidValue: 3000 }],
      subtotal: 3000, promoDiscount: 0, shipping: 80, voucherApplied: 0, creditApplied: 0,
      gatewayAmount: 3080, amountDue: 3080, freeShippingGap: 2000,
      ...quoteOver,
    },
    pincode: { ok: true, inUp: true },
    shippingSource: "rate",
    code: null,
    creditAvailable: 0,
    unavailable: [],
    ...rest,
  };
}

function OrderRoute() {
  const location = useLocation();
  return <div data-testid="order-route">{location.pathname + location.search}</div>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/checkout"]}>
      <Routes>
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/order/:ref" element={<OrderRoute />} />
      </Routes>
    </MemoryRouter>
  );
}

function fillAddress(pincode = "201001", state = "Uttar Pradesh") {
  userEvent.type(screen.getByLabelText(/full name/i), "Priya Sharma");
  userEvent.type(screen.getByLabelText(/^phone/i), "9810873280");
  userEvent.type(screen.getByLabelText(/pincode/i), pincode);
  userEvent.type(screen.getByLabelText(/flat, house no/i), "58");
  userEvent.type(screen.getByLabelText(/area, street/i), "Sihani Gate Market");
  userEvent.type(screen.getByLabelText(/^city$/i), "Ghaziabad");
  userEvent.selectOptions(screen.getByRole("combobox"), state);
}

const HOLDER_KEY = "g:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

beforeEach(() => {
  localStorage.setItem("bc_holder", HOLDER_KEY);
  mockUseCart.mockReturnValue({ items: [ITEM], renewHolds: jest.fn() });
  mockAuth.mockReturnValue({ user: null });
  mockApi.getCheckoutLive.mockResolvedValue(true);
  mockApi.quote.mockImplementation(async () => quoteResponse());
  mockApi.fetchMyCustomer.mockResolvedValue(null);
  mockApi.newAttemptKey.mockReturnValue(ATTEMPT_KEY);
});

it("shows server totals and a Pay button with the gateway amount", async () => {
  renderPage();
  expect(await screen.findByTestId("quote-shipping")).toHaveTextContent("Enter your pincode");
  // No hidden shipping: without a pincode the total is unknown too.
  expect(screen.getByTestId("quote-to-pay")).toHaveTextContent("Enter your pincode");
  // The button must not show a figure the summary doesn't: no amount until shipping is known.
  expect(screen.getByRole("button", { name: "Pay" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /pay ₹/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /whatsapp/i })).not.toBeInTheDocument();
  fillAddress();
  await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹80"));
  expect(screen.getByTestId("quote-to-pay")).toHaveTextContent("₹3,080");
  const pay = await screen.findByRole("button", { name: "Pay ₹3,080" });
  await waitFor(() => expect(pay).toBeEnabled());
  expect(mockApi.quote).toHaveBeenLastCalledWith({ items: [{ variantId: "v1", qty: 2 }], fulfilment: "ship", speed: "standard", holderKey: HOLDER_KEY, pincode: "201001" });
});

it("shows Calculating… instead of a stale figure while a re-quote is in flight", async () => {
  renderPage();
  await screen.findByTestId("quote-shipping");
  let release;
  mockApi.quote.mockImplementation(() => new Promise((resolve) => { release = () => resolve(quoteResponse()); }));
  fillAddress();
  await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("Calculating…"));
  expect(screen.getByTestId("quote-to-pay")).toHaveTextContent("Calculating…");
  // The button must not show the old quote's figure while the summary shows none.
  expect(screen.getByRole("button", { name: "Pay" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /pay ₹/i })).not.toBeInTheDocument();
  await waitFor(() => expect(release).toBeDefined());
  release();
  await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹80"));
  expect(screen.getByTestId("quote-to-pay")).toHaveTextContent("₹3,080");
  expect(await screen.findByRole("button", { name: "Pay ₹3,080" })).toBeInTheDocument();
});

it("hides the old Pay amount while a new pincode re-quotes", async () => {
  renderPage();
  fillAddress();
  await screen.findByRole("button", { name: "Pay ₹3,080" });
  let release;
  mockApi.quote.mockImplementation(
    () => new Promise((resolve) => { release = () => resolve(quoteResponse({ quote: { shipping: 120, gatewayAmount: 3120, amountDue: 3120 } })); })
  );
  userEvent.clear(screen.getByLabelText(/pincode/i));
  userEvent.type(screen.getByLabelText(/pincode/i), "400001");
  await waitFor(() => expect(screen.getByTestId("quote-to-pay")).toHaveTextContent("Calculating…"));
  expect(screen.queryByRole("button", { name: /pay ₹/i })).not.toBeInTheDocument();
  await waitFor(() => expect(release).toBeDefined());
  release();
  expect(await screen.findByRole("button", { name: "Pay ₹3,120" })).toBeInTheDocument();
  expect(screen.getByTestId("quote-to-pay")).toHaveTextContent("₹3,120");
});

it("labels flat-rate shipping as the standard rate", async () => {
  mockApi.quote.mockImplementation(async () => quoteResponse({ shippingSource: "flat", quote: { shipping: 99, gatewayAmount: 3099 } }));
  renderPage();
  fillAddress();
  expect(await screen.findByText("Standard rate")).toBeInTheDocument();
  expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹99");
});

describe("delivery window", () => {
  const DELIVERY = { earliest: "2026-12-11", latest: "2026-12-13" };

  it("shows the promised dates under Shipping once the pincode is in", async () => {
    mockApi.quote.mockImplementation(async () => quoteResponse({ delivery: DELIVERY }));
    renderPage();
    await screen.findByTestId("quote-shipping");
    expect(screen.queryByTestId("quote-delivery")).not.toBeInTheDocument();
    fillAddress();
    expect(await screen.findByTestId("quote-delivery")).toHaveTextContent("Arrives Fri 11 – Sun 13 Dec");
  });

  it("hides the dates while a re-quote is in flight", async () => {
    mockApi.quote.mockImplementation(async () => quoteResponse({ delivery: DELIVERY }));
    renderPage();
    await screen.findByTestId("quote-shipping");
    let release;
    mockApi.quote.mockImplementation(() => new Promise((resolve) => { release = () => resolve(quoteResponse({ delivery: DELIVERY })); }));
    fillAddress();
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("Calculating…"));
    expect(screen.queryByTestId("quote-delivery")).not.toBeInTheDocument();
    await waitFor(() => expect(release).toBeDefined());
    release();
    expect(await screen.findByTestId("quote-delivery")).toHaveTextContent("Arrives Fri 11 – Sun 13 Dec");
  });

  it("shows nothing when the server makes no promise", async () => {
    mockApi.quote.mockImplementation(async () => quoteResponse({ delivery: null }));
    renderPage();
    fillAddress();
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹80"));
    expect(screen.queryByTestId("quote-delivery")).not.toBeInTheDocument();
  });

  it("shows the dates with free shipping too", async () => {
    mockApi.quote.mockImplementation(async () =>
      quoteResponse({ delivery: DELIVERY, shippingSource: "free", quote: { shipping: 0, gatewayAmount: 3000, amountDue: 3000 } })
    );
    renderPage();
    fillAddress();
    expect(await screen.findByTestId("quote-delivery")).toHaveTextContent("Arrives Fri 11 – Sun 13 Dec");
    expect(screen.getByTestId("quote-shipping")).toHaveTextContent("Free");
  });

  it("shows no dates for store pickup, even with a pincode typed earlier", async () => {
    mockApi.quote.mockImplementation(async (p) =>
      p.fulfilment === "pickup" ? pickupQuote({ delivery: DELIVERY }) : quoteResponse({ delivery: DELIVERY })
    );
    renderPage();
    fillAddress();
    await screen.findByTestId("quote-delivery");
    userEvent.click(screen.getByRole("radio", { name: /pick up at the shop/i }));
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("Free (store pickup)"));
    expect(screen.queryByTestId("quote-delivery")).not.toBeInTheDocument();
  });
});

describe("delivery speed", () => {
  const STANDARD = { shipping: 80, delivery: { earliest: "2026-12-11", latest: "2026-12-13" } };
  const EXPRESS = { shipping: 240, delivery: { earliest: "2026-12-08", latest: "2026-12-10" } };
  // A stand-in server: prices the speed asked for when express is offered, else standard.
  function speedQuote(p, offered = true) {
    const express = offered && p.speed === "express";
    const chosen = express ? EXPRESS : STANDARD;
    return quoteResponse({
      speed: express ? "express" : "standard",
      delivery: chosen.delivery,
      shippingOptions: { standard: STANDARD, express: offered ? EXPRESS : null },
      quote: { shipping: chosen.shipping, gatewayAmount: 3000 + chosen.shipping, amountDue: 3000 + chosen.shipping },
    });
  }

  it("offers Express after the pincode, re-quotes on choosing it and sends it with the order", async () => {
    mockApi.quote.mockImplementation(async (p) => speedQuote(p));
    mockApi.createOrder.mockResolvedValue({ orderRef: "WEB-000009", accessToken: "tok", paymentSessionId: null, cashfreeMode: "sandbox", paid: true });
    renderPage();
    await screen.findByTestId("quote-shipping");
    expect(screen.queryByRole("radio", { name: /express/i })).not.toBeInTheDocument();
    fillAddress();
    const express = await screen.findByRole("radio", { name: /express/i });
    expect(screen.getByRole("radio", { name: /standard/i })).toBeChecked();
    expect(screen.getByTestId("speed-standard-price")).toHaveTextContent("₹80");
    expect(screen.getByTestId("speed-express-price")).toHaveTextContent("₹240");
    expect(express.closest("label")).toHaveTextContent("Arrives Tue 8 – Thu 10 Dec");
    userEvent.click(express);
    await waitFor(() => expect(mockApi.quote).toHaveBeenLastCalledWith(expect.objectContaining({ speed: "express" })));
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹240"));
    expect(screen.getByTestId("quote-delivery")).toHaveTextContent("Arrives Tue 8 – Thu 10 Dec");
    const pay = await screen.findByRole("button", { name: "Pay ₹3,240" });
    await waitFor(() => expect(pay).toBeEnabled());
    userEvent.click(pay);
    await waitFor(() => expect(mockApi.createOrder).toHaveBeenCalledWith(expect.objectContaining({ speed: "express" })));
  });

  // Express is never free (charged its rate at any order value), so a free-shipping line next
  // to its charge would be a second, contradicting shipping figure.
  it("hides the free-shipping nudge while Express is chosen", async () => {
    mockApi.quote.mockImplementation(async (p) => speedQuote(p));
    renderPage();
    fillAddress();
    const express = await screen.findByRole("radio", { name: /express/i });
    expect(screen.getByTestId("free-shipping-nudge")).toBeInTheDocument();
    userEvent.click(express);
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹240"));
    expect(screen.queryByTestId("free-shipping-nudge")).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("radio", { name: /standard/i }));
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹80"));
    expect(screen.getByTestId("free-shipping-nudge")).toBeInTheDocument();
  });

  it("shows no speed choice when express is not offered", async () => {
    mockApi.quote.mockImplementation(async (p) => speedQuote(p, false));
    renderPage();
    fillAddress();
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹80"));
    expect(screen.queryByRole("radio", { name: /express/i })).not.toBeInTheDocument();
  });

  it("goes back to Standard when express is no longer offered", async () => {
    let offered = true;
    mockApi.quote.mockImplementation(async (p) => speedQuote(p, offered));
    renderPage();
    fillAddress();
    userEvent.click(await screen.findByRole("radio", { name: /express/i }));
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹240"));
    offered = false;
    userEvent.clear(screen.getByLabelText(/pincode/i));
    userEvent.type(screen.getByLabelText(/pincode/i), "400001");
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("₹80"));
    await waitFor(() => expect(mockApi.quote).toHaveBeenLastCalledWith(expect.objectContaining({ speed: "standard" })));
    expect(screen.queryByRole("radio", { name: /express/i })).not.toBeInTheDocument();
  });
});

it("passes subtotal minus promo discount to the free-shipping nudge", async () => {
  mockApi.quote.mockImplementation(async () => quoteResponse({ quote: { promoDiscount: 300 } }));
  renderPage();
  await waitFor(() => expect(screen.getByTestId("free-shipping-nudge")).toHaveAttribute("data-amount", "2700"));
});

it("shows code messages and lets an applied code be removed", async () => {
  mockApi.quote.mockImplementation(async (p) => {
    if (p.code === "BAD") return quoteResponse({ code: { status: "invalid" } });
    if (p.code === "SLOW") return quoteResponse({ code: { status: "rate_limited" } });
    if (p.code === "GOOD") return quoteResponse({ code: { status: "ok", kind: "promo" }, quote: { promoDiscount: 300, gatewayAmount: 2780 } });
    return quoteResponse();
  });
  renderPage();
  await screen.findByTestId("quote-to-pay");
  const box = screen.getByLabelText(/gift card \/ promo code/i);

  userEvent.type(box, "BAD");
  userEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(await screen.findByText("That code isn't valid")).toBeInTheDocument();

  userEvent.clear(box);
  userEvent.type(box, "SLOW");
  userEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(await screen.findByText("Too many attempts, try later")).toBeInTheDocument();

  userEvent.clear(box);
  userEvent.type(box, "GOOD");
  userEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(await screen.findByText("Code applied")).toBeInTheDocument();
  expect(screen.getByTestId("quote-promo")).toHaveTextContent("−₹300");

  userEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(screen.queryByText("Code applied")).not.toBeInTheDocument();
  await waitFor(() => expect(mockApi.quote).toHaveBeenLastCalledWith({ items: [{ variantId: "v1", qty: 2 }], fulfilment: "ship", speed: "standard", holderKey: HOLDER_KEY }));
});

it("shows the leftover-voucher note the server sends", async () => {
  mockApi.quote.mockImplementation(async (p) =>
    p.code
      ? quoteResponse({
          code: { status: "ok", kind: "voucher", message: "₹1,920 left on your voucher will be emailed to you" },
          quote: { voucherApplied: 3080, gatewayAmount: 0, amountDue: 0 },
        })
      : quoteResponse()
  );
  renderPage();
  await screen.findByTestId("quote-to-pay");
  userEvent.type(screen.getByLabelText(/gift card/i), "VOUCHER5000ABCD");
  userEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(await screen.findByText("₹1,920 left on your voucher will be emailed to you")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Place order" })).toBeInTheDocument();
});

it("caps store credit at the available balance for a signed-in shopper", async () => {
  mockAuth.mockReturnValue({ user: { id: "u1", email: "asha@example.com" } });
  mockApi.fetchMyCustomer.mockResolvedValue({ first_name: "Asha", last_name: "K", phone: "9876543210", address: "12 MG Road" });
  mockApi.quote.mockImplementation(async (p) =>
    quoteResponse({ creditAvailable: 700, quote: { creditApplied: p.creditRequested ?? 0, gatewayAmount: 3080 - (p.creditRequested ?? 0) } })
  );
  renderPage();
  expect(await screen.findByDisplayValue("Asha K")).toBeInTheDocument();
  expect(screen.getByDisplayValue("asha@example.com")).toBeInTheDocument();
  const credit = await screen.findByLabelText(/use store credit/i);
  userEvent.type(credit, "900");
  expect(credit).toHaveValue(700);
  await waitFor(() => expect(mockApi.quote).toHaveBeenLastCalledWith(expect.objectContaining({ creditRequested: 700 })));
  expect(await screen.findByTestId("quote-credit")).toHaveTextContent("−₹700");
});

it("hides store credit for guests", async () => {
  mockApi.quote.mockImplementation(async () => quoteResponse({ creditAvailable: 700 }));
  renderPage();
  await screen.findByTestId("quote-to-pay");
  expect(screen.queryByLabelText(/use store credit/i)).not.toBeInTheDocument();
});

it("accepts an address anywhere in India, with no delivery doubt and Pay enabled", async () => {
  mockApi.quote.mockImplementation(async (p) =>
    p.pincode ? quoteResponse({ pincode: { ok: true, inUp: false } }) : quoteResponse({ pincode: null })
  );
  renderPage();
  fillAddress("400001", "Maharashtra");
  await waitFor(() => expect(screen.getByRole("button", { name: "Pay ₹3,080" })).toBeEnabled());
  expect(screen.queryByText(/confirm delivery to your address/)).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("warns about unavailable items and blocks payment", async () => {
  mockApi.quote.mockImplementation(async () => quoteResponse({ unavailable: [{ variantId: "v1", available: 1 }] }));
  renderPage();
  fillAddress();
  expect(await screen.findByText(/Only 1 left of Silk Saree \(FREE\/Red\)/)).toBeInTheDocument();
  const pay = screen.getByRole("button", { name: /pay ₹/i });
  expect(pay).toBeEnabled();
  userEvent.click(pay);
  expect(await screen.findByText(/Some items in your cart aren't available/)).toBeInTheDocument();
  expect(mockApi.createOrder).not.toHaveBeenCalled();
});

it("tapping Pay with a blank form shows every error, focuses the first and sends nothing", async () => {
  renderPage();
  await screen.findByTestId("quote-shipping");
  const pay = screen.getByRole("button", { name: /pay|place order/i });
  expect(pay).toBeEnabled();
  userEvent.type(screen.getByLabelText(/full name/i), "Priya Sharma");
  userEvent.click(pay);
  expect(await screen.findByText("Enter a valid 10-digit Indian mobile number")).toBeInTheDocument();
  expect(screen.getByText("Enter a valid 6-digit pincode")).toBeInTheDocument();
  expect(screen.getByText("Enter your flat, house no. or building")).toBeInTheDocument();
  expect(screen.getByText("Enter your area, street or village")).toBeInTheDocument();
  expect(screen.getByLabelText(/^phone/i)).toHaveFocus();
  expect(mockApi.createOrder).not.toHaveBeenCalled();
  expect(mockApi.loadCashfree).not.toHaveBeenCalled();
});

it("a second tap while the order request runs sends it once", async () => {
  let finish;
  mockApi.createOrder.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  mockApi.loadCashfree.mockResolvedValue({ checkout: jest.fn().mockResolvedValue({}) });
  renderPage();
  fillAddress();
  const pay = await screen.findByRole("button", { name: "Pay ₹3,080" });
  await waitFor(() => expect(pay).toBeEnabled());
  userEvent.click(pay);
  userEvent.click(pay);
  userEvent.click(pay);
  await waitFor(() => expect(mockApi.createOrder).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(pay).toBeDisabled());
  userEvent.click(pay);
  expect(mockApi.createOrder).toHaveBeenCalledTimes(1);
  finish({ orderRef: "WEB-000009", accessToken: "tok", paymentSessionId: "session_1", cashfreeMode: "sandbox", paid: false });
  await waitFor(() => expect(mockApi.loadCashfree).toHaveBeenCalledTimes(1));
});

it("Pay works again when Back restores the page from the browser's memory", async () => {
  mockApi.loadCashfree.mockResolvedValue({ checkout: jest.fn().mockResolvedValue({}) });
  mockApi.createOrder.mockResolvedValue({ orderRef: "WEB-000010", accessToken: "tok", paymentSessionId: "s", cashfreeMode: "sandbox", paid: false });
  renderPage();
  fillAddress();
  const pay = await screen.findByRole("button", { name: "Pay ₹3,080" });
  await waitFor(() => expect(pay).toBeEnabled());
  userEvent.click(pay);
  await waitFor(() => expect(mockApi.loadCashfree).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(pay).toBeDisabled());
  const restored = new Event("pageshow");
  restored.persisted = true;
  act(() => { window.dispatchEvent(restored); });
  await waitFor(() => expect(pay).toBeEnabled());
});

it("shows a message and frees Pay when the payment page cannot open", async () => {
  mockApi.loadCashfree.mockResolvedValue({ checkout: jest.fn().mockResolvedValue({ error: { message: "bad session" } }) });
  mockApi.createOrder.mockResolvedValue({ orderRef: "WEB-000011", accessToken: "tok", paymentSessionId: "s", cashfreeMode: "sandbox", paid: false });
  renderPage();
  fillAddress();
  const pay = await screen.findByRole("button", { name: "Pay ₹3,080" });
  await waitFor(() => expect(pay).toBeEnabled());
  userEvent.click(pay);
  expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
  await waitFor(() => expect(pay).toBeEnabled());
});

it("accepts a +91 number with spaces and sends the bare 10 digits", async () => {
  mockApi.loadCashfree.mockResolvedValue({ checkout: jest.fn().mockResolvedValue({}) });
  mockApi.createOrder.mockResolvedValue({ orderRef: "WEB-000008", accessToken: "tok", paymentSessionId: "s", cashfreeMode: "sandbox", paid: false });
  renderPage();
  fillAddress();
  const phone = screen.getByLabelText(/^phone/i);
  expect(phone).toHaveAttribute("type", "tel");
  expect(phone).toHaveAttribute("inputmode", "tel");
  expect(phone).toHaveAttribute("autocomplete", "tel-national");
  userEvent.clear(phone);
  userEvent.type(phone, "+91 98108 73280");
  const pay = await screen.findByRole("button", { name: "Pay ₹3,080" });
  await waitFor(() => expect(pay).toBeEnabled());
  userEvent.click(pay);
  await waitFor(() => expect(mockApi.createOrder).toHaveBeenCalled());
  expect(mockApi.createOrder.mock.calls[0][0].address.phone).toBe("9810873280");
});

it("navigates to the order page when credit or a voucher covered everything", async () => {
  mockApi.quote.mockImplementation(async () => quoteResponse({ quote: { gatewayAmount: 0, amountDue: 0, voucherApplied: 3080 } }));
  mockApi.createOrder.mockResolvedValue({ orderRef: "WEB-000001", accessToken: "tok_abc", paymentSessionId: null, cashfreeMode: "sandbox", paid: true });
  renderPage();
  fillAddress();
  const place = await screen.findByRole("button", { name: "Place order" });
  await waitFor(() => expect(place).toBeEnabled());
  userEvent.click(place);
  expect(await screen.findByTestId("order-route")).toHaveTextContent("/order/WEB-000001?t=tok_abc");
  expect(mockApi.loadCashfree).not.toHaveBeenCalled();
  expect(mockApi.createOrder).toHaveBeenCalledWith({
    attemptKey: ATTEMPT_KEY,
    items: [{ variantId: "v1", qty: 2 }],
    fulfilment: "ship",
    speed: "standard",
    address: { name: "Priya Sharma", phone: "9810873280", line1: "58", line2: "Sihani Gate Market", city: "Ghaziabad", state: "Uttar Pradesh", pincode: "201001" },
    holderKey: HOLDER_KEY,
  });
});

describe("Indian address format", () => {
  it("puts contact first, then delivery with the address under Ship to me, pincode first", () => {
    renderPage();
    const fields = "#name, #phone, #email, input[name=fulfilment], #pincode, #city, #state, #line1, #line2, #landmark";
    const ids = Array.from(document.querySelectorAll(fields)).map((el) => el.id || el.value); // eslint-disable-line testing-library/no-node-access
    expect(ids).toEqual(["name", "phone", "email", "ship", "pincode", "city", "state", "line1", "line2", "landmark", "pickup"]);
    expect(screen.getByRole("radio", { name: /pick up at the shop \(no shipping fees\)/i })).toBeInTheDocument();
    expect(screen.getByLabelText("Flat, House no., Building, Apartment")).toBeInTheDocument();
    expect(screen.getByLabelText("Area, Street, Sector, Village (required)")).toBeInTheDocument();
    expect(screen.getByLabelText("Landmark (optional)")).toBeInTheDocument();
  });

  it("fills City and State from the pincode lookup in the quote", async () => {
    mockApi.quote.mockImplementation(async (p) =>
      p.pincode ? quoteResponse({ pincode: { ok: true, inUp: true, city: "Ghaziabad", state: "Uttar Pradesh" } }) : quoteResponse({ pincode: null })
    );
    renderPage();
    userEvent.type(screen.getByLabelText(/pincode/i), "201001");
    // Shown read-only once filled ...
    expect(await screen.findByTestId("pincode-place")).toHaveTextContent("Ghaziabad, Uttar Pradesh");
    expect(screen.queryByLabelText(/^city$/i)).not.toBeInTheDocument();
    // ... and editable again behind Edit.
    userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText(/^city$/i)).toHaveValue("Ghaziabad");
    expect(screen.getByRole("combobox")).toHaveValue("Uttar Pradesh");
    userEvent.clear(screen.getByLabelText(/^city$/i));
    userEvent.type(screen.getByLabelText(/^city$/i), "Modinagar");
    expect(screen.getByLabelText(/^city$/i)).toHaveValue("Modinagar");
  });

  it("replaces its own autofill on a new pincode but never a city the shopper typed", async () => {
    const places = { "201001": ["Ghaziabad", "Uttar Pradesh"], "400001": ["Mumbai", "Maharashtra"] };
    mockApi.quote.mockImplementation(async (p) => {
      const place = places[p.pincode];
      return place ? quoteResponse({ pincode: { ok: true, inUp: false, city: place[0], state: place[1] } }) : quoteResponse({ pincode: null });
    });
    renderPage();
    const pincode = screen.getByLabelText(/pincode/i);
    userEvent.type(pincode, "201001");
    expect(await screen.findByTestId("pincode-place")).toHaveTextContent("Ghaziabad, Uttar Pradesh");
    userEvent.clear(pincode);
    userEvent.type(pincode, "400001");
    await waitFor(() => expect(screen.getByTestId("pincode-place")).toHaveTextContent("Mumbai, Maharashtra"));

    userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const city = screen.getByLabelText(/^city$/i);
    userEvent.clear(city);
    userEvent.type(city, "Navi Mumbai");
    userEvent.clear(pincode);
    userEvent.type(pincode, "201001");
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("Uttar Pradesh"));
    expect(city).toHaveValue("Navi Mumbai");
  });

  it("sends the landmark with the order", async () => {
    mockApi.createOrder.mockResolvedValue({ orderRef: "WEB-000004", accessToken: "tok", paymentSessionId: null, cashfreeMode: "sandbox", paid: true });
    mockApi.quote.mockImplementation(async () => quoteResponse({ quote: { gatewayAmount: 0, amountDue: 0, voucherApplied: 3080 } }));
    renderPage();
    fillAddress();
    userEvent.type(screen.getByLabelText(/^landmark/i), " Near Durga Bhabhi Chowk ");
    const place = await screen.findByRole("button", { name: "Place order" });
    await waitFor(() => expect(place).toBeEnabled());
    userEvent.click(place);
    await waitFor(() => expect(mockApi.createOrder).toHaveBeenCalled());
    expect(mockApi.createOrder.mock.calls[0][0].address).toEqual({
      name: "Priya Sharma",
      phone: "9810873280",
      line1: "58",
      line2: "Sihani Gate Market",
      landmark: "Near Durga Bhabhi Chowk",
      city: "Ghaziabad",
      state: "Uttar Pradesh",
      pincode: "201001",
    });
  });

  it("shows a field's error only after the shopper leaves it", async () => {
    renderPage();
    await screen.findByTestId("quote-shipping");
    const line1 = screen.getByLabelText(/flat, house no/i);
    userEvent.type(screen.getByLabelText(/pincode/i), "2010");
    expect(screen.queryByText("Enter a valid 6-digit pincode")).not.toBeInTheDocument();
    userEvent.click(line1);
    expect(await screen.findByText("Enter a valid 6-digit pincode")).toBeInTheDocument();
    // Fields not visited yet stay quiet.
    expect(screen.queryByText("Enter your flat, house no. or building")).not.toBeInTheDocument();
    expect(screen.queryByText("Enter your city")).not.toBeInTheDocument();
    userEvent.tab();
    expect(await screen.findByText("Enter your flat, house no. or building")).toBeInTheDocument();
    expect(screen.queryByText("Enter your city")).not.toBeInTheDocument();
  });
});

it("opens Cashfree checkout and reuses the attempt key on retry", async () => {
  const checkout = jest.fn().mockResolvedValue({});
  mockApi.loadCashfree.mockResolvedValue({ checkout });
  mockApi.createOrder
    .mockRejectedValueOnce(new OrdersApiError("gateway", { code: "gateway_error", status: 502 }))
    .mockResolvedValueOnce({ orderRef: "WEB-000002", accessToken: "tok", paymentSessionId: "session_123", cashfreeMode: "sandbox", paid: false });
  renderPage();
  fillAddress();
  const pay = await screen.findByRole("button", { name: "Pay ₹3,080" });
  await waitFor(() => expect(pay).toBeEnabled());
  userEvent.click(pay);
  expect(await screen.findByText("We couldn't start the payment. Please try again.")).toBeInTheDocument();
  await waitFor(() => expect(pay).toBeEnabled());
  userEvent.click(pay);
  await waitFor(() => expect(checkout).toHaveBeenCalledWith({ paymentSessionId: "session_123", redirectTarget: "_self" }));
  expect(mockApi.loadCashfree).toHaveBeenCalledWith("sandbox");
  expect(mockApi.createOrder).toHaveBeenCalledTimes(2);
  expect(mockApi.createOrder.mock.calls.map((c) => c[0].attemptKey)).toEqual([ATTEMPT_KEY, ATTEMPT_KEY]);
  expect(mockApi.newAttemptKey).toHaveBeenCalledTimes(1);
});

it("goes to the earlier order when the server says it is already paid", async () => {
  mockApi.createOrder.mockResolvedValue({ orderRef: "WEB-000041", accessToken: "tok41", paymentSessionId: null, cashfreeMode: "sandbox", paid: true });
  renderPage();
  fillAddress();
  const pay = await screen.findByRole("button", { name: "Pay ₹3,080" });
  await waitFor(() => expect(pay).toBeEnabled());
  userEvent.click(pay);
  expect(await screen.findByTestId("order-route")).toHaveTextContent("/order/WEB-000041?t=tok41");
  expect(mockApi.loadCashfree).not.toHaveBeenCalled();
});

it("links to the earlier order while its payment is still being processed, and opens no payment page", async () => {
  mockApi.createOrder.mockRejectedValueOnce(
    new OrdersApiError("still processing", { code: "payment_in_progress", status: 409, orderRef: "WEB-000041", accessToken: "tok/41" })
  );
  renderPage();
  fillAddress();
  const pay = await screen.findByRole("button", { name: "Pay ₹3,080" });
  await waitFor(() => expect(pay).toBeEnabled());
  userEvent.click(pay);
  expect(await screen.findByText(/earlier payment is still being processed/i)).toBeInTheDocument();
  const link = screen.getByRole("link", { name: "See your earlier order" });
  expect(link).toHaveAttribute("href", "/order/WEB-000041?t=tok%2F41");
  expect(mockApi.loadCashfree).not.toHaveBeenCalled();
  await waitFor(() => expect(pay).toBeEnabled());
  mockApi.createOrder.mockRejectedValueOnce(new OrdersApiError("gateway", { code: "gateway_error", status: 502 }));
  userEvent.click(pay);
  expect(await screen.findByText("We couldn't start the payment. Please try again.")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "See your earlier order" })).not.toBeInTheDocument();
});

it("re-quotes and asks for review when prices changed", async () => {
  mockApi.createOrder.mockRejectedValue(new OrdersApiError("price", { code: "price_changed", status: 409 }));
  renderPage();
  fillAddress();
  const pay = await screen.findByRole("button", { name: "Pay ₹3,080" });
  await waitFor(() => expect(pay).toBeEnabled());
  const before = mockApi.quote.mock.calls.length;
  mockApi.quote.mockImplementation(async () => quoteResponse({ quote: { subtotal: 3200, gatewayAmount: 3280 } }));
  userEvent.click(pay);
  expect(await screen.findByText("Prices updated, please review")).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Pay ₹3,280" })).toBeInTheDocument();
  expect(mockApi.quote.mock.calls.length).toBeGreaterThan(before);
});

it("falls back to the WhatsApp flow when the server says checkout is off", async () => {
  mockApi.quote.mockResolvedValue({ live: false });
  renderPage();
  expect(await screen.findByRole("button", { name: /complete your order on whatsapp/i })).toBeInTheDocument();
});

function pickupQuote(over = {}) {
  return quoteResponse({ pincode: null, shippingSource: "pickup", quote: { shipping: 0, gatewayAmount: 3000, amountDue: 3000, freeShippingGap: 0 }, ...over });
}

describe("store pickup", () => {
  beforeEach(() => {
    mockApi.quote.mockImplementation(async (p) => (p.fulfilment === "pickup" ? pickupQuote() : quoteResponse()));
  });

  it("hides the address, re-quotes for pickup and shows free store-pickup shipping", async () => {
    renderPage();
    await screen.findByTestId("quote-shipping");
    expect(screen.getByRole("radio", { name: /ship to me/i })).toBeChecked();
    expect(screen.getByTestId("free-shipping-nudge")).toBeInTheDocument();

    userEvent.click(screen.getByRole("radio", { name: /pick up at the shop/i }));
    expect(screen.queryByLabelText(/flat, house no/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/pincode/i)).not.toBeInTheDocument();
    expect(screen.getByText("58 Sihani Gate Market, Near Durga Bhabhi Chowk, Ghaziabad, UP 201001")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("quote-shipping")).toHaveTextContent("Free (store pickup)"));
    expect(screen.getByTestId("quote-to-pay")).toHaveTextContent("₹3,000");
    expect(screen.queryByTestId("free-shipping-nudge")).not.toBeInTheDocument();
    expect(mockApi.quote).toHaveBeenLastCalledWith({ items: [{ variantId: "v1", qty: 2 }], fulfilment: "pickup", speed: "standard", holderKey: HOLDER_KEY });

    userEvent.click(screen.getByRole("radio", { name: /ship to me/i }));
    expect(screen.getByLabelText(/flat, house no/i)).toBeInTheDocument();
    await waitFor(() => expect(mockApi.quote).toHaveBeenLastCalledWith({ items: [{ variantId: "v1", qty: 2 }], fulfilment: "ship", speed: "standard", holderKey: HOLDER_KEY }));
  });

  it("enables Pay with only name and phone, and sends no address lines", async () => {
    const checkout = jest.fn().mockResolvedValue({});
    mockApi.loadCashfree.mockResolvedValue({ checkout });
    mockApi.createOrder.mockResolvedValue({ orderRef: "WEB-000003", accessToken: "tok", paymentSessionId: "session_9", cashfreeMode: "sandbox", paid: false });
    renderPage();
    // userEvent fires synchronously; let react-hook-form's mount-time validity
    // check (ship branch) resolve first, or its stale result lands last.
    await screen.findByTestId("quote-shipping");
    userEvent.click(screen.getByRole("radio", { name: /pick up at the shop/i }));
    userEvent.type(screen.getByLabelText(/full name/i), "Priya Sharma");
    userEvent.type(screen.getByLabelText(/^phone/i), "9810873280");
    const pay = await screen.findByRole("button", { name: "Pay ₹3,000" });
    await waitFor(() => expect(pay).toBeEnabled());
    userEvent.click(pay);
    await waitFor(() => expect(checkout).toHaveBeenCalledWith({ paymentSessionId: "session_9", redirectTarget: "_self" }));
    expect(mockApi.createOrder).toHaveBeenCalledWith({
      attemptKey: ATTEMPT_KEY,
      items: [{ variantId: "v1", qty: 2 }],
      fulfilment: "pickup",
      speed: "standard",
      address: { name: "Priya Sharma", phone: "9810873280" },
      holderKey: HOLDER_KEY,
    });
  });

  it("refuses to pay, with a reason, until the quote on screen is a pickup quote", async () => {
    // A server that ignores `fulfilment` answers with a ship quote and no pincode.
    mockApi.quote.mockImplementation(async () => quoteResponse({ pincode: null }));
    renderPage();
    // userEvent fires synchronously; let react-hook-form's mount-time validity
    // check (ship branch) resolve first, or its stale result lands last.
    await screen.findByTestId("quote-shipping");
    userEvent.click(screen.getByRole("radio", { name: /pick up at the shop/i }));
    userEvent.type(screen.getByLabelText(/full name/i), "Priya Sharma");
    userEvent.type(screen.getByLabelText(/^phone/i), "9810873280");
    await waitFor(() => expect(mockApi.quote).toHaveBeenLastCalledWith(expect.objectContaining({ fulfilment: "pickup" })));
    await waitFor(() => expect(screen.getByTestId("quote-to-pay")).not.toHaveTextContent("Calculating…"));
    const pay = screen.getByRole("button", { name: /^pay/i });
    expect(pay).toBeEnabled();
    userEvent.click(pay);
    expect(await screen.findByText(/still working out your total/)).toBeInTheDocument();
    expect(mockApi.createOrder).not.toHaveBeenCalled();
  });
});
