import { hasAdminAccess, signedInRole } from "../adminAccess";

function clientWith({ claimError = null, profile }) {
  const calls = [];
  return {
    calls,
    rpc: (name) => {
      calls.push(name);
      return Promise.resolve({ error: claimError });
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => {
            calls.push("profile");
            return Promise.resolve(profile);
          },
        }),
      }),
    }),
  };
}

describe("hasAdminAccess", () => {
  beforeEach(() => {
    sessionStorage.clear();
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("claims only once per tab for an admin already let in", async () => {
    const client = clientWith({ profile: { data: { role: "admin", is_active: true }, error: null } });
    await hasAdminAccess(client, "u1");
    await hasAdminAccess(client, "u1");
    expect(client.calls.filter((c) => c === "claim_admin_invite")).toHaveLength(1);
  });

  it("claims again for someone refused, even after an earlier claim in this tab", async () => {
    const admin = clientWith({ profile: { data: { role: "admin", is_active: true }, error: null } });
    await hasAdminAccess(admin, "u1");
    const refused = clientWith({ profile: { data: { role: "customer", is_active: true }, error: null } });
    await expect(hasAdminAccess(refused, "u1")).resolves.toBe(false);
    expect(refused.calls).toEqual(["profile", "claim_admin_invite", "profile"]);
  });

  it("tries the claim again next time when it failed", async () => {
    const client = clientWith({ claimError: { message: "down" }, profile: { data: { role: "admin", is_active: true }, error: null } });
    await hasAdminAccess(client, "u1");
    await hasAdminAccess(client, "u1");
    expect(client.calls.filter((c) => c === "claim_admin_invite")).toHaveLength(2);
  });
  afterEach(() => jest.restoreAllMocks());

  it("claims a pending invite before reading the role, so a first sign-in gets in", async () => {
    const client = clientWith({ profile: { data: { role: "admin", is_active: true }, error: null } });
    await expect(hasAdminAccess(client, "u1")).resolves.toBe(true);
    expect(client.calls).toEqual(["claim_admin_invite", "profile"]);
  });

  it("reads the role again after the claim, so an invited person's first sign-in gets in", async () => {
    let claimed = false;
    const client = {
      rpc: () =>
        new Promise((resolve) =>
          setTimeout(() => {
            claimed = true;
            resolve({ error: null });
          }, 5)
        ),
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () =>
              claimed
                ? { data: { role: "admin", is_active: true }, error: null }
                : { data: { role: "user", is_active: true }, error: null },
          }),
        }),
      }),
    };
    await expect(hasAdminAccess(client, "u1")).resolves.toBe(true);
    expect(claimed).toBe(true);
  });

  it("does not make an existing admin wait for the claim", async () => {
    const client = {
      rpc: () => new Promise(() => {}),
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { role: "admin", is_active: true }, error: null }),
          }),
        }),
      }),
    };
    await expect(hasAdminAccess(client, "u1")).resolves.toBe(true);
  });

  it("refuses a customer with no invite", async () => {
    const client = clientWith({ profile: { data: { role: "user", is_active: true }, error: null } });
    await expect(hasAdminAccess(client, "u1")).resolves.toBe(false);
  });

  it("still lets an existing admin in when the claim call fails", async () => {
    const client = clientWith({
      claimError: { message: "down" },
      profile: { data: { role: "admin", is_active: true }, error: null },
    });
    await expect(hasAdminAccess(client, "u1")).resolves.toBe(true);
  });

  it("refuses when the claim and the profile read both fail", async () => {
    const client = clientWith({
      claimError: { message: "down" },
      profile: { data: null, error: { message: "down" } },
    });
    await expect(hasAdminAccess(client, "u1")).resolves.toBe(false);
  });
});

describe("signedInRole", () => {
  const signedInAs = (id, client) => ({
    ...client,
    auth: { getSession: async () => ({ data: { session: id ? { user: { id } } : null } }) },
  });

  it("reuses the role the route guard just checked, without another request", async () => {
    const client = clientWith({ profile: { data: { role: "superadmin", is_active: true }, error: null } });
    await hasAdminAccess(client, "u9");
    const before = client.calls.length;
    expect(await signedInRole(signedInAs("u9", client))).toBe("superadmin");
    expect(client.calls).toHaveLength(before);
  });

  it("reads the role for a user the guard has not checked", async () => {
    const client = clientWith({ profile: { data: { role: "admin" }, error: null } });
    expect(await signedInRole(signedInAs("someone-else", client))).toBe("admin");
  });

  it("is null when nobody is signed in, and throws when the read fails", async () => {
    const failure = { message: "timeout" };
    const client = clientWith({ profile: { data: null, error: failure } });
    expect(await signedInRole(signedInAs(null, client))).toBeNull();
    await expect(signedInRole(signedInAs("u-unread", client))).rejects.toBe(failure);
  });
});
