// The server's HTML for the address this tab opened on (src/seoRender). React empties #root when it
// starts, so the main text is kept here for a page whose own read fails: shoppers and search engines
// then still get the product instead of the same error text on every address.
let captured = null;

// Call before React renders into #root.
export function captureServerPage() {
  const main = document.querySelector("[data-ssr-body] main");
  captured = main && { path: window.location.pathname, main: main.cloneNode(true) };
}

// A fresh copy of the server's main content, or null when this address did not come from the server.
export function serverPageContent(path) {
  if (!captured || captured.path !== path) return null;
  const content = document.createElement("div");
  content.append(...captured.main.cloneNode(true).childNodes);
  return content;
}
