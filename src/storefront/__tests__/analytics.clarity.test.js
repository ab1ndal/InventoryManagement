import { trackEvent } from "../lib/analytics";
import { loadClarity, stopClarity, resetClarityForTests } from "../lib/clarity";

// Loads the Clarity stub the way the idle callback would, then swaps in a
// spy so each call trackEvent makes can be read back.
async function loadedClarity() {
  loadClarity("test-id", "/shop");
  await new Promise((resolve) => setTimeout(resolve, 5));
  const spy = jest.fn();
  window.clarity = spy;
  return spy;
}

afterEach(() => {
  resetClarityForTests();
  delete window.clarity;
  document.head.querySelectorAll('script[src*="clarity.ms"]').forEach((s) => s.remove());
});

describe("trackEvent → Clarity bridge", () => {
  it("does nothing and does not throw when Clarity is absent", () => {
    expect(() => trackEvent("add_to_cart_failed", { reason: "sold_out" })).not.toThrow();
    expect(window.clarity).toBeUndefined();
  });

  it("does not call a clarity function that exists before the tag has loaded", () => {
    window.clarity = jest.fn();
    trackEvent("view_item", { items: [] });
    expect(window.clarity).not.toHaveBeenCalled();
  });

  it("sends the event name only, never its params", async () => {
    const clarity = await loadedClarity();
    trackEvent("size_select", { item_id: "BC25001", size: "M", in_stock: true });
    expect(clarity.mock.calls).toEqual([["event", "size_select"]]);
  });

  it("sets a milestone tag for funnel steps", async () => {
    const clarity = await loadedClarity();
    trackEvent("view_item", {});
    trackEvent("begin_checkout", {});
    trackEvent("purchase", {});
    expect(clarity).toHaveBeenCalledWith("set", "reached_pdp", "true");
    expect(clarity).toHaveBeenCalledWith("set", "reached_checkout", "true");
    expect(clarity).toHaveBeenCalledWith("set", "purchased", "true");
  });

  it("sets blocked_reason from the event and its code", async () => {
    const clarity = await loadedClarity();
    trackEvent("add_to_cart_failed", { item_id: "BC25001", reason: "held_by_other" });
    expect(clarity).toHaveBeenCalledWith("set", "tapped_add_to_cart", "true");
    expect(clarity).toHaveBeenCalledWith("set", "blocked_reason", "add_to_cart_failed:held_by_other");
    trackEvent("create_order_error", { error_code: "payment_in_progress" });
    expect(clarity).toHaveBeenLastCalledWith("set", "blocked_reason", "create_order_error:payment_in_progress");
  });

  it("keeps anything that is not a short code out of the tag", async () => {
    const clarity = await loadedClarity();
    trackEvent("create_order_error", { error_code: "Priya 9810000000" });
    expect(clarity).toHaveBeenLastCalledWith("set", "blocked_reason", "create_order_error");
  });

  it("stops calling Clarity once it is stopped", async () => {
    const clarity = await loadedClarity();
    stopClarity();
    clarity.mockClear();
    trackEvent("view_item", {});
    expect(clarity).not.toHaveBeenCalled();
  });
});
