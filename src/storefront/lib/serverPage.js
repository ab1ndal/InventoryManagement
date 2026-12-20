// The server's HTML for the address this tab opened on (src/seoRender). React empties #root when it
// starts, so the main text is kept here for a page whose own read fails: shoppers and search engines
// then still get the product instead of the same error text on every address.
let captured = null;

// Kept as text: copied <img> elements download their photos at once, hidden or not, and compete with
// the page's own.
// Call before React renders into #root.
export function captureServerPage() {
  const main = document.querySelector("[data-ssr-body] main");
  const description = document.head.querySelector('meta[data-ssr][name="description"]')?.content;
  captured = main && { path: window.location.pathname, html: main.innerHTML, description };
}

// The server's meta description for this address: it can hold a live price the app has not read.
export function serverDescription(path) {
  return (captured?.path === path && captured.description) || null;
}

// A fresh copy of the server's main content, or null when this address did not come from the server.
export function serverPageContent(path) {
  if (!captured || captured.path !== path) return null;
  const content = document.createElement("div");
  content.innerHTML = captured.html;
  return content;
}
