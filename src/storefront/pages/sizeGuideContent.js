// The store's own size labels (the `sizes` table). Adult letter sizes carry
// the body measurement they fit in inches, e.g. "XL|42": the bust on women's
// wear and the chest on men's (suits, shirts, jackets, sherwanis), the same
// numbers for both (docs/ATTRIBUTE-NORMALIZATION-PLAN.md). Kids' sizes go by
// age: "1" to "16" are years, "S|0"/"M|0"/"L|0" are baby sizes in months.
// Many pieces are free-size or unstitched, so customers are pointed to
// WhatsApp for a specific garment.

// Inches each adult letter size fits. Matches the codes in the `sizes` table.
export const SIZE_CHART = [
  { size: "2XS", fits: 32 },
  { size: "XS", fits: 34 },
  { size: "S", fits: 36 },
  { size: "M", fits: 38 },
  { size: "L", fits: 40 },
  { size: "XL", fits: 42 },
  { size: "2XL", fits: 44 },
  { size: "3XL", fits: 46 },
  { size: "4XL", fits: 48 },
  { size: "5XL", fits: 50 },
  { size: "6XL", fits: 52 },
];

// Age each kids' size fits, from the `sizes` table labels.
export const KIDS_SIZE_CHART = [
  { size: "S", fits: "0–3 months" },
  { size: "M", fits: "3–6 months" },
  { size: "L", fits: "6–12 months" },
  { size: "1 to 16", fits: "Age in years" },
];

// One guide per category group (see lib/sizeGuide.js), in tab order.
export const SIZE_GUIDES = {
  women: {
    label: "Women",
    column: "Fits bust (inches)",
    chart: SIZE_CHART,
    intro: [
      "Measure your bust over your undergarments, around the fullest part of the chest, keeping the tape snug but not tight.",
      "Pick the size whose number matches your bust in inches. Between two sizes, choose the larger one.",
      "Many of our pieces are free-size or unstitched. For a specific garment's fit or blouse stitching, message us on WhatsApp before you buy.",
    ],
  },
  men: {
    label: "Men",
    column: "Fits chest (inches)",
    chart: SIZE_CHART,
    intro: [
      "Measure your chest around the fullest part, just under the arms, keeping the tape level all the way round and snug but not tight.",
      "Pick the size whose number matches your chest in inches. Between two sizes, choose the larger one.",
      "Trousers sold in plain numbers (28, 30, 32 …) go by waist: measure around your waist where you wear your trousers or pajama.",
    ],
  },
  kids: {
    label: "Kids",
    column: "Fits age",
    chart: KIDS_SIZE_CHART,
    intro: [
      "Kids' sizes go by age: size 6 fits a child of about 6 years. Baby sizes S, M and L fit 0–3, 3–6 and 6–12 months.",
      "If your child is tall or broad for their age, choose one size up.",
    ],
  },
};
