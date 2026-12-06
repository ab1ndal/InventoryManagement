import React, { useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { Toaster } from "sonner";

// Below Tailwind's md breakpoint (768px).
const PHONE_QUERY = "(max-width: 767px)";

function subscribe(onChange) {
  if (typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isPhone() {
  return typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;
}

// One Toaster serves the whole app. On a phone the storefront's sticky Add to
// Cart bar sits at the bottom, where a bottom toast would cover it, so
// storefront toasts move to the top there. Admin keeps bottom-right everywhere.
export default function AppToaster() {
  const { pathname } = useLocation();
  const phone = useSyncExternalStore(subscribe, isPhone);
  const storefront = !pathname.startsWith("/admin");
  const position = storefront && phone ? "top-center" : "bottom-right";
  return <Toaster position={position} richColors closeButton duration={5000} />;
}
