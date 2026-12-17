import { uploadPhoto } from "../uploadClient";
import { supabase } from "lib/supabaseClient";

jest.mock("lib/supabaseClient", () => ({ supabase: { functions: { invoke: jest.fn() } } }));

const body = { productId: "BC26001", color: null, fileName: "a.jpg", contentType: "image/jpeg", dataBase64: "eA==" };
const httpError = (status, payload) => ({
  data: null,
  error: { message: "Edge Function returned a non-2xx status code", context: { status, json: async () => payload } },
});

beforeEach(() => {
  jest.spyOn(console, "error").mockImplementation(() => {});
});

test("posts the photo to inventory-photos and returns the result", async () => {
  supabase.functions.invoke.mockResolvedValue({ data: { fileId: "f", folderUrl: "u", producturlKept: false }, error: null });
  await expect(uploadPhoto(body)).resolves.toEqual({ fileId: "f", folderUrl: "u", producturlKept: false });
  expect(supabase.functions.invoke).toHaveBeenCalledWith("inventory-photos", { body });
});

test.each([
  ["drive_not_configured", 503, "Photo upload isn't set up yet — ask Abhinav"],
  ["not_found", 404, "This BC code is not in the system"],
  ["drive_error", 502, "Google Drive had a problem saving this photo. Try again."],
  ["bad_request", 400, "This photo was not accepted: file too large"],
])("turns %s into a plain message", async (code, status, message) => {
  supabase.functions.invoke.mockResolvedValue(httpError(status, { error: "file too large", code }));
  await expect(uploadPhoto(body)).rejects.toMatchObject({ message, code, status });
});

test("a network failure says to check the internet", async () => {
  supabase.functions.invoke.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });
  await expect(uploadPhoto(body)).rejects.toMatchObject({ code: "network", message: expect.stringMatching(/internet/) });
});

test("moves and trashes a Drive photo through inventory-photos", async () => {
  const { movePhoto, trashPhoto } = jest.requireActual("../uploadClient");
  supabase.functions.invoke.mockResolvedValueOnce({ data: { fileId: "f", color: "Coffee" }, error: null });
  await expect(movePhoto({ productId: "BC26380", fileId: "f", color: "coffee" })).resolves.toEqual({ fileId: "f", color: "Coffee" });
  expect(supabase.functions.invoke).toHaveBeenLastCalledWith("inventory-photos", {
    body: { action: "move", productId: "BC26380", fileId: "f", color: "coffee" },
  });
  supabase.functions.invoke.mockResolvedValueOnce(httpError(502, { error: "403", code: "drive_error" }));
  await expect(trashPhoto({ productId: "BC26380", fileId: "f" })).rejects.toMatchObject({ code: "drive_error" });
});
