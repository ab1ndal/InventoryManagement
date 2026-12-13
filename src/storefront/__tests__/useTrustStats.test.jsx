import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { supabase } from "lib/supabaseClient";
import { TRUST_FALLBACK, mergeTrustStats, resetTrustStatsCache, useTrustStats } from "../hooks/useTrustStats";

jest.mock("lib/supabaseClient", () => ({ supabase: { rpc: jest.fn() } }));

function Probe() {
  const s = useTrustStats();
  return <p data-ready={String(s.ready)}>{`${s.orders} ${s.orders_mode}/${s.customers} ${s.customers_mode}/${s.designs}/${s.since_year}`}</p>;
}

beforeEach(() => {
  resetTrustStatsCache();
  window.localStorage.clear();
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

describe("useTrustStats", () => {
  it("shows the fallback first, then the RPC counts, with one call per page load", async () => {
    supabase.rpc.mockResolvedValue({
      data: { orders: 650, orders_mode: "projected", customers: 460, customers_mode: "this_year", designs: 900, since_year: 2017 },
      error: null,
    });
    render(<><Probe /><Probe /></>);
    expect(screen.getAllByText("500 past_year/450 past_year/3500/2017")).toHaveLength(2);
    await waitFor(() => expect(screen.getAllByText("650 projected/460 this_year/900/2017")).toHaveLength(2));
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith("get_trust_stats");
  });

  it("keeps the fallback when the RPC fails, and says why", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "function not found" } });
    render(<Probe />);
    await waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(screen.getByText("500 past_year/450 past_year/3500/2017")).toBeInTheDocument();
  });

  it("first visit: not ready until the RPC answers, then remembers the live counts", async () => {
    supabase.rpc.mockResolvedValue({
      data: { orders: 800, orders_mode: "projected", customers: 460, customers_mode: "this_year", designs: 3500, since_year: 2017 },
      error: null,
    });
    render(<Probe />);
    expect(screen.getByText(/\//)).toHaveAttribute("data-ready", "false");
    await waitFor(() => expect(screen.getByText("800 projected/460 this_year/3500/2017")).toHaveAttribute("data-ready", "true"));
    expect(JSON.parse(window.localStorage.getItem("bc_trust_stats_v1")).stats.orders).toBe(800);
  });

  it("returning visit: shows the remembered counts at once, ready, with no fallback flash", () => {
    window.localStorage.setItem(
      "bc_trust_stats_v1",
      JSON.stringify({ at: Date.now(), stats: { orders: 800, orders_mode: "projected", customers: 460, customers_mode: "this_year", designs: 3500, since_year: 2017 } })
    );
    supabase.rpc.mockReturnValue(new Promise(() => {}));
    render(<Probe />);
    expect(screen.getByText("800 projected/460 this_year/3500/2017")).toHaveAttribute("data-ready", "true");
  });

  it("ignores remembered counts older than a week", () => {
    window.localStorage.setItem(
      "bc_trust_stats_v1",
      JSON.stringify({ at: Date.now() - 8 * 24 * 60 * 60 * 1000, stats: { orders: 800, orders_mode: "projected" } })
    );
    supabase.rpc.mockReturnValue(new Promise(() => {}));
    render(<Probe />);
    expect(screen.getByText(/\//)).toHaveAttribute("data-ready", "false");
  });

  it("never shows 0 or a missing count", () => {
    expect(mergeTrustStats({ orders: 0, customers: null, designs: 300 })).toEqual({ ...TRUST_FALLBACK, designs: 300 });
    expect(mergeTrustStats(null)).toEqual(TRUST_FALLBACK);
  });

  it("a fallback count keeps the fallback mode, not the RPC's", () => {
    expect(mergeTrustStats({ orders: 0, orders_mode: "projected", customers: 300, customers_mode: "last_year" })).toEqual({
      ...TRUST_FALLBACK,
      customers: 300,
      customers_mode: "last_year",
    });
  });

  it("reads an unknown or missing mode as the past year", () => {
    expect(mergeTrustStats({ orders: 600, orders_mode: "someday", customers: 470 })).toEqual({
      ...TRUST_FALLBACK,
      orders: 600,
      customers: 470,
    });
    expect(mergeTrustStats({ orders: 600, orders_mode: "this_year" }).orders_mode).toBe("past_year");
  });
});
