import { render, screen, fireEvent, act } from "@testing-library/react";
import MockupTable from "../MockupTable";

// Plain functions: CRA resetMocks wipes jest.fn implementations between tests.
let mockRowLoads = [];

const mockChain = () => {
  const filters = [];
  const chain = {
    select: () => chain,
    order: () => chain,
    range: () => chain,
    ilike: (col, v) => { filters.push([col, v]); return chain; },
    eq: (col, v) => { filters.push([col, v]); return chain; },
    then: (resolve) => {
      mockRowLoads.push(filters);
      return resolve({ data: [], error: null, count: 0 });
    },
  };
  return chain;
};

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: {
    from: () => mockChain(),
    rpc: () => ({ single: async () => ({ data: null, error: null }) }),
  },
}));
jest.mock("../../../lib/activityLog", () => ({ logActivity: () => {} }));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
});

beforeEach(() => {
  mockRowLoads = [];
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

const flush = async () => {
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
};

test("typing a product ID loads once after the pause, not per keystroke", async () => {
  render(<MockupTable canEdit />);
  await flush();
  expect(mockRowLoads).toHaveLength(1);

  const box = screen.getByLabelText("Product ID");
  for (const v of ["B", "BC", "BC2", "BC25"]) {
    fireEvent.change(box, { target: { value: v } });
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
  }
  expect(mockRowLoads).toHaveLength(1);

  await flush();
  expect(mockRowLoads).toHaveLength(2);
  expect(mockRowLoads[1]).toEqual([["productid", "%BC25%"]]);
});

test("Clear filters resets a changed filter and is disabled when nothing is filtered", async () => {
  render(<MockupTable canEdit />);
  await flush();
  const clear = screen.getByRole("button", { name: /clear filters/i });
  expect(clear).toBeDisabled();

  fireEvent.change(screen.getByLabelText("Video"), { target: { value: "true" } });
  expect(screen.getByText("1 filter on")).toBeInTheDocument();
  expect(clear).toBeEnabled();

  fireEvent.click(clear);
  expect(screen.getByLabelText("Video")).toHaveValue("");
  expect(clear).toBeDisabled();
});
