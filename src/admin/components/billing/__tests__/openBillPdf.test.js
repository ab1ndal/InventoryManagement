import { toast } from "sonner";
import { openBillPdf } from "../billPdf";

let mockSigned;
jest.mock("../../../../lib/supabaseClient", () => ({
  supabase: { storage: { from: () => ({ createSignedUrl: () => mockSigned() }) } },
}));
jest.mock("sonner", () => ({ toast: jest.fn() }));

const URL_ = "https://files.example/bill.pdf";
const realOpen = window.open;
afterEach(() => { window.open = realOpen; });

test("the tab is opened before the link is fetched, so Safari does not block it", async () => {
  const win = { close: jest.fn() };
  window.open = jest.fn(() => win);
  let answer;
  mockSigned = () => new Promise((r) => { answer = r; });
  const done = openBillPdf("a.pdf");
  expect(window.open).toHaveBeenCalledTimes(1);
  answer({ data: { signedUrl: URL_ } });
  await done;
  expect(win.location).toBe(URL_);
});

test("a blocked tab leaves a button to open the PDF instead of nothing", async () => {
  window.open = jest.fn(() => null);
  mockSigned = async () => ({ data: { signedUrl: URL_ } });
  await openBillPdf("a.pdf");
  toast.mock.calls.at(-1)[1].action.onClick();
  expect(window.open).toHaveBeenLastCalledWith(URL_, "_blank");
});

test("a failed link closes the empty tab and reports the error", async () => {
  const win = { close: jest.fn() };
  window.open = jest.fn(() => win);
  mockSigned = async () => ({ data: null, error: new Error("not found") });
  await expect(openBillPdf("a.pdf")).rejects.toThrow("not found");
  expect(win.close).toHaveBeenCalled();
});
