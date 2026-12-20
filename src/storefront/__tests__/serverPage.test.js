import { captureServerPage, serverPageContent } from "../lib/serverPage";

describe("captureServerPage", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    document.body.innerHTML = "";
    captureServerPage();
  });

  // A copied <img> downloads its photo even while hidden, which held back the page's own photo.
  test("keeps the server's text without creating any image", () => {
    document.body.innerHTML =
      '<div data-ssr-body><main><h1>Saree</h1><img src="https://x.test/a.webp" loading="lazy"></main></div>';
    const clone = jest.spyOn(Node.prototype, "cloneNode");
    const images = jest.spyOn(document, "createElement");
    captureServerPage();
    expect(clone).not.toHaveBeenCalled();
    expect(images).not.toHaveBeenCalled();
    expect(serverPageContent(window.location.pathname).querySelector("h1")).toHaveTextContent("Saree");
  });
});
