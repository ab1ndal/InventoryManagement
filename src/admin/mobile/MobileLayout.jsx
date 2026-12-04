import React, { Suspense, useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { ChevronLeft } from "lucide-react";

const MOBILE_MANIFEST = "/manifest-mobile.json";
const APP_TITLE = "BC Add Item";

export function screenTitle(pathname) {
  if (/^\/admin\/m\/add\/?$/.test(pathname)) return "Add new item";
  if (/^\/admin\/m\/item\//.test(pathname)) return "Add photos";
  return "Home";
}

// Sets a <meta name=...> for as long as the phone pages are open; returns the undo.
function setMeta(name, content) {
  let meta = document.head.querySelector(`meta[name="${name}"]`);
  const created = !meta;
  const previous = meta?.getAttribute("content") ?? null;
  if (created) {
    meta = document.createElement("meta");
    meta.setAttribute("name", name);
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", content);
  return () => (created ? meta.remove() : meta.setAttribute("content", previous));
}

// While the phone pages are open, "Add to Home Screen" should install the phone app
// (start_url /admin/m), not the desktop admin.
function useMobileManifest() {
  useEffect(() => {
    let link = document.head.querySelector('link[rel="manifest"]');
    const created = !link;
    const previousHref = link?.getAttribute("href") ?? null;
    if (created) {
      link = document.createElement("link");
      link.setAttribute("rel", "manifest");
      document.head.appendChild(link);
    }
    link.setAttribute("href", MOBILE_MANIFEST);
    const undoCapable = setMeta("apple-mobile-web-app-capable", "yes");
    const undoTitle = setMeta("apple-mobile-web-app-title", APP_TITLE);
    return () => {
      if (created) link.remove();
      else link.setAttribute("href", previousHref);
      undoCapable();
      undoTitle();
    };
  }, []);
}

/** Phone-first shell for /admin/m: a top bar with back and the screen title, no sidebar. */
export default function MobileLayout() {
  useMobileManifest();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const title = screenTitle(pathname);
  const isHome = title === "Home";

  return (
    <div className="flex min-h-[100dvh] flex-col bg-gray-50 text-gray-900">
      <header className="sticky top-0 z-10 flex items-center gap-1 border-b bg-white px-2 py-2 shadow-sm">
        {isHome ? (
          <span className="w-12" aria-hidden="true" />
        ) : (
          <button
            type="button"
            aria-label="Back"
            className="flex size-12 items-center justify-center rounded-lg active:bg-gray-100"
            onClick={() => navigate("/admin/m")}
          >
            <ChevronLeft className="size-7" aria-hidden="true" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wide text-primary">Bindal's Creation</p>
          <h1 className="truncate text-lg font-semibold">{title}</h1>
        </div>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-4">
        {/* Keeps the top bar on screen while a screen's code loads. */}
        <Suspense fallback={<p className="text-gray-500">Loading…</p>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
