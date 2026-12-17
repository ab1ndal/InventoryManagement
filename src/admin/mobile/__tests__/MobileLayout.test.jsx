import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MobileLayout from "../MobileLayout";
import { supabase } from "lib/supabaseClient";

jest.mock("lib/supabaseClient", () => ({ supabase: { auth: { signOut: jest.fn() } } }));

beforeEach(() => {
  document.head.innerHTML = '<link rel="manifest" href="/manifest.json" />';
});

test("swaps in the phone manifest and home-screen tags, and puts them back on leave", () => {
  const { unmount } = render(
    <MemoryRouter initialEntries={["/admin/m/add"]}>
      <Routes>
        <Route path="/admin/m" element={<MobileLayout />}>
          <Route path="add" element={<p>add screen</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole("heading", { name: "Add product" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  expect(document.head.querySelector('link[rel="manifest"]').getAttribute("href")).toBe("/manifest-mobile.json");
  expect(document.head.querySelector('meta[name="apple-mobile-web-app-capable"]').content).toBe("yes");
  expect(document.head.querySelector('meta[name="apple-mobile-web-app-title"]').content).toBe("BC Add Item");

  unmount();
  expect(document.head.querySelector('link[rel="manifest"]').getAttribute("href")).toBe("/manifest.json");
  expect(document.head.querySelector('meta[name="apple-mobile-web-app-capable"]')).toBeNull();
});

test("home shows the logo and signs out of this phone only", async () => {
  supabase.auth.signOut.mockResolvedValue({ error: null });
  const { container } = render(
    <MemoryRouter initialEntries={["/admin/m"]}>
      <Routes>
        <Route path="/admin/m" element={<MobileLayout />}>
          <Route index element={<p>home</p>} />
        </Route>
        <Route path="/admin/login" element={<p>login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(container.querySelector('img[src="/logo-bindals-creation.webp"]')).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(await screen.findByText("login page")).toBeInTheDocument();
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
});

test("task screens have Back, not Sign out", () => {
  render(
    <MemoryRouter initialEntries={["/admin/m/search"]}>
      <Routes>
        <Route path="/admin/m" element={<MobileLayout />}>
          <Route path="search" element={<p>search</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
});
