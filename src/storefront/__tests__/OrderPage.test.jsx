import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import OrderPage, { POLL_INTERVAL_MS } from "../pages/OrderPage";
import { OrdersApiError } from "../lib/ordersApi";
import { rememberPendingOrder } from "../lib/pendingOrder";

const mockOrderStatus = jest.fn();
jest.mock("../lib/ordersApi", () => ({
  ...jest.requireActual("../lib/ordersApi"),
  orderStatus: (...a) => mockOrderStatus(...a),
  loadCashfree: (...a) => mockLoadCashfree(...a),
}));
const mockLoadCashfree = jest.fn();
const mockClearCart = jest.fn();
jest.mock("../context/CartContext", () => ({ useCart: () => ({ clearCart: mockClearCart }) }));
const mockAuth = jest.fn();
jest.mock("../context/StorefrontAuthContext", () => ({ useStorefrontAuth: () => mockAuth() }));


function order(status, over = {}) {
  return {
    orderRef: "WEB-000001",
    status,
    items: [{ name: "Silk Saree", size: "FREE", color: "Red", qty: 2, status: "ordered" }],
    totals: { subtotal: 3000, promoDiscount: 0, shipping: 80, voucherApplied: 0, creditApplied: 0, gatewayAmount: 3080 },
    trackingUrl: null,
    leftoverVoucher: null,
    ...over,
  };
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/order/:ref" element={<OrderPage />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockAuth.mockReturnValue({ user: null });
  window.sessionStorage.clear();
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
});

it("polls while payment is pending, then shows the confirmed order and clears the cart", async () => {
  jest.useFakeTimers();
  rememberPendingOrder("WEB-000001");
  mockOrderStatus
    .mockResolvedValueOnce(order("pending_payment"))
    .mockResolvedValueOnce(order("pending_payment"))
    .mockResolvedValue(order("paid"));
  renderAt("/order/WEB-000001?t=tok_abc");

  expect(await screen.findByText("Confirming your payment…")).toBeInTheDocument();
  await act(async () => {
    jest.advanceTimersByTime(POLL_INTERVAL_MS);
  });
  await act(async () => {
    jest.advanceTimersByTime(POLL_INTERVAL_MS);
  });
  expect(await screen.findByText("Payment received — order confirmed")).toBeInTheDocument();
  expect(mockOrderStatus).toHaveBeenCalledTimes(3);
  expect(mockOrderStatus).toHaveBeenCalledWith({ orderRef: "WEB-000001", accessToken: "tok_abc" });
  expect(screen.getByText(/Save your order number/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /track an order/i })).toHaveAttribute("href", "/track");
  expect(mockClearCart).toHaveBeenCalledTimes(1);

  await act(async () => {
    jest.advanceTimersByTime(POLL_INTERVAL_MS * 3);
  });
  expect(mockOrderStatus).toHaveBeenCalledTimes(3);
});

it("stops polling after two minutes and says it is still confirming", async () => {
  jest.useFakeTimers();
  mockOrderStatus.mockResolvedValue(order("pending_payment"));
  renderAt("/order/WEB-000001?t=tok");
  await screen.findByText("Confirming your payment…");
  for (let i = 0; i < 45; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      jest.advanceTimersByTime(POLL_INTERVAL_MS);
    });
  }
  expect(mockOrderStatus).toHaveBeenCalledTimes(40);
  expect(screen.getByText("Still confirming your payment")).toBeInTheDocument();
});

it("shows the failed state", async () => {
  mockOrderStatus.mockResolvedValue(order("payment_failed"));
  renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByText("Payment didn't go through")).toBeInTheDocument();
  expect(mockClearCart).not.toHaveBeenCalled();
});

const RETRY = { lastAttempt: "dropped", paymentSessionId: "session-live", cashfreeMode: "sandbox" };

