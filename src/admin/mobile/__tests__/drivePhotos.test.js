import { forgetDrivePhotos, loadDrivePhotos, prefetchDrivePhotos, rememberDrivePhotos, seenDrivePhotos } from "../drivePhotos";
import { listDrivePhotos } from "../uploadClient";

jest.mock("../uploadClient");

const answer = (photos) => ({ photos, truncated: false });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  forgetDrivePhotos();
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

test("a lookup under way is joined, and its answer is kept for the tab", async () => {
  const d = deferred();
  listDrivePhotos.mockReturnValue(d.promise);
  prefetchDrivePhotos(["BC26380"]);
  const joined = loadDrivePhotos("BC26380");
  d.resolve(answer([{ fileId: "p1" }]));
  expect(await joined).toEqual([{ fileId: "p1" }]);
  expect(listDrivePhotos).toHaveBeenCalledTimes(1);
  expect(seenDrivePhotos("BC26380")).toEqual([{ fileId: "p1" }]);
});

test("fresh starts a new lookup, and the older answer does not overwrite it", async () => {
  const old = deferred();
  const fresh = deferred();
  listDrivePhotos.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
  const first = loadDrivePhotos("BC26380");
  const second = loadDrivePhotos("BC26380", { fresh: true });
  fresh.resolve(answer([{ fileId: "new" }]));
  await second;
  old.resolve(answer([{ fileId: "old" }]));
  await first;
  expect(listDrivePhotos).toHaveBeenCalledTimes(2);
  expect(seenDrivePhotos("BC26380")).toEqual([{ fileId: "new" }]);
});

test("a failed lookup is not kept, so the next one asks Drive again", async () => {
  listDrivePhotos.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(answer([]));
  prefetchDrivePhotos(["BC26380"]);
  await waitForCalls(1);
  await new Promise((r) => setTimeout(r, 0));
  expect(console.warn).toHaveBeenCalledWith("[mobile] photo prefetch failed", { productId: "BC26380", message: "down" });
  expect(await loadDrivePhotos("BC26380")).toEqual([]);
  expect(listDrivePhotos).toHaveBeenCalledTimes(2);
});

test("prefetch skips codes already loaded or loading", () => {
  listDrivePhotos.mockReturnValue(new Promise(() => {}));
  rememberDrivePhotos("BC26379", []);
  prefetchDrivePhotos(["BC26379", "BC26380"]);
  prefetchDrivePhotos(["BC26380"]);
  expect(listDrivePhotos).toHaveBeenCalledTimes(1);
  expect(listDrivePhotos).toHaveBeenCalledWith("BC26380");
});

async function waitForCalls(n) {
  while (listDrivePhotos.mock.calls.length < n) await new Promise((r) => setTimeout(r, 0));
}
