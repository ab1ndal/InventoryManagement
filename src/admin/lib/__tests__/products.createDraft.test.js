import { createDraftProduct } from "../products";
import { fakeSupabase } from "../testing/fakeSupabase";

const now = new Date(2026, 11, 3);
const inserts = (client) => client.calls.filter((c) => c.table === "products" && c.op === "insert");
const duplicate = { data: null, error: { code: "23505", message: "duplicate key value" } };

describe("createDraftProduct", () => {
  it("takes the first code of the year when none exist", async () => {
    const client = fakeSupabase({ "rpc.get_max_product_suffix": { data: null, error: null } });
    await expect(createDraftProduct(client, { categoryid: "SA", now })).resolves.toBe("BC26001");
    expect(client.calls[0]).toMatchObject({ fn: "get_max_product_suffix", args: { p_prefix: "BC26" } });
    expect(inserts(client)[0].row).toEqual({
      productid: "BC26001",
      categoryid: "SA",
      purchaseprice: 0,
      retailprice: 0,
    });
  });

  it("rolls over from 999 to a four-digit suffix", async () => {
    const client = fakeSupabase({ "rpc.get_max_product_suffix": { data: 26999, error: null } });
    await expect(createDraftProduct(client, { categoryid: "SA", now })).resolves.toBe("BC261000");
  });

  it("logs an activity row for the new product", async () => {
    const client = fakeSupabase({
      "rpc.get_max_product_suffix": { data: 26041, error: null },
      session: { user: { id: "u1" } },
    });
    await createDraftProduct(client, { categoryid: "SA", now });
    const log = client.calls.find((c) => c.table === "activity_log");
    expect(log.row).toMatchObject({
      actor_id: "u1",
      action: "create",
      entity_type: "product",
      entity_id: "BC26042",
      summary: "Created product BC26042 from phone (photos only)",
    });
  });

  it("tries the next code when the desktop took the same one", async () => {
    let n = 0;
    const client = fakeSupabase({
      // The RPC can still report the old max on the retry; the code must still move on.
      "rpc.get_max_product_suffix": { data: 26041, error: null },
      "products.insert": () => (n++ === 0 ? duplicate : { data: null, error: null }),
    });
    await expect(createDraftProduct(client, { categoryid: "SA", now })).resolves.toBe("BC26043");
    expect(inserts(client).map((c) => c.row.productid)).toEqual(["BC26042", "BC26043"]);
  });

  it("gives up after five taken codes", async () => {
    const client = fakeSupabase({
      "rpc.get_max_product_suffix": { data: 26041, error: null },
      "products.insert": duplicate,
    });
    await expect(createDraftProduct(client, { categoryid: "SA", now })).rejects.toThrow(/after 5 tries/);
    expect(inserts(client)).toHaveLength(5);
    expect(client.calls.some((c) => c.table === "activity_log")).toBe(false);
  });

  it("throws other insert errors without retrying", async () => {
    const client = fakeSupabase({
      "rpc.get_max_product_suffix": { data: 26041, error: null },
      "products.insert": { data: null, error: { code: "42501", message: "permission denied" } },
    });
    await expect(createDraftProduct(client, { categoryid: "SA", now })).rejects.toMatchObject({ code: "42501" });
    expect(inserts(client)).toHaveLength(1);
  });

  it("requires a category", async () => {
    await expect(createDraftProduct(fakeSupabase(), {})).rejects.toThrow(/Category is required/);
  });
});
