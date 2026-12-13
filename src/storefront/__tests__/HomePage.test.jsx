import React from "react";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import HomePage from "../pages/HomePage";

// Stub the data-fetching sections so the test doesn't hit Supabase.
jest.mock("../hooks/useTrustStats", () => ({ useTrustStats: () => ({ orders: 500, customers: 450, designs: 850, since_year: 2017 }) }));
jest.mock("../components/home/CategoryBand", () => () => <div data-testid="category-band" />);
jest.mock("../components/home/HeroSlider", () => () => <div data-testid="hero" />);
jest.mock("../components/home/OfferBand", () => () => <div data-testid="offer-band" />);
jest.mock("../hooks/useHomeRails", () => () => ({ loading: true, curated: [], newArrivals: [], rails: [] }));
jest.mock("../components/home/ProductRail", () => (props) => (
  <div data-testid="rail" data-href={props.viewAllHref}>{props.title}</div>
));


function renderHome() {
  return render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>
  );
}

// True when `a` comes before `b` in document order.
function precedes(a, b) {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe("HomePage", () => {
  it("puts products first: category band, hero, rails, then the shop story", () => {
    renderHome();
    const band = screen.getByTestId("category-band");
    const hero = screen.getByTestId("hero");
    const offer = screen.getByTestId("offer-band");
    const [diwali, arrivals, ...categoryRails] = screen.getAllByTestId("rail");
    const story = screen.getByRole("link", { name: /our story/i });

    expect(precedes(band, hero)).toBe(true);
    expect(precedes(hero, offer)).toBe(true);
    expect(precedes(offer, diwali)).toBe(true);
    expect(precedes(diwali, arrivals)).toBe(true);
    expect(precedes(arrivals, categoryRails[0])).toBe(true);
    expect(precedes(categoryRails[categoryRails.length - 1], story)).toBe(true);
  });

  it("leads with the best sellers' price range, then the other rails", () => {
    renderHome();
    const titles = screen.getAllByTestId("rail").map((r) => r.textContent);
    expect(titles).toEqual([
      "Shaadi Shimmer",
      "New Arrivals",
      "Kurta Pajama under ₹2,000",
      "Sarees under ₹2,000",
      "Lehengas",
      "Kurtis",
      "Everyday",
      "Sherwani",
    ]);
    expect(screen.getAllByTestId("rail").map((r) => r.dataset.href)).toEqual([
      "/collections/diwali",
      "/shop",
      "/collections/kurta-pajama?max=1999",
      "/collections/sarees?max=1999",
      "/collections/lehengas",
      "/collections/kurtis",
      "/collections/everyday",
      "/collections/sherwani",
    ]);
  });

  it("lists every wedding function in order, in Hindi with the English name and the plain function", () => {
    renderHome();
    const band = screen.getByRole("region", { name: /shop by wedding function/i });
    const links = within(band).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/collections/engagement",
      "/collections/haldi",
      "/collections/mehendi",
      "/collections/sangeet",
      "/collections/bhaat",
      "/collections/shaadi",
      "/collections/cocktail-reception",
      "/collections/nayi-dulhan",
    ]);
    expect(links[0]).toHaveTextContent("रिश्ता पक्काRishta PakkaEngagement");
    expect(within(links[0]).getByText("रिश्ता पक्का")).toHaveAttribute("lang", "hi");
    expect(band.textContent).not.toMatch(/\b0\d\b/);
  });

  it("has a page heading for the home page", () => {
    renderHome();
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
  });
});
