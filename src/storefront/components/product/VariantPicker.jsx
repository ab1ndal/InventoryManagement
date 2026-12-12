import React, { useState, useMemo, useEffect } from "react";
import { formatSize, withStandardLetterSizes } from "../../lib/sizes";
import { trackEvent } from "../../lib/analytics";

// Shared look for size and colour options: square-cornered boxes, charcoal
// when selected, struck through when it can't be had with the current choice.
// `tappable` keeps a struck-through option clickable: it is in stock in
// another size or colour, and picking it swaps the other choice out.
function optionClass(selected, available, tappable = available) {
  return `min-w-[3rem] h-10 px-3.5 text-xs border font-sans tracking-wide transition-colors duration-150 ${
    selected
      ? "border-storefront-charcoal bg-storefront-charcoal text-storefront-cream"
      : available
      ? "border-storefront-border bg-white text-storefront-charcoal hover:border-storefront-charcoal cursor-pointer"
      : `border-storefront-border text-storefront-muted line-through opacity-40 ${
          tappable ? "cursor-pointer" : "cursor-not-allowed"
        }`
  }`;
}

const HIGHLIGHT_CLASS = "ring-2 ring-storefront-gold ring-offset-4 transition-shadow";

// Distinct values in first-seen order (variants arrive sorted by size, colour).
function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

// `sizeAction` renders beside the Size label (the PDP puts its size-guide
// trigger there, next to the options it explains). `onSizeChange` and
// `onColourChange` tell the page what is picked (it can't see this state);
// `highlight` ("size" | "colour") rings the row the shopper still has to fill.
// `itemId` (product code) tags the size_select / sold_out_size_tap events.
//
// Size and colour can be picked in either order. An option with no in-stock
// variant at all is disabled. One that is in stock only with a different
// size/colour than the one picked is struck through but still tappable:
// picking it clears the other choice, so the shopper is never stuck on a pair
// with no way to reach the rest, and an out-of-stock pair is never selected.
export default function VariantPicker({
  variants,
  onVariantSelect,
  onSizeChange,
  onColourChange,
  highlight = null,
  sizeAction = null,
  itemId,
}) {
  const [selectedSize, setSelectedSize] = useState(null);
  const [selectedColor, setSelectedColor] = useState(null);

  const inStock = useMemo(() => variants.filter((v) => v.stock > 0), [variants]);
  const colourNames = useMemo(() => unique(variants.map((v) => v.color)), [variants]);
  const hasColours = colourNames.length > 0;

  const sizes = useMemo(
    // Standard sizes the product lacks have no variant and show as out of stock.
    () =>
      withStandardLetterSizes(unique(variants.map((v) => v.size))).map((size) => ({
        size,
        inStock: inStock.some((v) => v.size === size),
        available: inStock.some(
          (v) => v.size === size && (selectedColor === null || v.color === selectedColor)
        ),
      })),
    [variants, inStock, selectedColor]
  );

  const colors = useMemo(
    () =>
      colourNames.map((color) => ({
        color,
        inStock: inStock.some((v) => v.color === color),
        available: inStock.some(
          (v) => v.color === color && (selectedSize === null || v.size === selectedSize)
        ),
      })),
    [colourNames, inStock, selectedSize]
  );

  function select(size, color) {
    setSelectedSize(size);
    setSelectedColor(color);
    onSizeChange?.(size);
    onColourChange?.(color);
    const complete = size !== null && (color !== null || !hasColours);
    const match = complete
      ? inStock.find((v) => v.size === size && (!hasColours || v.color === color))
      : null;
    onVariantSelect(match ?? null);
  }

  function handleSizeClick({ size, inStock: anyStock, available }) {
    if (!anyStock) return;
    // in_stock: false when this size is out in the picked colour, so the tap swaps the colour out.
    trackEvent("size_select", { item_id: itemId, size: formatSize(size), in_stock: available });
    let color = available ? selectedColor : null;
    // With a single in-stock colour in this size there is nothing to choose:
    // select it so Add to Cart is ready instead of waiting on a click with one option.
    if (color === null) {
      const colours = unique(inStock.filter((v) => v.size === size).map((v) => v.color));
      if (colours.length === 1) color = colours[0];
    }
    select(size, color);
  }

  // No size is auto-picked after a colour: a size chosen for the shopper is a
  // likely return, so they always tap it themselves.
  function handleColorClick({ color, inStock: anyStock, available }) {
    if (!anyStock) return;
    select(available ? selectedSize : null, color);
  }

  // Many pieces come in one size only (e.g. UNSTITCHED, FREE-SIZE) or one
  // colour only; pre-select what has a single in-stock option.
  useEffect(() => {
    const onlySizes = unique(inStock.map((v) => v.size));
    const onlyColours = unique(inStock.map((v) => v.color));
    const size = onlySizes.length === 1 ? onlySizes[0] : null;
    const color = onlyColours.length === 1 ? onlyColours[0] : null;
    if (size !== null || color !== null) select(size, color);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inStock]);

  function unavailableLabel(option, other) {
    if (!option.inStock) return `${option.label}, out of stock`;
    if (!option.available) return `${option.label}, unavailable in ${other}`;
    return undefined;
  }

  return (
    <div className="space-y-5">
      {/* Sizes */}
      <div className={highlight === "size" ? HIGHLIGHT_CLASS : undefined}>
        <div className="flex items-center justify-between gap-4 mb-2.5">
          <p className="text-[10px] font-medium tracking-[0.15em] uppercase text-storefront-charcoal font-sans">
            Size
            {selectedSize && (
              <span className="font-normal text-storefront-muted ml-2 normal-case tracking-normal">
                — {formatSize(selectedSize)}
              </span>
            )}
          </p>
          {sizeAction}
        </div>
        <div className="flex flex-wrap gap-2">
          {sizes.map((option) => {
            const label = formatSize(option.size);
            const selected = selectedSize === option.size;
            return (
              <button
                key={option.size}
                onClick={() => handleSizeClick(option)}
                // A disabled button gets no click, but browsers still deliver pointer events to it.
                onPointerUp={option.inStock ? undefined : () => trackEvent("sold_out_size_tap", { item_id: itemId, size: label })}
                disabled={!option.inStock}
                aria-pressed={selected}
                aria-label={unavailableLabel({ ...option, label }, selectedColor)}
                title={option.inStock ? (option.available ? undefined : `Not in ${selectedColor}`) : "Out of stock"}
                className={optionClass(selected, option.available, option.inStock)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Colours */}
      {hasColours && (
        <div className={highlight === "colour" ? HIGHLIGHT_CLASS : undefined}>
          <p className="text-[10px] font-medium tracking-[0.15em] uppercase text-storefront-charcoal mb-2.5 font-sans">
            Colour
            {selectedColor && (
              <span className="font-normal text-storefront-muted ml-2 normal-case tracking-normal">
                — {selectedColor}
              </span>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {colors.map((option) => {
              const selected = selectedColor === option.color;
              const sizeLabel = selectedSize && formatSize(selectedSize);
              return (
                <button
                  key={option.color}
                  onClick={() => handleColorClick(option)}
                  disabled={!option.inStock}
                  aria-pressed={selected}
                  aria-label={unavailableLabel({ ...option, label: option.color }, sizeLabel)}
                  title={option.inStock ? (option.available ? undefined : `Not in ${sizeLabel}`) : "Out of stock"}
                  className={optionClass(selected, option.available, option.inStock)}
                >
                  {option.color}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
