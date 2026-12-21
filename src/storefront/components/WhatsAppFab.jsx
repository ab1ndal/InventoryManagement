import React from "react";
import { useLocation } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import { useCart } from "../context/CartContext";

// No WhatsApp prompts in the buying path (owner 2026-11-05), and on a phone the
// bubble sat on the Checkout / Pay button and the hold timer. Cart and checkout
// keep their own WhatsApp link. On short screens (landscape phones) it hides
// while the sticky cart bar shows: lifted above the bar it sat mid-screen on
// the product name; the product page has its own Ask on WhatsApp button.
// Below lg it also hides while the home page's shop counts sit in its corner
// (TrustBadges sets data-trust-counts); from lg the band keeps a gutter for it.
const BUYING_PATH = /^\/(cart|checkout)\/?$/;

export function showsWhatsAppFab(pathname, cartOpen) {
  return !cartOpen && !BUYING_PATH.test(pathname);
}

export default function WhatsAppFab() {
  const { pathname } = useLocation();
  const { isOpen } = useCart();
  if (!showsWhatsAppFab(pathname, isOpen)) return null;
  return (
    <a
      href="https://wa.me/919810873280?text=Hi,%20I%20have%20a%20question%20about%20a%20product"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat on WhatsApp"
      className="fixed bottom-6 [[data-sticky-cart]_&]:-translate-y-[72px] short:[[data-sticky-cart]_&]:hidden [@media(max-width:1023px)]:[[data-trust-counts]_&]:hidden right-6 z-50 bg-storefront-whatsapp text-storefront-charcoal rounded-full w-14 h-14 flex items-center justify-center shadow-lg hover:scale-105 transition-transform duration-150 cursor-pointer"
    >
      <MessageCircle size={26} strokeWidth={1.8} />
    </a>
  );
}
