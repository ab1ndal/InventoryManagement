import { render, screen, waitFor } from "@testing-library/react";
import ProductTable from "../ProductTable";

// Plain functions: CRA resetMocks wipes jest.fn implementations between tests.
let mockReads = [];

const mockChain = (table) => {
  let ids = null;
  const chain = {
    select: () => chain,
    order: () => chain,
    range: () => chain,
    in: (_column, values) => {
      ids = values;
      return chain;
    },
    eq: () => chain,
    ilike: () => chain,
    or: () => chain,
    then: (resolve) => {
      mockReads.push({ table, kind: ids ? "page" : "ids" });
      if (table === "products_admin") {
        const all = [{ productid: "BC25001" }, { productid: "BC25002" }];
        return resolve({ data: ids ? all.filter((p) => ids.includes(p.productid)) : all, count: 2, error: null });
      }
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

const table = (categories) => (
  <table><tbody><tr><td>
    <ProductTable categories={categories} filters={filters} setFilters={() => {}} debouncedFilters={filters} refreshFlag={false} />
  </td></tr></tbody></table>
);

beforeEach(() => {
  mockReads = [];
});

test("reads the product ids and the first page once, even when categories arrive later", async () => {
  const { rerender } = render(table([]));
  expect(await screen.findByText("BC25002")).toBeInTheDocument();
  rerender(table([{ categoryid: 1, name: "Sarees" }]));
  // Give any re-read a chance to start before counting.
  await new Promise((r) => setTimeout(r, 50));
  const productReads = mockReads.filter((r) => r.table === "products_admin");
  expect(productReads).toEqual([
    { table: "products_admin", kind: "ids" },
    { table: "products_admin", kind: "page" },
  ]);
  await waitFor(() =>
    expect(mockReads.filter((r) => r.table === "productsizecolors")).toHaveLength(1)
  );
});
