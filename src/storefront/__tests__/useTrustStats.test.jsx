import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { supabase } from "lib/supabaseClient";
import { TRUST_FALLBACK, mergeTrustStats, resetTrustStatsCache, useTrustStats } from "../hooks/useTrustStats";

jest.mock("lib/supabaseClient", () => ({ supabase: { rpc: jest.fn() } }));

function Probe() {
  const s = useTrustStats();
  return <p>{`${s.orders}/${s.customers}/${s.designs}/${s.since_year}`}</p>;
}

beforeEach(() => {
  resetTrustStatsCache();
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

describe("useTrustStats", () => {
  it("shows the fallback first, then the RPC counts, with one call per page load", async () => {
    supabase.rpc.mockResolvedValue({ data: { orders: 550, customers: 460, designs: 900, since_year: 2017 }, error: null });
    render(<><Probe /><Probe /></>);
    expect(screen.getAllByText("500/450/850/2017")).toHaveLength(2);
    await waitFor(() => expect(screen.getAllByText("550/460/900/2017")).toHaveLength(2));
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith("get_trust_stats");
  });

  it("keeps the fallback when the RPC fails, and says why", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "function not found" } });
    render(<Probe />);
    await waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(screen.getByText("500/450/850/2017")).toBeInTheDocument();
  });

  it("never shows 0 or a missing count", () => {
    expect(mergeTrustStats({ orders: 0, customers: null, designs: 300 })).toEqual({ ...TRUST_FALLBACK, designs: 300 });
    expect(mergeTrustStats(null)).toEqual(TRUST_FALLBACK);
  });
});
