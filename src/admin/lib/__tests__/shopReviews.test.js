import { validateReview, reviewRow } from "../shopReviews";

const base = {
  source: "customer",
  reviewer_name: "Kavya R.",
  body: "Lovely fabric and quick alteration.",
  review_date: "2026-12-01",
  rating: "",
  google_review_url: "",
  consent_confirmed: false,
};

describe("validateReview", () => {
  test("customer review without consent saves as a draft", () => {
    expect(validateReview(base)).toEqual({});
  });

  test("customer review without consent cannot be published", () => {
    const errors = validateReview(base, { publish: true });
    expect(errors.consent_confirmed).toMatch(/has not agreed/);
  });

  test("customer review with consent can be published", () => {
    expect(validateReview({ ...base, consent_confirmed: true }, { publish: true })).toEqual({});
  });

  test("google review publishes without consent", () => {
    expect(validateReview({ ...base, source: "google" }, { publish: true })).toEqual({});
  });

  test("name, text and date are required", () => {
    const errors = validateReview({ ...base, reviewer_name: " ", body: "", review_date: "" });
    expect(Object.keys(errors).sort()).toEqual(["body", "review_date", "reviewer_name"]);
  });

  test.each([[0], [6], [3.5], ["x"]])("rating %p is refused", (rating) => {
    expect(validateReview({ ...base, rating }).rating).toBeDefined();
  });

  test.each([[1], [5], ["4"], [null], [""]])("rating %p is accepted", (rating) => {
    expect(validateReview({ ...base, rating }).rating).toBeUndefined();
  });

  test("google review link must be https", () => {
    expect(validateReview({ ...base, google_review_url: "http://maps.google.com/x" }).google_review_url).toBeDefined();
    expect(validateReview({ ...base, google_review_url: "not a link" }).google_review_url).toBeDefined();
    expect(validateReview({ ...base, google_review_url: "https://maps.app.goo.gl/abc" })).toEqual({});
  });
});

describe("reviewRow", () => {
  test("blanks become null and the google link is dropped for customer reviews", () => {
    const row = reviewRow({ ...base, city: " ", rating: "5", google_review_url: "https://x.test", product_id: "" });
    expect(row).toMatchObject({ city: null, rating: 5, google_review_url: null, product_id: null });
  });
});
