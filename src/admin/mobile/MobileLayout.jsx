import React, { Suspense, useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { ChevronLeft, LogOut } from "lucide-react";
import { supabase } from "lib/supabaseClient";

const MOBILE_MANIFEST = "/manifest-mobile.json";
const APP_TITLE = "BC Add Item";

export function screenTitle(pathname) {
  if (/^\/admin\/m\/add\/?$/.test(pathname)) return "Add product";
  if (/^\/admin\/m\/item\//.test(pathname)) return "Edit product";
  if (/^\/admin\/m\/search\/?$/.test(pathname)) return "Search product";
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

/**
 * Phone-first shell for /admin/m: a top bar with back and the screen title, no sidebar. Home
 * shows the logo and Sign out instead of back.
 */
export default function MobileLayout() {
  useMobileManifest();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const title = screenTitle(pathname);
  const isHome = title === "Home";

  const signOut = async () => {
    // Local only, like the desktop admin: the default ("global") would also sign out the
    // admin CLI and every other device on this account.
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) console.error("[mobile] sign out failed", { message: error.message });
    navigate("/admin/login", { replace: true });
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-storefront-cream text-storefront-charcoal selection:bg-storefront-gold/20 caret-storefront-gold">
      <header className="sticky top-0 z-10 flex min-h-16 items-center gap-1 border-b border-storefront-border bg-white/95 px-2 py-2 backdrop-blur supports-[backdrop-filter]:bg-white/85">
        {isHome ? (
          <img src="/logo-bindals-creation.webp" alt="" width={77} height={48} className="h-12 w-auto shrink-0 object-contain" />
        ) : (
          <button
            type="button"
            aria-label="Back"
            className="flex size-12 items-center justify-center rounded-xl text-storefront-charcoal active:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-storefront-gold"
            onClick={() => navigate("/admin/m")}
          >
            <ChevronLeft className="size-7" aria-hidden="true" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          {/* Home carries the shop's name in its serif; task screens name the task. */}
          {isHome ? (
            <h1 className="truncate font-display text-xl font-semibold tracking-tight">
              Bindal's Creation
              <span className="sr-only"> — Home</span>
            </h1>
          ) : (
            <h1 className="truncate text-lg font-semibold">{title}</h1>
          )}
        </div>
        {isHome && (
          <button
            type="button"
            className="flex h-12 shrink-0 items-center gap-1.5 rounded-xl px-3 text-base text-storefront-muted active:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-storefront-gold"
            onClick={signOut}
          >
            <LogOut className="size-5" aria-hidden="true" />
            Sign out
          </button>
        )}
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 pb-10 pt-5">
        {/* Keeps the top bar on screen while a screen's code loads. */}
        <Suspense fallback={<p className="text-storefront-muted">Loading…</p>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
