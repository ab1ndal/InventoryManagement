import { join } from "path";
import sharp from "sharp";

export const TILE_PHOTO = 600;
export const LABEL_BAND = 130;
export const GUTTER = 20;
export const MAX_TILES = 12;

const COLUMNS = 2;
const JPEG_QUALITY = 85;
const WHITE = { r: 255, g: 255, b: 255 };
const LINE1_COLOUR = "#000000";
const LINE2_COLOUR = "#666666";
const LABEL_PAD = 8;
export const LABEL_WIDTH = TILE_PHOTO - 2 * LABEL_PAD;
const LINE2_TOP = 78; // below line 1 plus its descenders, inside the band

// Fonts ship with the repo and are passed by path so rendering never depends on system fonts
// (Vercel's runtime has none). The function bundle must include this folder. On macOS pango
// ignores `fontfile` unless PANGOCAIRO_BACKEND=fc is set in the shell; Linux always uses fontconfig.
const FONT_DIR = join(process.cwd(), "src/orderPhoto/fonts");
const FONT_BOLD = { file: join(FONT_DIR, "Lato-Bold.ttf"), family: "Lato Bold" };
const FONT_REGULAR = { file: join(FONT_DIR, "Lato-Regular.ttf"), family: "Lato" };

// A wide line is shrunk to fit, never below `minPx`: staff must be able to read the product id,
// colour, size and quantity on a phone. Below the floor the line is clipped at the tile edge.
const LINES = {
  line1: { font: FONT_BOLD, px: 46, minPx: 26, colour: LINE1_COLOUR },
  line2: { font: FONT_REGULAR, px: 30, minPx: 20, colour: LINE2_COLOUR },
};

// Control characters can break pango markup or render as boxes; item names come from user-entered data.
const stripControl = (s) => s.replace(/[\u0000-\u001f\u007f]/g, "");
const escapeMarkup = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function renderText(markup, font, px) {
  const png = await sharp({
    text: { text: markup, font: `${font.family} ${px}`, fontfile: font.file, rgba: true, wrap: "none" },
  })
    .png()
    .toBuffer();
  const { width, height } = await sharp(png).metadata();
  return { png, width, height };
}

// One line of label text, never wider than LABEL_WIDTH: shrunk to fit, clipped only below the floor size.
// Returns null for empty text (sharp cannot render it).
export async function renderLabelLine(text, line) {
  const { font, px: fullPx, minPx, colour } = LINES[line];
  const clean = stripControl(String(text ?? ""));
  if (clean === "") return null;
  const markup = `<span foreground="${colour}">${escapeMarkup(clean)}</span>`;
  let px = fullPx;
  let r = await renderText(markup, font, px);
  // Glyph widths do not scale exactly with size (hinting), so step down until it fits.
  while (r.width > LABEL_WIDTH && px > minPx) {
    px = Math.max(minPx, Math.min(px - 1, Math.floor((px * LABEL_WIDTH) / r.width)));
    r = await renderText(markup, font, px);
  }
  if (r.width <= LABEL_WIDTH) return { input: r.png, width: r.width, px, clipped: false };
  const input = await sharp(r.png)
    .extract({ left: 0, top: 0, width: LABEL_WIDTH, height: r.height })
    .png()
    .toBuffer();
  return { input, width: LABEL_WIDTH, px, clipped: true };
}

async function photoSquare(image) {
  const blank = { create: { width: TILE_PHOTO, height: TILE_PHOTO, channels: 3, background: WHITE } };
  if (!image) return sharp(blank).png().toBuffer();
  try {
    return await sharp(image)
      .rotate()
      .resize(TILE_PHOTO, TILE_PHOTO, { fit: "contain", background: WHITE })
      .flatten({ background: WHITE })
      .png()
      .toBuffer();
  } catch {
    // A missing or corrupt photo must not stop the alert; the label still identifies the item.
    return sharp(blank).png().toBuffer();
  }
}

async function tileLayers({ image, line1, line2 }, left, top) {
  const [photo, l1, l2] = await Promise.all([
    photoSquare(image),
    renderLabelLine(line1, "line1"),
    renderLabelLine(line2, "line2"),
  ]);
  const labelTop = top + TILE_PHOTO;
  return [
    { input: photo, left, top },
    l1 && { input: l1.input, left: left + LABEL_PAD, top: labelTop + LABEL_PAD },
    l2 && { input: l2.input, left: left + LABEL_PAD, top: labelTop + LINE2_TOP },
  ].filter(Boolean);
}

// Labelled grid of the ordered items as one JPEG, so staff get a single image per order.
export async function composeOrderPhoto(tiles) {
  if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > MAX_TILES) {
    throw new Error(`composeOrderPhoto: tiles must contain 1-${MAX_TILES} items`);
  }
  const used = tiles;
  const columns = used.length === 1 ? 1 : COLUMNS;
  const rows = Math.ceil(used.length / columns);
  const cellHeight = TILE_PHOTO + LABEL_BAND;
  const width = columns * TILE_PHOTO + (columns + 1) * GUTTER;
  const height = rows * cellHeight + (rows + 1) * GUTTER;

  const layers = (
    await Promise.all(
      used.map((tile, i) =>
        tileLayers(
          tile,
          GUTTER + (i % columns) * (TILE_PHOTO + GUTTER),
          GUTTER + Math.floor(i / columns) * (cellHeight + GUTTER)
        )
      )
    )
  ).flat();

  return sharp({ create: { width, height, channels: 3, background: WHITE } })
    .composite(layers)
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
}