it("a dropped payment says it didn't go through, stops polling, and reopens the same order's payment once", async () => {
  jest.useFakeTimers();
  rememberPendingOrder("WEB-000001");
  let resolveCheckout;
  const checkout = jest.fn(() => new Promise((r) => { resolveCheckout = r; }));
  mockLoadCashfree.mockResolvedValue({ checkout });
  mockOrderStatus.mockResolvedValue(order("pending_payment", { paymentRetry: RETRY }));
  renderAt("/order/WEB-000001?t=tok");

  expect(await screen.findByText("Payment didn't go through")).toBeInTheDocument();
  expect(screen.queryByText("Confirming your payment…")).not.toBeInTheDocument();
  await act(async () => {
    jest.advanceTimersByTime(POLL_INTERVAL_MS * 3);
  });
  expect(mockOrderStatus).toHaveBeenCalledTimes(1);

  const button = screen.getByRole("button", { name: "Try again" });
  await act(async () => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
  expect(mockLoadCashfree).toHaveBeenCalledWith("sandbox");
  expect(checkout).toHaveBeenCalledTimes(1);
  expect(checkout).toHaveBeenCalledWith({ paymentSessionId: "session-live", redirectTarget: "_self" });
  expect(screen.getByRole("button", { name: "Opening payment…" })).toBeDisabled();
  expect(mockClearCart).not.toHaveBeenCalled();
  await act(async () => resolveCheckout({}));
});

it("if the payment page cannot open, says so and lets the shopper try again", async () => {
  const checkout = jest.fn().mockResolvedValue({ error: { message: "session expired" } });
  mockLoadCashfree.mockResolvedValue({ checkout });
  mockOrderStatus.mockResolvedValue(order("pending_payment", { paymentRetry: { ...RETRY, lastAttempt: "failed" } }));
  renderAt("/order/WEB-000001?t=tok");
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't start the payment. Please try again.");
  expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
});

it("shows the expired state", async () => {
  mockOrderStatus.mockResolvedValue(order("expired"));
  renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByText("This order expired before payment was completed")).toBeInTheDocument();
});

it("shows totals and a leftover voucher, and no save-number note when signed in", async () => {
  mockAuth.mockReturnValue({ user: { id: "u1" } });
  mockOrderStatus.mockResolvedValue(order("paid", { leftoverVoucher: { code: "ABCDEFGHJKLMNPQR", value: 1920 } }));
  renderAt("/order/WEB-000001");
  expect(await screen.findByText("Payment received — order confirmed")).toBeInTheDocument();
  expect(mockOrderStatus).toHaveBeenCalledWith({ orderRef: "WEB-000001", accessToken: undefined });
  expect(screen.getByText("ABCDEFGHJKLMNPQR")).toBeInTheDocument();
  expect(screen.getByText(/₹1,920 left on your voucher/)).toBeInTheDocument();
  expect(screen.getByText("₹3,080")).toBeInTheDocument();
  expect(screen.queryByText(/Save your order number/)).not.toBeInTheDocument();
  // Opened without a pending checkout marker: the cart is left alone.
  expect(mockClearCart).not.toHaveBeenCalled();
});

it("tells a confirmed order to look in Spam, and not an order that failed", async () => {
  mockOrderStatus.mockResolvedValue(order("paid"));
  const { unmount } = renderAt("/order/WEB-000001");
  expect(await screen.findByText(/Check Spam and mark it "Not spam"/)).toBeInTheDocument();
  unmount();

  mockOrderStatus.mockResolvedValue(order("payment_failed"));
  renderAt("/order/WEB-000001");
  expect(await screen.findByText("Payment didn't go through")).toBeInTheDocument();
  expect(screen.queryByText(/Check Spam/)).not.toBeInTheDocument();
});

it("says not found for an unknown ref or bad token", async () => {
  mockOrderStatus.mockRejectedValue(new OrdersApiError("not found", { status: 404 }));
  renderAt("/order/WEB-000404?t=bad");
  expect(await screen.findByText("We couldn't find that order")).toBeInTheDocument();
});

