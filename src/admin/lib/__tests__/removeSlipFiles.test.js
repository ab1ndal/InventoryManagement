import { removeSlipFiles } from "../billSlipPhotos";

const clientWith = (remove) => ({ storage: { from: () => ({ remove }) } });

test("a deleted bill's photo files are removed, and nothing is asked for when it had none", async () => {
  const remove = jest.fn(async () => ({ error: null }));
  await removeSlipFiles(clientWith(remove), []);
  expect(remove).not.toHaveBeenCalled();
  await removeSlipFiles(clientWith(remove), [{ path: "5/a.jpg" }, { path: "5/b.jpg" }]);
  expect(remove).toHaveBeenCalledWith(["5/a.jpg", "5/b.jpg"]);
});

test("files that could not be removed do not fail the delete, which is already done", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  await removeSlipFiles(clientWith(async () => ({ error: { message: "offline" } })), [{ path: "5/a.jpg" }]);
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
});
