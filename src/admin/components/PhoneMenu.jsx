import React, { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Camera, LogOut, Menu, X } from "lucide-react";

const rowClass = "flex min-h-12 items-center gap-3 rounded-lg px-3 text-base";
const focusClass = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

function CountBadge({ count }) {
  return (
    <span
      className="inline-flex min-w-6 items-center justify-center rounded-full bg-red-600 px-1.5 text-sm font-semibold text-white"
      aria-label={`${count} need action`}
    >
      {count}
    </span>
  );
}

/**
 * The admin menu on a phone: one button naming the open screen, and a drawer listing every
 * screen. Wider windows keep the row of links in AdminLayout.
 */
export default function PhoneMenu({ items, badgeCounts, userEmail, onLogout }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const current = items.find((item) => pathname.startsWith(item.path));
  const waiting = items.filter((item) => badgeCounts[item.badge] > 0 && item !== current);

  useEffect(() => setOpen(false), [pathname]);

  // Turned sideways, the window is wide enough for the row of links and this menu's button is gone.
  useEffect(() => {
    const phone = window.matchMedia?.("(max-width: 639px)");
    const closeWhenWide = () => !phone.matches && setOpen(false);
    phone?.addEventListener?.("change", closeWhenWide);
    return () => phone?.removeEventListener?.("change", closeWhenWide);
  }, []);

  return (
    <div className="hidden phone:flex w-full items-center justify-between gap-2">
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Trigger
          aria-label={current ? `Menu, ${current.label} is open` : "Menu"}
          className={`flex h-12 min-w-0 items-center gap-3 rounded-lg px-2 text-base font-semibold text-gray-900 active:bg-gray-100 ${focusClass}`}
        >
          <Menu className="size-6 shrink-0" aria-hidden="true" />
          <span className="truncate">{current?.label ?? "Menu"}</span>
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 motion-safe:data-[state=open]:animate-in data-[state=open]:fade-in-0" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="fixed inset-y-0 left-0 z-50 flex w-[min(20rem,85vw)] flex-col bg-white shadow-xl focus:outline-none motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:slide-in-from-left motion-safe:duration-200"
          >
            <div className="flex items-center justify-between border-b px-3 py-1.5">
              <DialogPrimitive.Title className="px-2 text-base font-semibold text-gray-900">Menu</DialogPrimitive.Title>
              <DialogPrimitive.Close
                aria-label="Close menu"
                className={`flex size-12 items-center justify-center rounded-lg text-gray-600 active:bg-gray-100 ${focusClass}`}
              >
                <X className="size-6" aria-hidden="true" />
              </DialogPrimitive.Close>
            </div>
            <nav aria-label="Admin screens" className="flex-1 overflow-y-auto overscroll-contain p-2">
              {items.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    `${rowClass} justify-between ${focusClass} ${
                      isActive ? "bg-blue-50 font-semibold text-blue-700" : "text-gray-800 active:bg-gray-100"
                    }`
                  }
                >
                  {item.label}
                  {badgeCounts[item.badge] > 0 && <CountBadge count={badgeCounts[item.badge]} />}
                </NavLink>
              ))}
              <NavLink to="/admin/m" className={`${rowClass} mt-2 border-t text-gray-800 active:bg-gray-100 ${focusClass}`}>
                <Camera className="size-5 text-gray-500" aria-hidden="true" />
                Add or edit a product
              </NavLink>
            </nav>
            <div className="border-t p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
              {userEmail && <p className="truncate px-3 py-1 text-sm text-gray-600">{userEmail}</p>}
              <button type="button" onClick={onLogout} className={`${rowClass} w-full text-red-700 active:bg-red-50 ${focusClass}`}>
                <LogOut className="size-5" aria-hidden="true" />
                Logout
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {/* The count stays in sight with the menu closed, and is the shortcut to those orders. */}
      {waiting.map((item) => (
        <NavLink
          key={item.path}
          to={item.path}
          className={`flex h-12 shrink-0 items-center gap-2 rounded-lg px-2 text-sm font-medium text-gray-700 active:bg-gray-100 ${focusClass}`}
        >
          {item.label}
          <CountBadge count={badgeCounts[item.badge]} />
        </NavLink>
      ))}
    </div>
  );
}