it("shows a ready store-pickup order with the shop address and no courier link", async () => {
  mockOrderStatus.mockResolvedValue(
    order("ready_for_pickup", { fulfilment: "pickup", totals: { subtotal: 3000, promoDiscount: 0, shipping: 0, voucherApplied: 0, creditApplied: 0, gatewayAmount: 3000 } })
  );
  renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByText("Payment received — order confirmed")).toBeInTheDocument();
  expect(screen.getByText(/ready at our shop: 58 Sihani Gate Market/)).toBeInTheDocument();
  expect(screen.getByText("Free (store pickup)")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /detailed tracking/i })).not.toBeInTheDocument();
});

it("links to Shiprocket's tracking once the order has a tracking URL, and not before", async () => {
  mockOrderStatus.mockResolvedValue(order("shipped", { courier: "shiprocket", trackingUrl: "https://shiprocket.co/tracking/1" }));
  const { unmount } = renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByRole("link", { name: "See detailed tracking on Shiprocket" })).toHaveAttribute("href", "https://shiprocket.co/tracking/1");
  unmount();
  mockOrderStatus.mockResolvedValue(order("processing", { courier: "shiprocket", trackingUrl: null }));
  renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByRole("link", { name: "Track an order" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /detailed tracking/i })).not.toBeInTheDocument();
});

it("a porter order with no tracking URL shows no link", async () => {
  mockOrderStatus.mockResolvedValue(order("shipped", { courier: "porter", trackingUrl: null }));
  renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByRole("link", { name: "Track an order" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /detailed tracking/i })).not.toBeInTheDocument();
});

it("a processed order is confirmed, stops polling and clears the cart", async () => {
  rememberPendingOrder("WEB-000001");
  mockOrderStatus.mockReset();
  mockClearCart.mockReset();
  mockOrderStatus.mockResolvedValue(order("processed", { courier: "self" }));
  renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByText("Payment received — order confirmed")).toBeInTheDocument();
  expect(screen.getByText("Picked up")).toBeInTheDocument();
  expect(mockClearCart).toHaveBeenCalledTimes(1);
  expect(mockOrderStatus).toHaveBeenCalledTimes(1);
});

it("shows step times, courier, destination and photo from the order-status response", async () => {
  mockOrderStatus.mockReset();
  mockOrderStatus.mockResolvedValue(order("shipped", {
    fulfilment: "ship",
    courierName: "Amazon Shipping Surface 1kg",
    deliveryCity: "Ghaziabad",
    deliveryPincode: "201001",
    statusTimes: { paid: "2026-11-01T17:03:00+00:00" },
    items: [{ name: "Silk Saree", size: "FREE", color: "Red", qty: 2, status: "ordered", imageUrl: "https://img.test/a.webp" }],
  }));
  renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByText("1 Nov, 10:33 pm")).toBeInTheDocument();
  expect(screen.getByText("Delivery by Amazon Shipping Surface")).toBeInTheDocument();
  expect(screen.getByText("Delivering to Ghaziabad, 201001")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Silk Saree" })).toHaveAttribute("src", "https://img.test/a.webp");
});

it("shows a manual delivery's carrier and tracking number", async () => {
  mockOrderStatus.mockReset();
  mockOrderStatus.mockResolvedValue(order("shipped", {
    fulfilment: "ship",
    courier: "self",
    courierName: "India Post",
    trackingNumber: "EE123456789IN",
  }));
  renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByText("Delivery by India Post")).toBeInTheDocument();
  expect(screen.getByText("Tracking number: EE123456789IN")).toBeInTheDocument();
});

it("still renders an order from a handler that has no tracking fields yet", async () => {
  mockOrderStatus.mockReset();
  mockOrderStatus.mockResolvedValue(order("shipped"));
  renderAt("/order/WEB-000001?t=tok");
  expect(await screen.findByText("Payment received — order confirmed")).toBeInTheDocument();
  expect(screen.queryByText(/Delivery by|Delivering to/)).not.toBeInTheDocument();
  expect(screen.queryByRole("img", { name: "Silk Saree" })).not.toBeInTheDocument();
});
