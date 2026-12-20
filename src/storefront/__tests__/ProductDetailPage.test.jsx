import React from "react";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { supabase } from "lib/supabaseClient";
import { useProduct } from "../hooks/useProduct";
import { useVariantAvailability } from "../hooks/useVariantAvailability";
import { getProductImagePaths } from "../lib/productImage";
import ProductDetailPage from "../pages/ProductDetailPage";
import { SIZE_GUIDES } from "../pages/sizeGuideContent";
import { toast } from "sonner";
import { flyToCart } from "../lib/flyToCart";
import { DELIVERY_ESTIMATE } from "../lib/deliveryEstimate";
import { productPath } from "../lib/productPath";
import { captureServerPage } from "../lib/serverPage";

const mockNavigate = jest.fn();
jest.mock("../hooks/useTrustStats", () => ({ useTrustStats: () => ({ orders: 500, customers: 450, designs: 850, since_year: 2017 }) }));
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"),
  useNavigate: () => mockNavigate,
}));
jest.mock("lib/supabaseClient", () => ({
  supabase: { from: jest.fn() },
}));
jest.mock("../hooks/useProduct", () => ({ useProduct: jest.fn() }));
jest.mock("../hooks/useVariantAvailability", () => ({ useVariantAvailability: jest.fn() }));
jest.mock("../lib/productImage", () => ({
  getProductImagePaths: jest.fn(),
  primeProductImages: jest.fn(),
  imageUrl: (path) => path,
  imageColor: (path) => ({ "green.png": "Green", "peach.png": "Peach" })[path] ?? null,
}));
const mockAddItem = jest.fn();
const mockOpenCart = jest.fn();
jest.mock("../context/CartContext", () => ({
  useCart: () => ({ addItem: mockAddItem, openCart: mockOpenCart }),
}));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), info: jest.fn() } }));
jest.mock("../lib/flyToCart", () => ({ flyToCart: jest.fn() }));
const mockTrack = jest.fn();
jest.mock("../lib/analytics", () => ({ trackEvent: (...a) => mockTrack(...a) }));
jest.mock("../components/ProductCard", () => (props) => (
  <div data-testid="product-card">{props.product.name}</div>
));


const PRODUCT = {
  productid: "BC252742",
  public_id: "k7x2m",
  name: "Silk-Lehenga",
  description: "A shimmering **pistachio green** lehenga with **zari** work.",
  categoryid: "LE",
  fabric: "Silk",
  retailprice: 12500,
  categories: { name: "Lehenga" },
};

const VARIANTS = [
  { variantid: "v1", size: "UNSTITCHED", color: "Green", stock: 1 },
  { variantid: "v2", size: "UNSTITCHED", color: "Peach", stock: 1 },
];

const RELATED = [
  { productid: "BC250001", name: "Rose Lehenga", categoryid: "LE", retailprice: 12000, productsizecolors: [{ stock: 1, color: "Pink" }] },
  { productid: "BC250002", name: "Gold Lehenga", categoryid: "LE", retailprice: 13000, productsizecolors: [{ stock: 1, color: "Green" }] },
  { productid: "BC250003", name: "Sold Lehenga", categoryid: "LE", retailprice: 12500, productsizecolors: [{ stock: 0, color: "Green" }] },
];

function mockRelated(data = RELATED) {
  const chain = {
    select: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    in: jest.fn(() => chain),
    neq: jest.fn(() => chain),
    order: jest.fn(() => chain),
    limit: jest.fn(() => Promise.resolve({ data, error: null })),
  };
  supabase.from.mockReturnValue(chain);
  return chain;
}

// New elements on each call, so a rerender really renders the page again.
function routeTree(path) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/product/:productid" element={<ProductDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
}

// Takes a full path so tests can open stale or legacy addresses.
function renderRoute(path) {
  const view = render(routeTree(path));
  return { ...view, rerenderRoutes: () => view.rerender(routeTree(path)) };
}

// Resolves once the page is past its loading state.
async function renderPage(product = PRODUCT, variants = VARIANTS) {
  useProduct.mockReturnValue({ product, variants, loading: false, error: null });
  const view = renderRoute(productPath(product));
  await screen.findByRole("heading", { level: 1, hidden: true });
  return view;
}

beforeEach(() => {
  global.IntersectionObserver = jest.fn(() => ({ observe: jest.fn(), disconnect: jest.fn() }));
  window.scrollTo = jest.fn(); // jsdom does not implement scrolling
  // CRA resets mock implementations before each test, so set them here.
  getProductImagePaths.mockResolvedValue(["one.png", "two.png"]);
  useVariantAvailability.mockReturnValue(null);
  mockRelated();
});

