import { listNewestProducts, getProductForPhotos } from "../mobileData";
import { fakeSupabase } from "../../lib/testing/fakeSupabase";

const now = new Date(2026, 11, 3);

test("newest codes sort by number, so BC261000 comes before BC26999", async () => {
  const client = fakeSupabase({
    "rpc.get_max_product_suffix": { data: 261001, error: null },
    "products_admin.select": {
      data: [
        { productid: "BC26999", categoryid: "SA", producturl: null },
        { productid: "BC261001", categoryid: "KU", producturl: "https://drive.google.com/drive/folders/x" },
        { productid: "BC261000", categoryid: "SA", producturl: null },
      ],
      error: null,
    },
    "categories.select": { data: [{ categoryid: "SA", name: "Saree" }, { categoryid: "KU", name: "Kurti" }], error: null },
  });
  const rows = await listNewestProducts(client, { now });
  expect(rows.map((r) => [r.productid, r.category_name])).toEqual([
    ["BC261001", "Kurti"],
    ["BC261000", "Saree"],
    ["BC26999", "Saree"],
  ]);
  const ids = client.calls.find((c) => c.table === "products_admin").filters[0][2];
  expect(ids).toHaveLength(30);
  expect(ids.slice(0, 3)).toEqual(["BC261001", "BC261000", "BC26999"]);
});

test("early in a year, last year's newest codes fill the list", async () => {
  const client = fakeSupabase({
    "rpc.get_max_product_suffix": (call) => ({ data: call.args.p_prefix === "BC26" ? 26002 : 25701, error: null }),
    "products_admin.select": { data: [], error: null },
  });
  await listNewestProducts(client, { now });
  const ids = client.calls.find((c) => c.table === "products_admin").filters[0][2];
  expect(ids.slice(0, 4)).toEqual(["BC26002", "BC26001", "BC25701", "BC25700"]);
  expect(ids).toHaveLength(30);
});

test("getProductForPhotos returns null for an unknown code", async () => {
  const client = fakeSupabase({ "products_admin.select": { data: null, error: null } });
  await expect(getProductForPhotos(client, "BC1")).resolves.toBeNull();
});
