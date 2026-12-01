import { join } from "path";
import sharp from "sharp";

export const TILE_PHOTO = 600;
export const LABEL_BAND = 130;
export const GUTTER = 20;
export const MAX_TILES = 12;

const COLUMNS = 2;
const JPEG_QUALITY = 85;
const WHITE = { r: 255, g: 255, b: 255 };
const LINE1_PX = 46;
const LINE2_PX = 30;
const LINE1_COLOUR = "#000000";
const LINE2_COLOUR = "#666666";
const LABEL_PAD = 8;
const LINE2_TOP = 78; // below line 1 plus its descenders, inside the band

// Fonts ship with the repo and are passed by path so rendering never depends on system fonts
// (Vercel's runtime has none). The function bundle must include this folder. On macOS pango
// ignores `fontfile` unless PANGOCAIRO_BACKEND=fc is set in the shell; Linux always uses fontconfig.
const FONT_DIR = join(process.cwd(), "src/orderPhoto/fonts");
const FONT_BOLD = { file: join(FONT_DIR, "Lato-Bold.ttf"), family: "Lato Bold" };
const FONT_REGULAR = { file: join(FONT_DIR, "Lato-Regular.ttf"), family: "Lato" };

// Control characters can break pango markup or render as boxes; item names come from user-entered data.
const stripControl = (s) => s.replace(/[\u0000-\u001f\u007f]/g, "");
const escapeMarkup = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// One line of text, never wider than the tile: long text is clipped, not wrapped.
async function textLine(text, font, px, colour) {
  const clean = stripControl(String(text ?? ""));
  if (clean === "") return null; // sharp cannot render empty text
  const png = await sharp({
    text: {
      text: `<span foreground="${colour}">${escapeMarkup(clean)}</span>`,
      font: `${font.family} ${px}`,
      fontfile: font.file,
      rgba: true,
      wrap: "none",
    },
  })
    .png()
    .toBuffer();
  const { width, height } = await sharp(png).metadata();
  return sharp(png)
    .extract({ left: 0, top: 0, width: Math.min(width, TILE_PHOTO - 2 * LABEL_PAD), height })
    .png()
    .toBuffer();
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
    textLine(line1, FONT_BOLD, LINE1_PX, LINE1_COLOUR),
    textLine(line2, FONT_REGULAR, LINE2_PX, LINE2_COLOUR),
  ]);
  const labelTop = top + TILE_PHOTO;
  return [
    { input: photo, left, top },
    l1 && { input: l1, left: left + LABEL_PAD, top: labelTop + LABEL_PAD },
    l2 && { input: l2, left: left + LABEL_PAD, top: labelTop + LINE2_TOP },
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
