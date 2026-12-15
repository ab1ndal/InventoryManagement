import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import HistoryPage from "../HistoryPage";

// Plain functions: CRA resetMocks wipes jest.fn implementations between tests.
let mockLogQueries = [];

const mockLogQuery = () => {
  const q = { eq: {}, summary: null };
  mockLogQueries.push(q);
  const chain = {
    select: () => chain,
    order: () => chain,
    range: () => chain,
    eq: (col, value) => {
      q.eq[col] = value;
      return chain;
    },
    gte: () => chain,
    lte: () => chain,
    ilike: (col, value) => {
      if (col === "summary") q.summary = value;
      return chain;
    },
    then: (resolve) => resolve({ data: [], error: null, count: 0 }),
  };
  return chain;
};

const mockProfilesQuery = () => {
  const chain = {
    select: () => chain,
    order: () => chain,
    then: (resolve) => resolve({ data: [{ id: "u1", email: "owner@example.com" }], error: null }),
  };
  return chain;
};

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: { from: (table) => (table === "activity_log" ? mockLogQuery() : mockProfilesQuery()) },
}));

beforeEach(() => {
  mockLogQueries = [];
});

test("typing in search fetches once, after the pause", async () => {
  jest.useFakeTimers();
  try {
    render(<HistoryPage />);
    await screen.findByText("No entries");
    const before = mockLogQueries.length;

    const box = screen.getByRole("textbox", { name: "Search summary" });
    for (const value of ["b", "bi", "bil", "bill"]) {
      fireEvent.change(box, { target: { value } });
      act(() => jest.advanceTimersByTime(100));
    }
    expect(mockLogQueries.length).toBe(before);

    act(() => jest.advanceTimersByTime(300));
    await waitFor(() => expect(mockLogQueries.length).toBe(before + 1));
    expect(mockLogQueries.at(-1).summary).toBe("%bill%");
  } finally {
    jest.useRealTimers();
  }
});

test("date boxes are labelled From and To", async () => {
  render(<HistoryPage />);
  await screen.findByText("No entries");
  expect(screen.getByLabelText("From")).toHaveAttribute("type", "date");
  expect(screen.getByLabelText("To")).toHaveAttribute("type", "date");
});

test("Clear filters puts every filter back and refetches unfiltered", async () => {
  render(<HistoryPage />);
  await screen.findByText("owner@example.com");
  const clearAll = screen.getByRole("button", { name: /clear filters/i });
  expect(clearAll).toBeDisabled();

  fireEvent.change(screen.getByRole("combobox", { name: "User" }), { target: { value: "u1" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Action" }), { target: { value: "delete" } });
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-01" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Search summary" }), { target: { value: "bill" } });
  await waitFor(() =>
    expect(mockLogQueries.at(-1)).toMatchObject({ eq: { actor_id: "u1", action: "delete" }, summary: "%bill%" })
  );
  expect(screen.getByText("4 filters on")).toBeInTheDocument();

  fireEvent.click(clearAll);
  await waitFor(() => expect(mockLogQueries.at(-1)).toEqual({ eq: {}, summary: null }));
  expect(screen.getByRole("combobox", { name: "User" })).toHaveValue("");
  expect(screen.getByRole("combobox", { name: "Action" })).toHaveValue("");
  expect(screen.getByLabelText("From")).toHaveValue("");
  expect(screen.getByRole("textbox", { name: "Search summary" })).toHaveValue("");
  expect(clearAll).toBeDisabled();
});
