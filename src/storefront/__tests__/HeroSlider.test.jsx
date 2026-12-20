import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import HeroSlider from "../components/home/HeroSlider";
import { HERO_PORTRAIT_MEDIA } from "../lib/heroSlides";


const slide = (id) => ({
  id,
  headline: `Slide ${id}`,
  subline: `Sub ${id}`,
  cta: `Shop ${id}`,
  href: `/${id}`,
  images: [{ url: `/hero/${id}-desktop.webp`, mobileUrl: `/hero/${id}-mobile.webp` }],
});
const SLIDES = ["A", "B", "C", "D"].map(slide);

function renderSlider() {
  return render(
    <MemoryRouter>
      <HeroSlider slides={SLIDES} />
    </MemoryRouter>
  );
}

// Slide images are decorative (alt="") and <picture>/<source> have no role, so
// these select them directly.
/* eslint-disable testing-library/no-node-access */
function loadedImages() {
  return [...document.querySelectorAll("picture img")].map((img) => img.getAttribute("src"));
}

function finishFirstImage() {
  fireEvent.load(document.querySelector('img[src="/hero/A-desktop.webp"]'));
}
/* eslint-enable testing-library/no-node-access */

// The active slide is the only one not hidden from assistive tech.
function activeHeadline() {
  const slides = screen.getAllByRole("group", { hidden: true });
  const active = slides.filter((s) => s.getAttribute("aria-hidden") !== "true");
  expect(active).toHaveLength(1);
  return active[0].querySelector("h2").textContent;
}

describe("HeroSlider", () => {
  afterEach(() => jest.useRealTimers());

  it("leaves shop facts to the trust band and keeps a text link to the store", () => {
    renderSlider();
    expect(screen.queryByRole("list", { name: "About Bindal's Creation" })).toBeNull();
    const visit = screen.getByRole("link", { name: /visit our store/i });
    expect(visit).toHaveAttribute("href", "/contact");
    expect(visit.querySelector("img")).toBeNull();
  });

  it("renders every slide from the config with its CTA link", () => {
    renderSlider();
    SLIDES.forEach((s) => {
      expect(screen.getByRole("heading", { name: s.headline, hidden: true })).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Shop A" })).toHaveAttribute("href", "/A");
    expect(activeHeadline()).toBe("Slide A");
  });

  /* eslint-disable testing-library/no-container, testing-library/no-node-access */
  it("serves the portrait file to upright phones and the wide banner to everything else", () => {
    const { container } = renderSlider();
    const picture = container.querySelector("picture");
    const sources = [...picture.querySelectorAll("source")].map((s) => [s.media, s.type, s.srcset]);
    expect(sources).toEqual([
      [HERO_PORTRAIT_MEDIA, "image/avif", "/hero/A-mobile-828.avif"],
      [HERO_PORTRAIT_MEDIA, "", "/hero/A-mobile.webp"],
      ["", "image/avif", "/hero/A-desktop-1440.avif 1440w, /hero/A-desktop-2560.avif 2560w"],
    ]);
    expect(picture.querySelector("img")).toHaveAttribute("src", "/hero/A-desktop.webp");
  });

  it("asks for only the first slide's image, at high priority, until that image is done", () => {
    const { container } = renderSlider();
    expect(loadedImages()).toEqual(["/hero/A-desktop.webp"]);
    expect(container.querySelector("picture img")).toHaveAttribute("fetchpriority", "high");
  });

  it("then fetches the next slide only, at normal priority, ready for a swipe", () => {
    const { container } = renderSlider();
    finishFirstImage();
    expect(loadedImages()).toEqual(["/hero/A-desktop.webp", "/hero/B-desktop.webp"]);
    expect(container.querySelector('img[src="/hero/B-desktop.webp"]')).not.toHaveAttribute("fetchpriority");
  });
  /* eslint-enable testing-library/no-container, testing-library/no-node-access */

  it("moves on if the first image fails", () => {
    renderSlider();
    // eslint-disable-next-line testing-library/no-node-access
    fireEvent.error(document.querySelector('img[src="/hero/A-desktop.webp"]'));
    expect(loadedImages()).toContain("/hero/B-desktop.webp");
  });

  it("never changes slide on its own", () => {
    jest.useFakeTimers();
    renderSlider();
    finishFirstImage();
    act(() => jest.advanceTimersByTime(60000));
    expect(activeHeadline()).toBe("Slide A");
  });

  it("shows a slide's image at once when the visitor jumps to it, and keeps the ones already fetched", () => {
    renderSlider();
    finishFirstImage();
    fireEvent.click(screen.getByRole("button", { name: /go to slide 4/i }));
    expect(loadedImages()).toEqual(
      expect.arrayContaining(["/hero/A-desktop.webp", "/hero/B-desktop.webp", "/hero/D-desktop.webp"])
    );
  });

  it("moves forward and backward with the arrows, wrapping at the ends", () => {
    renderSlider();
    fireEvent.click(screen.getByRole("button", { name: /next slide/i }));
    expect(activeHeadline()).toBe("Slide B");
    fireEvent.click(screen.getByRole("button", { name: /previous slide/i }));
    fireEvent.click(screen.getByRole("button", { name: /previous slide/i }));
    expect(activeHeadline()).toBe("Slide D");
  });

  it("jumps to a slide from its dot, named after the slide", () => {
    renderSlider();
    fireEvent.click(screen.getByRole("button", { name: "Go to slide 3: Slide C" }));
    expect(activeHeadline()).toBe("Slide C");
    expect(screen.getByRole("button", { name: /go to slide 3/i })).toHaveAttribute("aria-current", "true");
  });

  it("changes slide on a horizontal swipe", () => {
    renderSlider();
    const section = screen.getByRole("region", { name: "Featured collections" });
    fireEvent.touchStart(section, { touches: [{ clientX: 300, clientY: 10 }] });
    fireEvent.touchEnd(section, { changedTouches: [{ clientX: 100, clientY: 12 }] });
    expect(activeHeadline()).toBe("Slide B");
  });
});
