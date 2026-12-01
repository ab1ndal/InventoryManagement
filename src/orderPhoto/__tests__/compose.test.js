/** @jest-environment node */
import sharp from 'sharp';
import { composeOrderPhoto, renderLabelLine, TILE_PHOTO, LABEL_BAND, GUTTER, MAX_TILES, LABEL_WIDTH } from '../compose';

// On macOS pango ignores `fontfile` (the bundled Lato) unless the shell sets PANGOCAIRO_BACKEND=fc;
// jest gives tests a copy of process.env, so setting it here would not reach sharp. Run locally as
//   PANGOCAIRO_BACKEND=fc CI=true npx react-scripts test src/orderPhoto --watchAll=false
// so label widths match Linux/Vercel. Without it the fit tests still run, against a system font.

// The first text render initialises fontconfig, which can take several seconds on a cold machine.
jest.setTimeout(30000);

const noisy = (size = TILE_PHOTO) =>
  sharp({
    create: { width: size, height: size, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 60 } },
  })
    .png()
    .toBuffer();

const solid = (width, height) =>
  sharp({ create: { width, height, channels: 3, background: '#cc3366' } })
    .png()
    .toBuffer();

const tile = (image) => ({ image, line1: 'Cotton Kurta', line2: 'M | Indigo | Qty 2' });

describe('composeOrderPhoto', () => {
  it('two tiles give a JPEG with 2 columns', async () => {
    const buf = await composeOrderPhoto([tile(await solid(400, 800)), tile(await solid(800, 400))]);
    const meta = await sharp(buf).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(2 * TILE_PHOTO + 3 * GUTTER);
    expect(meta.height).toBe(TILE_PHOTO + LABEL_BAND + 2 * GUTTER);
  });

  it('one tile gives a single column', async () => {
    const meta = await sharp(await composeOrderPhoto([tile(await solid(600, 600))])).metadata();
    expect(meta.width).toBe(TILE_PHOTO + 2 * GUTTER);
    expect(meta.height).toBe(TILE_PHOTO + LABEL_BAND + 2 * GUTTER);
  });

  it('null image still renders', async () => {
    const meta = await sharp(await composeOrderPhoto([tile(null)])).metadata();
    expect(meta.width).toBe(TILE_PHOTO + 2 * GUTTER);
  });

  it('undecodable image still renders', async () => {
    const meta = await sharp(await composeOrderPhoto([tile(Buffer.from('not an image'))])).metadata();
    expect(meta.width).toBe(TILE_PHOTO + 2 * GUTTER);
  });

  it('five tiles give 3 rows', async () => {
    const img = await solid(300, 300);
    const meta = await sharp(await composeOrderPhoto(Array.from({ length: 5 }, () => tile(img)))).metadata();
    expect(meta.height).toBe(3 * (TILE_PHOTO + LABEL_BAND) + 4 * GUTTER);
  });

  it('throws for no tiles or more than MAX_TILES', async () => {
    await expect(composeOrderPhoto([])).rejects.toThrow('tiles must contain 1-12 items');
    await expect(composeOrderPhoto(Array.from({ length: MAX_TILES + 1 }, () => tile(null)))).rejects.toThrow(
      'tiles must contain 1-12 items'
    );
  });

  it('renders with empty line2', async () => {
    const meta = await sharp(await composeOrderPhoto([{ image: null, line1: 'Kurta', line2: '' }])).metadata();
    expect(meta.width).toBe(TILE_PHOTO + 2 * GUTTER);
  });

  it('renders text containing control characters', async () => {
    const meta = await sharp(
      await composeOrderPhoto([{ image: null, line1: 'a\u0007b\nc', line2: 'x\u007fy\u0000' }])
    ).metadata();
    expect(meta.width).toBe(TILE_PHOTO + 2 * GUTTER);
  });

  it('12 noisy tiles stay under 5 MB', async () => {
    const img = await noisy();
    const buf = await composeOrderPhoto(Array.from({ length: 12 }, () => tile(img)));
    expect(buf.length).toBeLessThan(5 * 1024 * 1024);
  });

  it('draws label text in the band', async () => {
    const buf = await composeOrderPhoto([tile(null)]);
    const { channels } = await sharp(buf)
      .extract({ left: GUTTER, top: GUTTER + TILE_PHOTO, width: TILE_PHOTO, height: LABEL_BAND })
      .stats();
    expect(channels[0].stdev).toBeGreaterThan(0);
  });
});

// WEB-000013 and a 12-item order: real label text that a fixed 46/30 px size clipped at the tile edge.
describe('label lines fit the tile', () => {
  it.each([
    ['line1', '1) BC26191  Cream  XL (42)  x1'],
    ['line1', '12) BC26191  Mustard Yellow  XXL (46)  x1'],
    ['line1', '12) BC26191  Mustard Yellow XXL|46 x1'],
    ['line2', 'Photo is Off White · Malai Silk 3 Piece Jodhpuri Suit'],
    ['line2', 'Malai Silk 3 Piece Jodhpuri Suit - photo is Off White, same design'],
  ])('%s %p renders no wider than the label area', async (line, text) => {
    const { input, width, clipped } = await renderLabelLine(text, line);
    expect(clipped).toBe(false);
    expect(width).toBeLessThanOrEqual(LABEL_WIDTH);
    expect((await sharp(input).metadata()).width).toBe(width);
  });

  it('short text keeps the full size', async () => {
    const short = await renderLabelLine('1) BC26191  x1', 'line1');
    const long = await renderLabelLine('1) BC26191  Cream  XL (42)  x1', 'line1');
    expect(short.px).toBe(46);
    expect(long.px).toBeLessThan(46);
    expect(long.px).toBeGreaterThanOrEqual(26);
  });

  it('text too wide even at the floor size is clipped to the label area', async () => {
    const { input, width, px, clipped } = await renderLabelLine('W'.repeat(80), 'line2');
    expect(px).toBe(20);
    expect(clipped).toBe(true);
    expect(width).toBe(LABEL_WIDTH);
    expect((await sharp(input).metadata()).width).toBe(LABEL_WIDTH);
  });

  it('empty text renders nothing', async () => {
    expect(await renderLabelLine('', 'line1')).toBeNull();
  });
});

// SAMPLE_OUT=/path.jpg writes a sample image for checking the labels by eye.
const sampleOut = process.env.SAMPLE_OUT;
(sampleOut ? it : it.skip)('writes a sample image', async () => {
  const img = await solid(500, 700);
  // WEB-000013 labels as shopAlert.ts builds them (second item's name is a stand-in).
  const buf = await composeOrderPhoto([
    { image: img, line1: '1) BC26191  Cream  XL (42)  x1', line2: 'Photo is Off White · Malai Silk 3 Piece Jodhpuri Suit' },
    { image: img, line1: '2) BC25379  Black  L (40)  x1', line2: 'Cotton Kurta Set' },
  ]);
  require('fs').writeFileSync(sampleOut, buf);
});
