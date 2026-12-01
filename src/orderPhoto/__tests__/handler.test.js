/** @jest-environment node */
import sharp from 'sharp';
import { orderPhotoResponse } from '../handler';

jest.setTimeout(30000);

const SECRET = 'test-secret-value';
const GOOD_URL = 'https://abc.supabase.co/storage/v1/object/public/mockups/a/b.webp';
const tile = (over = {}) => ({ imageUrl: null, line1: 'Cotton Kurta', line2: 'M | Indigo | Qty 2', ...over });

const png = () =>
  sharp({ create: { width: 300, height: 400, channels: 3, background: '#cc3366' } })
    .png()
    .toBuffer();

const call = (over = {}) =>
  orderPhotoResponse({
    method: 'POST',
    headers: { 'x-order-photo-secret': SECRET },
    body: { tiles: [tile()] },
    secret: SECRET,
    fetchImage: jest.fn(),
    ...over,
  });

describe('orderPhotoResponse', () => {
  it('rejects a wrong secret', async () => {
    expect((await call({ headers: { 'x-order-photo-secret': 'nope' } })).status).toBe(401);
  });
  it('rejects a missing secret header', async () => {
    expect((await call({ headers: {} })).status).toBe(401);
  });
  it('rejects a different-length secret without throwing', async () => {
    expect((await call({ headers: { 'x-order-photo-secret': 'x' } })).status).toBe(401);
  });
  it('always rejects when the configured secret is empty', async () => {
    expect((await call({ secret: '', headers: { 'x-order-photo-secret': '' } })).status).toBe(401);
    expect((await call({ secret: undefined, headers: {} })).status).toBe(401);
  });
  it('rejects GET with 405', async () => {
    expect((await call({ method: 'GET' })).status).toBe(405);
  });
  it('rejects zero tiles and more than 12 tiles', async () => {
    expect((await call({ body: { tiles: [] } })).status).toBe(400);
    expect((await call({ body: { tiles: Array.from({ length: 13 }, () => tile()) } })).status).toBe(400);
    expect((await call({ body: {} })).status).toBe(400);
  });
  it.each([
    ['other host', 'https://evil.example/x.webp'],
    ['http scheme', 'http://abc.supabase.co/storage/v1/object/public/mockups/x.webp'],
    ['other bucket', 'https://abc.supabase.co/storage/v1/object/public/other-bucket/x'],
  ])('rejects imageUrl on %s and never fetches', async (_n, imageUrl) => {
    const fetchImage = jest.fn();
    const res = await call({ body: { tiles: [tile({ imageUrl })] }, fetchImage });
    expect(res.status).toBe(400);
    expect(fetchImage).not.toHaveBeenCalled();
  });
  it('rejects labels over 120 characters', async () => {
    expect((await call({ body: { tiles: [tile({ line1: 'a'.repeat(121) })] } })).status).toBe(400);
    expect((await call({ body: { tiles: [tile({ line2: 'a'.repeat(121) })] } })).status).toBe(400);
  });
  it('returns a JPEG for a valid request, fetching the photo', async () => {
    const fetchImage = jest.fn().mockResolvedValue(await png());
    const res = await call({ body: { tiles: [tile({ imageUrl: GOOD_URL })] }, fetchImage });
    expect(res.status).toBe(200);
    expect(res.contentType).toBe('image/jpeg');
    expect((await sharp(res.body).metadata()).format).toBe('jpeg');
    expect(fetchImage).toHaveBeenCalledWith(GOOD_URL);
  });
  it('falls back to a label-only tile and logs when a fetch fails', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImage = jest.fn().mockRejectedValue(new Error('timeout'));
    const res = await call({ body: { tiles: [tile({ imageUrl: GOOD_URL })] }, fetchImage });
    expect(res.status).toBe(200);
    expect(res.contentType).toBe('image/jpeg');
    const line = JSON.parse(spy.mock.calls[0][0]);
    expect(line).toMatchObject({ level: 'warn', event: 'order_photo_fetch_failed', url: GOOD_URL, reason: 'timeout' });
    expect(JSON.stringify(line)).not.toContain(SECRET);
    spy.mockRestore();
  });
});
