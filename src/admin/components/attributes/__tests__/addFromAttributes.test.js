import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import FabricsManager from "../FabricsManager";
import ColorsManager from "../ColorsManager";
import SizesManager from "../SizesManager";

let mockTables;

jest.mock("../../../../lib/supabaseClient", () => ({
  supabase: {
    from: (table) => ({
      // Return only the selected columns, so a column the dialog needs but the
      // screen forgot to load shows up as a failure.
      select: (cols) => ({
        order: () =>
          Promise.resolve({
            data: mockTables[table].map((row) =>
              Object.fromEntries(cols.split(", ").map((c) => [c, row[c]]))
            ),
            error: null,
          }),
      }),
      insert: (row) => {
        mockTables[table].push({ families: [], ...row });
        return Promise.resolve({ error: null });
      },
    }),
  },
}));

beforeEach(() => {
  mockTables = {
    fabrics: [{ code: "Tussar", families: ["Silk"], sort_order: 212 }],
    colors: [{ code: "Firozi", families: ["Blue"] }],
    color_families: [{ family: "Blue", hex: "#0000ff", sort_order: 10 }],
    sizes: [
      { code: "38", label: "38 (Waist)", size_type: "waist", numeric_in: 38, sort_order: 40 },
    ],
  };
});

test("a fabric typed into search can be added, after the last one, and is then listed", async () => {
  render(<FabricsManager />);
  fireEvent.change(await screen.findByPlaceholderText("Search fabrics…"), {
    target: { value: "Mysore Crepe" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add fabric" }));

  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByPlaceholderText("e.g. Organza Silk")).toHaveValue("Mysore Crepe");
  fireEvent.click(dialog.getByRole("button", { name: "Silk" }));
  fireEvent.click(dialog.getByRole("button", { name: "Add Fabric" }));

  expect(await screen.findByRole("cell", { name: "Mysore Crepe" })).toBeInTheDocument();
  expect(mockTables.fabrics[1]).toEqual({
    code: "Mysore Crepe",
    families: ["Silk"],
    sort_order: 213,
  });
});

test("a color can be added and is then listed, even with only unassigned shown", async () => {
  render(<ColorsManager />);
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Add color" }));

  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByPlaceholderText("e.g. Firozi"), { target: { value: "Zinc" } });
  fireEvent.click(dialog.getByRole("button", { name: "Add Color" }));

  expect(await screen.findByRole("cell", { name: "Zinc" })).toBeInTheDocument();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
});

test("a size can be added and is then listed", async () => {
  render(<SizesManager />);
  fireEvent.click(await screen.findByRole("button", { name: "Add size" }));

  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByPlaceholderText("e.g. 8XL|56"), { target: { value: "46" } });
  fireEvent.click(dialog.getByText("Select type"));
  fireEvent.click(dialog.getByText("Waist — pants (e.g. 38)"));
  fireEvent.click(dialog.getByRole("button", { name: "Add Size" }));

  expect(await screen.findByRole("cell", { name: "46" })).toBeInTheDocument();
  await waitFor(() => expect(mockTables.sizes[1].sort_order).toBe(42));
});
