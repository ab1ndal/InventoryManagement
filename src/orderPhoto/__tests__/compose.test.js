/** @jest-environment node */
import sharp from 'sharp';
import { composeOrderPhoto, TILE_PHOTO, LABEL_BAND, GUTTER, MAX_TILES } from '../compose';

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

// SAMPLE_OUT=/path.jpg writes a sample image for checking the labels by eye.
const sampleOut = process.env.SAMPLE_OUT;
(sampleOut ? it : it.skip)('writes a sample image', async () => {
  const img = await solid(500, 700);
  const buf = await composeOrderPhoto([
    { image: img, line1: 'Cotton Kurta Set', line2: 'M | Indigo | Qty 2' },
    { image: null, line1: 'Silk Saree & Blouse', line2: 'Free | Maroon | Qty 1' },
    { image: img, line1: 'A very long product name that should be clipped at the tile edge', line2: 'XL | Teal | Qty 10' },
  ]);
  require('fs').writeFileSync(sampleOut, buf);
});
