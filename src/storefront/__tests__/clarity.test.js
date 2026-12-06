import { loadClarity, initClarity, stopClarity, resetClarityForTests } from "../lib/clarity";
import { trackPageView, pauseAnalytics } from "../lib/analytics";

const clarityScript = () => document.querySelector('script[src^="https://www.clarity.ms/tag/"]');

beforeEach(() => {
  jest.useFakeTimers();
  resetClarityForTests();
  delete window.clarity;
  document.querySelectorAll('script[src^="https://www.clarity.ms/"]').forEach((s) => s.remove());
  window.history.pushState({}, "", "/");
});

afterEach(() => {
  jest.useRealTimers();
});

describe("Clarity loader", () => {
  it("loads the tag on a storefront page once the page is idle", () => {
    expect(loadClarity("abc123", "/shop")).toBe(true);
    expect(clarityScript()).toBeNull();
    jest.runAllTimers();
    expect(clarityScript().src).toBe("https://www.clarity.ms/tag/abc123");
    expect(clarityScript().async).toBe(true);
    expect(typeof window.clarity).toBe("function");
  });

  it("never loads on admin pages", () => {
    expect(loadClarity("abc123", "/admin")).toBe(false);
    expect(loadClarity("abc123", "/admin/inventory")).toBe(false);
    jest.runAllTimers();
    expect(clarityScript()).toBeNull();
  });

  it("is not loaded when the project id is empty", () => {
    expect(loadClarity("", "/shop")).toBe(false);
    expect(loadClarity(undefined, "/shop")).toBe(false);
    jest.runAllTimers();
    expect(clarityScript()).toBeNull();
  });

  it("does nothing in the app when REACT_APP_CLARITY_ID is unset", () => {
    initClarity("/shop");
    trackPageView("/shop");
    jest.runAllTimers();
    expect(clarityScript()).toBeNull();
  });

  it("never starts once stopped, even if the idle callback was already queued", () => {
    loadClarity("abc123", "/shop");
    stopClarity();
    jest.runAllTimers();
    expect(clarityScript()).toBeNull();
    expect(loadClarity("abc123", "/shop")).toBe(false);
  });

  it("waits while a sign-in link's tokens are still in the address", () => {
    window.history.pushState({}, "", "/account#access_token=secret&refresh_token=x");
    loadClarity("abc123", "/account");
    jest.runAllTimers();
    expect(clarityScript()).toBeNull();
    window.history.pushState({}, "", "/shop");
    expect(loadClarity("abc123", "/shop")).toBe(true);
    jest.runAllTimers();
    expect(clarityScript()).not.toBeNull();
  });

  it("tells a running Clarity to stop when analytics pauses for a private address", () => {
    loadClarity("abc123", "/shop");
    jest.runAllTimers();
    pauseAnalytics();
    expect(window.clarity.q.map((args) => args[0])).toEqual(["stop"]);
  });
});
