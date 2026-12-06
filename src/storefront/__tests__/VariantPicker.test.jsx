import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import VariantPicker from "../components/product/VariantPicker";

const VARIANTS = [
  { variantid: "v1", size: "S", color: "Red", stock: 2 },
  { variantid: "v2", size: "S", color: "Blue", stock: 0 },
  { variantid: "v3", size: "M", color: "Red", stock: 1 },
  { variantid: "v4", size: "M", color: "Blue", stock: 3 },
  { variantid: "v5", size: "L", color: "Red", stock: 0 },
];

// L has only stock=0 — all colours unavailable, so size L is unavailable overall.

describe("VariantPicker — sizes", () => {
  it("renders all unique sizes", () => {
    render(<VariantPicker variants={VARIANTS} onVariantSelect={jest.fn()} />);
    expect(screen.getByRole("button", { name: "S" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "M" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "L, out of stock" })).toBeInTheDocument();
  });

  it("disables a size when all its colours have stock=0", () => {
    render(<VariantPicker variants={VARIANTS} onVariantSelect={jest.fn()} />);
    expect(screen.getByRole("button", { name: "L, out of stock" })).toBeDisabled();
  });

  it("does not disable a size that has at least one colour in stock", () => {
    render(<VariantPicker variants={VARIANTS} onVariantSelect={jest.fn()} />);
    expect(screen.getByRole("button", { name: "S" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "M" })).not.toBeDisabled();
  });
});

describe("VariantPicker — standard letter sizes", () => {
  const LETTER = [
    { variantid: "a", size: "L|40", color: "Red", stock: 1 },
    { variantid: "b", size: "XL|42", color: "Red", stock: 2 },
    { variantid: "c", size: "4XL|48", color: "Red", stock: 0 },
  ];

  function sizeButtons() {
    return screen
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent)
      .filter((name) => !name.startsWith("Red"));
  }

  it("always lists XS to 2XL plus extra sizes in order", () => {
    render(<VariantPicker variants={LETTER} onVariantSelect={jest.fn()} />);
    expect(sizeButtons()).toEqual([
      "XS (34), out of stock",
      "S (36), out of stock",
      "M (38), out of stock",
      "L (40)",
      "XL (42)",
      "2XL (44), out of stock",
      "4XL (48), out of stock",
    ]);
  });

  it("shows sizes the product lacks as out of stock and not selectable", () => {
    const onSelect = jest.fn();
    render(<VariantPicker variants={LETTER} onVariantSelect={onSelect} />);
    const xs = screen.getByRole("button", { name: "XS (34), out of stock" });
    expect(xs).toBeDisabled();
    // The single colour is pre-selected on mount; the tap adds nothing.
    onSelect.mockClear();
    fireEvent.click(xs);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText(/^Size$/)).toBeInTheDocument();
  });

  it("auto-selects only a truly available size, ignoring padded ones", () => {
    const onSelect = jest.fn();
    const one = [{ variantid: "z", size: "M|38", color: "Blue", stock: 1 }];
    render(<VariantPicker variants={one} onVariantSelect={onSelect} />);
    expect(onSelect).toHaveBeenLastCalledWith(one[0]);
    expect(screen.getAllByRole("button", { name: /out of stock/ })).toHaveLength(5);
  });

  it("leaves products without letter sizes unchanged", () => {
    const special = [
      { variantid: "f", size: "FREE-SIZE", color: "Red", stock: 1 },
      { variantid: "g", size: "UNSTITCHED", color: "Red", stock: 1 },
    ];
    render(<VariantPicker variants={special} onVariantSelect={jest.fn()} />);
    expect(sizeButtons()).toEqual(["Free Size", "Unstitched"]);
  });
});

describe("VariantPicker — colour row", () => {
  it("shows every colour before a size is selected", () => {
    render(<VariantPicker variants={VARIANTS} onVariantSelect={jest.fn()} />);
    expect(screen.getByText("Colour")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Red" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Blue" })).toBeEnabled();
  });

  it("strikes through a colour not in stock in the picked size, labelled unavailable", () => {
    render(<VariantPicker variants={VARIANTS} onVariantSelect={jest.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "S" }));
    expect(screen.getByRole("button", { name: "Blue, unavailable in S" })).toHaveClass("line-through");
    expect(screen.getByRole("button", { name: "Red" })).not.toHaveClass("line-through");
  });

  it("strikes through a size not in stock in the picked colour, labelled unavailable", () => {
    render(<VariantPicker variants={VARIANTS} onVariantSelect={jest.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    expect(screen.getByRole("button", { name: "S, unavailable in Blue" })).toHaveClass("line-through");
    expect(screen.getByRole("button", { name: "M" })).not.toHaveClass("line-through");
  });

  it("disables a colour with no stock in any size", () => {
    const onSelect = jest.fn();
    const withGone = [...VARIANTS, { variantid: "v6", size: "M", color: "Gold", stock: 0 }];
    render(<VariantPicker variants={withGone} onVariantSelect={onSelect} />);
    const gold = screen.getByRole("button", { name: "Gold, out of stock" });
    expect(gold).toBeDisabled();
    fireEvent.click(gold);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("hides the colour row when no variant has a colour", () => {
    const onSelect = jest.fn();
    const plain = [
      { variantid: "p1", size: "S", color: null, stock: 1 },
      { variantid: "p2", size: "M", color: null, stock: 1 },
    ];
    render(<VariantPicker variants={plain} onVariantSelect={onSelect} />);
    expect(screen.queryByText("Colour")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "M" }));
    expect(onSelect).toHaveBeenLastCalledWith(plain[1]);
  });
});

