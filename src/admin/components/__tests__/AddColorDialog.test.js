import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import AddColorDialog from "../AddColorDialog";

const mockDb = { inserts: [] };
jest.mock("../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => ({
      insert: (row) => {
        mockDb.inserts.push({ table, row });
        return Promise.resolve({ error: null });
      },
    }),
  },
}));
jest.mock("../../../components/hooks/use-toast", () => ({ useToast: () => ({ toast: () => {} }) }));

beforeEach(() => {
  mockDb.inserts = [];
});

function open(initialCode) {
  const onAdded = jest.fn();
  const onClose = jest.fn();
  render(
    <AddColorDialog
      open
      initialCode={initialCode}
      existingColors={[{ code: "Mehendi Green" }, { code: "Red" }]}
      onClose={onClose}
      onAdded={onAdded}
    />
  );
  return { onAdded, onClose };
}

test("a near-copy asks 'Did you mean?' and one tap uses the listed colour", () => {
  const { onAdded, onClose } = open("Mehandi Green");
  expect(screen.getByText(/Did you mean/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Mehendi Green" }));
  expect(onAdded).toHaveBeenCalledWith("Mehendi Green");
  expect(onClose).toHaveBeenCalled();
  expect(mockDb.inserts).toEqual([]);
});

test("Enter does not add a near-copy, but 'No, add as new' does", async () => {
  const { onAdded } = open("Mehandi Green");
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
  expect(mockDb.inserts).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "No, add as new" }));
  await waitFor(() => expect(onAdded).toHaveBeenCalledWith("Mehandi Green"));
  expect(mockDb.inserts).toEqual([{ table: "colors", row: { code: "Mehandi Green" } }]);
});

test("a colour unlike any other is added without a question", async () => {
  const { onAdded } = open("Copper");
  expect(screen.queryByText(/Did you mean/)).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
  await waitFor(() => expect(onAdded).toHaveBeenCalledWith("Copper"));
});

test("an exact repeat selects the listed colour", () => {
  const { onAdded } = open("mehendi green");
  expect(screen.queryByText(/Did you mean/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add Color" }));
  expect(onAdded).toHaveBeenCalledWith("Mehendi Green");
  expect(mockDb.inserts).toEqual([]);
});
