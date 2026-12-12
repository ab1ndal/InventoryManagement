import React from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { supabase } from "lib/supabaseClient";
import { HomeShopReviews, ProductShopReviews } from "../components/ShopReviews";
import { pickProductReviews, resetShopReviewsCache } from "../lib/shopReviews";

jest.mock("lib/supabaseClient", () => ({
  supabase: {
    from: jest.fn(),
    storage: { from: jest.fn() },
  },
}));

// Made-up sample reviews: not real customers.
const GOOGLE = {
  id: 3,
  source: "google",
  reviewer_name: "Meera K.",
  city: "Noida",
  rating: 5,
  body: "Lovely saree and patient staff.",
  occasion: "Wedding",
  review_date: "2026-11-20",
  photo_paths: [],
  product_id: null,
  google_review_url: "https://example.test/google-review/3",
};
const NO_RATING = {
  id: 2,
  source: "customer",
  reviewer_name: "Ritu A.",
  city: null,
  rating: null,
  body: "The lehenga fitted perfectly after the alteration. ".repeat(6).trim(),
  occasion: null,
  review_date: "2026-11-10",
  photo_paths: ["2/photo.jpg"],
  product_id: "BC25001",
  google_review_url: null,
};
const OLDER = { ...NO_RATING, id: 1, reviewer_name: "Anita S.", body: "Good shop.", product_id: null, photo_paths: [], review_date: "2026-10-01" };

function mockView(result) {
  const chain = {
    select: jest.fn(() => chain),
    order: jest.fn(() => chain),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  supabase.from.mockReturnValue(chain);
  return chain;
}

beforeEach(() => {
  resetShopReviewsCache();
  // CRA resetMocks clears implementations before each test, so set it here.
  supabase.storage.from.mockImplementation(() => ({
    getPublicUrl: (path) => ({ data: { publicUrl: `https://example.test/review-photos/${path}` } }),
  }));
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

describe("HomeShopReviews", () => {
  it("renders nothing when there are no published reviews", async () => {
    mockView({ data: [], error: null });
    const { container } = render(<HomeShopReviews />);
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith("shop_reviews_public"));
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing, without an error message, when the read fails", async () => {
    mockView({ data: null, error: { message: 'relation "shop_reviews_public" does not exist' } });
    const { container } = render(<HomeShopReviews />);
    await waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows reviews newest first with the Google label linking to the review", async () => {
    const chain = mockView({ data: [GOOGLE, NO_RATING, OLDER], error: null });
    render(<HomeShopReviews />);
    expect(await screen.findByRole("heading", { name: "What our customers say" })).toBeInTheDocument();
    expect(chain.order).toHaveBeenNthCalledWith(1, "review_date", { ascending: false });
    expect(chain.order).toHaveBeenNthCalledWith(2, "id", { ascending: false });

    const names = screen.getAllByRole("listitem").map((li) => li.querySelector("figcaption span").textContent);
    expect(names).toEqual(["Meera K.", "Ritu A.", "Anita S."]);

    const link = screen.getByRole("link", { name: /google review/i });
    expect(link).toHaveAttribute("href", GOOGLE.google_review_url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    // GOOGLE_REVIEWS_URL is still null, so there is no "see all" link.
    expect(screen.queryByText(/see all reviews on google/i)).not.toBeInTheDocument();
  });

  it("shows stars only on reviews with a rating, and never an average or count", async () => {
    mockView({ data: [GOOGLE, NO_RATING], error: null });
    const { container } = render(<HomeShopReviews />);
    await screen.findByText("Meera K.");
    expect(screen.getAllByRole("img", { name: /rated/i })).toHaveLength(1);
    expect(screen.getByRole("img", { name: "Rated 5 out of 5" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/average|\d(\.\d)? out of 5|\d+ reviews/i);
  });

  it("clamps long texts behind a Read more toggle and lazy-loads photos with a fixed size", async () => {
    mockView({ data: [NO_RATING], error: null });
    render(<HomeShopReviews />);
    const toggle = await screen.findByRole("button", { name: "Read more" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");

    const img = screen.getByRole("img", { name: /shared by ritu a\./i });
    expect(img).toHaveAttribute("src", "https://example.test/review-photos/2/photo.jpg");
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img).toHaveAttribute("width");
    expect(img).toHaveAttribute("height");
  });
});

describe("ProductShopReviews", () => {
  it("shows this piece's reviews under a product heading when it has any", async () => {
    mockView({ data: [GOOGLE, NO_RATING, OLDER], error: null });
    render(<ProductShopReviews productId="BC25001" />);
    expect(await screen.findByRole("heading", { name: "Reviews of this piece" })).toBeInTheDocument();
    expect(screen.getByText("Ritu A.")).toBeInTheDocument();
    expect(screen.queryByText("Meera K.")).not.toBeInTheDocument();
    expect(screen.queryByText(/not about this piece/i)).not.toBeInTheDocument();
  });

  it("falls back to the latest shop reviews, labelled as about the shop", async () => {
    mockView({ data: [GOOGLE, NO_RATING, OLDER], error: null });
    render(<ProductShopReviews productId="BC99999" />);
    expect(await screen.findByRole("heading", { name: "Shop reviews" })).toBeInTheDocument();
    expect(screen.getByText(/about our shop, not about this piece/i)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("renders nothing when there are no reviews at all", async () => {
    mockView({ data: [], error: null });
    const { container } = render(<ProductShopReviews productId="BC25001" />);
    await waitFor(() => expect(supabase.from).toHaveBeenCalled());
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
  });
});

describe("pickProductReviews", () => {
  it("caps the shop fallback at three, newest first as given", () => {
    const many = [1, 2, 3, 4, 5].map((id) => ({ id, product_id: null }));
    expect(pickProductReviews(many, "BC1")).toEqual({ kind: "shop", reviews: many.slice(0, 3) });
  });
});
