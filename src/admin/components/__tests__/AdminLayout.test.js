import { render, screen, act, within } from "@testing-library/react";
import { MemoryRouter, Link, Routes, Route } from "react-router-dom";
import AdminLayout from "../AdminLayout";

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1", email: "staff@example.com" } } } }),
      signOut: async () => ({}),
    },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { role: "admin" } }) }) }) }),
  },
}));
jest.mock("../onlineOrders/onlineOrdersApi", () => ({ countQueue: async () => 3 }));
jest.mock("../../lib/adminAccess", () => ({ lastCheckedRole: () => "admin" }));

const scrolled = [];

beforeEach(() => {
  scrolled.length = 0;
  // jsdom has no scrollIntoView; record which menu item it was called on.
  Element.prototype.scrollIntoView = function () {
    scrolled.push(this.textContent);
  };
});

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="*" element={<Link to="/admin/customers">go</Link>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

test("the active menu item is scrolled into view on load and when the page changes", async () => {
  renderAt("/admin/online-orders");
  await act(async () => {});
  expect(scrolled.at(-1)).toMatch(/^Online Orders/);

  await act(async () => {
    screen.getByText("go").click();
  });
  expect(scrolled.at(-1)).toBe("Customers");
});

test("the user's email is hidden below the xl breakpoint", async () => {
  renderAt("/admin/bills");
  const email = await screen.findByText("staff@example.com");
  expect(email).toHaveClass("hidden", "xl:inline");
  expect(email).not.toHaveClass("sm:inline");
});

describe("phone menu", () => {
  const openMenu = async () => {
    await act(async () => screen.getByRole("button", { name: /^Menu, / }).click());
    return screen.getByRole("dialog", { name: "Menu" });
  };

  test("names the open screen, lists every allowed screen and closes when one is picked", async () => {
    renderAt("/admin/bills");
    await screen.findAllByLabelText("3 need action");
    expect(screen.getByRole("button", { name: "Menu, Bills is open" })).toBeInTheDocument();

    const drawer = await openMenu();
    const names = within(drawer).getAllByRole("link").map((a) => a.textContent);
    expect(names).toEqual(expect.arrayContaining(["Inventory", "Bills", "Online Orders3", "Customers", "Reviews"]));
    // Superadmin screens stay out of an admin's menu.
    expect(names).not.toContain("Dashboard");

    await act(async () => within(drawer).getByRole("link", { name: "Customers" }).click());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Menu, Customers is open" })).toBeInTheDocument();
  });

  test("Logout is in the drawer", async () => {
    renderAt("/admin/bills");
    await screen.findAllByLabelText("3 need action");
    expect(within(await openMenu()).getByRole("button", { name: "Logout" })).toBeInTheDocument();
  });

  test("the phone rules are on only while an admin screen is open", async () => {
    const { unmount } = renderAt("/admin/bills");
    await screen.findAllByLabelText("3 need action");
    expect(document.documentElement).toHaveClass("admin-app");
    unmount();
    expect(document.documentElement).not.toHaveClass("admin-app");
  });
});

test("the phone menu closes when the phone is turned sideways", async () => {
  let turned;
  const phone = { matches: true, addEventListener: (_, fn) => { turned = fn; }, removeEventListener: () => {} };
  const realMatchMedia = window.matchMedia;
  window.matchMedia = () => phone;
  renderAt("/admin/bills");
  await screen.findAllByLabelText("3 need action");
  act(() => screen.getByRole("button", { name: /^Menu, / }).click());
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  phone.matches = false;
  act(() => turned());
  expect(screen.queryByRole("dialog")).toBeNull();
  window.matchMedia = realMatchMedia;
});
