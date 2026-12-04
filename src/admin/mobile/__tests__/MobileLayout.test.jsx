import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MobileLayout from "../MobileLayout";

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
  expect(screen.getByRole("heading", { name: "Add new item" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  expect(document.head.querySelector('link[rel="manifest"]').getAttribute("href")).toBe("/manifest-mobile.json");
  expect(document.head.querySelector('meta[name="apple-mobile-web-app-capable"]').content).toBe("yes");
  expect(document.head.querySelector('meta[name="apple-mobile-web-app-title"]').content).toBe("BC Add Item");

  unmount();
  expect(document.head.querySelector('link[rel="manifest"]').getAttribute("href")).toBe("/manifest.json");
  expect(document.head.querySelector('meta[name="apple-mobile-web-app-capable"]')).toBeNull();
});
