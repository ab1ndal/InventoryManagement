import {
  buildCustomerSearchFilter,
  cleanSearchTerm,
  customerDraftFromSearch,
} from "../customerSearch";

describe("buildCustomerSearchFilter", () => {
  it("returns null for an empty search", () => {
    expect(buildCustomerSearchFilter("   ")).toBeNull();
    expect(buildCustomerSearchFilter(undefined)).toBeNull();
  });

  it("matches a single word on phone, first name and last name", () => {
    expect(buildCustomerSearchFilter("anita")).toBe(
      "phone.ilike.%anita%,first_name.ilike.%anita%,last_name.ilike.%anita%",
    );
  });

  it("matches 'first last' as first name AND last name", () => {
    const f = buildCustomerSearchFilter("Anita Sharma");
    expect(f).toContain("and(first_name.ilike.%Anita%,last_name.ilike.%Sharma%)");
  });

  it("uses first and last word when there are middle words", () => {
    expect(buildCustomerSearchFilter("Anita Devi Sharma")).toContain(
      "and(first_name.ilike.%Anita%,last_name.ilike.%Sharma%)",
    );
  });

  it("removes characters that would break the filter", () => {
    expect(cleanSearchTerm('a,b(c)%d\\e"f')).toBe("abcdef");
    expect(buildCustomerSearchFilter("Ann, (Lee)")).toBe(
      "phone.ilike.%Ann Lee%,first_name.ilike.%Ann Lee%,last_name.ilike.%Ann Lee%,and(first_name.ilike.%Ann%,last_name.ilike.%Lee%)",
    );
  });

  it("finds a customer by the text the box shows for them", () => {
    expect(buildCustomerSearchFilter("Asha Rao | +919810000001")).toBe("phone.ilike.%919810000001%");
    expect(buildCustomerSearchFilter("Asha Rao | No Phone")).toBe(buildCustomerSearchFilter("Asha Rao"));
    // Cut short while editing: the name is still enough.
    expect(buildCustomerSearchFilter("Asha Rao | ")).toBe(buildCustomerSearchFilter("Asha Rao"));
  });

  it.each(["98100 00001", "98100-00001", "09810000001"])("finds the phone written as %s", (typed) => {
    expect(buildCustomerSearchFilter(typed)).toContain("phone.ilike.%9810000001%");
  });

  it("finds the phone written with its country code", () => {
    expect(buildCustomerSearchFilter("+91 98100 00001")).toContain("phone.ilike.%919810000001%");
  });

  it("keeps leading zeros of a part of a number", () => {
    expect(buildCustomerSearchFilter("0001")).toContain("phone.ilike.%0001%");
  });

  it("returns null when only unsafe characters were typed", () => {
    expect(buildCustomerSearchFilter(",()")).toBeNull();
  });
});

describe("customerDraftFromSearch", () => {
  it("is empty for an empty search", () => {
    expect(customerDraftFromSearch("  ")).toEqual({});
  });

  it("puts a typed number in the phone", () => {
    expect(customerDraftFromSearch(" 98100 00001 ")).toEqual({ phone: "+919810000001" });
    expect(customerDraftFromSearch("+91 98100-00001")).toEqual({ phone: "+919810000001" });
  });

  it("reads the text the box shows for a customer as a name and a phone", () => {
    expect(customerDraftFromSearch("Asha Rao | +919810000001")).toEqual({
      first_name: "Asha",
      last_name: "Rao",
      phone: "+919810000001",
    });
    expect(customerDraftFromSearch("Asha | No Phone")).toEqual({ first_name: "Asha", last_name: "" });
  });

  it("splits a name into first name and the rest", () => {
    expect(customerDraftFromSearch("Anita")).toEqual({ first_name: "Anita", last_name: "" });
    expect(customerDraftFromSearch("Anita Devi Sharma")).toEqual({
      first_name: "Anita",
      last_name: "Devi Sharma",
    });
  });
});
