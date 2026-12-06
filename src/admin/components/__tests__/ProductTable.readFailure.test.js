import { render, screen, waitFor } from "@testing-library/react";
import ProductTable from "../ProductTable";

// Plain values, not jest.fn: CRA resetMocks wipes jest.fn implementations between tests.
let mockFail = null; // "secondIdPage" | "variantPage"
const ID_COUNT = 1500; // more than one 1000-row page

const mockChain = (table) => {
  let ids = null;
  let from = 0;
  let to = 0;
  const chain = {
    select: () => chain,
    order: () => chain,
    range: (f, t) => {
      from = f;
      to = t;
      return chain;
    },
    in: (_column, values) => {
      ids = values;
      return chain;
    },
    eq: () => chain,
    ilike: () => chain,
    or: () => chain,
    then: (resolve) => {
      const failed = { data: null, error: new Error(`${table} read failed`) };
      if (table === "products_admin" && !ids) {
        if (mockFail === "secondIdPage" && from > 0) return resolve(failed);
        const rows = [];
        for (let i = from; i <= Math.min(to, ID_COUNT - 1); i += 1)
          rows.push({ productid: `BC25${String(i).padStart(4, "0")}` });
        return resolve({ data: rows, count: ID_COUNT, error: null });
      }
      if (table === "products_admin")
        return resolve({ data: ids.map((productid) => ({ productid })), error: null });
      if (table === "productsizecolors" && ids && mockFail === "variantPage") return resolve(failed);
      return resolve({ data: [], count: 0, error: null });
    },
  };
  return chain;
};

jest.mock("../../../lib/supabaseClient", () => ({
  supabase: { from: (t) => mockChain(t), rpc: async () => ({ data: null, error: null }) },
}));
jest.mock("../../../lib/activityLog", () => ({ logActivity: () => {} }));
jest.mock("../../../components/hooks/use-toast", () => ({ useToast: () => ({ toast: () => {} }) }));
jest.mock("../ProductRow", () => (props) => <tr><td>{props.product.productid}</td></tr>);

const filters = {
  productid: "", category: "", fabric: "", description: "", size: "", color: "",
  purchaseMin: "", purchaseMax: "", retailMin: "", retailMax: "",
  discountPriceMin: "", discountPriceMax: "", stockMin: "", stockMax: "",
};

const renderTable = () =>
  render(
    <table><tbody><tr><td>
      <ProductTable categories={[]} filters={filters} setFilters={() => {}} debouncedFilters={filters} refreshFlag={false} />
    </td></tr></tbody></table>
  );

let errorSpy;
beforeEach(() => {
  mockFail = null;
  errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errorSpy.mockRestore());

const loggedWith = (prefix) =>
  errorSpy.mock.calls.some((args) => String(args[0]).startsWith(prefix));

test("sanity: with no failure the first page of products shows", async () => {
  renderTable();
  expect(await screen.findByText("BC250000")).toBeInTheDocument();
});

test("a failed later id page logs and shows no products instead of the first page only", async () => {
  mockFail = "secondIdPage";
  renderTable();
  await waitFor(() => expect(loggedWith("[ProductTable] product read failed:")).toBe(true));
  // Give any page read a chance to render before checking nothing partial appeared.
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByText("BC250000")).not.toBeInTheDocument();
});

test("a failed variant read for the page logs and shows no products rather than products with no stock", async () => {
  mockFail = "variantPage";
  renderTable();
  await waitFor(() => expect(loggedWith("[ProductTable] page read failed:")).toBe(true));
  expect(screen.queryByText("BC250000")).not.toBeInTheDocument();
});