afterEach(() => {
  delete global.IntersectionObserver;
});

describe("ProductDetailPage", () => {
  const SIZED_VARIANTS = [
    { variantid: "s1", size: "M|38", color: "Green", stock: 1 },
    { variantid: "s2", size: "XL|42", color: "Green", stock: 1 },
  ];

  it("opens the size guide in a modal without leaving the page", async () => {
    await renderPage(PRODUCT, SIZED_VARIANTS);
    fireEvent.click(screen.getByRole("button", { name: /size guide/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: /size guide/i })).toBeInTheDocument();
    expect(within(dialog).getByText(SIZE_GUIDES.women.intro[0])).toBeInTheDocument();
    expect(within(dialog).getByRole("columnheader", { name: /fits bust/i })).toBeInTheDocument();
    expect(within(dialog).getByRole("row", { name: "XL 42" })).toBeInTheDocument();
    // Still on the product page underneath.
    expect(
      screen.getByRole("heading", { level: 1, name: "Silk-Lehenga", hidden: true })
    ).toBeInTheDocument();
  });

  it("gives a men's suit the chest guide, not the bust one", async () => {
    await renderPage({ ...PRODUCT, categoryid: "SJ-2P", categories: { name: "Suit (Jodhpuri) - 2Pc" } }, SIZED_VARIANTS);
    fireEvent.click(screen.getByRole("button", { name: /size guide/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(SIZE_GUIDES.men.intro[0])).toBeInTheDocument();
    expect(within(dialog).getByRole("columnheader", { name: /fits chest/i })).toBeInTheDocument();
    expect(within(dialog).queryByText(/bust/i)).not.toBeInTheDocument();
  });

  it("gives a kids' piece the age guide", async () => {
    await renderPage({ ...PRODUCT, categoryid: "C-KP", categories: { name: "Kurta-Pajama (Child)" } }, [
      { variantid: "k1", size: "6|26", color: "Green", stock: 1 },
    ]);
    fireEvent.click(screen.getByRole("button", { name: /size guide/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("columnheader", { name: /fits age/i })).toBeInTheDocument();
    expect(within(dialog).queryByText(/bust/i)).not.toBeInTheDocument();
  });

  it("has no size guide link when the piece is only unstitched or free size", async () => {
    await renderPage();
    expect(screen.queryByRole("button", { name: /size guide/i })).not.toBeInTheDocument();
  });

  it("renders the description without markdown asterisks", async () => {
    const { container } = await renderPage();
    expect(
      await screen.findByText("A shimmering pistachio green lehenga with zari work.")
    ).toBeInTheDocument();
    expect(container.textContent).not.toContain("**");
  });

  it("hides the description block when the description is empty", async () => {
    await renderPage({ ...PRODUCT, description: " ** " });
    expect(screen.queryByRole("heading", { name: /^description$/i })).not.toBeInTheDocument();
  });

  it("links Ask on WhatsApp with a message naming the product id", async () => {
    await renderPage();
    const link = screen.getByRole("link", { name: /ask on whatsapp/i });
    const href = link.getAttribute("href");
    expect(href).toMatch(/^https:\/\/wa\.me\/919810873280\?text=/);
    expect(decodeURIComponent(href)).toContain("BC252742");
    expect(decodeURIComponent(href)).toContain("Silk-Lehenga");
  });

  it("offers a call to the shop next to WhatsApp", async () => {
    await renderPage();
    expect(screen.getByRole("link", { name: /call the shop/i })).toHaveAttribute("href", "tel:+919810873280");
  });

  it("shows a details table with category, fabric, colours and sizes", async () => {
    await renderPage();
    const details = screen.getByRole("region", { name: /details/i });
    expect(within(details).getByText("Lehenga")).toBeInTheDocument();
    expect(within(details).getByText("Silk")).toBeInTheDocument();
    expect(within(details).getByText("Green, Peach")).toBeInTheDocument();
    expect(within(details).getByText("Unstitched")).toBeInTheDocument();
  });

  it("lists only in-stock sizes, in order, as available sizes", async () => {
    await renderPage(PRODUCT, [
      { variantid: "x1", size: "XL|42", color: "Green", stock: 1 },
      { variantid: "x2", size: "M|38", color: "Green", stock: 0 },
      { variantid: "x3", size: "M|38", color: "Peach", stock: 2 },
      { variantid: "x4", size: "L|40", color: "Green", stock: 0 },
    ]);
    const details = screen.getByRole("region", { name: /details/i });
    expect(within(details).getByText("Available sizes")).toBeInTheDocument();
    expect(within(details).getByText("M (38), XL (42)")).toBeInTheDocument();
  });

  it("has no category eyebrow above the product title", async () => {
    await renderPage();
    const h1 = screen.getByRole("heading", { level: 1, name: "Silk-Lehenga", hidden: true });
    // Checks DOM order: what sits directly above the title.
    // eslint-disable-next-line testing-library/no-node-access
    const prev = h1.previousElementSibling;
    expect(prev?.textContent ?? "").not.toBe("Lehenga");
  });

  it("shows the price and shipping line and the trust row", async () => {
    await renderPage();
    expect(
      screen.getByText("Final price · Free shipping above ₹5,000")
    ).toBeInTheDocument();
    expect(screen.getByText(/handpicked with love/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "7-day returns, exchange in store" })).toHaveAttribute("href", "/policies/returns");
    // Composition dealer: no tax claim anywhere on the page.
    expect(document.body.textContent).not.toMatch(/inclusive of all taxes/i);
  });

  it("shows Sold out instead of the price and its note when every variant is sold out", async () => {
    await renderPage(PRODUCT, VARIANTS.map((v) => ({ ...v, stock: 0 })));
    expect(screen.getAllByText("Sold out").length).toBeGreaterThan(0);
    expect(screen.queryByText("₹12,500")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Final price · Free shipping above ₹5,000")
    ).not.toBeInTheDocument();
  });

  describe("when sold out", () => {
    const soldOutVariants = VARIANTS.map((v) => ({ ...v, stock: 0 }));

    it("stops asking for a size", async () => {
      await renderPage(PRODUCT, soldOutVariants);
      expect(screen.queryByText(/select size/i)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /out of stock/i })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Sold out" })).toBeDisabled();
    });

    it("offers WhatsApp as the way forward, naming the product code", async () => {
      await renderPage(PRODUCT, soldOutVariants);
      const link = screen.getByRole("link", { name: /ask us to make this/i });
      const text = decodeURIComponent(link.getAttribute("href").split("?text=")[1]);
      expect(link.getAttribute("href")).toContain("wa.me/");
      expect(text).toContain(PRODUCT.productid);
      expect(text).toMatch(/sold out/i);
      expect(screen.queryByRole("link", { name: /ask on whatsapp/i })).not.toBeInTheDocument();
    });

    it("makes no delivery promise", async () => {
      await renderPage(PRODUCT, soldOutVariants);
      expect(screen.queryByText(DELIVERY_ESTIMATE)).not.toBeInTheDocument();
    });

    it("the sticky bar says sold out and cannot be tapped", async () => {
      await renderPage(PRODUCT, soldOutVariants);
      // The page's only observer is the sticky bar's: report its target off screen.
      const [[report]] = global.IntersectionObserver.mock.calls;
      act(() => report([{ isIntersecting: false }]));
      const bar = screen.getByTestId("sticky-add-to-cart");
      expect(within(bar).getByRole("button", { name: "Sold out" })).toBeDisabled();
    });
  });

  it("keeps the delivery line while something is in stock, and asks only for the colour when the size is set", async () => {
    await renderPage();
    // The single size is pre-selected, so only the colour is missing.
    expect(screen.getByRole("button", { name: "Choose a colour" })).toBeEnabled();
    expect(screen.getByText(DELIVERY_ESTIMATE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ask on whatsapp/i })).toBeInTheDocument();
  });

  it("asks only for a size when the product has one colour, which is pre-selected", async () => {
    await renderPage(PRODUCT, [
      { variantid: "v1", size: "M", color: "Green", stock: 1 },
      { variantid: "v2", size: "L", color: "Green", stock: 1 },
    ]);
    expect(screen.getByRole("button", { name: "Choose a size" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Green" })).toHaveAttribute("aria-pressed", "true");
  });

  describe("with several sizes and colours", () => {
    const GRID = [
      { variantid: "g1", size: "M", color: "Green", stock: 1 },
      { variantid: "g2", size: "M", color: "Peach", stock: 0 },
      { variantid: "g3", size: "L", color: "Green", stock: 1 },
      { variantid: "g4", size: "L", color: "Peach", stock: 2 },
    ];

    it("shows the colour row before a size is picked", async () => {
      await renderPage(PRODUCT, GRID);
      expect(screen.getByRole("button", { name: "Choose a size and colour" })).toBeEnabled();
      expect(screen.getByText("Colour")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Green" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Peach" })).toBeEnabled();
    });

    it("colour first, then size: the button follows each step and adds the matching variant", async () => {
      await renderPage(PRODUCT, GRID);
      fireEvent.click(screen.getByRole("button", { name: "Peach" }));
      expect(screen.getByRole("button", { name: "Choose a size" })).toBeEnabled();
      // M has no Peach in stock: struck through with an unavailable label.
      expect(screen.getByRole("button", { name: "M, unavailable in Peach" })).toHaveClass("line-through");
      fireEvent.click(screen.getByRole("button", { name: "L" }));
      fireEvent.click(screen.getByRole("button", { name: "Add to Cart" }));
      expect(mockAddItem).toHaveBeenCalledWith(
        expect.objectContaining({ variant_id: "g4", size: "L", color: "Peach" })
      );
    });

    it("size first, then colour, also ends on Add to Cart", async () => {
      await renderPage(PRODUCT, GRID);
      fireEvent.click(screen.getByRole("button", { name: "L" }));
      expect(screen.getByRole("button", { name: "Choose a colour" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Green" }));
      expect(screen.getByRole("button", { name: "Add to Cart" })).toBeEnabled();
    });

    it("a struck-through colour swaps in without forming a sold-out pair", async () => {
      await renderPage(PRODUCT, GRID);
      fireEvent.click(screen.getByRole("button", { name: "M" })); // only Green in M: auto-selected
      expect(screen.getByRole("button", { name: "Add to Cart" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Peach, unavailable in M" }));
      expect(screen.getByRole("button", { name: "Choose a size" })).toBeEnabled();
      expect(mockAddItem).not.toHaveBeenCalled();
    });

    it("rings the size row when the colour is picked but the size is not", async () => {
      window.HTMLElement.prototype.scrollIntoView = jest.fn();
      await renderPage(PRODUCT, GRID);
      fireEvent.click(screen.getByRole("button", { name: "Peach" }));
      fireEvent.click(screen.getByRole("button", { name: "Choose a size" }));
      expect(screen.getByText("Size").closest(".ring-2")).not.toBeNull();
      delete window.HTMLElement.prototype.scrollIntoView;
    });
  });

  it("tapping the button while a choice is missing points at the picker and adds nothing", async () => {
    const scrollIntoView = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Choose a colour" }));
    expect(scrollIntoView).toHaveBeenCalled();
    expect(mockAddItem).not.toHaveBeenCalled();
    // The colour row is ringed until the shopper picks one.
    expect(screen.getByText("Colour").parentElement).toHaveClass("ring-2");
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    expect(screen.getByText("Colour").parentElement).not.toHaveClass("ring-2");
    delete window.HTMLElement.prototype.scrollIntoView;
  });

  it("keeps the price when only some variants are sold out", async () => {
    await renderPage(PRODUCT, [{ ...VARIANTS[0], stock: 0 }, VARIANTS[1]]);
    expect(screen.getByText("₹12,500")).toBeInTheDocument();
    expect(screen.queryByText("Sold out")).not.toBeInTheDocument();
  });

  it("keeps the price for a product with no variants", async () => {
    await renderPage(PRODUCT, []);
    expect(screen.getByText("₹12,500")).toBeInTheDocument();
    expect(screen.queryByText("Sold out")).not.toBeInTheDocument();
  });

  it("opens a lightbox from the main image and steps to the next photo", async () => {
    await renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /enlarge image/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 / 2")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /next image/i }));
    expect(within(dialog).getByText("2 / 2")).toBeInTheDocument();
  });

  it("shows a ranked More like this rail from the category group, without sold-out pieces", async () => {
    const chain = mockRelated();
    await renderPage();
    expect(await screen.findByText("Rose Lehenga")).toBeInTheDocument();
    // Gold shares a colour (Green) with this product, so it ranks first.
    expect(screen.getAllByTestId("product-card").map((c) => c.textContent)).toEqual([
      "Gold Lehenga",
      "Rose Lehenga",
    ]);
    expect(chain.in).toHaveBeenCalledWith("categoryid", ["LE"]);
    expect(chain.neq).toHaveBeenCalledWith("productid", "BC252742");
    expect(screen.getByRole("link", { name: /view all lehengas/i })).toHaveAttribute(
      "href",
      "/collections/lehengas"
    );
  });

  it("renders one add-to-cart button until the sticky bar is needed", async () => {
    await renderPage();
    expect(screen.getAllByRole("button", { name: /choose a/i })).toHaveLength(1);
  });
});

describe("ProductDetailPage — analytics", () => {
  it("sends view_item once for the product, not again on a re-render", async () => {
    mockTrack.mockReset();
    const { rerenderRoutes } = await renderPage();
    rerenderRoutes();
    await screen.findByRole("heading", { level: 1, hidden: true });
    const views = mockTrack.mock.calls.filter(([n]) => n === "view_item");
    expect(views).toEqual([
      ["view_item", {
        currency: "INR",
        value: 12500,
        items: [{ item_id: "BC252742", item_name: "Silk-Lehenga", item_category: "Lehenga", price: 12500 }],
      }],
    ]);
  });
});

describe("ProductDetailPage — layout stability", () => {
  const expectFrameKeepsShape = (frame) => {
    const classes = frame.className.split(/\s+/);
    expect(classes).toContain("aspect-[3/4]");
    // Bare self-start on the stacked phone layout collapses the frame until
    // the photo downloads, which moved the whole page down by the frame height.
    expect(classes).toContain("sm:self-start");
    expect(classes).not.toContain("self-start");
  };

  it("reserves the photo frame while the product loads", () => {
    getProductImagePaths.mockReturnValue(new Promise(() => {}));
    useProduct.mockReturnValue({ product: null, variants: [], loading: true, error: null });
    renderRoute(productPath(PRODUCT));
    expectFrameKeepsShape(screen.getByTestId("product-loading-frame"));
  });

  it("waits for the photo list so thumbnails do not push the content down", async () => {
    let resolvePaths;
    getProductImagePaths.mockReturnValue(new Promise((res) => { resolvePaths = res; }));
    useProduct.mockReturnValue({ product: PRODUCT, variants: VARIANTS, loading: false, error: null });
    renderRoute(productPath(PRODUCT));
    expect(screen.getByTestId("product-loading-frame")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, hidden: true })).not.toBeInTheDocument();

    resolvePaths(["one.png", "two.png"]);
    // The title and the rail land in the same render.
    await screen.findByRole("heading", { level: 1, hidden: true });
    expect(screen.getByRole("button", { name: "View image 2" })).toBeInTheDocument();
    expect(screen.queryByTestId("product-loading-frame")).not.toBeInTheDocument();
  });

  it("keeps the gallery frame's shape before the photo has loaded", async () => {
    await renderPage();
    // eslint-disable-next-line testing-library/no-node-access
    expectFrameKeepsShape(screen.getByRole("button", { name: /enlarge image/i }).parentElement);
  });

  it("does not wait for photos when the product is not found", () => {
    getProductImagePaths.mockReturnValue(new Promise(() => {}));
    useProduct.mockReturnValue({ product: null, variants: [], loading: false, error: null, notFound: true });
    renderRoute("/product/silk-lehenga-zzzzz");
    expect(screen.getByText("Product not found.")).toBeInTheDocument();
  });
});

describe("ProductDetailPage — address", () => {
  it("looks the product up by the public id at the end of the address", async () => {
    await renderPage();
    expect(useProduct).toHaveBeenCalledWith("k7x2m");
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("opens an upper-case id as the same product", async () => {
    useProduct.mockReturnValue({ product: PRODUCT, variants: VARIANTS, loading: false, error: null });
    renderRoute("/product/silk-lehenga-K7X2M");
    await screen.findByRole("heading", { level: 1, hidden: true });
    expect(useProduct).toHaveBeenCalledWith("k7x2m");
    expect(mockNavigate).toHaveBeenCalledWith("/product/silk-lehenga-k7x2m", { replace: true });
  });

  it("replaces a stale name once, keeping the query string", async () => {
    useProduct.mockReturnValue({ product: PRODUCT, variants: VARIANTS, loading: false, error: null });
    const { rerenderRoutes } = renderRoute("/product/cotton-saree-k7x2m?x=1");
    await screen.findByRole("heading", { level: 1, hidden: true });
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith("/product/silk-lehenga-k7x2m?x=1", { replace: true });

    // Same title on a later render: no second replace.
    const callsBefore = useProduct.mock.calls.length;
    rerenderRoutes();
    await screen.findByRole("heading", { level: 1, hidden: true });
    expect(useProduct.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it("replaces again only when the title changes during the visit", async () => {
    useProduct.mockReturnValue({ product: PRODUCT, variants: VARIANTS, loading: false, error: null });
    const { rerenderRoutes } = renderRoute("/product/cotton-saree-k7x2m");
    await screen.findByRole("heading", { level: 1, hidden: true });
    useProduct.mockReturnValue({
      product: { ...PRODUCT, name: "Rose Lehenga" },
      variants: VARIANTS,
      loading: false,
      error: null,
    });
    rerenderRoutes();
    await screen.findByRole("heading", { level: 1, name: "Rose Lehenga", hidden: true });
    rerenderRoutes();
    expect(mockNavigate.mock.calls).toEqual([
      ["/product/silk-lehenga-k7x2m", { replace: true }],
      ["/product/rose-lehenga-k7x2m", { replace: true }],
    ]);
  });

  it("does not redirect an id-only address when the title gives no name", async () => {
    const product = { ...PRODUCT, name: "" };
    useProduct.mockReturnValue({ product, variants: VARIANTS, loading: false, error: null });
    renderRoute("/product/k7x2m");
    await screen.findByRole("heading", { level: 1, hidden: true });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it.each(["/product/BC253135", "/product/not-a-product"])(
    "shows not found for %s without querying",
    (path) => {
      renderRoute(path);
      expect(screen.getByText("Product not found.")).toBeInTheDocument();
      // The same way forward the server's 410 page offers.
      expect(screen.getByRole("search")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Lehengas" })).toHaveAttribute("href", "/collections/lehengas");
      expect(useProduct).not.toHaveBeenCalled();
      expect(getProductImagePaths).not.toHaveBeenCalled();
      expect(supabase.from).not.toHaveBeenCalled();
    }
  );

  it("shows not found when the product row is hidden or missing", () => {
    useProduct.mockReturnValue({ product: null, variants: [], loading: false, error: null, notFound: true });
    renderRoute("/product/silk-lehenga-k7x2m");
    expect(screen.getByText("Product not found.")).toBeInTheDocument();
    expect(document.querySelector('meta[name="robots"][content="noindex"]')).not.toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("shows a retry, without noindex, when the product read fails", () => {
    const retry = jest.fn();
    useProduct.mockReturnValue({ product: null, variants: [], loading: false, error: { message: "fetch failed" }, notFound: false, retry });
    renderRoute("/product/silk-lehenga-k7x2m");
    expect(screen.queryByText("Product not found.")).not.toBeInTheDocument();
    expect(document.querySelector('meta[name="robots"][content="noindex"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalled();
  });

  // Without these, every product whose read fails while Google renders it looks like the same page.
  describe("when the server sent this product but the app cannot read it", () => {
    const PATH = "/product/silk-lehenga-k7x2m";
    const failed = { product: null, variants: [], loading: false, error: { message: "fetch failed" }, notFound: false, retry: jest.fn() };
    const serverTags = () => document.head.querySelectorAll("[data-ssr]").length;

    beforeEach(() => {
      document.head.insertAdjacentHTML(
        "beforeend",
        `<title data-ssr>Silk Lehenga</title><link data-ssr rel="canonical" href="https://www.bindalscreations.com${PATH}"/>`
      );
      document.body.insertAdjacentHTML(
        "afterbegin",
        "<div data-ssr-body><header>Menu</header><main><h1>Silk Lehenga from the server</h1></main></div>"
      );
      window.history.pushState({}, "", PATH);
      captureServerPage();
      document.querySelector("[data-ssr-body]").remove();
    });
    afterEach(() => {
      document.head.querySelectorAll("[data-ssr]").forEach((tag) => tag.remove());
      window.history.pushState({}, "", "/");
      captureServerPage();
    });

    it("keeps the server's head tags and product text beside the retry", () => {
      useProduct.mockReturnValue(failed);
      renderRoute(PATH);
      expect(serverTags()).toBe(2);
      expect(screen.getByRole("heading", { name: "Silk Lehenga from the server" })).toBeInTheDocument();
      expect(screen.queryByText("Menu")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("keeps the server's head tags while the product loads", () => {
      useProduct.mockReturnValue({ product: null, variants: [], loading: true, error: null, notFound: false });
      renderRoute(PATH);
      expect(serverTags()).toBe(2);
    });

    it("does not show one product's server text on another product", () => {
      useProduct.mockReturnValue(failed);
      renderRoute("/product/red-saree-m3n4p");
      expect(screen.queryByText("Silk Lehenga from the server")).not.toBeInTheDocument();
    });
  });

  it("puts the product address, not the internal code, in the WhatsApp page link", async () => {
    await renderPage();
    const href = decodeURIComponent(screen.getByRole("link", { name: /ask on whatsapp/i }).getAttribute("href"));
    expect(href).toContain(`${window.location.origin}/product/silk-lehenga-k7x2m`);
    expect(href).not.toContain("/product/BC252742");
  });

  it("adds the product's own id to the cart", async () => {
    mockAddItem.mockReturnValue(1);
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    fireEvent.click(screen.getByRole("button", { name: /add to cart/i }));
    expect(mockAddItem).toHaveBeenCalledWith(expect.objectContaining({ product_id: "BC252742" }));
    expect(getProductImagePaths).toHaveBeenCalledWith("BC252742");
  });
});

describe("ProductDetailPage — colour photos", () => {
  // The main image is the one inside the "Enlarge image" button.
  // The main image is alt-less inside the button, so select it directly.
  const mainImageSrc = () =>
    // eslint-disable-next-line testing-library/no-node-access
    screen.getByRole("button", { name: /enlarge image/i }).querySelector("img").getAttribute("src");

  it("shows the photo of the colour the shopper picks", async () => {
    getProductImagePaths.mockResolvedValue(["green.png", "peach.png"]);
    await renderPage();
    await screen.findByRole("button", { name: /enlarge image/i });
    expect(mainImageSrc()).toContain("green.png");
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    expect(mainImageSrc()).toContain("peach.png");
    fireEvent.click(screen.getByRole("button", { name: "Green" }));
    expect(mainImageSrc()).toContain("green.png");
  });

  it("gives only the first photo high priority", async () => {
    getProductImagePaths.mockResolvedValue(["green.png", "peach.png"]);
    await renderPage();
    const enlarge = await screen.findByRole("button", { name: /enlarge image/i });
    // eslint-disable-next-line testing-library/no-node-access
    expect(enlarge.querySelector("img")).toHaveAttribute("fetchpriority", "high");
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    // eslint-disable-next-line testing-library/no-node-access
    expect(enlarge.querySelector("img")).not.toHaveAttribute("fetchpriority");
  });

  it("keeps the current photo when the picked colour has none", async () => {
    getProductImagePaths.mockResolvedValue(["green.png", "other.png"]);
    await renderPage();
    await screen.findByRole("button", { name: /enlarge image/i });
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    expect(mainImageSrc()).toContain("green.png");
    expect(screen.queryByText(/you picked|no photo of/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /ask about this colour/i })).not.toBeInTheDocument();
  });

});

describe("ProductDetailPage — stock limit", () => {
  async function addPeach() {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    fireEvent.click(screen.getByRole("button", { name: /add to cart/i }));
  }

  it("passes the variant's stock to the cart, animates a real add and opens the cart drawer", async () => {
    mockAddItem.mockReturnValue(1);
    await addPeach();
    expect(mockAddItem).toHaveBeenCalledWith(expect.objectContaining({ variant_id: "v2", stock: 1 }));
    expect(flyToCart).toHaveBeenCalled();
    expect(mockOpenCart).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("opens the drawer and says so when only part of the quantity fits the stock", async () => {
    mockAddItem.mockReturnValue(1);
    await renderPage(PRODUCT, [VARIANTS[0], { ...VARIANTS[1], stock: 2 }]);
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    fireEvent.click(screen.getByRole("button", { name: "+" }));
    fireEvent.click(screen.getByRole("button", { name: /add to cart/i }));
    expect(mockAddItem).toHaveBeenCalledWith(expect.objectContaining({ quantity: 2 }));
    expect(mockOpenCart).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith("Only 2 in stock — your cart now has all of them");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says so, without the animation or the drawer, when the cart already holds all the stock", async () => {
    mockAddItem.mockReturnValue(0);
    await addPeach();
    expect(flyToCart).not.toHaveBeenCalled();
    expect(mockOpenCart).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith("The last piece is already in your cart", expect.anything());
  });
});

describe("ProductDetailPage — units held in other carts", () => {
  function availabilityFor(row) {
    useVariantAvailability.mockImplementation((variantId) => (variantId === "v2" ? { variant_id: "v2", ...row } : null));
  }

  it("says the piece is in someone's cart and blocks adding it", async () => {
    const inTenMinutes = new Date(Date.now() + 9.5 * 60000).toISOString();
    availabilityFor({ stock: 1, held_by_others: 1, available: 0, my_held: 0, others_expire_at: inTenMinutes });
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    expect(screen.getByText("In someone's cart — may free up in 10 min")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: /in someone's cart/i });
    expect(button).toBeDisabled();
    expect(screen.queryByRole("button", { name: /sold out/i })).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(mockAddItem).not.toHaveBeenCalled();
  });

  it("caps the cart at what this shopper can have", async () => {
    availabilityFor({ stock: 3, held_by_others: 1, available: 2, my_held: 0, others_expire_at: null });
    mockAddItem.mockReturnValue(1);
    await renderPage(PRODUCT, [VARIANTS[0], { ...VARIANTS[1], stock: 3 }]);
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    expect(screen.getByText("Only 2 pieces left in this design")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /add to cart/i }));
    expect(mockAddItem).toHaveBeenCalledWith(expect.objectContaining({ variant_id: "v2", stock: 2 }));
  });
});

describe("ProductDetailPage — behaviour events", () => {
  const SIZED = [
    { variantid: "s1", size: "M|38", color: "Green", stock: 1 },
    { variantid: "s2", size: "L|40", color: "Green", stock: 0 },
    { variantid: "s3", size: "XL|42", color: "Peach", stock: 1 },
  ];
  const named = (name) => mockTrack.mock.calls.filter(([n]) => n === name).map(([, p]) => p);

  beforeEach(() => mockTrack.mockReset());

  it("sends size_select with the size and whether it is in stock in the picked colour", async () => {
    await renderPage(PRODUCT, SIZED);
    fireEvent.click(screen.getByRole("button", { name: "M (38)" }));
    expect(named("size_select")).toEqual([{ item_id: "BC252742", size: "M (38)", in_stock: true }]);
  });

  it("sends sold_out_size_tap for a tap on a struck-out size, which adds nothing else", async () => {
    await renderPage(PRODUCT, SIZED);
    const soldOut = screen.getByRole("button", { name: "L (40), out of stock" });
    fireEvent.pointerUp(soldOut);
    fireEvent.click(soldOut);
    expect(named("sold_out_size_tap")).toEqual([{ item_id: "BC252742", size: "L (40)" }]);
    expect(named("size_select")).toEqual([]);
  });

  it("sends add_to_cart_no_size when Add to Cart is tapped before a size", async () => {
    window.HTMLElement.prototype.scrollIntoView = jest.fn();
    await renderPage(PRODUCT, SIZED);
    fireEvent.click(screen.getByRole("button", { name: /choose a size/i }));
    expect(named("add_to_cart_no_size")).toEqual([{ item_id: "BC252742", missing: "size" }]);
    delete window.HTMLElement.prototype.scrollIntoView;
  });

  it("sends size_guide_open when the guide opens", async () => {
    await renderPage(PRODUCT, SIZED);
    fireEvent.click(screen.getByRole("button", { name: /size guide/i }));
    await screen.findByRole("dialog");
    expect(named("size_guide_open")).toEqual([{ item_id: "BC252742" }]);
  });

  it("sends photo_view once per photo, not for the first or a revisit", async () => {
    await renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "View image 2" }));
    fireEvent.click(screen.getByRole("button", { name: "View image 1" }));
    fireEvent.click(screen.getByRole("button", { name: "View image 2" }));
    expect(named("photo_view")).toEqual([{ item_id: "BC252742", index: 1 }]);
  });

  it("sends add_to_cart_failed held_by_other for a tap on the blocked button", async () => {
    useVariantAvailability.mockImplementation((id) =>
      id === "v2" ? { variant_id: "v2", stock: 1, held_by_others: 1, available: 0, my_held: 0, others_expire_at: null } : null
    );
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    fireEvent.pointerUp(screen.getByRole("button", { name: /in someone's cart/i }));
    expect(named("add_to_cart_failed")).toEqual([{ item_id: "BC252742", reason: "held_by_other" }]);
  });

  it("sends add_to_cart_failed sold_out for a tap on Sold out", async () => {
    await renderPage(PRODUCT, VARIANTS.map((v) => ({ ...v, stock: 0 })));
    fireEvent.pointerUp(screen.getByRole("button", { name: "Sold out" }));
    expect(named("add_to_cart_failed")).toEqual([{ item_id: "BC252742", reason: "sold_out" }]);
  });

  it("sends add_to_cart_failed stock_limit when the cart already holds all the stock", async () => {
    mockAddItem.mockReturnValue(0);
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Peach" }));
    fireEvent.click(screen.getByRole("button", { name: /add to cart/i }));
    expect(named("add_to_cart_failed")).toEqual([{ item_id: "BC252742", reason: "stock_limit" }]);
  });
});