describe("VariantPicker — either order", () => {
  it("colour first, then size, selects the matching variant", () => {
    const onSelect = jest.fn();
    render(<VariantPicker variants={VARIANTS} onVariantSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    expect(onSelect).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "M" }));
    expect(onSelect).toHaveBeenLastCalledWith(VARIANTS[3]);
  });

  it("does not pick a size for the shopper when a colour has one size in stock", () => {
    const onSelect = jest.fn();
    const onSize = jest.fn();
    // Blue is in stock only in M.
    render(<VariantPicker variants={VARIANTS} onVariantSelect={onSelect} onSizeChange={onSize} />);
    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    expect(onSize).toHaveBeenLastCalledWith(null);
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("keeps the colour when the new size has it in stock", () => {
    const onSelect = jest.fn();
    render(<VariantPicker variants={VARIANTS} onVariantSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "S" }));
    fireEvent.click(screen.getByRole("button", { name: "Red" }));
    fireEvent.click(screen.getByRole("button", { name: "M" }));
    expect(onSelect).toHaveBeenLastCalledWith(VARIANTS[2]); // M / Red
  });

  it("tapping a struck-through colour swaps it in and clears the size, never selecting a sold-out pair", () => {
    const onSelect = jest.fn();
    const onSize = jest.fn();
    const onColour = jest.fn();
    // Pink only in L, Green only in M: without the swap the shopper would be stuck.
    const split = [
      { variantid: "a", size: "L", color: "Pink", stock: 1 },
      { variantid: "b", size: "M", color: "Green", stock: 1 },
    ];
    render(
      <VariantPicker
        variants={split}
        onVariantSelect={onSelect}
        onSizeChange={onSize}
        onColourChange={onColour}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "L" }));
    expect(onSelect).toHaveBeenLastCalledWith(split[0]); // only colour in L, auto-selected
    fireEvent.click(screen.getByRole("button", { name: "Green, unavailable in L" }));
    expect(onColour).toHaveBeenLastCalledWith("Green");
    expect(onSize).toHaveBeenLastCalledWith(null);
    expect(onSelect).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("button", { name: "L, unavailable in Green" })).toBeInTheDocument();
  });

  it("tapping a struck-through size swaps it in and clears the colour", () => {
    const onSelect = jest.fn();
    render(<VariantPicker variants={VARIANTS} onVariantSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    fireEvent.click(screen.getByRole("button", { name: "S, unavailable in Blue" }));
    // S has one colour in stock (Red), so it is chosen for the shopper as before.
    expect(onSelect).toHaveBeenLastCalledWith(VARIANTS[0]);
  });
});

describe("VariantPicker — onVariantSelect callback", () => {
  it("calls onVariantSelect(null) when a size with several colours is selected", () => {
    const onSelect = jest.fn();
    render(<VariantPicker variants={VARIANTS} onVariantSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "M" }));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("calls onVariantSelect with matching variant when colour selected after size", () => {
    const onSelect = jest.fn();
    render(<VariantPicker variants={VARIANTS} onVariantSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "S" }));
    fireEvent.click(screen.getByRole("button", { name: "Red" }));
    expect(onSelect).toHaveBeenLastCalledWith(VARIANTS[0]); // { variantid: "v1", size: "S", color: "Red", stock: 2 }
  });

});

describe("VariantPicker — single option auto-select", () => {
  it("selects the only available size and colour so Add to Cart is ready", () => {
    const onSelect = jest.fn();
    const only = [{ variantid: "u1", size: "UNSTITCHED", color: "Green", stock: 1 }];
    render(<VariantPicker variants={only} onVariantSelect={onSelect} />);
    expect(onSelect).toHaveBeenLastCalledWith(only[0]);
  });

  it("selects the only in-stock colour after a size is chosen", () => {
    const onSelect = jest.fn();
    render(<VariantPicker variants={VARIANTS} onVariantSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "S" }));
    expect(onSelect).toHaveBeenLastCalledWith(VARIANTS[0]);
  });

  it("pre-selects the only in-stock colour before any size is picked", () => {
    const onSelect = jest.fn();
    const onColour = jest.fn();
    const oneColour = [
      { variantid: "c1", size: "M", color: "Green", stock: 1 },
      { variantid: "c2", size: "L", color: "Green", stock: 1 },
      { variantid: "c3", size: "L", color: "Rust", stock: 0 },
    ];
    render(<VariantPicker variants={oneColour} onVariantSelect={onSelect} onColourChange={onColour} />);
    expect(onColour).toHaveBeenLastCalledWith("Green");
    expect(onSelect).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("button", { name: "Green" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "L" }));
    expect(onSelect).toHaveBeenLastCalledWith(oneColour[1]);
  });

  it("does not pre-select when several sizes are available", () => {
    const onSelect = jest.fn();
    render(<VariantPicker variants={VARIANTS} onVariantSelect={onSelect} />);
    expect(onSelect).not.toHaveBeenCalledWith(expect.objectContaining({ variantid: expect.any(String) }));
  });
});
