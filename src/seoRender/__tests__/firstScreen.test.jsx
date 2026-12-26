import React from "react";
import { render as mount, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ProductCard from "../../storefront/components/ProductCard";
import ProductGrid from "../../storefront/components/shop/ProductGrid";
import BlurFillImage from "../../storefront/components/BlurFillImage";
import { primeProductImages } from "../../storefront/lib/productImage";
import { captureServerPage, serverScreen } from "../../storefront/lib/serverPage";
import { FIRST_CARDS, photoHtml } from "../firstScreen";
import fs from "fs";
import path from "path";
import { renderHtml } from "../html";
import { describePage } from "../pages";

/* eslint-disable testing-library/no-node-access, testing-library/no-container */
jest.mock("lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("../../storefront/context/WishlistContext", () => ({ useWishlist: () => ({ has: () => false, toggle: () => {} }) }));

const IMG = "https://x.supabase.co/storage/v1/object/public/mockups/BC1/a.webp";
const product = (over = {}) => ({
  public_id: "k7x2m",
  productid: "BC1",
  name: "Silk-Saree <b>",
  retailprice: 12195,
  fabric: "Silk",
  categoryid: "SA",
  categories: { name: "Saree" },
  productimages: [{ imageurl: IMG, displayorder: 0, productcolor: "Red" }],
  productsizecolors: [{ stock: 2, color: "Red", size: "Free" }],
  ...over,
});
const P = "product/silk-saree-b-k7x2m";
const page = (path, rows, search) => describePage(path, jest.fn(() => Promise.resolve(rows)), search);
const parse = (html) => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box;
};
const classes = (el) => [...el.classList].sort();

afterEach(() => {
  document.body.innerHTML = "";
  captureServerPage();
});

test("a product's first screen shows its photo, name and price, with the text escaped", async () => {
  const hero = parse((await page(P, [product()])).bodyHtml).querySelector("[data-ssr-hero]");
  expect(hero.querySelector("h1").textContent).toBe("Silk-Saree <b>");
  expect(hero.textContent).toContain("₹12,195");
  expect(hero.querySelectorAll("img")).toHaveLength(1);
  expect(hero.querySelector("img").getAttribute("src")).toBe("https://www.bindalscreations.com/images/BC1/a_1200.webp");
});

test("a sold-out product shows no price, and one without a photo keeps today's loading state", async () => {
  const sold = product({ productsizecolors: [{ stock: 0, color: "Red", size: "Free" }] });
  const hero = parse((await page(P, [sold])).bodyHtml).querySelector("[data-ssr-hero]");
  expect(hero.textContent).toContain("Sold out");
  expect(hero.textContent).not.toContain("₹");
  expect((await page(P, [product({ productimages: [] })])).bodyHtml).not.toContain("data-ssr-hero");
});

test("a list draws its first cards, but not when the address filters or sorts it or the app reorders it", async () => {
  const rows = Array.from({ length: 12 }, () => product());
  const cards = async (path, search) =>
    parse((await page(path, rows, search)).bodyHtml).querySelectorAll("[data-ssr-keep] a").length;
  expect(await cards("shop")).toBe(FIRST_CARDS);
  expect(await cards("collections/sarees", "?utm_source=x&gclid=1")).toBe(FIRST_CARDS);
  for (const search of ["?sort=price_asc", "?color=Red", "?min=500", "?size=M", "?category=SA", "?fabric=Silk"])
    expect(await cards("shop", search)).toBe(0);
  expect(await cards("collections/shaadi")).toBe(0);
  expect((await page("shop", [])).bodyHtml).not.toContain("data-ssr-hero");
});

test.each([["in stock", 2], ["sold out", 0]])("a server card is the app's card, %s", async (_, stock) => {
  const item = product({ productid: `BC-${stock}`, productsizecolors: [{ stock, color: "Red" }] });
  const drawn = parse((await page("shop", [item])).bodyHtml).querySelector("[data-ssr-keep] a");
  primeProductImages([item]);
  mount(<MemoryRouter><ProductCard product={item} priority /></MemoryRouter>);
  const app = screen.getByRole("link");
  expect(drawn.getAttribute("href")).toBe(app.getAttribute("href"));
  expect(classes(drawn)).toEqual(classes(app));
  expect(drawn.textContent).toBe(app.textContent);
  expect(drawn.lastElementChild.innerHTML).toBe(app.lastElementChild.innerHTML);
  expect(classes(drawn.firstElementChild)).toEqual(classes(app.firstElementChild));
  const [a, b] = [drawn.querySelector("img"), app.querySelector("img")];
  ["src", "alt", "loading", "decoding"].forEach((name) => expect(a.getAttribute(name)).toBe(b.getAttribute(name)));
  expect(classes(a)).toEqual(classes(b));
});

test("web fonts wait for the app only where the server draws text", async () => {
  const shell = fs.readFileSync(path.join(__dirname, "../../../public/index.html"), "utf8");
  // What the build's HTML minifier makes of the same tag.
  const built = shell.replace(`"this.onload=null;this.rel='stylesheet'"`, `'this.onload=null,this.rel="stylesheet"'`);
  expect(built).not.toBe(shell);
  for (const html of [shell, built]) {
    expect(renderHtml(html, await page(P, [product()]))).toContain("window.addEventListener('DOMContentLoaded',f)");
    expect(renderHtml(html, await page("shop", [product()]))).toContain("window.addEventListener('DOMContentLoaded',f)");
    expect(renderHtml(html, await page("shop", [product()], "?sort=price_asc"))).not.toContain("DOMContentLoaded");
    expect(renderHtml(html, await page("about", []))).not.toContain("DOMContentLoaded");
  }
});

test.each([["before", 0], ["after", 5]])("the waiting fonts are applied when their stylesheet arrives %s the app has run", async (_, ranAt) => {
  const shell = fs.readFileSync(path.join(__dirname, "../../../public/index.html"), "utf8");
  const html = renderHtml(shell, await page(P, [product()]));
  const link = parse(html.match(/<link[^>]*rel="preload" as="style"[^>]*>/)[0]).firstChild;
  const entries = performance.getEntriesByType;
  performance.getEntriesByType = () => [{ domContentLoadedEventStart: ranAt }];
  // A browser runs an inline handler with the element's own members in scope.
  // eslint-disable-next-line no-new-func
  new Function("addEventListener", link.getAttribute("onload")).call(link, link.addEventListener.bind(link));
  performance.getEntriesByType = entries;
  expect(link.rel).toBe(ranAt ? "stylesheet" : "preload");
  window.dispatchEvent(new Event("DOMContentLoaded"));
  expect(link.rel).toBe("stylesheet");
});

const setSize = (img, natural, box) => {
  const sizes = { naturalWidth: natural[0], naturalHeight: natural[1], clientWidth: box[0], clientHeight: box[1] };
  Object.entries(sizes).forEach(([k, value]) => Object.defineProperty(img, k, { configurable: true, value }));
};
test.each([
  ["square", [100, 100], [300, 400]],
  ["3:4 in 3:4", [300, 400], [300, 400]],
  ["a few pixels tall", [300, 406], [300, 400]],
  ["9:16", [900, 1600], [300, 400]],
  ["3:4 in a wide phone frame", [300, 400], [380, 288]],
])("the server's photo is fitted as the app fits it: %s", (_, natural, box) => {
  const holder = parse(photoHtml({ src: IMG, blurSrc: "https://x.test/it's.webp", alt: "", priority: true }));
  const img = holder.querySelector("img");
  setSize(img, natural, box);
  // jsdom does not compile handlers of markup set through innerHTML.
  // eslint-disable-next-line no-new-func
  new Function(img.getAttribute("onload")).call(img);

  const { container } = mount(<BlurFillImage path={IMG} alt="" fit="auto" eager priority />);
  const app = container.querySelector("img");
  setSize(app, natural, box);
  fireEvent.load(app);
  const appImages = [...container.querySelectorAll("img")];
  const drawn = [...holder.querySelectorAll("img")];
  expect(drawn.map(classes)).toEqual(appImages.map(classes));
  // A second load event must not add a second blurred copy.
  expect(img.hasAttribute("onload")).toBe(false);
});

test("the app reuses the server's screen only at its own address, and a list only with the same query", async () => {
  document.body.innerHTML = (await page("shop", [product()])).bodyHtml;
  const drawn = document.querySelector("[data-ssr-keep]");
  captureServerPage();
  const { pathname, search } = window.location;
  expect(serverScreen({ pathname, search })).toBe(drawn);
  expect(serverScreen({ pathname, search: "?color=Red" })).toBeNull();
  expect(serverScreen({ pathname, search: "?x=1" }, { ignoreSearch: true })).not.toBeNull();
  expect(serverScreen({ pathname: "/other", search })).toBeNull();

  // The same element, so its photo is not downloaded or decoded again; skeletons only without it.
  const grid = (cards) => <MemoryRouter><ProductGrid products={[]} loading hasMore={false} fetchNextPage={() => {}} drawnCards={cards} /></MemoryRouter>;
  const { rerender } = mount(grid(drawn));
  expect(screen.getByTestId("server-screen")).toContainElement(drawn);
  expect(screen.queryByTestId("product-placeholder")).not.toBeInTheDocument();
  rerender(grid(null));
  expect(screen.getAllByTestId("product-placeholder")).toHaveLength(8);
});
