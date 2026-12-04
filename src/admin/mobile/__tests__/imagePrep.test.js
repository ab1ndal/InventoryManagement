import { prepareImage } from "../imagePrep";

let drawn;

function mockCanvas(blob = new Blob(["small"], { type: "image/jpeg" })) {
  drawn = [];
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: () => {},
    drawImage: (...args) => drawn.push(args.slice(1)),
  });
  jest.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, type, quality) => {
    expect([type, quality]).toEqual(["image/jpeg", 0.85]);
    cb(blob);
  });
  jest.spyOn(console, "warn").mockImplementation(() => {});
}

afterEach(() => {
  jest.restoreAllMocks();
  delete global.createImageBitmap;
});

const bitmapOf = (width, height) => () => Promise.resolve({ width, height, close: () => {} });
const b64 = (s) => Buffer.from(s).toString("base64");

test("shrinks the longest side to 2048 and returns JPEG base64 without a data: prefix", async () => {
  mockCanvas();
  global.createImageBitmap = bitmapOf(3000, 4000);
  const out = await prepareImage(new File(["camera"], "IMG_1.png", { type: "image/png" }));
  expect(drawn).toEqual([[0, 0, 1536, 2048]]);
  expect(out).toEqual({ base64: b64("small"), contentType: "image/jpeg", fileName: "IMG_1.jpg" });
});

test("never enlarges a small photo", async () => {
  mockCanvas();
  global.createImageBitmap = bitmapOf(800, 600);
  await prepareImage(new File(["x"], "a.jpg", { type: "image/jpeg" }));
  expect(drawn).toEqual([[0, 0, 800, 600]]);
});

test("sends the original bytes and type when the browser cannot decode the photo", async () => {
  mockCanvas();
  global.createImageBitmap = () => Promise.reject(new Error("cannot decode"));
  const heic = new File(["heic bytes"], "IMG_2.HEIC", { type: "image/heic" });
  expect(await prepareImage(heic)).toEqual({ base64: b64("heic bytes"), contentType: "image/heic", fileName: "IMG_2.HEIC" });
});

test("guesses the type from the extension when the file has none", async () => {
  mockCanvas(null);
  global.createImageBitmap = bitmapOf(800, 600);
  const untyped = new File(["raw"], "IMG_3.heic", { type: "" });
  expect((await prepareImage(untyped)).contentType).toBe("image/heic");
});
