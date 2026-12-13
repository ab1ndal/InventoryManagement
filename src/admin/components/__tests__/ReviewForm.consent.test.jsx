import { render, screen, fireEvent } from "@testing-library/react";
import ReviewForm from "../ReviewForm";

// Plain functions: CRA resetMocks wipes jest.fn implementations between tests.
let mockWrites = [];

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => ({
      insert: (row) => { mockWrites.push({ table, row }); return Promise.resolve({ error: null }); },
      update: (row) => { mockWrites.push({ table, row }); return { eq: () => Promise.resolve({ error: null }) }; },
    }),
    storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
  },
}));

jest.mock("sonner", () => ({ toast: { error: () => {}, success: () => {}, warning: () => {} } }));

beforeEach(() => {
  mockWrites = [];
});

test("publishing a customer review without consent shows why and writes nothing", async () => {
  const { container } = render(<ReviewForm review={null} onSuccess={() => {}} onCancel={() => {}} />);
  fireEvent.change(screen.getByPlaceholderText("e.g. Meera K."), { target: { value: "Anjali T." } });
  fireEvent.change(container.querySelector("textarea"), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: "Publish" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(/has not agreed to show this review/);
  expect(screen.getByLabelText("Customer agreed to show this on our website")).not.toBeChecked();
  expect(mockWrites).toEqual([]);
});
